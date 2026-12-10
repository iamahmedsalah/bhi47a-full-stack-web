import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const web = path.join(root, 'apps/web');
const output = path.join(root, 'outputs/quiz-release');
const requireWeb = createRequire(path.join(web, 'package.json'));
const requireApi = createRequire(path.join(root, 'apps/api/package.json'));
const { webpack } = requireWeb('next/dist/compiled/webpack/webpack');
const { chromium } = requireApi('playwright');
const fixtureId = '100000000000000000000001';
const quizOnly = process.argv.includes('--quiz-only');
const courseId = '200000000000000000000001';
const questionPng = 'iVBORw0KGgoAAAANSUhEUgAAAJIAAABMCAIAAAAJLXmGAAAAzUlEQVR42u3cMQ2AMBRF0Qph7syOChQgBwkkDGzoYGRCTQ2ABdIwlH+Sq+Cd/aUu92quZAJswiZs2IRN2LAJm7AJWxi2edmfDIdN2LAFZ5vOrTJs2LBhw4YNGzZs2LBhw4YNGzZs2LBhw4YN25vGtVSGDRs2bNiwYcOGDRs2bNiwYcOGDRu2f7ANx1UZNmzYsGHDhg0bNmzYsGHDhg0bNmzYsGHDhg0bNmzYsGHDhg0bttbY9EXYsCm7uBY2bMImbMKGTdiEDZuwCVtothusimy7LCj8wQAAAABJRU5ErkJggg==';
const optionPng = 'iVBORw0KGgoAAAANSUhEUgAAAJIAAABMCAIAAAAJLXmGAAAAy0lEQVR42u3csQ1AYBSF0X8QtVpvChMYxwgShc4cSpVpLMAMXiR4J/kmuKe/paobfa5iAmzCJmzYhE3YsAmbsAlbGrZhXK4Mh03YsN1ga9c9GBJs2LBhw4YNGzZs2LAJGzZs2LBhw5aTrd/mYNiwYcOGDRs2bNiwYcOGDRs2bNiwYcOGDRs2bL9n66YjGDZs2LBhw4YNGzZs2LBhw4YNGzZs2LBhw4YNGzZs2LBhw4btpWx6ImzY5OJa2LAJm7AJGzZhEzZswiZsudlOOplzbzqw2DIAAAAASUVORK5CYII=';
let imageUploads = 0;
let failSecondUpload = false;
let failFirstImageDecode = false;
let bankFixtureArchived = false;
let studentImageAttempt = false;
let studentImageExits = 0;
let submitFailuresRemaining = 0;
let saveDespiteSubmitFailure = false;
let studentReceipt;
let handoff;
let strictExitFixture = false;
const submitRequests = [];
const bankFixtureId = '300000000000000000000001';
const base = {
  _id: fixtureId, title: 'Release fixture', courseId, courseCode: 'QR101', courseName: 'Course', courseNameAr: 'المقرر',
  isPublished: true, durationMinutes: 1, totalMarks: 2, passingMarks: 1,
  publishResults: false, allowReview: false, allowResume: true,
  resultsReleaseMode: 'after_close', reviewReleaseMode: 'after_close',
  questions: [{ id: 'q1', text: 'Two plus two?', type: 'mcq', options: ['4', '5'], correctOptionIndex: 0, points: 2 }],
};
const reviewQuestions = [
  { ...base.questions[0], points: 1.5, optionImages: [{ optionIndex: 1, imageId: '300000000000000000000002' }] },
  { id: 'q-tf', text: 'The statement is true', type: 'true_false', options: ['True', 'False'], correctOptionIndex: 0, points: 0.5 },
];
let settings;
let importResult;
let staffOnly = false;
let denyAssignedCourses = false;
let denyStaffCourses = false;
let staffSaveFailure;
let staffProfile;
const staffProfileMutations = [];
const resetStaffProfile = () => { staffProfile = { _id: fixtureId, name: 'Synthetic teaching staff', nameAr: 'عضو هيئة تدريس', email: 'staff@example.test', username: 'staff.original', phone: '01281577808', role: 'staff', staffType: 'assistant_lecturer', permissions: [], isActive: true }; };
resetStaffProfile();
const staffCourseRequests = [];
let studentCalls = 0;
const mutations = [];
const reset = (delay = 120000) => {
  settings = { ...base, endsAt: new Date(Date.now() + delay).toISOString() };
  studentCalls = 0; mutations.length = 0;
};
reset();
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, 'loader.cjs'), `const ts=require(${JSON.stringify(requireWeb.resolve('typescript'))});module.exports=source=>ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,esModuleInterop:true}}).outputText;`);
await fs.writeFile(path.join(output, 'auth.ts'), `export const useAuth=()=>({user:{_id:'fixture-admin',role:new URLSearchParams(location.search).get('as')==='staff'?'staff':location.pathname.includes('/admin/')?'admin':'student',staffType:new URLSearchParams(location.search).get('staffType')||undefined,permissions:['quizzes.read','quizzes.write',...(new URLSearchParams(location.search).has('readOnly')?['staff.read']:['staff.create_academic'])],mustChangePassword:false}});`);
await fs.writeFile(path.join(output, 'navigation.ts'), `export const useParams=()=>({locale:location.pathname.split('/')[1]});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);const router={push:(url)=>location.assign(url),replace:(url)=>location.replace(url)};export const useRouter=()=>router;`);
await fs.writeFile(path.join(output, 'api.ts'), `
  const call=async(method,url,body,config)=>{const multipart=body instanceof FormData;const response=await fetch(url,{method,signal:config?.signal,...(!multipart?{headers:{'content-type':'application/json'}}:{}),...(body?{body:multipart?body:JSON.stringify(body)}:{})});if(response.ok&&config?.responseType==='blob')return response.blob();const result=await response.json();if(!response.ok)throw {...result,statusCode:response.status};return result?.success===true&&result.timestamp&&'data' in result?result:{data:result,timestamp:new Date().toISOString()};};
  export const getApiErrorMessage=(error,fallback)=>error.message||fallback;export const getApiErrorDetails=error=>error;export const apiBaseUrl='';
  export default {get:(url,config)=>call('GET',url+(config?.params?'?'+new URLSearchParams(config.params):''),undefined,config),post:(url,body,config)=>{if(body instanceof FormData)config?.onUploadProgress?.({loaded:1,total:1});return call('POST',url,body,config);},patch:(url,body)=>call('PATCH',url,body),delete:url=>call('DELETE',url)};
`);
await fs.writeFile(path.join(output, 'entry.tsx'), `
  import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
  import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {Toaster} from 'sonner';
  import Admin from '${path.join(web, 'src/app/[locale]/admin/quizzes/page.tsx').replaceAll('\\', '/')}';
  import Student from '${path.join(web, 'src/app/[locale]/dashboard/quizzes/page.tsx').replaceAll('\\', '/')}';
  import {QuizBuilder} from '${path.join(web, 'src/features/quizzes/components/builder/quiz-builder.tsx').replaceAll('\\', '/')}';
  import {StaffDetailsDialog} from '${path.join(web, 'src/features/staff/components/staff-details-dialog.tsx').replaceAll('\\', '/')}';
  import {StaffManagementPage} from '${path.join(web, 'src/features/staff/components/staff-management-page.tsx').replaceAll('\\', '/')}';
  import ar from '${path.join(web, 'src/messages/ar.json').replaceAll('\\', '/')}';import en from '${path.join(web, 'src/messages/en.json').replaceAll('\\', '/')}';
  Math.random=()=>0;const locale=location.pathname.split('/')[1];document.documentElement.dir=locale==='ar'?'rtl':'ltr';
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:0},mutations:{retry:false}}});window.quizQueryClient=client;
  const staffType=new URLSearchParams(location.search).get('staffType')||'doctor';
  function StaffFixture(){const [open,setOpen]=React.useState(true);return <><button onClick={()=>setOpen(true)}>Open staff details</button><StaffDetailsDialog staff={open?{_id:'${fixtureId}',name:'Synthetic teaching staff',role:'staff',staffType,isActive:true,permissions:[]}:null} open={open} onOpenChange={setOpen}/></>}
  const editQuiz=location.pathname.match(/\\/quizzes\\/([^/]+)\\/edit$/)?.[1];
  const builder=location.pathname.endsWith('/quizzes/new')||Boolean(editQuiz);
  createRoot(document.getElementById('root')).render(<NextIntlClientProvider locale={locale} messages={locale==='ar'?ar:en} timeZone="Africa/Cairo"><QueryClientProvider client={client}>{location.pathname.includes('/admin/staff')?(location.search.includes('manage=true')?<StaffManagementPage/>:<StaffFixture/>):builder?<QuizBuilder quizId={editQuiz} initialCourseId={new URLSearchParams(location.search).get('courseId')??undefined}/>:location.pathname.includes('/admin/')?<Admin/>:<Student/>}<Toaster/></QueryClientProvider></NextIntlClientProvider>);
`);
if (!process.argv.includes('--reuse-build')) {
await new Promise((resolve, reject) => webpack({
  mode: 'development', devtool: false, context: web,
  cache: { type: 'filesystem', cacheDirectory: path.join(output, 'webpack-cache') },
  entry: path.join(output, 'entry.tsx'), output: { path: output, filename: 'app.js', publicPath: '/' },
  resolve: { extensions: ['.tsx', '.ts', '.jsx', '.js'], modules: [path.join(web, 'node_modules'), 'node_modules'], alias: {
    'next/navigation': path.join(output, 'navigation.ts'), '@/lib/api': path.join(output, 'api.ts'), '@/providers/auth-provider': path.join(output, 'auth.ts'), '@': path.join(web, 'src'),
  } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(output, 'loader.cjs') }] },
}, (error, stats) => error || stats.hasErrors() ? reject(error || new Error(stats.toString({ all: false, errors: true }))) : resolve()));
const css = await requireWeb('postcss')([requireWeb('@tailwindcss/postcss')({ base: web })]).process(await fs.readFile(path.join(web, 'src/app/globals.css'), 'utf8'), { from: path.join(web, 'src/app/globals.css') });
await fs.writeFile(path.join(output, 'styles.css'), css.css);
}
const state = () => {
  const isEnded = Date.now() >= Date.parse(settings.endsAt);
  const resultsAvailable = settings.resultsReleaseMode === 'after_close' ? isEnded : settings.publishResults;
  const reviewAvailable = resultsAvailable && isEnded && (settings.reviewReleaseMode === 'after_close' || settings.allowReview);
  return { ...settings, resultsAvailable, reviewAvailable, isEnded };
};
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (pathname.startsWith('/admin/') || pathname.startsWith('/students/') || pathname.startsWith('/staff/') || pathname === '/courses') {
      res.setHeader('Content-Type', 'application/json');
      if (pathname === '/admin/staff/course-choices' || pathname === `/admin/staff/${fixtureId}/courses`) {
        if (denyStaffCourses) {
          res.statusCode = 503; res.end(JSON.stringify({message:'Course selector unavailable'})); return;
        }
        const all = [
          { _id: courseId, code: 'QR101', level: '1', name: 'Course', nameAr: 'المقرر' },
          { _id: '200000000000000000000002', code: 'AS102', level: '2', name: 'Second course', nameAr: 'المقرر الثاني' },
        ];
        const assigned = pathname.endsWith('/courses');
        const selected = staffProfile.courseIds ?? all.map(course => course._id);
        res.end(JSON.stringify({items: assigned ? all.filter(course => selected.includes(course._id)) : all, totalPages:1})); return;
      }
      if (pathname === '/admin/staff' && req.method === 'POST') {
        const chunks = [];for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());staffProfileMutations.push(body);
        staffProfile={...staffProfile,...body,_id:fixtureId,isActive:true};res.end(JSON.stringify(staffProfile));return;
      }
      if (pathname === '/admin/staff') { res.end(JSON.stringify({ items: [staffProfile], total: 1, totalPages: 1, page: 1, limit: 20 })); return; }
      if (pathname === `/admin/staff/${fixtureId}` && req.method === 'PATCH') {
        const chunks = [];for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());staffProfileMutations.push(body);
        if ('role' in body || 'password' in body) {
          res.statusCode=400;res.end(JSON.stringify({statusCode:400,message:'property role should not exist'}));return;
        }
        if (staffSaveFailure) {
          res.statusCode=staffSaveFailure==='email'?409:503;
          res.end(JSON.stringify(staffSaveFailure==='email'?{statusCode:409,code:'STAFF_EMAIL_TAKEN',message:'Staff email already exists',errors:{email:'emailTaken'}}:{statusCode:503,message:'Internal diagnostic details must not appear'}));return;
        }
        staffProfile={...staffProfile,...body};if(staffProfile.staffType!=='doctor')delete staffProfile.titlePrefix;res.end(JSON.stringify(staffProfile));return;
      }
      if (pathname === '/admin/courses' && url.searchParams.has('staffId')) {
        staffCourseRequests.push(Object.fromEntries(url.searchParams));
        const invalid = [...url.searchParams.keys()].some((key) => !['staffId', 'page', 'limit'].includes(key));
        if (invalid || denyStaffCourses) {
          res.statusCode = invalid ? 400 : 503;res.end(JSON.stringify({ message: 'Assigned courses unavailable' }));return;
        }
        const second = url.searchParams.get('page') === '2';
        res.end(JSON.stringify({ items: [{ _id: second ? '200000000000000000000002' : courseId, code: second ? 'AS102' : 'AS101',
          name: second ? 'Second assigned course' : 'Assigned teaching course', nameAr: second ? 'المقرر الثاني' : 'مقرر عضو هيئة التدريس',
          teachingAssistantIds: [fixtureId] }], totalPages: 2 }));return;
      }
      if ((staffOnly && pathname === '/admin/courses') || (denyAssignedCourses && pathname === '/staff/me/assigned-courses')) {
        res.statusCode = 403; res.end(JSON.stringify({ message: 'Course request failed' })); return;
      }
      if (pathname === '/admin/quizzes/parse-questions-file') {
        res.end(JSON.stringify(importResult)); return;
      }
      if (pathname === `/admin/courses/${courseId}/question-bank`) {
        const showArchived = url.searchParams.get('status') === 'archived';
        const items = bankFixtureArchived === showArchived ? [{ ...base.questions[0], _id: bankFixtureId,
          text: 'Question from the bank', creatorNameEn: 'Original author', creatorNameAr: 'صاحب السؤال', source: 'excel', canEdit: true }] : [];
        res.end(JSON.stringify({ items, total: items.length, totalPages: 1 })); return;
      }
      if (pathname === `/admin/courses/${courseId}/question-bank/${bankFixtureId}` && req.method === 'DELETE') {
        bankFixtureArchived = true;
        res.end(JSON.stringify({ archived: true })); return;
      }
      if (pathname === `/admin/courses/${courseId}/question-bank/${bankFixtureId}/restore` && req.method === 'PATCH') {
        bankFixtureArchived = false;
        res.end(JSON.stringify({ archived: false })); return;
      }
      if (pathname === `/admin/courses/${courseId}/question-bank/import/preview`) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.match(Buffer.concat(chunks).toString(), /name="file"; filename="questions\.xlsx"/);
        const question = { ...base.questions[0], id: 'imported-question', text: 'Imported question', points: 0.5 };
        const images = [{ contentType: 'image/png', base64: questionPng }, { optionIndex: 1, contentType: 'image/png', base64: optionPng }];
        res.end(JSON.stringify({ totalRows: 2, validCount: 1, duplicates: 0, questions: [question],
          rows: [{ rowNum: 3, question, duplicate: false, images }], errors: ['Row / السطر 2: Question marks must be between 0.25 and 5 in steps of 0.25'] }));
        return;
      }
      if (pathname === `/admin/courses/${courseId}/question-bank/images` && req.method === 'POST') {
        imageUploads++;
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.match(Buffer.concat(chunks).toString('latin1'), /name="file"; filename="[^"]+"/);
        if (failSecondUpload && imageUploads === 2) {
          res.statusCode = 503;
          res.end(JSON.stringify({ message: 'Image upload failed' }));
          return;
        }
        res.end(JSON.stringify({ imageId: imageUploads.toString(16).padStart(24, '0') }));
        return;
      }
      if (pathname.startsWith(`/admin/courses/${courseId}/question-bank/images/`)) {
        res.setHeader('Content-Type', 'image/png');
        if (failFirstImageDecode) {
          failFirstImageDecode = false;
          res.end('invalid image data');
          return;
        }
        res.end(Buffer.from(pathname.endsWith('1') ? questionPng : optionPng, 'base64'));
        return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/start`) {
        const now = Date.now();
        const expiresAt = handoff?.expiresAt ?? new Date(now + 120_000).toISOString();
        const serverTime = new Date(now).toISOString();
        const quiz = { ...state(), presentationVersion: 2, allowResume: settings.allowResume,
          questions: [{ ...base.questions[0], hasImage: true, imageOptionIndices: [1] }] };
        const previousDevice = handoff?.device;
        if (handoff) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          handoff.clientId = JSON.parse(Buffer.concat(chunks).toString()).clientId;
          handoff.device = req.headers['user-agent'].includes('Mobile') ? 'phone' : 'computer';
        }
        res.end(JSON.stringify({ quiz, attemptId: fixtureId, startedAt: handoff?.startedAt ?? serverTime, expiresAt, serverTime,
          ...(strictExitFixture ? { strictExitLimit: 1 } : {}),
          remainingSeconds: Math.ceil((Date.parse(expiresAt) - now) / 1000), draftAnswers: handoff?.draft ?? [], allowResume: settings.allowResume,
          isResumed: Boolean(previousDevice), previousDevice })); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/attempt-status`) {
        const now = Date.now();
        const observed = url.searchParams.get('clientId');
        res.end(JSON.stringify({
          state: handoff && observed !== handoff.clientId ? 'moved' : 'active',
          ...(handoff ? { activeDevice: handoff.device, expiresAt: handoff.expiresAt } : {}),
          serverTime: new Date(now).toISOString(),
        })); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/take/images/q1`) {
        res.setHeader('Content-Type', 'image/png');
        res.end(Buffer.from(url.searchParams.has('optionIndex') ? optionPng : questionPng, 'base64')); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/exit`) {
        studentImageExits++;
        if (strictExitFixture) {
          studentReceipt = { message: 'Recorded', totalMarks: 2, publishResults: false, submittedAt: new Date().toISOString() };
          res.end(JSON.stringify({ status: 'terminated_by_exit', exitCount: 1, submission: studentReceipt }));
          return;
        }
        res.end(JSON.stringify({ status: 'in_progress' })); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/save-draft`) {
        if (handoff) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const payload = JSON.parse(Buffer.concat(chunks).toString());
          if (payload.clientId !== handoff.clientId) {
            res.end(JSON.stringify({ success: false })); return;
          }
          handoff.draft = payload.answers;
        }
        res.end(JSON.stringify({ success: true })); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/submit`) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        submitRequests.push(JSON.parse(Buffer.concat(chunks).toString()));
        if (handoff) await new Promise((resolve) => setTimeout(resolve, 700));
        const fail = submitFailuresRemaining > 0;
        if (fail) submitFailuresRemaining--;
        if (!studentReceipt && (!fail || saveDespiteSubmitFailure)) {
          studentReceipt = { message: 'Recorded', totalMarks: 2, publishResults: false, submittedAt: new Date().toISOString() };
        }
        if (fail) res.statusCode = 500;
        res.end(JSON.stringify(fail ? { message: 'Internal server error.' } : studentReceipt)); return;
      }
      if (studentImageAttempt && pathname === `/students/me/quizzes/${fixtureId}/submission`) {
        res.end(JSON.stringify(studentReceipt ?? null)); return;
      }
      if (pathname === `/admin/quizzes/${fixtureId}/submissions`) {
        res.end(JSON.stringify([{ _id: fixtureId, studentId: fixtureId, studentCode: 'TEST001', studentName: 'Synthetic student',
          score: 1.5, totalMarks: 2, percentage: 75, isPassed: true, submittedAt: new Date().toISOString(), durationSeconds: 8,
          assignedQuestions: reviewQuestions, answers: [{ questionId: 'q-tf', selectedOptionIndex: -1, isCorrect: false, pointsAwarded: 0 },
            { questionId: 'q1', selectedOptionIndex: 0, isCorrect: true, pointsAwarded: 1.5 }] }])); return;
      }
      if (pathname === `/admin/quizzes/${fixtureId}/analytics`) {
        res.end(JSON.stringify({ total: 1, medianScore: 1.5, averageScore: 1.5, failRate: 0, questions: [],
          sections: [{ type: 'mcq', averagePercentage: 100, averageScore: 1.5, averagePossible: 1.5 },
            { type: 'true_false', averagePercentage: 0, averageScore: 0, averagePossible: 0.5 }] })); return;
      }
      if (req.method === 'PATCH' || req.method === 'POST') {
        const chunks = [];for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());mutations.push(body);settings = { ...settings, ...body };
        if (body.presentationVersion === 2 || settings.presentationVersion === 2) {
          settings = { ...settings, canEdit: true, revision: req.method === 'POST' ? 0 : (settings.revision ?? 0) + 1 };
          if (body.isPublished) settings.publishedAt = new Date().toISOString();
        }
      }
      const current = state();
      const student = { ...current, publishResults: current.resultsAvailable, canReview: current.reviewAvailable,
        isSubmitted: true, questionsCount: 1, isOpen: !current.isEnded, submission: { ...(current.resultsAvailable ? { score: 2, percentage: 100, isPassed: true } : {}), totalMarks: 2, submittedAt: new Date().toISOString(), durationSeconds: 10 } };
      let data = [];
      if (pathname === '/staff/me/assigned-courses') data = [{ _id: courseId, code: 'QR101', level: '1', name: 'Course', nameAr: 'المقرر' }];
      if (pathname === '/admin/courses' || pathname === '/courses') data = { items: [{ _id: courseId, code: 'QR101', level: '1', name: 'Course', nameAr: 'المقرر' }], totalPages: 1 };
      else if (pathname === '/admin/quizzes') data = req.method === 'GET' ? { items: [current], total: 1, page: 1, limit: 15, totalPages: 1 } : current;
      else if (pathname.startsWith('/admin/quizzes/')) data = current;
      else if (pathname === '/students/me/quizzes') {
        studentCalls++;
        data = [studentImageAttempt ? { ...student, isSubmitted: Boolean(studentReceipt), submission: studentReceipt,
          ...(handoff?.clientId ? { attemptStatus: 'in_progress', attemptExpiresAt: handoff.expiresAt, attemptDevice: handoff.device } : {}) } : student];
        res.end(JSON.stringify({ success: true, data, timestamp: new Date().toISOString() })); return;
      }
      res.end(JSON.stringify(data));return;
    }
    if (pathname.endsWith('.js') || pathname === '/styles.css') {
      res.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript' : 'text/css');
      res.end(await fs.readFile(path.join(output, pathname.slice(1))));return;
    }
    res.setHeader('Content-Type', 'text/html');res.end('<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500;res.end(JSON.stringify({ message: error.message })); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = `http://127.0.0.1:${server.address().port}`;
async function openQuizEditor(page, locale = 'en') {
  const row = page.getByRole('row').filter({ hasText: 'Release fixture' });
  await row.getByRole('button', { name: locale === 'ar' ? 'إجراءات الاختبار' : 'Quiz actions', exact: true }).click();
  await page.getByRole('menuitem', { name: locale === 'ar' ? 'تعديل الاختبار' : 'Edit Quiz', exact: true }).click();
}

let browser;
let page;
try {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  const errors = [];page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.text().includes('forwardRef render functions accept exactly two parameters')) errors.push(message.text());
  });
  if (!quizOnly && !process.argv.includes('--prefix-only')) {
  for (const locale of ['en', 'ar']) {
    for (const staffType of ['doctor', 'teaching_assistant', 'assistant_lecturer']) {
      await page.goto(`${address}/${locale}/admin/staff?staffType=${staffType}`);
      await page.getByRole('button', { name: locale === 'ar' ? /^المقررات المسندة/ : /^Assigned Courses/ }).click();
      await page.getByText('AS101', { exact: true }).waitFor();
      await page.getByText('AS102', { exact: true }).waitFor();
    }
    denyStaffCourses = true;
    await page.goto(`${address}/${locale}/admin/staff?staffType=teaching_assistant`);
    await page.getByRole('button', { name: locale === 'ar' ? /^المقررات المسندة/ : /^Assigned Courses/ }).click();
    await page.getByRole('alert').getByText(locale === 'ar' ? 'تعذر تحميل المقررات المسندة. أعد المحاولة.' : 'Could not load assigned courses. Please retry.', { exact: true }).waitFor();
    denyStaffCourses = false;
    await page.getByRole('button', { name: locale === 'ar' ? 'إعادة المحاولة' : 'Retry', exact: true }).click();
    await page.getByText('AS101', { exact: true }).waitFor();
    await page.getByText('AS102', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, `staff-assigned-courses-${locale}.png`), fullPage: true });
    await page.getByRole('button', { name: locale === 'ar' ? 'إغلاق' : 'Close', exact: true }).last().click();
    const beforeReopen = staffCourseRequests.length;
    const reopened = page.waitForResponse((response) => response.url().includes('staffId=') && response.url().includes('page=2'));
    await page.getByRole('button', { name: 'Open staff details', exact: true }).click();
    await reopened;
    assert.ok(staffCourseRequests.length > beforeReopen, 'reopening staff details refreshes assigned courses');
  }
  assert.ok(staffCourseRequests.every((params) => params.staffId === fixtureId && !('_t' in params)));
  console.log('Staff management dialog passed: Arabic/English doctor, TA and assistant lecturer courses, pagination, retry, reopening and validated query parameters.');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const locale of ['en', 'ar']) {
    const name = 'Synthetic staff member with a long institutional title and an extended family name';
    const nameAr = 'عميد المعهد العالي للعلوم الإدارية المتقدمة والحاسبات وعضو مجلس إدارة المعهد';
    staffProfile = { ...staffProfile, name, nameAr };
    await page.goto(`${address}/${locale}/admin/staff?manage=true`);
    const localizedName = locale === 'ar' ? nameAr : name;
    const nameButton = page.getByRole('button').filter({ hasText: localizedName });
    await nameButton.waitFor();
    const wrapped = await nameButton.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = [...range.getClientRects()];
      const bounds = element.getBoundingClientRect();
      return lines.length > 1 && lines.every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1);
    });
    assert.ok(wrapped, `the long ${locale} staff name wraps inside its card`);
    await nameButton.click();
    await page.getByRole('dialog').getByRole('heading', { name: localizedName }).waitFor();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const locale of ['en', 'ar']) {
    resetStaffProfile();staffProfileMutations.length=0;
    staffProfile.permissions = ['quizzes.read'];
    const t = JSON.parse(await fs.readFile(path.join(web, `src/messages/${locale}.json`), 'utf8')).staff;
    await page.goto(`${address}/${locale}/admin/staff?manage=true`);
    await page.getByRole('button', {name:t.table.actions,exact:true}).first().click();
    await page.getByRole('menuitem',{name:t.actions.edit,exact:true}).click();
    const dialog=page.getByRole('dialog');
    const name=dialog.getByLabel(t.fields.name,{exact:true});
    const nameAr=dialog.getByLabel(t.fields.nameAr,{exact:true});
    const email=dialog.getByLabel(t.fields.email,{exact:true});
    const username=dialog.getByLabel(t.fields.username,{exact:false});
    const save=dialog.getByRole('button',{name:t.save,exact:true});
    await save.waitFor({ state: 'visible' });
    await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(button => button.type === 'submit')?.disabled);
    await name.fill('X');await nameAr.fill('س');await email.fill('invalid-email');await username.fill('bad user');await save.click();
    for (const key of ['nameLength','nameArLength','emailInvalid','usernameFormat']) await dialog.getByText(t.validation[key],{exact:true}).waitFor();
    assert.equal(staffProfileMutations.length,0,'invalid fields do not send a request');
    await name.fill('Updated teaching staff');await nameAr.fill('اسم عربي محدث');await email.fill('staff@example.test');await username.fill('staff.updated');
    staffSaveFailure='email';await save.click();
    await dialog.getByRole('alert').getByText(t.validation.emailTaken,{exact:true}).waitFor();
    assert.equal(await email.getAttribute('aria-invalid'),'true');
    assert.equal(await nameAr.inputValue(),'اسم عربي محدث');
    staffSaveFailure='server';await save.click();
    await dialog.getByRole('alert').getByText(t.validation.saveFailed,{exact:true}).waitFor();
    await page.screenshot({path:path.join(output,`staff-profile-validation-${locale}.png`),fullPage:true});
    staffSaveFailure=undefined;await save.click();
    await dialog.waitFor({state:'hidden'});
    const payload=staffProfileMutations.at(-1);
    assert.equal(payload.nameAr,'اسم عربي محدث');assert.equal(payload.staffType,'assistant_lecturer');
    assert.ok(staffProfileMutations.every((item)=>!('role' in item)&&!('password' in item)));
    assert.deepEqual(payload.courseIds,[courseId,'200000000000000000000002']);
    assert.ok(staffProfileMutations.every((item) => !('permissions' in item)), 'profile edits omit untouched permissions');
    assert.deepEqual(staffProfile.permissions, ['quizzes.read'], 'profile edits preserve existing permissions');
    assert.equal(staffProfile.name,'Updated teaching staff');
    await page.getByRole('button',{name:t.table.actions,exact:true}).first().click();
    await page.getByRole('menuitem',{name:t.actions.edit,exact:true}).click();
    await nameAr.fill('');await username.fill('');await dialog.getByLabel(t.fields.phone,{exact:true}).fill('');
    await email.fill('staff@example.test');await name.click();
    assert.equal(await username.inputValue(),'','editing email must not recreate a cleared username');
    await save.click();await dialog.waitFor({state:'hidden'});
    for(const field of ['nameAr','username','phone'])assert.equal(staffProfileMutations.at(-1)[field],'');
  }
  console.log('Staff profile edit passed: Arabic/English field validation, duplicate email, retained input on server failure, Arabic names and successful updates without role changes.');
  }
  if (!quizOnly) {
  for (const locale of ['en', 'ar']) {
    const t = JSON.parse(await fs.readFile(path.join(web, `src/messages/${locale}.json`), 'utf8')).staff;
    resetStaffProfile();staffProfile.staffType='doctor';staffProfile.titlePrefix='dr';staffProfile.nameAr='';
    await page.goto(`${address}/${locale}/admin/staff?manage=true`);
    for (const prefix of ['prof','assoc_prof','dr']) {
      await page.getByRole('button',{name:t.table.actions,exact:true}).first().click();
      await page.getByRole('menuitem',{name:t.actions.edit,exact:true}).click();
      const dialog=page.getByRole('dialog');
      const title=dialog.getByRole('button',{name:t.fields.titlePrefix,exact:true});
      await title.click();await page.getByRole('option',{name:t.doctorPrefixes[prefix],exact:true}).click();
      await dialog.getByLabel(t.fields.name,{exact:true}).fill('Dr. Updated teaching staff');
      await dialog.getByLabel(t.fields.email,{exact:true}).focus();
      assert.equal((await title.innerText()).trim(),t.doctorPrefixes[prefix]);
      const save=dialog.getByRole('button',{name:t.save,exact:true});
      await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(button=>button.type==='submit')?.disabled);
      await save.click();await dialog.waitFor({state:'hidden'});
      assert.equal(staffProfileMutations.at(-1).titlePrefix,prefix);
      const prefixLabel=t.doctorPrefixes[prefix].split(' (')[0];
      await page.getByText(`${prefixLabel} Updated teaching staff`,{exact:true}).first().waitFor();
      await page.getByRole('button',{name:t.table.actions,exact:true}).first().click();
      await page.getByRole('menuitem',{name:t.actions.edit,exact:true}).click();
      assert.equal((await page.getByRole('dialog').getByRole('button',{name:t.fields.titlePrefix,exact:true}).innerText()).trim(),t.doctorPrefixes[prefix]);
      await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
    }
    await page.getByRole('button',{name:t.table.actions,exact:true}).first().click();
    await page.getByRole('menuitem',{name:t.actions.edit,exact:true}).click();
    const edit=page.getByRole('dialog');
    await edit.getByRole('button',{name:t.fields.staffType,exact:true}).click();
    await page.getByRole('option',{name:t.types.teaching_assistant,exact:true}).click();
    assert.equal(await edit.getByRole('button',{name:t.fields.titlePrefix,exact:true}).count(),0);
    await edit.getByRole('button',{name:t.save,exact:true}).click();await edit.waitFor({state:'hidden'});
    assert.equal(staffProfile.staffType,'teaching_assistant');assert.equal(staffProfile.titlePrefix,undefined);
    for(const prefix of ['prof','assoc_prof','dr']){
      await page.getByRole('button',{name:locale === 'ar' ? 'إضافة موظف' : 'Add Staff',exact:true}).click();
      const create=page.getByRole('dialog');
      await create.getByLabel(t.fields.name,{exact:true}).fill('New teaching staff');
      await create.getByLabel(t.fields.email,{exact:true}).fill('new-teaching@example.test');
      await create.getByLabel(t.fields.temporaryPassword,{exact:true}).fill('SyntheticPassword123!');
      await create.getByRole('button',{name:t.fields.titlePrefix,exact:true}).click();
      await page.getByRole('option',{name:t.doctorPrefixes[prefix],exact:true}).click();
      await create.getByRole('button',{name:t.create,exact:true}).click();await create.waitFor({state:'hidden'});
      assert.equal(staffProfileMutations.at(-1).titlePrefix,prefix);
      await page.getByText(`${t.doctorPrefixes[prefix].split(' (')[0]} New teaching staff`,{exact:true}).first().waitFor();
    }
  }
  console.log('Doctor prefixes passed in Arabic and English: create, update, reopen, explicit selection overriding name inference, and non-doctor role changes.');
  for (const locale of ['en', 'ar']) {
    const t = JSON.parse(await fs.readFile(path.join(web, `src/messages/${locale}.json`), 'utf8')).staff;
    const addLabel = locale === 'ar' ? 'إضافة موظف' : 'Add Staff';
    await page.goto(`${address}/${locale}/admin/staff?manage=true&as=staff&readOnly=true`);
    assert.equal(await page.getByRole('button', {name:addLabel, exact:true}).isDisabled(), true);
    await page.getByRole('button', {name:t.table.actions, exact:true}).first().click();
    assert.equal(await page.getByRole('menuitem', {name:t.actions.edit, exact:true}).count(), 0);
    for (const staffType of ['doctor', 'teaching_assistant', 'assistant_lecturer']) {
      resetStaffProfile();staffProfileMutations.length = 0;
      await page.goto(`${address}/${locale}/admin/staff?manage=true&as=staff`);
      await page.getByRole('button', {name:addLabel, exact:true}).click();
      const dialog = page.getByRole('dialog');
      assert.equal(await dialog.getByText(locale === 'ar' ? 'نوع الحساب' : 'Account Role', {exact:true}).count(), 0);
      await dialog.getByRole('button', {name:t.fields.staffType, exact:true}).click();
      assert.equal(await page.getByRole('option', {name:t.types.administrative, exact:true}).count(), 0);
      await page.getByRole('option', {name:t.types[staffType], exact:true}).click();
      await dialog.getByLabel(t.fields.name, {exact:true}).fill('Managed teaching staff');
      await dialog.getByLabel(t.fields.email, {exact:true}).fill('managed@example.test');
      await dialog.getByLabel(t.fields.temporaryPassword, {exact:true}).fill('SyntheticPassword123!');
      const permissions = dialog.getByRole('group', {name:t.table.permissions, exact:true});
      assert.equal(await permissions.count(), 0);
      const courses = dialog.getByRole('group', {name:t.details.assignedCoursesTitle, exact:true});
      if (staffType === 'doctor') {
        assert.equal(await courses.count(), 0);
        await dialog.getByLabel(t.fields.nameAr, {exact:true}).fill('طبيب اختبار');
        await page.screenshot({path:path.join(output, `staff-manager-form-${locale}.png`), fullPage:true});
        await dialog.getByRole('button', {name:t.create, exact:true}).click();
        await dialog.waitFor({state:'hidden'});
        assert.deepEqual(staffProfileMutations.at(-1).courseIds, []);
        assert.equal(staffProfileMutations.at(-1).permissions, undefined);
        await page.getByText(locale === 'ar' ? /طبيب اختبار/ : /Managed teaching staff/).first().waitFor();
        await page.getByRole('button', {name:t.table.actions, exact:true}).first().click();
        assert.equal(await page.getByRole('menuitem', {name:t.actions.edit, exact:true}).count(), 0);
        assert.equal(await page.getByRole('menuitem', {name:t.actions.resetPassword, exact:true}).count(), 0);
        await page.keyboard.press('Escape');
        continue;
      }
      await courses.getByRole('checkbox', {name:/QR101/}).check();
      const search = courses.getByRole('textbox', {name:locale === 'ar' ? 'البحث عن مقرر' : 'Search courses', exact:true});
      await search.fill('AS102');
      assert.equal(await courses.getByRole('checkbox').count(), 1);
      await courses.getByRole('checkbox', {name:/AS102/}).waitFor();
      await search.fill('');
      await courses.getByRole('button', {name:locale === 'ar' ? 'المستوى' : 'Level', exact:true}).click();
      await page.getByRole('option', {name:locale === 'ar' ? 'المستوى 2' : 'Level 2', exact:true}).click();
      assert.equal(await courses.getByRole('checkbox', {name:/QR101/}).count(), 0);
      await courses.getByRole('checkbox', {name:/AS102/}).waitFor();
      await courses.getByRole('button', {name:locale === 'ar' ? 'المستوى' : 'Level', exact:true}).click();
      await page.getByRole('option', {name:locale === 'ar' ? 'كل المستويات' : 'All levels', exact:true}).click();
      assert.equal(await courses.getByRole('checkbox', {name:/QR101/}).isChecked(), true);
      await dialog.getByRole('button', {name:t.create, exact:true}).click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(staffProfileMutations.at(-1).courseIds, [courseId]);
      assert.equal(staffProfileMutations.at(-1).permissions, undefined);
      assert.equal(staffProfileMutations.at(-1).staffType, staffType);
      await page.getByRole('button', {name:t.table.actions, exact:true}).first().click();
      await page.getByRole('menuitem', {name:t.actions.edit, exact:true}).click();
      await courses.getByRole('checkbox', {name:/QR101/}).waitFor();
      await page.waitForFunction(() => !document.querySelector('button[type="submit"]')?.disabled);
      assert.equal(await courses.getByRole('checkbox', {name:/QR101/}).isChecked(), true);
      assert.equal(await permissions.count(), 0);
      await courses.getByRole('checkbox', {name:/QR101/}).uncheck();

      await dialog.getByRole('button', {name:t.save, exact:true}).click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(staffProfileMutations.at(-1).courseIds, []);
      assert.equal(staffProfileMutations.at(-1).permissions, undefined);
    }
  }
  console.log('Delegated staff forms passed: protected doctor accounts, supporting staff course persistence, administrator-only permissions and read-only restrictions in Arabic and English.');
  }
  if (!process.argv.includes('--staff-only')) {
  for (const locale of ['en', 'ar']) {
    reset();
    imageUploads = 0;
    failSecondUpload = true;
    failFirstImageDecode = true;
    const text = (en, ar) => locale === 'ar' ? ar : en;
    const list = page.getByRole('tab', { name: text('Quiz List', 'جدول الكويزات') });
    const builder = page.getByRole('tab', { name: text('Quiz Builder', 'تحرير كويز') });
    const search = page.getByPlaceholder(text('Search by quiz title or course code...', 'بحث بعنوان الاختبار أو كود المقرر...'));
    const panel = page.getByRole('tabpanel', { name: text('Quiz Builder', 'تحرير كويز') });
    await page.setViewportSize({ width: locale === 'ar' ? 390 : 1280, height: 900 });
    await page.goto(`${address}/${locale}/admin/quizzes?courseId=${courseId}`);
    await search.fill('Release fixture');
    await page.getByRole('button', { name: text('Create Quiz', 'إنشاء كويز جديد'), exact: true }).click();
    const summaryToggle = panel.getByRole('button', { name: text('Quiz summary', 'ملخص الاختبار'), exact: true });
    const summary = panel.getByRole('complementary', { name: text('Quiz summary', 'ملخص الاختبار'), exact: true });
    await panel.getByLabel(text('Quiz title', 'عنوان الاختبار'), { exact: true }).fill('Draft in this tab');
    assert.equal(await summaryToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await summary.isVisible(), false);
    await summaryToggle.press('Enter');
    await summary.waitFor();
    assert.equal(await summaryToggle.getAttribute('aria-expanded'), 'true');
    const toggleBox = await summaryToggle.boundingBox();
    const summaryBox = await summary.boundingBox();
    const { width, height } = page.viewportSize();
    const endDistance = locale === 'ar' ? toggleBox.x : width - toggleBox.x - toggleBox.width;
    assert.ok(endDistance > 0 && endDistance <= 32, 'the summary stays at the logical end of the viewport');
    assert.ok(height - toggleBox.y - toggleBox.height <= 32, 'the summary stays at the bottom of the viewport');
    assert.ok(summaryBox.y + summaryBox.height <= toggleBox.y, 'expanded details appear above the toggle');
    await list.click();
    assert.equal(await search.inputValue(), 'Release fixture');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await summaryToggle.isVisible(), false);
    await builder.click();
    await summary.waitFor();
    await summaryToggle.press('Space');
    await summary.waitFor({ state: 'hidden' });
    assert.equal(await panel.getByLabel(text('Quiz title', 'عنوان الاختبار'), { exact: true }).inputValue(), 'Draft in this tab');
    assert.equal(new URL(page.url()).pathname, `/${locale}/admin/quizzes`);
    await panel.getByRole('button', { name: text('Questions', 'الأسئلة'), exact: true }).click();
    await panel.getByRole('button', { name: 'Excel / CSV', exact: true }).click();
    if (locale === 'ar') {
      const dataTransfer = await page.evaluateHandle(() => {
        const files = new DataTransfer();
        files.items.add(new File(['fixture'], 'questions.xlsx'));
        return files;
      });
      await panel.getByRole('button', { name: 'اختار أو اسحب ملف الأسئلة' }).dispatchEvent('drop', { dataTransfer });
      await dataTransfer.dispose();
    } else {
      const picker = page.waitForEvent('filechooser');
      await panel.getByRole('button', { name: 'Choose or drop a question file' }).click();
      await (await picker).setFiles({ name: 'questions.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('fixture') });
    }
    await panel.getByText(text('Row 2', 'السطر 2'), { exact: true }).waitFor();
    await panel.getByText(text('Question marks must be between 0.25 and 5 in steps of 0.25', 'درجة السؤال لازم تكون من ٠٫٢٥ إلى ٥ بزيادة ربع درجة.'), { exact: true }).waitFor();
    await panel.getByRole('row').filter({ hasText: 'Imported question' }).waitFor();
    await panel.getByRole('img', { name: text('Option 2', 'الاختيار 2'), exact: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: /قالب CSV|Template CSV/ }).count(), 0);
    await page.screenshot({ path: path.join(output, `inline-import-${locale}.png`), fullPage: true });
    await panel.getByRole('button', { name: text('Replace selection', 'استبدال الأسئلة'), exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: text('Cancel', 'إلغاء'), exact: true }).click();
    const addToQuiz = panel.getByRole('button', { name: text('Add to quiz', 'إضافة للكويز'), exact: true });
    await addToQuiz.click();
    const uploadError = panel.getByRole('alert').filter({ hasText: 'Image upload failed' });
    await uploadError.waitFor();
    const retryUpload = panel.getByRole('button', { name: text('Retry', 'إعادة المحاولة'), exact: true });
    const uploadErrorBox = await uploadError.boundingBox();
    const retryUploadBox = await retryUpload.boundingBox();
    assert.ok(retryUploadBox.y >= uploadErrorBox.y + uploadErrorBox.height, 'the retry action sits on its own row below the error');
    assert.ok(Math.abs(retryUploadBox.x + retryUploadBox.width / 2 - (uploadErrorBox.x + uploadErrorBox.width / 2)) < 2, 'the retry action and message share a center');
    await retryUpload.click();
    assert.equal(await panel.getByLabel(text('Question text', 'نص السؤال'), { exact: true }).inputValue(), 'Imported question');
    assert.equal(imageUploads, 3, 'retry reuses the first successful upload');
    await panel.getByRole('button', { name: text('Retry', 'إعادة المحاولة'), exact: true }).click();
    await panel.getByRole('img', { name: text('Option 2 image', 'صورة الاختيار 2'), exact: true }).waitFor();
    const replaceOptionImage = panel.getByRole('button', { name: text('Replace image · Option 2 image', 'استبدال الصورة · صورة الاختيار 2') });
    const removeOptionImage = panel.getByRole('button', { name: text('Remove image · Option 2 image', 'إزالة الصورة · صورة الاختيار 2') });
    assert.match(await removeOptionImage.getAttribute('class'), /text-destructive/);
    const oversizedPicker = page.waitForEvent('filechooser');
    await replaceOptionImage.click();
    await (await oversizedPicker).setFiles({
      name: 'oversized.png', mimeType: 'image/png', buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
    });
    await panel.getByRole('alert').getByText(text('This image is larger than 5 MB. Choose a smaller image.', 'الصورة أكبر من ٥ ميجابايت. اختار صورة أصغر.')).waitFor();
    assert.equal(imageUploads, 3, 'an oversized image never reaches the upload endpoint');
    const replacementGif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const uploadPath = '**/question-bank/images';
    const uploadGate = Promise.withResolvers();
    const holdUpload = async (route) => { await uploadGate.promise; await route.continue(); };
    await page.route(uploadPath, holdUpload);
    const replacing = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/question-bank/images'));
    if (locale === 'ar') {
      const droppedImage = await page.evaluateHandle((base64) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], 'option.GIF', { type: 'image/gif' }));
        return transfer;
      }, replacementGif);
      await replaceOptionImage.dispatchEvent('drop', { dataTransfer: droppedImage });
      await droppedImage.dispose();
    } else {
      const picker = page.waitForEvent('filechooser');
      await replaceOptionImage.click();
      await (await picker).setFiles({ name: 'option.GIF', mimeType: 'image/gif', buffer: Buffer.from(replacementGif, 'base64') });
    }
    try {
      const imageProgress = panel.getByRole('progressbar', { name: text('Uploading image', 'رفع الصورة'), exact: true });
      await imageProgress.waitFor();
      assert.equal(await imageProgress.getAttribute('aria-valuenow'), '100');
      await panel.getByText(text('Processing image…', 'جاري تجهيز الصورة…'), { exact: true }).waitFor();
    } finally {
      uploadGate.resolve();
    }
    assert.equal((await replacing).status(), 200);
    await page.unroute(uploadPath, holdUpload);
    await panel.getByRole('button', { name: text('Preview image · Option 2 image', 'معاينة الصورة · صورة الاختيار 2'), exact: true }).click();
    const imageDialog = page.getByRole('dialog', { name: text('Preview image', 'معاينة الصورة') });
    const dialogImage = imageDialog.getByRole('img', { name: text('Option 2 image', 'صورة الاختيار 2') });
    await dialogImage.waitFor();
    const zoomIn = imageDialog.getByRole('button', { name: text('Zoom in', 'تكبير الصورة'), exact: true });
    await zoomIn.click();
    await imageDialog.getByText('150%', { exact: true }).waitFor();
    await imageDialog.getByRole('button', { name: text('Zoom out', 'تصغير الصورة'), exact: true }).click();
    await imageDialog.getByText('100%', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await panel.getByRole('button', { name: text('Preview question', 'معاينة السؤال'), exact: true }).click();
    const questionPreview = page.getByRole('dialog', { name: text('Preview question', 'معاينة السؤال') });
    await questionPreview.getByText(text('Correct answer', 'الإجابة الصحيحة'), { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[role="dialog"] img')];
      return images.length === 2 && images.every((image) => image.naturalWidth === 146);
    });
    await questionPreview.screenshot({ path: path.join(output, `image-question-${locale}.png`) });
    await page.keyboard.press('Escape');
    await panel.getByRole('button', { name: text('Add option', 'إضافة اختيار'), exact: true }).click();
    const missingOption = panel.getByRole('textbox', { name: text('Option 3', 'الاختيار 3'), exact: true });
    await panel.getByRole('button', { name: text('Preview & publish', 'المعاينة والنشر'), exact: true }).click();
    await panel.getByRole('button', { name: new RegExp(text('Enter distinct answers', 'اكتب إجابات مختلفة')) }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true');
    assert.equal(await missingOption.evaluate((element) => element === document.activeElement), true);
    await panel.getByRole('button', { name: text('Remove option 3', 'إزالة الاختيار 3'), exact: true }).click();
    const bankRequest = new RegExp(`/admin/courses/${courseId}/question-bank\\?`);
    const bankUnavailable = (route) => route.fulfill({ status: 503, json: { message: 'Bank temporarily unavailable' } });
    await page.route(bankRequest, bankUnavailable);
    await panel.getByRole('button', { name: text('Question bank', 'بنك الأسئلة'), exact: true }).click();
    await panel.getByRole('alert').filter({ hasText: 'Bank temporarily unavailable' }).waitFor();
    await page.unroute(bankRequest, bankUnavailable);
    await panel.getByRole('button', { name: text('Retry', 'إعادة المحاولة'), exact: true }).click();
    const bankRow = panel.getByRole('listitem').filter({ hasText: 'Question from the bank' });
    await bankRow.getByText(text('Original author', 'صاحب السؤال'), { exact: true }).waitFor();
    await bankRow.getByText(/Excel/).waitFor();
    const mineRequest = page.waitForRequest((request) => new URL(request.url()).searchParams.get('mine') === '1');
    await panel.getByRole('checkbox', { name: text('My questions', 'أسئلتي'), exact: true }).click();
    await mineRequest;
    await bankRow.getByRole('button', { name: text('Edit bank question', 'تعديل سؤال البنك'), exact: true }).click();
    await page.getByRole('dialog', { name: text('Edit bank question', 'تعديل سؤال البنك'), exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await bankRow.getByRole('button', { name: text('Archive question', 'أرشفة السؤال'), exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: text('Archive', 'أرشفة'), exact: true }).click();
    await bankRow.waitFor({ state: 'hidden' });
    await panel.getByRole('button', { name: text('Archived questions', 'الأسئلة المؤرشفة'), exact: true }).click();
    await bankRow.waitFor();
    assert.equal(await bankRow.getByRole('checkbox').count(), 0);
    await bankRow.getByRole('button', { name: text('Restore question', 'استرداد السؤال'), exact: true }).click();
    await bankRow.waitFor({ state: 'hidden' });
    await panel.getByRole('button', { name: text('Active questions', 'الأسئلة النشطة'), exact: true }).click();
    await bankRow.waitFor();
    await panel.getByRole('button', { name: text('Settings', 'الإعدادات'), exact: true }).click();
    const resume = panel.getByRole('switch', { name: text('Allow students to resume', 'السماح للطلاب بالاستئناف') });
    await resume.click();
    assert.equal(await resume.getAttribute('aria-checked'), 'false');
    await panel.getByText(text('Strict mode', 'الوضع المشدد'), { exact: true }).waitFor();
    await panel.getByRole('button', { name: text('Save draft', 'حفظ المسودة'), exact: true }).click();
    await panel.getByText(text('Draft saved', 'تم حفظ المسودة'), { exact: true }).waitFor();
    assert.equal(mutations.at(-1).questions[0].text, 'Imported question');
    assert.equal(mutations.at(-1).allowResume, false);
    assert.equal(mutations.at(-1).questions[0].optionImages[0].optionIndex, 1);
    assert.ok(mutations.at(-1).questions[0].optionImages[0].imageId.endsWith('4'));
    assert.equal(new URL(page.url()).pathname, `/${locale}/admin/quizzes`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.evaluate(() => localStorage.removeItem('quiz-builder-v2:fixture-admin:new'));
  }
  for (const locale of ['en', 'ar']) {
    reset();
    const arabic = locale === 'ar';
    const text = (en, ar) => arabic ? ar : en;
    const step = (en, ar) => page.getByRole('button', { name: text(en, ar), exact: true });
    const summary = page.getByRole('complementary', { name: text('Quiz summary', 'ملخص الاختبار'), exact: true });
    const summaryToggle = step('Quiz summary', 'ملخص الاختبار');
    await page.setViewportSize(arabic ? { width: 390, height: 844 } : { width: 1280, height: 900 });
    await page.goto(`${address}/${locale}/admin/quizzes?create=true&courseId=${courseId}`);
    await page.waitForURL('**/quizzes/new?courseId=*');
    await step('Settings', 'الإعدادات').click();
    const marks = page.getByRole('button', { name: locale === 'ar' ? 'إعلان الدرجات' : 'Marks release', exact: true });
    await marks.waitFor();
    assert.match(await marks.innerText(), new RegExp(locale === 'ar' ? 'إتاحة تلقائية بعد إغلاق الاختبار' : 'Release automatically after closing'));
    const quizMessages = JSON.parse(await fs.readFile(path.join(web, `src/messages/${locale}.json`), 'utf8'));
    const reviewCheckbox = page.getByRole('checkbox', { name: quizMessages.quizRelease.enableReview });
    assert.equal(await reviewCheckbox.isChecked(), false);
    const randomToggle = step('Random per student', 'عشوائي لكل طالب');
    assert.equal(await randomToggle.getAttribute('aria-pressed'), 'false');
    await randomToggle.click();
    const inputs = page.getByRole('group', { name: text('Question delivery', 'توزيع الأسئلة') }).getByRole('spinbutton');
    assert.equal(await inputs.count(), 0, 'empty pools have no editable mark rows');
    await step('Fixed', 'ثابت').click();
    await marks.click();
    await page.getByRole('menuitemradio', { name: locale === 'ar' ? 'إتاحة تلقائية بعد إغلاق الاختبار' : 'Release automatically after closing', exact: true }).click();
    await page.getByText(new RegExp(locale === 'ar' ? 'موعد الإتاحة التلقائية:' : 'Automatic release:'), { exact: false }).waitFor();
    await page.screenshot({ path: path.join(output, `create-${locale}.png`), fullPage: true });

    await step('Questions', 'الأسئلة').click();
    await step('Add MCQ', 'إضافة اختيار من متعدد').click();
    const question = page.getByLabel(text('Question text', 'نص السؤال'), { exact: true });
    const questionMarks = page.getByLabel(text('Question marks', 'درجة السؤال'), { exact: true });
    const marksLabelBox = await page.getByText(text('Question marks', 'درجة السؤال'), { exact: true }).boundingBox();
    const marksInputBox = await questionMarks.boundingBox();
    assert.ok(Math.abs(marksLabelBox.y + marksLabelBox.height / 2 - (marksInputBox.y + marksInputBox.height / 2)) < 2, 'mark label and input share a row');
    const option = page.getByLabel(text('Option 1', 'الاختيار 1'), { exact: true });
    const firstAnswer = page.getByRole('radio', { name: text('Correct option 1', 'الاختيار الصحيح 1'), exact: true });
    const secondAnswer = page.getByRole('radio', { name: text('Correct option 2', 'الاختيار الصحيح 2'), exact: true });
    const draftKey = 'quiz-builder-v2:fixture-admin:new';
    await question.fill('Question in progress');
    for (const invalid of ['0', '-0.25', '0.3', '5.25']) {
      await questionMarks.fill(invalid);
      assert.equal(await questionMarks.getAttribute('aria-invalid'), 'true');
    }
    await questionMarks.fill('1.25');
    assert.equal(await questionMarks.getAttribute('aria-invalid'), 'false');
    await firstAnswer.click();
    assert.equal(await firstAnswer.isChecked(), true);
    await firstAnswer.press('ArrowDown');
    assert.equal(await firstAnswer.isChecked(), false);
    assert.equal(await secondAnswer.isChecked(), true);
    assert.equal(await secondAnswer.evaluate((radio) => getComputedStyle(radio).opacity), '0');
    await secondAnswer.locator('xpath=following-sibling::span').locator('svg').waitFor();
    await step('Add true or false', 'إضافة صح أو خطأ').click();
    assert.equal(await question.inputValue(), '', 'the newly added true-or-false question opens for editing');
    await questionMarks.fill('5');
    await firstAnswer.click();
    assert.equal(await firstAnswer.isChecked(), true);
    await summaryToggle.click();
    const summaryValues = await summary.locator('dd').allTextContents();
    assert.deepEqual(summaryValues, ['QR101', '1', '1', '2', '6.25', text('Fixed', 'ثابت')]);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    for (const footerButton of [step('Save draft', 'حفظ المسودة'), step('Next step', 'الخطوة التالية')]) {
      assert.equal(await footerButton.evaluate((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }), true, 'footer actions stay reachable below an expanded summary');
    }
    await summaryToggle.click();
    await step('Settings', 'الإعدادات').click();
    await randomToggle.click();
    assert.equal(await inputs.count(), 2, 'only represented marks are counted');
    const oldQuota = page.locator('[id="builder-quota-mcq-1.25"]');
    await oldQuota.fill('1');
    await page.locator('[id="builder-quota-true_false-5"]').fill('1');
    await summaryToggle.click();
    await summary.getByText('6.25', { exact: true }).waitFor();
    await page.screenshot({path:path.join(output, `randomization-${locale}.png`), fullPage:true});
    await summaryToggle.click();
    await step('Questions', 'الأسئلة').click();
    await page.getByRole('button', { name: /Question in progress/ }).click();
    await questionMarks.fill('1.5');
    await step('Settings', 'الإعدادات').click();
    assert.equal(await oldQuota.getAttribute('aria-invalid'), 'true');
    await page.getByText(text('The requested count exceeds availability.', 'العدد المطلوب أكبر من المتاح.'), { exact: true }).waitFor();
    await page.locator('[id="builder-quota-mcq-1.5"]').fill('1');
    await oldQuota.fill('0');
    await oldQuota.waitFor({ state: 'hidden' });
    await step('Fixed', 'ثابت').click();
    await step('Questions', 'الأسئلة').click();

    const courseRequest = /\/admin\/courses(?:\?|$)/;
    const failRefresh = (route) => route.fulfill({ status: 503, json: { message: 'Course refresh failed' } });
    await page.route(courseRequest, failRefresh);
    await page.evaluate(() => window.quizQueryClient.refetchQueries({ queryKey: ['quiz-course-options'] }));
    await page.unroute(courseRequest, failRefresh);
    assert.equal(await question.inputValue(), 'Question in progress', 'a failed background refresh leaves the draft open');

    const coursesRefetched = page.waitForResponse((response) => new URL(response.url()).pathname === '/admin/courses');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await coursesRefetched;
    await page.waitForFunction(() => window.quizQueryClient.isFetching() === 0);
    assert.equal(await question.inputValue(), 'Question in progress', 'returning to the tab keeps question text in the builder');

    await option.fill('Unfinished answer');
    await page.reload();
    await step('Recover draft', 'استرجاع المسودة').click();
    await step('Questions', 'الأسئلة').click();
    assert.equal(await question.inputValue(), 'Question in progress');
    assert.equal(await option.inputValue(), 'Unfinished answer', 'closing immediately keeps the latest input');

    await step('Save draft', 'حفظ المسودة').click();
    await page.waitForURL('**/quizzes/*/edit');
    assert.equal(mutations.at(-1).isPublished, false);
    assert.equal(mutations.at(-1).questions[0].options[0], 'Unfinished answer');
    assert.equal(mutations.at(-1).questions[0].correctOptionIndex, 1);
    assert.equal(mutations.at(-1).questions[1].correctOptionIndex, 0);
    assert.equal(mutations.at(-1).questions[0].points, 1.5);
    assert.equal(mutations.at(-1).questions[1].points, 5);
    assert.equal(mutations.at(-1).presentationVersion, 2);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), draftKey), null);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const oldDraftKey = 'portal_quiz_creator_draft_fixture-admin';
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ questions: [] })), oldDraftKey);
    await page.goto(`${address}/${locale}/admin/quizzes/new?courseId=${courseId}`);
    const discard = step('Discard local copy', 'تجاهل النسخة المحلية');
    await discard.locator('svg').waitFor();
    assert.match(await discard.getAttribute('class'), /bg-destructive/);
    await discard.click();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), oldDraftKey), null);
    await page.reload();
    await step('Questions', 'الأسئلة').waitFor();
    assert.equal(await discard.isVisible(), false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  staffOnly = true;
  for (const staffType of ['doctor', 'teaching_assistant', 'assistant_lecturer']) {
    reset();
    await page.goto(`${address}/en/admin/quizzes/new?as=staff&staffType=${staffType}`);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Marks release', exact: true }).waitFor();
    assert.match(await page.getByRole('button', { name: 'Marks release', exact: true }).innerText(), /Release automatically after closing/);
    assert.match(await page.getByRole('button', { name: 'Answer review', exact: true }).innerText(), /Manual control/);
    await page.getByRole('button', { name: 'Basics', exact: true }).click();
    await page.getByRole('button', { name: 'Choose a course', exact: true }).click();
    await page.getByRole('option', { name: /QR101/ }).waitFor();
  }
  for (const locale of ['en', 'ar']) {
    const text = (en, ar) => locale === 'ar' ? ar : en;
    await page.setViewportSize({ width: locale === 'ar' ? 390 : 1280, height: 900 });
    denyAssignedCourses = true;
    await page.goto(`${address}/${locale}/admin/quizzes/new?as=staff&staffType=doctor`);
    await page.getByRole('alert').filter({ hasText: 'Course request failed' }).waitFor();
    denyAssignedCourses = false;
    const retry = page.getByRole('button', { name: text('Retry', 'إعادة المحاولة'), exact: true });
    const retryBox = await retry.boundingBox();
    const rootBox = await page.locator('#root').boundingBox();
    assert.ok(Math.abs(retryBox.x + retryBox.width / 2 - (rootBox.x + rootBox.width / 2)) < 2, 'retry is centered within the builder layout');
    const retryResponse = Promise.withResolvers();
    const assignedCourses = '**/staff/me/assigned-courses**';
    const waitToRespond = async (route) => { await retryResponse.promise; await route.continue(); };
    await page.route(assignedCourses, waitToRespond);
    try {
      await retry.click();
      const retrying = page.getByRole('button', { name: text('Retrying…', 'جاري إعادة المحاولة…'), exact: true });
      await retrying.waitFor();
      assert.equal(await retrying.isDisabled(), true);
    } finally {
      retryResponse.resolve();
    }
    await page.locator('#builder-course').click();
    await page.getByRole('option', { name: /QR101/ }).waitFor();
    await page.unroute(assignedCourses, waitToRespond);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  staffOnly = false;
  // Edit a closed quiz without altering its original timestamp; both settings round-trip.
  reset(-60000);settings.resultsReleaseMode = 'manual';settings.reviewReleaseMode = 'manual';
  const oldDeadline = settings.endsAt;
  await page.goto(`${address}/en/admin/quizzes`);
  await openQuizEditor(page);
  const legacyFirst = page.getByRole('radio', { name: 'Correct option 1', exact: true });
  await page.getByRole('radio', { name: 'Correct option 2', exact: true }).click();
  assert.equal(await legacyFirst.isChecked(), false);
  await legacyFirst.click();
  await legacyFirst.locator('xpath=following-sibling::span').locator('svg').waitFor();
  for (const name of ['Marks release', 'Answer review']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Release automatically after closing', exact: true }).click();
  }
  await page.getByText(`Automatic release: ${new Date(oldDeadline).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' })} (Cairo time)`, { exact: true }).waitFor();
  await page.getByRole('button', { name: /Save Changes|Update Quiz|Save Quiz|حفظ/ }).click();
  await page.waitForFunction(() => !document.getElementById('quiz-results-release'));
  assert.equal(mutations.at(-1).endsAt, oldDeadline);
  assert.equal(mutations.at(-1).resultsReleaseMode, 'after_close');assert.equal(mutations.at(-1).reviewReleaseMode, 'after_close');
  // Updating the same Cairo wall time in foreign browser zones saves the same UTC instant.
  for (const timezoneId of ['UTC', 'America/New_York']) {
    const foreign = await browser.newPage({ timezoneId });
    reset(); settings.endsAt = '2027-07-15T09:00:00.000Z';
    await foreign.goto(`${address}/en/admin/quizzes`);
    await openQuizEditor(foreign);
    await foreign.getByRole('button', { name: /15\/07\/2027 12:00 PM/ }).click();
    await foreign.getByRole('button', { name: 'HH', exact: true }).click();
    await foreign.getByRole('option', { name: '01', exact: true }).click();
    await foreign.getByRole('button', { name: 'Done', exact: true }).click();
    await foreign.getByRole('button', { name: 'Save Quiz', exact: true }).click();
    await foreign.waitForFunction(() => !document.getElementById('quiz-results-release'));
    assert.equal(mutations.at(-1).endsAt, '2027-07-15T10:00:00.000Z', timezoneId);
    await foreign.close();
  }
  // Sheet re-uploads replace the editor atomically; errors keep all existing QA.
  for (const locale of ['en', 'ar']) {
    reset(); settings.resultsReleaseMode = 'manual'; settings.reviewReleaseMode = 'manual';
    await page.goto(`${address}/${locale}/admin/quizzes`);
    await openQuizEditor(page, locale);
    const uploaded = [{ ...base.questions[0], id: 'import-q1', correctOptionIndex: 1 }, { ...base.questions[0], id: 'import-q2', text: 'Second imported question' }];
    importResult = { questions: uploaded, errors: [], validCount: 2, totalRows: 2 };
    const file = { name: 'questions.csv', mimeType: 'text/csv', buffer: Buffer.from('fixture') };
    for (let upload = 0; upload < 2; upload++) {
      await page.locator('input[type=file]').setInputFiles(file);
      await page.getByRole('heading', { name: locale === 'ar' ? 'أسئلة الاختبار (2)' : 'Questions (2)', exact: true }).waitFor();
      await page.getByRole('button', { name: locale === 'ar' ? 'رفع ملف الأسئلة' : 'Upload Questions File', exact: true }).waitFor();
    }
    importResult = { questions: [{ ...base.questions[0], text: 'Partial must not replace' }], errors: ['Invalid answer in row 3'], validCount: 1, totalRows: 2 };
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByText('Invalid answer in row 3', { exact: true }).waitFor();
    await page.getByRole('heading', { name: locale === 'ar' ? 'أسئلة الاختبار (2)' : 'Questions (2)', exact: true }).waitFor();
    await page.getByRole('button', { name: locale === 'ar' ? 'حفظ الاختبار' : 'Save Quiz', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('quiz-results-release'));
    assert.equal(mutations.at(-1).questions.length, 2);
    assert.equal(mutations.at(-1).questions[0].id, 'q1');
    assert.equal(mutations.at(-1).questions[0].correctOptionIndex, 1);
    assert.equal(mutations.at(-1).questions[1].text, 'Second imported question');
  }
  for (const [locale, localizedNames, expected] of [
    ['ar', { creatorNameAr: 'د. سامي', creatorNameEn: 'Dr. Sami' }, 'د. سامي'],
    ['en', { creatorNameAr: 'د. سامي', creatorNameEn: 'Dr. Sami' }, 'Dr. Sami'],
    ['en', {}, 'سامي'],
  ]) {
    reset();
    Object.assign(settings, { creatorName: 'سامي', ...localizedNames });
    await page.goto(`${address}/${locale}/admin/quizzes`);
    const ar = locale === 'ar';
    const row = page.getByRole('row').filter({ hasText: settings.title });
    await row.getByRole('button', { name: ar ? 'إجراءات الاختبار' : 'Quiz actions', exact: true }).click();
    await page.getByRole('menuitem', { name: ar ? 'معاينة الاختبار' : 'Preview Quiz', exact: true }).click();
    const preview = page.getByRole('dialog');
    await preview.getByText(expected, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
  }

  // One deadline refresh unlocks the real student page without a reload.
  reset(4000);
  await page.goto(`${address}/en/dashboard/quizzes`);
  await page.getByText('Release fixture', { exact: true }).first().waitFor();
  await page.getByTestId('quiz-release-schedule').waitFor();
  await page.getByRole('button', { name: 'See Quiz Result', exact: true }).waitFor({ timeout: 12000 });
  assert.equal(studentCalls, 2, 'initial list plus one deadline refresh');
  await page.getByRole('button', { name: 'See Quiz Result', exact: true }).click();
  await page.getByRole('dialog').getByText('100%', { exact: true }).waitFor();
  settings.resultsReleaseMode = 'manual';settings.publishResults = false;
  await page.evaluate(() => window.quizQueryClient.invalidateQueries({ queryKey: ['student-online-quizzes'] }));
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('[role="dialog"]')).some((el) => el.textContent.includes('100%')));
  const hiddenCalls = studentCalls;
  settings.resultsReleaseMode = 'after_close';settings.reviewReleaseMode = 'manual';settings.allowReview = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="dialog"]')).some((el) => el.textContent.includes('100%')));
  assert.ok(studentCalls > hiddenCalls, 'returning to the page refreshes marks');
  const reconnectCalls = studentCalls;
  await page.context().setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);
  await page.waitForFunction(() => window.quizQueryClient.isFetching() === 0);
  settings.resultsReleaseMode = 'manual';settings.publishResults = false;
  await page.context().setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('[role="dialog"]')).some((el) => el.textContent.includes('100%')));
  assert.ok(studentCalls > reconnectCalls, 'reconnecting refreshes release policy');
  await page.screenshot({ path: path.join(output, 'student-result-updated.png'), fullPage: true });
  for (const locale of ['ar', 'en']) {
    const text = (en, ar) => locale === 'ar' ? ar : en;
    reset();
    settings.presentationVersion = 2;
    settings.randomizeQuestions = true;
    settings.questions = reviewQuestions.toReversed();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${address}/${locale}/admin/quizzes`);
    const row = page.getByRole('row').filter({ hasText: base.title });
    await row.getByRole('button', { name: text('Quiz actions', 'إجراءات الاختبار'), exact: true }).click();
    await page.getByRole('menuitem', { name: text('View Analytics & Submissions', 'عرض التحليل وتسليمات الطلاب') }).click();
    const chart = page.getByRole('region', { name: text('Performance by section', 'الأداء حسب القسم') });
    await chart.locator('.recharts-bar-rectangle').first().waitFor();
    const cards = page.getByText(text('Total Students', 'إجمالي المشاركين'), { exact: true });
    assert.ok((await chart.boundingBox()).y > (await cards.boundingBox()).y, 'the chart comes after the colored KPI cards');
    assert.equal(await page.getByText(text('Median score', 'وسيط الدرجات'), { exact: true }).count(), 0);
    await chart.screenshot({ path: path.join(output, `section-analytics-${locale}.png`) });
    await page.getByRole('button', { name: new RegExp(text('Student Submissions', 'قائمة تسليمات الطلاب')) }).click();
    await page.getByRole('button', { name: text('View Answers', 'عرض الإجابات'), exact: true }).click();
    const review = page.getByRole('dialog', { name: new RegExp(text('Student Submission Details', 'تفاصيل إجابات الطالب')) });
    const mcq = review.getByRole('region', { name: text('Question 1 — Choose the Correct Answer', 'السؤال الأول — اختر الإجابة الصحيحة') });
    const tf = review.getByRole('region', { name: text('Question 2 — True or False', 'السؤال الثاني — صح أم خطأ') });
    await mcq.getByText('1.1', { exact: true }).waitFor();
    await mcq.getByText(text('Student Answer (Correct)', 'إجابة الطالب (صحيحة)'), { exact: true }).waitFor();
    await tf.getByText('2.1', { exact: true }).waitFor();
    await tf.getByText(text('Unanswered', 'لم يُجب'), { exact: true }).waitFor();
  }
  for (const locale of ['ar', 'en']) {
    const text = (en, ar) => locale === 'ar' ? ar : en;
    const mobile = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
    mobile.on('pageerror', (error) => errors.push(error.message));
    studentImageAttempt = true;
    studentImageExits = 0;
    studentReceipt = undefined;
    submitRequests.length = 0;
    saveDespiteSubmitFailure = locale === 'ar';
    submitFailuresRemaining = saveDespiteSubmitFailure ? 1 : 2;
    reset();
    settings.allowResume = locale === 'en';
    try {
      await mobile.goto(`${address}/${locale}/dashboard/quizzes`);
      await mobile.getByRole('button', { name: text('Start Quiz Now', 'ابدأ الاختبار الآن'), exact: true }).tap();
      await mobile.getByRole('button', { name: text('I Understand & Start Quiz', 'أوافق وأبدأ الاختبار الآن'), exact: true }).tap();
      const answer = mobile.getByRole('button', { name: '5', exact: true });
      await answer.tap();
      const optionImage = mobile.getByRole('button', { name: text('Preview image · Option 2 image', 'معاينة الصورة · صورة الاختيار 2'), exact: true });
      await optionImage.tap();
      const viewer = mobile.getByRole('dialog', { name: text('Preview image', 'معاينة الصورة') });
      const bigger = viewer.getByRole('button', { name: text('Zoom in', 'تكبير الصورة'), exact: true });
      await bigger.waitFor();
      assert.ok((await bigger.boundingBox()).height >= 44, 'zoom controls have a mobile touch target');
      for (let step = 0; step < 4; step++) await bigger.tap();
      await viewer.getByText('300%', { exact: true }).waitFor();
      assert.equal(await bigger.isDisabled(), true);
      assert.ok(await viewer.getByRole('region').evaluate((element) => element.scrollWidth > element.clientWidth), 'zoomed content can be panned');
      await viewer.getByRole('button', { name: text('Fit image', 'ملاءمة الصورة'), exact: true }).tap();
      await viewer.getByText('100%', { exact: true }).waitFor();
      await viewer.screenshot({ path: path.join(output, `student-image-preview-${locale}.png`) });
      if (locale === 'ar') await viewer.getByRole('button', { name: 'Close', exact: true }).tap();
      else await mobile.keyboard.press('Escape');
      await viewer.waitFor({ state: 'hidden' });
      assert.equal(await answer.getAttribute('aria-pressed'), 'true');
      assert.equal(studentImageExits, 0, 'image preview does not register as leaving a strict attempt');
      assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await mobile.getByRole('button', { name: text('Submit Quiz Now', 'تسليم الاختبار الآن'), exact: true }).tap();
      if (!saveDespiteSubmitFailure) {
        await mobile.getByRole('alert').getByText('Submission could not be confirmed. Your answers are still here. Please retry.').waitFor();
        assert.equal(await answer.getAttribute('aria-pressed'), 'true');
        await mobile.getByRole('button', { name: 'Retry submission', exact: true }).tap();
      }
      await mobile.getByRole('heading', { name: text('Quiz Submitted Successfully!', 'تم تسليم الاختبار بنجاح!') }).waitFor();
      assert.equal(submitRequests.length, saveDespiteSubmitFailure ? 1 : 3);
      assert.ok(submitRequests.every((payload) => JSON.stringify(payload) === JSON.stringify(submitRequests[0])));
      assert.deepEqual(submitRequests[0].answers, [{ questionId: 'q1', selectedOptionIndex: 1 }]);
    } finally {
      await mobile.close();
      studentImageAttempt = false;
    }
  }
  reset();
  settings.resultsReleaseMode = 'manual';
  settings.reviewReleaseMode = 'manual';
  studentImageAttempt = true;
  studentReceipt = undefined;
  handoff = { startedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 55_000).toISOString() };
  const phone = await browser.newPage({
    viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile Safari',
  });
  const laptop = await browser.newPage({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0.0.0' });
  try {
    await phone.goto(`${address}/en/dashboard/quizzes`);
    await phone.getByRole('button', { name: 'Start Quiz Now', exact: true }).tap();
    await phone.getByRole('button', { name: 'I Understand & Start Quiz', exact: true }).tap();
    await Promise.all([
      phone.waitForResponse((response) => response.url().endsWith('/save-draft')),
      phone.getByRole('button', { name: '5', exact: true }).tap(),
    ]);
    await laptop.clock.setFixedTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
    await laptop.goto(`${address}/en/dashboard/quizzes`);
    await laptop.getByRole('button', { name: 'Resume Quiz in Progress', exact: true }).click();
    await laptop.getByText('Last device used · Phone', { exact: true }).waitFor();
    await laptop.getByRole('button', { name: 'I Understand & Start Quiz', exact: true }).click();
    await laptop.getByRole('status').filter({ hasText: 'Attempt transferred from · Phone' }).waitFor();
    assert.equal(await laptop.getByRole('button', { name: '5', exact: true }).getAttribute('aria-pressed'), 'true');
    const timer = laptop.getByText(/^00:[0-5]\d$/);
    await timer.waitFor();
    assert.ok(Number((await timer.textContent()).split(':')[1]) <= 55, 'device clock and handoff do not reset the timer');
    await phone.getByRole('heading', { name: 'Quiz opened somewhere else' }).waitFor();
    await phone.getByRole('status').filter({ hasText: 'Current device · Desktop or laptop' }).waitFor();
    assert.equal(await phone.getByRole('button', { name: 'Submit Quiz Now' }).count(), 0);
    handoff.expiresAt = new Date(Date.now() + 700).toISOString();
    await laptop.evaluate(() => window.quizQueryClient.invalidateQueries({ queryKey: ['quiz-attempt-status'] }));
    await laptop.getByRole('heading', { name: 'Your attempt time has ended' }).waitFor();
    assert.equal(await laptop.getByRole('button', { name: '5', exact: true }).count(), 0);
    await laptop.getByRole('heading', { name: 'Quiz Submitted Successfully!' }).waitFor();
  } finally {
    await Promise.all([phone.close(), laptop.close()]);
    handoff = undefined;
  }
  reset();
  settings.allowResume = false;
  studentReceipt = undefined;
  studentImageExits = 0;
  strictExitFixture = true;
  const strictPage = await browser.newPage();
  strictPage.on('pageerror', (error) => errors.push(error.message));
  const setVisibility = (page, value) => page.evaluate((visibility) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  try {
    await strictPage.clock.install();
    await strictPage.goto(`${address}/en/dashboard/quizzes`);
    await strictPage.getByRole('button', { name: 'Start Quiz Now', exact: true }).click();
    await strictPage.getByRole('button', { name: 'I Understand & Start Quiz', exact: true }).click();
    await strictPage.getByRole('button', { name: '5', exact: true }).click();
    await setVisibility(strictPage, 'hidden');
    await strictPage.clock.runFor(5_000);
    await setVisibility(strictPage, 'visible');
    await strictPage.clock.runFor(1_500);
    assert.equal(studentImageExits, 0, 'returning before the grace period keeps the attempt open');
    await setVisibility(strictPage, 'hidden');
    await strictPage.clock.runFor(6_100);
    await strictPage.getByRole('heading', { name: 'Quiz Submitted Successfully!' }).waitFor();
    assert.equal(studentImageExits, 1, 'the first confirmed exit finalizes the strict attempt');
  } finally {
    strictExitFixture = false;
    await strictPage.close();
  }
  const offlinePage = await browser.newPage();
  offlinePage.on('pageerror', (error) => errors.push(error.message));
  try {
    const anchor = Date.now() + 1_000;
    await offlinePage.clock.install({ time: new Date(anchor - 1_000) });
    await offlinePage.clock.pauseAt(new Date(anchor));
    const offlineQuiz = (id, title, milliseconds) => ({
      ...base, _id: id, title, endsAt: new Date(anchor + milliseconds).toISOString(),
      resultsReleaseMode: 'manual', reviewReleaseMode: 'manual',
      questionsCount: 1, isSubmitted: false, isOpen: true, isEnded: false,
    });
    await offlinePage.route('**/students/me/quizzes', (route) => route.fulfill({ json: {
      success: true, timestamp: new Date(anchor).toISOString(),
      data: [
        offlineQuiz(fixtureId, 'First offline quiz', 3_000),
        offlineQuiz('100000000000000000000002', 'Second offline quiz', 7_000),
      ],
    } }));
    await Promise.all([
      offlinePage.waitForResponse((response) => response.url().endsWith('/students/me/quizzes')),
      offlinePage.goto(`${address}/en/dashboard/quizzes`),
    ]);
    await offlinePage.clock.runFor(100);
    const starts = offlinePage.getByRole('button', { name: 'Start Quiz Now', exact: true });
    await starts.nth(1).waitFor();
    await offlinePage.context().setOffline(true);
    assert.equal(await offlinePage.evaluate(() => navigator.onLine), false);
    await setVisibility(offlinePage, 'hidden');
    await offlinePage.clock.runFor(3_100);
    await offlinePage.getByText('First offline quiz', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await starts.count(), 1);
    await offlinePage.clock.runFor(4_100);
    await starts.first().waitFor({ state: 'hidden' });
    await offlinePage.getByText('No Online Quizzes Available', { exact: true }).waitFor();
  } finally {
    await offlinePage.close();
  }
  studentImageAttempt = false;
  reset(-10_000);
  settings = { ...settings, presentationVersion: 2, publishedAt: new Date().toISOString(), revision: 4, canEdit: true };
  await page.goto(`${address}/en/admin/quizzes?edit=${fixtureId}`);
  const inlineBuilder = page.getByRole('tabpanel', { name: 'Quiz Builder' });
  await inlineBuilder.getByRole('button', { name: 'Settings', exact: true }).click();
  await inlineBuilder.getByRole('button', { name: 'Marks release' }).click();
  await page.getByRole('menuitemradio', { name: 'Manual control', exact: true }).click();
  settings = { ...settings, revision: 5, reviewReleaseMode: 'manual' };
  const releaseWrites = [];
  const interceptRevision = async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const body = route.request().postDataJSON();
    releaseWrites.push(body);
    if (body.revision === 4) return route.fulfill({ status: 409, json: { code: 'QUIZ_REVISION_CONFLICT', message: 'Revision changed' } });
    return route.continue();
  };
  const quizDetails = `**/admin/quizzes/${fixtureId}`;
  await page.route(quizDetails, interceptRevision);
  await inlineBuilder.getByRole('button', { name: 'Save release settings' }).click();
  await inlineBuilder.getByRole('button', { name: 'Answer review' }).filter({ hasText: 'Manual control' }).waitFor();
  assert.deepEqual(releaseWrites, [
    { resultsReleaseMode: 'manual', revision: 4 },
    { resultsReleaseMode: 'manual', revision: 5 },
  ]);
  assert.equal(settings.reviewReleaseMode, 'manual');
  await page.unroute(quizDetails, interceptRevision);
  await inlineBuilder.getByRole('button', { name: 'Back to quiz list' }).click();
  await page.getByRole('tab', { name: 'Quiz List', selected: true }).waitFor();

  const importPath = `**/admin/courses/${courseId}/question-bank/import/`;
  const questions = ['new', 'reused', 'failed'].map((id) => ({ ...base.questions[0], id, text: `${id} question` }));
  const previewBank = (route) => route.fulfill({ json: {
    totalRows: 3, validCount: 3, duplicates: 1, errors: [], questions,
    rows: questions.map((question, index) => ({ question, rowNum: index + 2, duplicate: index === 1, inBank: index === 1 })),
  } });
  const importedBatches = [];
  const commitBank = (route) => {
    const ids = route.request().postDataJSON().questions.map(({ id }) => id);
    importedBatches.push(ids);
    return route.fulfill({ json: { results: ids.map((id) => id === 'failed' && importedBatches.length === 1
      ? { id, error: 'Temporary save failure' }
      : { id, bankQuestionId: bankFixtureId, duplicate: id === 'reused' }) } });
  };
  await page.route(`${importPath}preview`, previewBank);
  await page.route(`${importPath}commit`, commitBank);
  await page.goto(`${address}/en/admin/quizzes?courseId=${courseId}`);
  await page.getByRole('button', { name: 'Create Quiz', exact: true }).click();
  await inlineBuilder.getByRole('button', { name: 'Questions', exact: true }).click();
  await inlineBuilder.getByRole('button', { name: 'Excel / CSV', exact: true }).click();
  await inlineBuilder.getByLabel('Question spreadsheet').setInputFiles({ name: 'questions.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('fixture') });
  await inlineBuilder.getByText('Already in the bank', { exact: true }).waitFor();
  await inlineBuilder.getByRole('button', { name: 'Save to bank', exact: true }).click();
  const bankResults = inlineBuilder.getByRole('region', { name: 'Bank save results' });
  await bankResults.getByText('Temporary save failure', { exact: true }).waitFor();
  assert.match(await bankResults.getByRole('status').innerText(), /New\s+1\s+Reused\s+1\s+Failed\s+1/);
  await bankResults.getByRole('button', { name: 'Retry failed rows', exact: true }).click();
  await bankResults.getByText('Temporary save failure', { exact: true }).waitFor({ state: 'hidden' });
  assert.deepEqual(importedBatches, [['new', 'reused', 'failed'], ['failed']]);
  console.log('Quiz release browser acceptance passed: Arabic/English controls, automatic marks/manual review defaults, staff assignment selectors/error recovery, closing validation, closed-quiz editing, Cairo inputs in foreign timezones, atomic sheet replacement, deadline refresh and open result updates.');
  }
  assert.deepEqual(errors, []);
} catch (error) {
  if(page){await fs.writeFile(path.join(output,'staff-prefix-failure.html'),await page.content());await page.screenshot({path:path.join(output,'staff-prefix-failure.png'),fullPage:true});}
  throw error;
} finally {
  await browser?.close();await new Promise((resolve) => server.close(resolve));
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { enrollmentResultStatus, matchesEnrollmentCourse, mergeEnrollmentResults, localizeEnrollmentError } from '../src/features/courses/enrollment-utils.ts';

const batch = { courseId: 'course', courseCode: '326', courseName: 'Governmental Accounting', totalRows: 150, enrolledCount: 0, alreadyEnrolledCount: 0, skippedBlockedCount: 0, errorCount: 150, errors: ['السطر 2: Invalid'], issues: [{ row: 2, code: 'VALIDATION_ERROR', message: 'Invalid' }] };
test('aggregates all failed rows rather than counting the error sample', () => {
  const result = mergeEnrollmentResults(batch, { ...batch, totalRows: 50, errorCount: 50 }, 150);
  assert.equal(result.totalRows, 200);
  assert.equal(result.errorCount, 200);
  assert.equal(result.errors.length, 2);
  assert.equal(result.issues[1].row, 152);
  assert.match(result.errors[1], /152/);
  assert.equal(enrollmentResultStatus(result), 'failed');
  assert.equal(enrollmentResultStatus({ ...result, enrolledCount: 1 }), 'partial');
  assert.equal(enrollmentResultStatus({ ...result, errorCount: 0 }), 'unchanged');
});
test('aggregates status-only updates and preserves sheet row numbers', () => {
  const first = { ...batch, errorCount: 0, errors: [], issues: [], statusUpdatedCount: 2 };
  const second = {
    ...batch,
    totalRows: 2,
    errorCount: 1,
    statusUpdatedCount: 1,
    errors: ['السطر 3: حالة غير صالحة / Row 3: Invalid block status'],
    issues: [{ row: 3, code: 'VALIDATION_ERROR', message: 'Invalid block status' }],
  };
  const rows = [...Array.from({ length: 150 }, (_, index) => index + 2), 154, 159];
  const combined = mergeEnrollmentResults(first, second, 150, rows);
  assert.equal(enrollmentResultStatus(first), 'success');
  assert.equal(enrollmentResultStatus(combined), 'partial');
  assert.equal(combined.statusUpdatedCount, 3);
  assert.equal(combined.issues[0].row, 159);
  assert.match(combined.errors[0], /^السطر 159:.*Row 159:/);
});
test('matches level, department and term within the same placement', () => {
  const course = { code: '326', level: '3' };
  for (const [department, semester, expected] of [['ACCOUNTING', 'first', true], ['ACCOUNTING', 'second', false], ['BIS', 'first', false], ['BIS', 'second', true]]) {
    assert.equal(matchesEnrollmentCourse(course, { department, semester, level: '3' }), expected);
  }
  assert.equal(matchesEnrollmentCourse(course, { department: 'all', semester: 'first', level: '4' }), false);
  assert.equal(matchesEnrollmentCourse({ code: '317', level: '3' }, { department: 'ACCOUNTING', semester: 'first', level: '3' }), true);
});
test('presents one localized error instead of a bilingual duplicate', () => {
  const message = 'السطر 2: Registration limit exceeded / تجاوز حد التسجيل';
  assert.equal(localizeEnrollmentError(message, 'ar'), 'تجاوز حد التسجيل');
  assert.match(localizeEnrollmentError(message, 'en'), /Registration limit exceeded/);
});

test('keeps legacy offerings and prefers explicit programme placement over a general fallback', () => {
  const legacy = { code:'LEGACY', department:'GENERAL', level:'1', semester:'first', offeredTerms:['first','summer'] };
  assert.equal(matchesEnrollmentCourse(legacy,{ department:'BIS',semester:'summer',level:'1' }),true);
  assert.equal(matchesEnrollmentCourse({ code:'326',level:'3',offeredTerms:['summer'] },{ department:'BIS',semester:'summer',level:'3' }),false);
  const explicit = { code:'CUSTOM', curricula:[{ department:'GENERAL',academicLevel:'3',semester:'first',type:'required' },{ department:'BIS',academicLevel:'3',semester:'second',type:'required' }] };
  assert.equal(matchesEnrollmentCourse(explicit,{ department:'BIS',semester:'first',level:'3' }),false);
  assert.equal(matchesEnrollmentCourse(explicit,{ department:'BIS',semester:'second',level:'3' }),true);
  assert.equal(matchesEnrollmentCourse(explicit,{ department:'ACCOUNTING',semester:'first',level:'3' }),true);
});

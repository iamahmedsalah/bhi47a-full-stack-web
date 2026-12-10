# Quiz Builder V2

The existing Quizzes module owns authoring, attempts, scoring, release and review. V2 quizzes carry `presentationVersion: 2`. Records without the field use the original delivery, grading and presentation rules.

## Implementation stages

| Stage | Implementation | Verification |
| --- | --- | --- |
| Bank | Course-scoped CRUD, archive, text search, type and creator filters, pagination, content identity | API type checks, policy and service tests |
| Import | Shared spreadsheet parser, row-level preview, explicit append or replace, retryable bank commit | Spreadsheet and browser fixtures |
| Scoring and allocation | Quarter-mark integer scoring and secure sampling by type and points | Tests for exact threshold, fixed order, bucket counts, snapshot stability and legacy grading |
| Drafts and publication | Atomic bank and quiz writes, idempotent creation, revision checks, local recovery, publication validation | API and browser fixtures |
| Images | Server-authorized Cloudinary upload, protected delivery, retained snapshots, bounded cleanup of unattached uploads | Image-header validation tests. Live upload and signature verification need a staging Cloudinary account. |
| Builder | Course, questions, settings and student preview on dedicated routes | Arabic and English browser fixtures |
| Student | Section layout and fractional marks within the existing attempt and review components | Quiz service and release tests, plus a full V2 lifecycle test on an isolated MongoDB replica set |
| Analytics | Section and question measures and numeric Excel reports | Fractional workbook and assignment-denominator tests |
| Rollout | Additive schemas, explicit staging gate and rollback limits | See the rollout steps below |

## Storage and authority

- `question_bank_questions` has a unique `{ courseId, contentHash }` index and compound indexes for course, archive state, type, creator and creation order. The signature includes normalized wording, options, correct answer identity and image identity. Marks stay on each quiz snapshot so teachers can reuse a question at a different value.
- `quizzes` stores the delivery quotas, version, draft revision and first publication time alongside embedded questions. The partial unique `{ creatorId, draftKey }` index makes retries of initial draft creation idempotent. Quiz and bank writes use one MongoDB transaction.
- `quiz_attempts.assignedQuestions` stores fixed and randomized V2 deliveries. The existing unique quiz/student index still governs races between simultaneous starts. Bank edits and archives leave the quiz snapshot, active assignment and submission intact.
- `quiz_question_images` stores Cloudinary metadata. It indexes retention and creation time for bounded cleanup. Any image linked to a bank question or assessment is retained for history. The worker removes unattached uploads after seven days.

V2 permits 0.25–5 marks in quarter-mark increments. The grade is earned quarter units divided by four. Passing compares twice the earned units with the available units. Section totals use the questions actually delivered. Fixed delivery preserves order within each section. Random delivery samples without replacement in each type-and-marks bucket and independently shuffles both sections. Every published paper contains both sections and has at most 50 delivered questions. Exact minimum coverage is enforced per bucket. The editor flags limited variation.

## API and screens

| Route | Use |
| --- | --- |
| `GET/POST /api/admin/courses/:courseId/question-bank` | Read a course bank or insert/reuse a question |
| `PATCH/DELETE /api/admin/courses/:courseId/question-bank/:id` | Edit or archive with owner or course supervisor scope |
| `PATCH /api/admin/courses/:courseId/question-bank/:id/restore` | Restore the original question with the same scope as archiving |
| `POST /api/admin/courses/:courseId/question-bank/import/preview` | Parse an uploaded workbook or CSV and return valid rows, duplicates and errors |
| `POST /api/admin/courses/:courseId/question-bank/import/commit` | Save valid questions and return a result for each row |
| `POST /api/admin/courses/:courseId/question-bank/images` | Verify and upload an MCQ image |
| `GET /api/admin/courses/:courseId/question-bank/images/:id` | Read course-scoped image bytes |
| `GET /api/students/me/quizzes/:id/:stage/images/:questionId` | Read bytes for a question in the current student's assignment, with separate take and review checks |
| `POST /api/admin/quizzes` and `PATCH /api/admin/quizzes/:id` | Save a V2 draft and explicitly publish its current revision through the existing quiz API |
| `GET /api/admin/quizzes/:id/analytics` | Read result-authorized section and question aggregates |
| `GET /api/admin/quizzes/:id/export-analysis` | Download the existing report with additional V2 analysis sheets |

The list page opens the builder at `/[locale]/admin/quizzes/new` or `/[locale]/admin/quizzes/:id/edit`. The legacy creation URL redirects to the new page. Existing quizzes can still use the original editor. The builder supports keyboard reordering inside each section. The student uses the existing dashboard route, countdown, draft saving, exit events, resume, submission, recovery and release logic.

## Staging and rollout

1. Back up the quiz, attempt and submission collections. Run staging on a MongoDB replica set with transactions and an isolated database.
2. Confirm the declared unique and query indexes exist before enabling teacher access. If `MONGODB_AUTO_INDEX=false`, provision them through the environment's normal index-management workflow before rollout. The schema is additive and historical rows need no backfill.
3. Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` on the API and worker. Quiz images have a fixed 5 MiB limit and accept JPG, PNG, WebP, GIF, BMP and AVIF. Verify an authenticated WebP derivative and an original fallback in Cloudinary, and verify that an anonymous request cannot fetch either via the portal. Cloudinary signatures are used only inside the server-side delivery proxy.
4. In staging, exercise course isolation, mixed import, concurrent starts, hard refresh, strict-mode exit, timeout, release, review and report export. Retain the browser screenshots and E2E results before promoting the release.
5. Coordinate API, web and worker rollout so the same scoring contract applies throughout. For rollback before V2 publication, keep the additive collections and indexes. Once a V2 quiz is published, keep the V2-capable API and worker for its full attempt and review lifecycle. Use a forward fix or roll back the UI alone while that lifecycle is active. Older workers lack the V2 grading rules.

Legacy binary BIFF `.xls` workbooks require conversion to `.xlsx` or `.csv` because the shared ExcelJS parser reads OOXML workbooks. Participation uses the quiz's term and current course-registration data when available. Question accuracy uses assigned students as the denominator, with unanswered questions reported separately.

## Local verification

- The full API unit run passed 1,393 tests across 135 suites, including 77 focused quiz tests. The web release, Cairo time and import unit tests passed nine tests.
- Workspace lint and TypeScript checks passed, including the separate API E2E fixture typecheck.
- The workspace production build passed. The web route manifests contain the root page and both Quiz Builder routes. The API Vercel runtime configuration check passed.
- The API and standalone web Docker images built successfully. An isolated deployment smoke check passed for API health, the Arabic login page, private materials storage, and preservation of a pre-existing user and grade across an API restart.
- The full quiz-release Playwright suite passed after rebuilding its browser bundle. It exercises Arabic and English builder controls, draft recovery and save, course selection, legacy editing and import, student result refresh, and the staff profile regression.
- The quiz finalization suite passed all five tests on an isolated MongoDB replica set. It covers the V2 draft and publication lifecycle, bank snapshot integrity, concurrent attempt starts, fractional scoring, result release, and the existing finalization paths. The API's 13 general E2E suites passed 53 tests in separate runs after the combined Windows process exited before Jest reported results. Live Cloudinary upload and access verification remains a staging gate.

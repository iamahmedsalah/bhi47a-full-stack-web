# Rollout and rollback — targeted performance changes

## Current state

Changes are local and reviewable. No deployment, production index/data operation, secret change, commit or push was performed. The checkout contains concurrent unrelated work; the final CI result must be checked against the exact reviewed tree before release.

## Reproduce local checks

Use Node 24 and the repository's pinned pnpm. Follow the current `.github/workflows/ci-cd.yml` in addition to the CI/CD skill:

```powershell
pnpm.cmd run lint
pnpm.cmd run typecheck
pnpm.cmd run test -- --runInBand
pnpm.cmd run build
pnpm.cmd --filter @student-portal/api typecheck:e2e
```

Use the existing isolated test services or a dedicated localhost MongoDB. `apps/api/test/run-e2e.cjs` rejects remote/credential-bearing/non-test database URIs before importing AppModule. Set only the test process's database environment:

```powershell
$env:MONGODB_URI='mongodb://127.0.0.1:27029/student-portal-performance-test'
pnpm.cmd run test:e2e -- --runInBand
# Focused benchmark with uniquely named fixture collections:
node apps/api/test/run-e2e.cjs --runTestsByPath apps/api/test/targeted-performance.e2e-spec.ts
```

The fixture writes and cleans up its own uniquely named localhost collections. It never reads a deployment `.env` for a connection URI. JSON results go to `outputs/performance/targeted-local.json`. Run `node apps/web/tests/complaint-details.browser.mjs` with `PERF_UI_BASE_URL` set to a local built web instance; API responses are synthetic/intercepted. Do not point the fixture at staging or production.

Validate API `vercel.json` `NODE_OPTIONS`, web root-route manifests, workflow policy/query-plan/auth-admission/E2E-safety script tests, and the existing attendance-location tests as configured in CI. Do not treat an old `.next` manifest as evidence of a current successful build.

## Staging rollout

1. Finish concurrent checkout work and pass the full CI workflow on the exact proposed commit. Review the backend, web client and translated messages together. Keep a known-good application image and a sanitized before-baseline.
2. Verify actual indexes with read-only plans. The complaints sort index is already in source; verify its deployed presence rather than creating it blindly. Any production index build requires explicit approval and a separately reviewed plan.
3. Deploy only to an explicitly approved staging target, then run the equivalent workloads described in `BEFORE_AFTER.md`. The existing read-only `scripts/performance-http-benchmark.mjs` can sample complaints. The staging sampler must include `view=summary` when measuring the new admin list; preserve a full-view comparison. Use private environment variables for credentials; never write them to reports.
4. Confirm full-list compatibility, full authorized details, Arabic/English ticket links/replies, staff permission denials, exact counts, prerequisite/GPA/term/block checks, override audit, credit totals, duplicate retries and concurrent-import conflicts.
5. Check p95/error distributions, query calls, payload bytes, serialization, pool checkout and driver-command histograms over equivalent windows. The telemetry records logical Mongoose operations, with `bulkWrite` now explicitly counted once; compare driver command counts separately. The historical counters did not count bulk writes through query/save middleware, so account for that instrumentation difference.
6. Production deployment remains a separate explicit approval after evidence review. No production writes or load tests are part of this task.

## Failure handling and rollback

Stop rollout for regressed p95, unexpected 5xx, unauthorized data exposure, duplicate registrations, incorrect credits, changed academic decisions or inaccurate results. Redeploy the previous reviewed application image, including its matching web client. No database migration or index rollback is required for this patch.

Imports remain nontransactional across profile/registration collections. A 409 carries `partialWrite` counts for acknowledged/rejected/unattempted operations; a 503 additionally identifies uncertain outcomes. Profile synchronization can already have persisted when registration writing fails. Reload authoritative registrations before retrying; successful previous rows are recognized as already enrolled and are not credited twice. Do not delete registrations or reverse audit entries automatically. Reconcile any integrity issue using an approved, separately reviewed correction procedure.

Request-local snapshots do not freeze concurrent edits to grades or GPA policy. If the institution needs those edits to be transactionally coupled with enrollment, define that stronger business contract separately and test it on a transaction-capable staging topology. Legacy-profile repair remains a slower path and should be measured explicitly.


## Exam and all-level results rollout

1. Record the running release and local image IDs with `cat .deploy/current-release`, `docker compose --env-file .env.prod images`, and `docker compose --env-file .env.prod ps`. Keep the previous image and its matching source Compose file. The deploy script stores them under `.deploy/releases/<release>/` and can recover older Compose files from their Git revisions. Keep the archive and manifest together for snapshot releases.
2. Collect equal-length normal and peak windows from the current VPS. Record p95/p99 and 429/5xx for quiz start, draft, submit and receipt, results page/status, syllabi and login. Record MongoDB connection checkout time separately from command time, CPU throttling, RAM/swap, disk latency, Redis health and worker queue depth, oldest waiting age and retries. Check whether backups, image builds, broadcast pushes or RAG ingestion overlap the peak. Keep account identifiers and credentials out of exported metrics.
3. On staging with the VPS resource limits and Mongo topology, verify that `quiz_submissions` has the unique `{ quizId: 1, studentId: 1 }` index, then check the plan for the expired-attempt recovery scan and its `{ status: 1, expiresAt: 1 }` index. Production can disable Mongoose automatic indexing through `MONGODB_AUTO_INDEX=false`. Use the normal reviewed index rollout if an index is missing. Start one worker, run the checks below, run a clean rollout, then roll back to the previous topology. Inspect the failed-release diagnostics for the worker as well as the API and web.
4. In staging, publish results for all levels together. Start with the same build, data size and warmup before comparing. Verify opening, withdrawal and tuition blocking while a results tab stays open. For the 1,500-student exam, check a 30-second submit burst, repeat on a fresh quiz in 5 seconds, and repeat with disconnected participants, a worker restart and a retryable dependency failure. Reconcile submissions in MongoDB by quiz and student and compare selected answer indexes with the fixture. Acceptance requires exactly one final submission per attempt and zero missing acknowledged answers. For results, run 5,000 and then 6,000 students and record p95/p99, 429/5xx and private response correctness. Use p95 under 2 seconds as the starting target for results and syllabi.
5. Compare ordinary and peak windows again after rollout. Hold the six worker settings at `2/1/2/1/0/8`. Only adjust the quiz worker if foreground is stable and measured age or retry backlog points to quiz processing capacity. For slow results, inspect query plans and pool checkout before considering a materialized student results view. Verify the exact serving image and test the public home and login on mobile. Compare transferred JS and image bytes, cold Next rendering, and field LCP, INP and CLS.

### Staging traffic generator

Prepare one synthetic account and authenticated session per student in an isolated staging database. Seed a published result for each account at all supported levels. For exam tests provision a fresh published quiz and enroll those students. Allow enough time for three draft waves plus the submission burst before expiration. Session cookies and CSRF tokens should be freshly issued before the run. Store them in a restricted temporary fixture outside the repository.

The fixture is a JSON object with `kind: "synthetic-student-sessions"`, `origin` matching the API origin, and a `students` array. Each student entry has `id` and `cookie` (a request Cookie header). For results, set `resultKey` to the unique expected grade row ID returned by the results page for that student. For quizzes, use `csrfToken` and optionally `answerOffset` on each entry and set top-level `quizId`. Passwords are unnecessary in the fixture.

```bash
export PERF_ENVIRONMENT=isolated-staging
export PERF_BASE_URL=https://portal-staging.example.org/api
export PERF_FIXTURE=/path/to/private-synthetic-sessions.json
PERF_SCENARIO=results PERF_STUDENTS=5000 PERF_BURST_SECONDS=5 node scripts/performance-student-burst.mjs
PERF_SCENARIO=results PERF_STUDENTS=6000 PERF_BURST_SECONDS=5 node scripts/performance-student-burst.mjs
PERF_SCENARIO=quiz PERF_STUDENTS=1500 PERF_BURST_SECONDS=30 node scripts/performance-student-burst.mjs
```

Repeat the quiz command with a different fresh quiz and `PERF_BURST_SECONDS=5`. A third fresh quiz with `PERF_QUIZ_DISCONNECT=1` leaves 5% of students disconnected after saving their drafts and checks their receipts after expiration. JSON output contains aggregate status counts, latency percentiles and generator scheduling lag. If generator lag is high, run the traffic generator on a dedicated load host and repeat before comparing VPS results. Inspect the worker's status with `docker compose --env-file .env.prod exec -T worker cat /tmp/student-portal-worker-health.json`.

### Before switching back to an older release

Schedule a maintenance window around exam and results events, so in-flight attempts and grade reconciliation can finish. `bash deploy/deploy.sh --rollback` selects the previous release's Compose and recorded application images. When crossing back to a topology without a worker, Compose leaves the worker container running so it can finish durable work. Confirm pending quiz finalizations, control outbox entries, and queue jobs have drained before stopping that orphan with the newer release's Compose file. An older API may also need its control reconciliation flag enabled if staff must resume grade publishing before redeploying the newer worker. Confirm exactly one reconciliation owner during the transition.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { generateReport } = require('./ci-test-report.cjs');

const passing = {
  success: true,
  numPassedTestSuites: 37, numFailedTestSuites: 0, numPendingTestSuites: 0, numTotalTestSuites: 37,
  numPassedTests: 146, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, numTotalTests: 146,
  testResults: [],
};
const root = path.resolve(__dirname, '..');
function render(report = passing, outcome = 'success') {
  return generateReport({ root, steps: { 'api-unit': { outcome } }, read: () => JSON.stringify(report), status: 'success' });
}

test('renders actual Jest file/test totals without inventing counts for skipped steps', () => {
  const report = render();
  assert.match(report.markdown, /37 passes.*37 total/);
  assert.match(report.markdown, /146 passes.*146 total/);
  assert.match(report.markdown, /No completed test run/);
  assert.equal(report.invalid, false);
});

test('reports an E2E fixture typecheck failure before any Jest runs', () => {
  const report = generateReport({
    root,
    steps: { typecheck: { outcome: 'success' }, 'typecheck-e2e': { outcome: 'failure' } },
    status: 'failure',
  });
  assert.match(report.markdown, /\| Workspace typecheck \| .* success \|/);
  assert.match(report.markdown, /\| API end-to-end fixture typecheck \| .* failure \|/);
  assert.match(report.markdown, /No completed test run/);
});

test('reports failures, skipped tests and todo tests and generates escaped file annotations', () => {
  const report = render({ ...passing, success: false,
    numPassedTestSuites: 0, numFailedTestSuites: 1, numTotalTestSuites: 1,
    numPassedTests: 0, numFailedTests: 1, numPendingTests: 1, numTodoTests: 1, numTotalTests: 3,
    testResults: [{ name: path.join(root, 'apps/api/example.spec.ts'), assertionResults: [
      { status: 'failed', fullName: 'bad <script>\n::warning::fake | [link]', location: { line: 29 } },
    ] }],
  }, 'failure');
  assert.equal(report.invalid, true);
  assert.match(report.markdown, /1 failures.*1 skipped.*1 todo.*3 total/);
  assert.doesNotMatch(report.markdown, /<script>/);
  assert.match(report.annotations[0], /^::error file=apps\/api\/example.spec.ts,line=29::/);
  assert.match(report.annotations[0], /%0A::warning/);
  assert.equal(report.annotations[0].split('\n').length, 1);
});

test('missing or malformed output cannot pass as a successful test run', () => {
  for (const read of [() => { throw new Error('missing'); }, () => '{', () => JSON.stringify({ ...passing, numPassedTests: -1 })]) {
    const result = generateReport({ root, steps: { 'api-unit': { outcome: 'success' } }, read });
    assert.equal(result.invalid, true);
    assert.match(result.markdown, /No valid Jest report/);
  }
});

test('early failures and cancellations are explicit and restored skipped reports are ignored', () => {
  const early = generateReport({ root, status: 'failure', steps: { lint: { outcome: 'failure' } }, read: () => { throw new Error('must not read'); } });
  assert.match(early.markdown, /Workspace lint \| ❌ failure/);
  assert.doesNotMatch(early.markdown, /146/);
  assert.match(render(passing, 'cancelled').markdown, /No completed test run/);
});

test('failure annotations are bounded and never reference paths outside the workspace', () => {
  const result = render({ ...passing, success: false, testResults: [{ name: path.resolve(root, '../outside.spec.ts'), assertionResults: Array.from({ length: 60 }, () => ({ status: 'failed', fullName: 'failure' })) }] });
  assert.equal(result.annotations.length, 50);
  assert.ok(result.annotations.every(line => line.startsWith('::error::')));
  assert.doesNotMatch(result.markdown, /outside.spec.ts/);
});

test('runtime failures before test assertions also produce a file annotation', () => {
  const result = render({ ...passing, success: false, testResults: [
    { name: path.join(root, 'apps/api/runtime.spec.ts'), status: 'failed', assertionResults: [] },
  ] }, 'failure');
  assert.equal(result.annotations.length, 1);
  assert.match(result.annotations[0], /^::error file=apps\/api\/runtime.spec.ts::/);
  assert.match(result.markdown, /Test suite could not complete/);
});

test('CLI appends a summary even after an earlier failed stage without dependencies', () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'portal-ci-report-'));
  try {
    const summary = path.join(temporary, 'summary.md');
    writeFileSync(summary, 'Existing summary\n');
    const result = spawnSync(process.execPath, [path.join(__dirname, 'ci-test-report.cjs')], {
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary, CI_JOB_STATUS: 'failure', CI_STEPS_JSON: JSON.stringify({ lint: { outcome: 'failure' } }) }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(summary, 'utf8'), /^Existing summary\n# Jest Test Report/);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});

test('consumes real Jest JSON with passing, failing, skipped and todo tests', () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'portal-jest-contract-'));
  try {
    // Execute the real workflow preparation on a clean filesystem. Jest does
    // not create missing parent directories for --outputFile.
    const workflow = readFileSync(path.join(root, '.github/workflows/ci-cd.yml'), 'utf8').replace(/\r\n/g, '\n');
    const prepare = workflow.match(/name: Prepare Jest report directory\n        run: >-\n          node -e "([^"\n]+)"/);
    assert.ok(prepare, 'Workflow must prepare the report directory before running Jest');
    for (let attempt = 0; attempt < 2; attempt++) {
      const preparation = spawnSync(process.execPath, ['-e', prepare[1]], { cwd: temporary, encoding: 'utf8' });
      assert.equal(preparation.status, 0, preparation.stderr);
    }
    const fixture = path.join(temporary, 'fixture.test.cjs');
    writeFileSync(path.join(temporary, 'logic.cjs'), 'module.exports = value => value + 1;\n');
    const source = `
      const increment = require('./logic.cjs');
      test('passes', () => expect(increment(0)).toBe(1));
      test('fails', () => expect(1).toBe(2));
      test.skip('skips', () => {});
      test.todo('later');
    `;
    writeFileSync(fixture, source);
    const output = path.join(temporary, 'apps/api/coverage/ci-api-unit.json');
    const args = [
      path.join(root, 'apps/api/node_modules/jest/bin/jest.js'),
      '--config', JSON.stringify({ rootDir: temporary, testEnvironment: 'node', testMatch: ['**/*.test.cjs'], collectCoverage: true, collectCoverageFrom: ['logic.cjs'], coverageDirectory: path.join(temporary, 'coverage') }),
      '--runInBand', '--json', '--outputFile', output,
    ];
    function runJest() {
      const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120_000 });
      assert.ifError(result.error);
      return result;
    }

    const result = runJest();
    assert.equal(result.status, 1, result.stderr);
    const report = render(JSON.parse(readFileSync(output, 'utf8')), 'failure');
    assert.equal(report.invalid, true);
    assert.match(report.markdown, /1 failures.*1 passes.*1 skipped.*1 todo.*4 total/);
    assert.equal(report.annotations.length, 1);

    // Reproduce the reported CI case: all executed tests pass and writing the
    // JSON must leave the Jest process successful as well.
    writeFileSync(fixture, source.replace('expect(1).toBe(2)', 'expect(1).toBe(1)'));
    const passingRun = runJest();
    assert.equal(passingRun.status, 0, passingRun.stderr);
    const passingJson = JSON.parse(readFileSync(output, 'utf8'));
    assert.ok(Object.keys(passingJson.coverageMap || {}).some(file => file.endsWith('logic.cjs')), 'Coverage file matching and instrumentation must work with the patched glob/minimatch dependencies');
    const passingReport = render(passingJson);
    assert.equal(passingReport.invalid, false);
    assert.match(passingReport.markdown, /2 passes.*1 skipped.*1 todo.*4 total/);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});

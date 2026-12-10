const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const path = require('node:path');
const { PassThrough, Readable } = require('node:stream');

// Resolve exactly the merge implementation used by Jest's config loader.
const api = createRequire(path.resolve(__dirname, '../apps/api/package.json'));
const jest = createRequire(api.resolve('jest'));
const core = createRequire(jest.resolve('@jest/core'));
const config = createRequire(core.resolve('jest-config'));
const merge = config('deepmerge');
const ExcelJS = api('exceljs');

test('Mongoose resolves a MongoDB driver patched for GHSA-qmhq-mh7j-xr7c and GHSA-77w5-j825-v4qm', () => {
  const mongoose = createRequire(api.resolve('mongoose'));
  const { version } = mongoose('mongodb/package.json');
  const [major, minor] = version.split('.').map(Number);
  assert.ok(
    /^\d+\.\d+\.\d+$/.test(version) && (major > 7 || (major === 7 && minor >= 8)),
    `Expected a stable mongodb version of at least 7.8.0, got ${version}`,
  );
});

test('patched Jest merge never turns an own __proto__ data key into an inherited privilege', () => {
  const target = JSON.parse('{"__proto__":{"privileged":true},"nested":{"before":1}}');
  const result = merge(target, { nested: { after: 2 } });
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(result.privileged, undefined);
  assert.equal({}.privileged, undefined);
  assert.deepEqual(result.nested, { before: 1, after: 2 });
  assert.equal(Object.hasOwn(result, '__proto__'), true);
});

test('prototype-shaped keys remain inert when both target and source supply them', () => {
  const target = JSON.parse('{"__proto__":{}}');
  const source = JSON.parse('{"__proto__":{"privileged":true}}');
  const result = merge(target, source);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(result.privileged, undefined);
  assert.equal({}.privileged, undefined);
});

test('Jest merge retains arrays, nested globals, dates, symbols and custom array merge behavior', () => {
  const symbol = Symbol('setting');
  const date = new Date('2026-11-13T00:00:00Z');
  const target = { globals: { enabled: true }, files: ['first'], [symbol]: { first: 1 }, date };
  const source = { globals: { locale: 'ar' }, files: ['second'], [symbol]: { second: 2 } };
  const result = merge.all([target, source]);
  assert.deepEqual(result.globals, { enabled: true, locale: 'ar' });
  assert.deepEqual(result.files, ['first', 'second']);
  assert.deepEqual(result[symbol], { first: 1, second: 2 });
  assert.equal(result.date, date);
  assert.deepEqual(merge(target, source, { arrayMerge: (_before, after) => after }).files, ['second']);
  assert.deepEqual(target.files, ['first']);
});

test('ExcelJS exports and reads streamed workbooks with the patched ZIP dependencies', { timeout: 20000 }, async () => {
  const stream = new PassThrough();
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));

  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useSharedStrings: false,
  });
  const marks = writer.addWorksheet('Marks');
  marks.addRow(['studentCode', 'score']).commit();
  marks.addRow(['022000', 19]).commit();
  marks.commit();
  await writer.commit();

  const buffer = Buffer.concat(chunks);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.equal(workbook.getWorksheet('Marks').getCell('A2').value, '022000');
  assert.equal(workbook.getWorksheet('Marks').getCell('B2').value, 19);

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buffer]));
  const rows = [];
  for await (const sheet of reader) {
    for await (const row of sheet) rows.push(row.values.slice(1));
  }
  assert.deepEqual(rows, [['studentCode', 'score'], ['022000', 19]]);
});

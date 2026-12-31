// Marked words in text boxes: marking, unmarking, staying on the words while the text is edited, and reading them back.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = await mkdtemp(join(tmpdir(), 'pdfy-marks-'));
await build({
  stdin: { contents: `export * from './src/core/marks.ts'; export { readRecords, writeRecords, detailsOn } from './src/core/records.ts';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'neutral', outfile: join(dir, 'b.mjs'), logLevel: 'error',
});
const { cleanMarks, detailsOn, isMarked, moveMarks, readRecords, setMark, writeRecords } = await import(pathToFileURL(join(dir, 'b.mjs')).href);
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok    ${name}`); } catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.message}`); } };
const hl = (from, to, color = '#ffd400') => ({ kind: 'highlight', from, to, color, opacity: 0.55 });
const under = (from, to) => ({ kind: 'underline', from, to, color: '#0b8a4f' });
/** The words each mark is on. */
const on = (marks, text) => (marks ?? []).map(m => text.slice(m.from, m.to));

test('marking adds, joins neighbours and keeps kinds apart', () => {
  assert.deepEqual(setMark(undefined, hl(4, 8)), [hl(4, 8)]);
  assert.deepEqual(setMark([hl(4, 8)], hl(8, 12)), [hl(4, 12)]);
  assert.deepEqual(setMark([hl(4, 8)], under(6, 10)), [hl(4, 8), under(6, 10)]);
});
test('marking the same words again takes the mark off, also from the middle', () => {
  assert.equal(setMark([hl(4, 8)], hl(4, 8)), undefined);
  assert.deepEqual(setMark([hl(0, 12)], hl(4, 8)), [hl(0, 4), hl(8, 12)]);
  assert.ok(isMarked([hl(0, 5), hl(5, 9)], hl(2, 8)));
  assert.ok(!isMarked([hl(0, 5), hl(6, 9)], hl(2, 8)));
});
test('another colour takes the place of the old one', () => {
  assert.deepEqual(setMark([hl(0, 12)], hl(4, 8, '#ff0000')), [hl(0, 4), hl(4, 8, '#ff0000'), hl(8, 12)]);
});
test('typing keeps marks on their words', () => {
  const text = 'the gradient is zero', marks = [hl(4, 12)];
  for (const [next, want] of [
    ['Now the gradient is zero', 'gradient'], ['the gradient is almost zero', 'gradient'], ['the big gradient is zero', 'gradient'],
    ['the gradients are zero', 'gradient'], ['the grXadient is zero', 'grXadient'], ['gradient is zero', 'gradient'], ['the gradient', 'gradient'],
  ]) assert.deepEqual(on(moveMarks(marks, text, next), next), [want], next);
});
test('deleted words take their mark with them', () => {
  assert.equal(moveMarks([hl(4, 12)], 'the gradient is zero', 'the is zero'), undefined);
  assert.equal(moveMarks([hl(4, 12)], 'the gradient is zero', ''), undefined);
  assert.equal(moveMarks(undefined, 'a', 'b'), undefined);
});
test('marks written in a file come back, and nonsense does not', () => {
  const a = { id: 'a1', kind: 'text', rect: [0, 0, 100, 40], color: '#111111', width: 0, opacity: 1, fontSize: 12, text: 'Hello there', marks: [hl(0, 5)] };
  const details = detailsOn([a])(a);
  assert.deepEqual(details.full.marks, a.marks);
  const raw = writeRecords(new Map([['5R', { ...details, type: 'FreeText', box: a.rect }]]));
  assert.deepEqual(readRecords(raw).byRef.get('5R').full.marks, a.marks);
  assert.equal(cleanMarks('x'), undefined);
  assert.deepEqual(cleanMarks([null, { kind: 'x', from: 0, to: 2, color: '#ffffff' }, { ...hl(3, 2) }, { ...hl(0, 2), color: 'red;}' }, { ...hl(0, 2), more: 1 }]), [hl(0, 2)]);
});

await rm(dir, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDiffSpec, computeLineDiff, buildLineHunks, applySelectedLineHunks } from '../public/diff.js';

test('extractDiffSpec reconhece Edit, MultiEdit, edit_file e Write', () => {
  const e1 = extractDiffSpec({ file_path: 'a.js', old_string: 'const a = 1;', new_string: 'const a = 2;' });
  assert.equal(e1.file, 'a.js');
  assert.equal(e1.hunks.length, 1);

  const e2 = extractDiffSpec({ Path: 'b.js', Edits: [{ Target: 'x', Replacement: 'y' }, { Target: '1', Replacement: '2' }] });
  assert.equal(e2.hunks.length, 2);

  const w = extractDiffSpec({ path: 'novo.md', content: '# Oi\nTudo bem' });
  assert.equal(w.isWrite, true);
  assert.equal(w.hunks[0].after, '# Oi\nTudo bem');

  assert.equal(extractDiffSpec({ command: 'dir' }), null);
});

test('computeLineDiff calcula linhas mantidas, removidas e adicionadas', () => {
  const d = computeLineDiff('a\nb\nc', 'a\nB\nc\nd');
  assert.equal(d.removed, 1);
  assert.equal(d.added, 2);
  assert.deepEqual(d.lines, [
    { type: 'ctx', text: 'a' },
    { type: 'del', text: 'b' },
    { type: 'add', text: 'B' },
    { type: 'ctx', text: 'c' },
    { type: 'add', text: 'd' },
  ]);
});

test('computeLineDiff respeita maxLines para arquivos grandes', () => {
  const big = Array.from({ length: 300 }, (_, i) => `linha ${i}`).join('\n');
  const d = computeLineDiff('', big, 50);
  assert.equal(d.lines.length, 50);
  assert.equal(d.added, 300);
  assert.equal(d.truncated, true);
});

test('buildLineHunks e applySelectedLineHunks aplicam apenas hunks aceitos', () => {
  const before = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8'].join('\n');
  const after = ['l1', 'L2', 'l3', 'l4', 'l5', 'l6', 'L7', 'l8'].join('\n');
  const { hunks } = buildLineHunks(before, after, 1);
  assert.equal(hunks.length, 2);
  assert.equal(applySelectedLineHunks(before, after, [true, false]), ['l1', 'L2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8'].join('\n'));
  assert.equal(applySelectedLineHunks(before, after, [false, true]), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'L7', 'l8'].join('\n'));
  assert.equal(applySelectedLineHunks(before, after, [false, false]), before);
});

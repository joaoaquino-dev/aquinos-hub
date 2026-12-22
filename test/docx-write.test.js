import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocx } from '../src/docx-write.js';
import { isZip, listZipEntries, readZipEntry } from '../src/zip.js';
import { docxToHtml } from '../src/docx.js';

test('docx gerado é um zip válido e o leitor do app devolve o texto (acento, lista, código, negrito)', () => {
  const buf = buildDocx('# Título é ção\n\nTexto com **forte** e `x<y`.\n\n- item um\n\n```js\nlet a = 1 & 2;\n```');
  assert.ok(isZip(buf));
  const names = listZipEntries(buf).map(e => e.name);
  assert.deepEqual(names, ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
  const html = docxToHtml(buf);
  for (const t of ['Título é ção', 'forte', 'x&lt;y', 'item um', 'let a = 1 &amp; 2;']) assert.ok(html.includes(t), t);
  assert.match(readZipEntry(buf, listZipEntries(buf)[2]).toString(), /<w:b\/>/);
});

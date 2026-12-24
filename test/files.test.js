import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkViewable, checkUploadable, resolveRelative, producedFiles, localPathFromHref, writtenPathFromTool, pathKey } from '../src/files.js';
import { docxToHtml, docxPage, textPage } from '../src/docx.js';
import { inline } from '../public/md.js';

// ZIP mínimo (sem compressão) só para o teste: o leitor não confere CRC.
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameB = Buffer.from(name), data = Buffer.from(content);
    const lfh = Buffer.alloc(30); lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt32LE(data.length, 18); lfh.writeUInt32LE(data.length, 22); lfh.writeUInt16LE(nameB.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nameB.length, 28); cd.writeUInt32LE(offset, 42);
    parts.push(lfh, nameB, data); central.push(cd, nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

const DOC = `<w:document><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>João Aquino</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>negrito &lt;script&gt;</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> e itálico</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item um</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item dois</w:t></w:r></w:p>
<w:p><w:hyperlink r:id="rId1"><w:r><w:t>site</w:t></w:r></w:hyperlink><w:hyperlink r:id="rId2"><w:r><w:t>perigo</w:t></w:r></w:hyperlink></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`;
const RELS = `<Relationships><Relationship Id="rId1" Target="https://exemplo.com" TargetMode="External"/><Relationship Id="rId2" Target="javascript:alert(1)" TargetMode="External"/></Relationships>`;
const NUM = `<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

test('docx: títulos, ênfase, listas, links e tabelas; texto sempre escapado', () => {
  const html = docxToHtml(zip({ 'word/document.xml': DOC, 'word/_rels/document.xml.rels': RELS, 'word/numbering.xml': NUM }));
  assert.match(html, /<h1>João Aquino<\/h1>/);
  assert.match(html, /<strong>negrito &lt;script&gt;<\/strong><em> e itálico<\/em>/);
  assert.match(html, /<ul>\s*<li[^>]*>item um<\/li>\s*<li[^>]*>item dois<\/li>\s*<\/ul>/);
  assert.match(html, /<a href="https:\/\/exemplo.com"[^>]*>site<\/a>perigo/); // javascript: vira texto
  assert.match(html, /<table><tr><td><p>A<\/p><\/td><td><p>B<\/p><\/td><\/tr><\/table>/);
  assert.ok(!html.includes('<script'));
});

test('docx: arquivo que não é docx vira página de erro, sem exceção', () => {
  assert.match(docxPage(zip({ 'a.txt': 'x' }), 'a.docx'), /Não foi possível abrir a\.docx/);
});

test('arquivos: só tipos visualizáveis, caminho absoluto e sem pastas sensíveis', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-files-'));
  try {
    writeFileSync(join(dir, 'a b.txt'), 'oi');
    writeFileSync(join(dir, 'x.exe'), 'MZ');
    writeFileSync(join(dir, 'v.mp4'), 'v');
    writeFileSync(join(dir, '.env.txt'), 'SEGREDO=1');
    assert.equal(checkViewable(join(dir, 'a b.txt')).ok, true);
    assert.equal(checkViewable(join(dir, 'x.exe')).status, 415);
    assert.equal(checkViewable(join(dir, 'v.mp4')).type.kind, 'video');
    assert.equal(checkViewable(join(dir, '.env.txt')).status, 403);
    assert.equal(checkViewable(join(dir, 'sumiu.txt')).status, 404);
    assert.equal(checkViewable('relativo.txt').status, 400);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('links locais: espaços, acentos, %XX e barras viram caminho; outros esquemas não', () => {
  assert.equal(localPathFromHref('C:/Users/x/Prompt%20Aquino%20-%20Gemini.txt'), 'C:/Users/x/Prompt Aquino - Gemini.txt');
  assert.equal(localPathFromHref('file:///C:/a/Curr%C3%ADculo.docx'), 'C:/a/Currículo.docx');
  assert.equal(localPathFromHref(String.raw`C:\a\b.pdf`), String.raw`C:\a\b.pdf`);
  assert.equal(localPathFromHref('javascript:alert(1)'), null);
  assert.equal(pathKey(String.raw`C:\A\B.txt`), pathKey('c:/a/b.txt'));
});

test('md: link local vira botão, javascript: continua sendo só texto, http segue igual', () => {
  const html = inline('[**Abrir prompt completo**](C:/Users/joaoo/OneDrive/Desktop/Prompt%20Aquino%20Code.txt)');
  assert.match(html, /<a href="#" class="file-link" data-file="C:\/Users\/joaoo\/OneDrive\/Desktop\/Prompt Aquino Code\.txt"[^>]*><strong>Abrir prompt completo<\/strong><\/a>/);
  assert.equal(inline('[x](javascript:alert)'), 'x');
  assert.match(inline('[a](https://a.com)'), /href="https:\/\/a.com"/);
  assert.match(inline('[a](C:/pasta_/_x_.docx)'), /data-file="C:\/pasta_\/_x_\.docx"/); // _ não vira <em> dentro do atributo
});

test('ferramenta de escrita informa o caminho; leitura e caminho relativo não', () => {
  const win = String.raw`C:\x\c.docx`;
  assert.equal(writtenPathFromTool({ name: 'Write', input: { file_path: win } }), win);
  assert.equal(writtenPathFromTool({ name: 'Read', input: { file_path: win } }), null);
  assert.equal(writtenPathFromTool({ name: 'Write', input: { file_path: 'rel.txt' } }), null);
});

test('upload: só documento ou imagem de dentro da pasta do projeto', () => {
  const root = mkdtempSync(join(tmpdir(), 'hub-up-root-'));
  const outside = mkdtempSync(join(tmpdir(), 'hub-up-out-'));
  try {
    writeFileSync(join(root, 'cv.pdf'), '%PDF');
    writeFileSync(join(root, 'run.exe'), 'MZ');
    writeFileSync(join(root, '.env.txt'), 'X=1');
    writeFileSync(join(outside, 'cv.pdf'), '%PDF');
    assert.equal(checkUploadable(join(root, 'cv.pdf'), root).ok, true);
    assert.match(checkUploadable(join(outside, 'cv.pdf'), root).error, /dentro da pasta/);
    assert.match(checkUploadable(join(root, '..', 'x.pdf'), root).error, /não encontrado|dentro da pasta/);
    assert.match(checkUploadable(join(root, 'run.exe'), root).error, /não pode ser anexado/);
    assert.match(checkUploadable(join(root, '.env.txt'), root).error, /sensível/);
    assert.match(checkUploadable('cv.pdf', root).error, /absoluto/);
    assert.match(checkUploadable(root, root).error, /dentro da pasta/);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test('prévia de texto: .md vira página com alternador e escapa HTML; outros mostram só o código', () => {
  const md = textPage('a.md', '# Título\n\n<script>x</script>', true);
  assert.ok(md.includes('<h1>Título</h1>') && md.includes('for="c"'));
  assert.ok(!md.includes('<script>'));
  const txt = textPage('a.log', 'linha <b>', false);
  assert.ok(txt.includes('linha &lt;b&gt;') && !txt.includes('for="c"'));
});

test('nome solto: acha na pasta onde a conversa escreveu antes de cair no projeto', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-rel-'));
  try {
    mkdirSync(join(dir, 'pecas'));
    writeFileSync(join(dir, 'pecas', 'arte.png'), 'x');
    assert.equal(resolveRelative('arte.png', [join(dir, 'pecas'), dir]), join(dir, 'pecas', 'arte.png'));
    assert.equal(resolveRelative('sumiu.png', [join(dir, 'pecas'), dir]), join(dir, 'sumiu.png'));
    assert.equal(resolveRelative('a.png', [null]), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('arquivo gerado por script entra sozinho; antigo, inexistente e rascunho ficam de fora', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-prod-')));
  try {
    const pecas = join(dir, 'pecas', 'natal');
    mkdirSync(pecas, { recursive: true });
    for (const f of ['arte.png', 'story final.png', 'thumb.png']) writeFileSync(join(pecas, f), 'x');
    const now = Date.now();
    const tools = [{ name: 'Bash', input: { command: 'python render.py --out $D/arte.png' }, output: 'OK: pecas\\natal\\arte.png (1080x1350)\nOK: pecas\\natal\\thumb.png' }];
    const run = (text, over = {}) => producedFiles({ text, tools, cwd: dir, from: now - 5000, to: now, ...over });
    // Nome solto + pasta citada em outro lugar da resposta, e nome com espaço entre crases.
    assert.deepEqual(run(`Em \`${pecas}\\\`: \`arte.png\`, \`story final.png\` e \`sumiu.png\``), [join(pecas, 'arte.png'), join(pecas, 'story final.png')]);
    // Sem citar a pasta: ela sai da ferramenta.
    assert.deepEqual(run('Pronto: `arte.png`'), [join(pecas, 'arte.png')]);
    // Sem citar mídia nenhuma: mostra a que a ferramenta gerou.
    assert.deepEqual(run('Pronto.').sort(), [join(pecas, 'arte.png'), join(pecas, 'thumb.png')]);
    // Citado, mas não foi criado durante a resposta.
    assert.deepEqual(run('Veja `arte.png`', { from: now - 900_000, to: now - 800_000 }), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

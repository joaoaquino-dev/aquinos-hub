import test from 'node:test';
import assert from 'node:assert/strict';
import { render, renderTail, inline } from '../public/md.js';

test('markdown escapa HTML (a saída vai para innerHTML)', () => {
  assert.equal(render('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.ok(!render('```\n<script>\n```').includes('<script>'));
  assert.equal(inline('`<b>`'), '<code>&lt;b&gt;</code>');
});

test('links: só http(s) e mailto viram <a>', () => {
  assert.equal(inline('[x](javascript:alert)'), 'x');
  assert.equal(inline('[site](https://a.com)'), '<a href="https://a.com" target="_blank" rel="noreferrer">site</a>');
  assert.match(inline('veja https://a.com/b'), /<a href="https:\/\/a.com\/b"/);
  assert.ok(!inline('[a](https://x.com" onclick="y)').includes('" onclick'));
});

test('ênfase, código e tachado', () => {
  assert.equal(inline('**a** *b* _c_ ~~d~~ `**e**`'), '<strong>a</strong> <em>b</em> <em>c</em> <del>d</del> <code>**e**</code>');
  assert.equal(inline('snake_case_name e 2*3*4'), 'snake_case_name e 2*3*4');
});

test('blocos: título, lista, código, citação e tabela', () => {
  assert.equal(render('# Oi'), '<h1>Oi</h1>');
  assert.equal(render('- a\n- b\n  - c'), '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>');
  assert.equal(render('1. um\n2. dois'), '<ol><li>um</li><li>dois</li></ol>');
  assert.match(render('```js\nconst a = 1;\n```'), /<span>js<\/span>.*<code>const a = 1;<\/code>/s);
  assert.match(render('```js\nainda chegando'), /<code>ainda chegando<\/code>/);
  assert.equal(render('> citado'), '<blockquote><p>citado</p></blockquote>');
  assert.match(render('| a | b |\n|---|---|\n| 1 | 2 |'), /<th>a<\/th><th>b<\/th>.*<td>1<\/td><td>2<\/td>/s);
  assert.equal(render('linha 1\nlinha 2\n\nnovo'), '<p>linha 1<br>linha 2</p>\n<p>novo</p>');
});

test('streaming mantém o mesmo HTML do texto completo a cada fragmento', () => {
  const source = '# A\r\ntexto\r\n\r\n- a\n\n- b\n  - c\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n~~~js\n<x>\n\n~~~\n> fim\n';
  const fixed = [];
  let tail = '', text = '';
  for (const char of source) {
    text += char;
    const next = renderTail(tail + char);
    assert.equal([...fixed, ...next.blocks].join('\n'), render(text));
    fixed.push(...next.blocks.slice(0, next.stable));
    tail = next.tail;
  }
  assert.ok(fixed.length >= 4);
});

test('cerca de 4 crases vira um bloco só e guarda blocos de 3 dentro', () => {
  const html = render('````\nlinha 1\n```js\nx\n```\nlinha 2\n````\n\ndepois');
  assert.equal((html.match(/<pre /g) || []).length, 1);
  assert.ok(html.includes('linha 2'));
  assert.ok(html.includes('depois'));
});

test('caminho de arquivo entre crases vira link; código comum não', () => {
  assert.ok(inline('`.conversas/exercicios/01-crud-pessoa.md`').includes('class="file-link"'));
  assert.ok(inline('`C:\\dev\\x\\a.pdf`').includes('class="file-link"'));
  assert.ok(inline('`C:\\dev\\x\\04-PECAS\\EP12_PT.mp4`').includes('class="file-link"'));
  assert.ok(inline('`docs/a.md`').includes('data-file="docs/a.md"'));
  assert.ok(!inline('`obj.method`').includes('file-link'));
  assert.ok(!inline('`npm test`').includes('file-link'));
});

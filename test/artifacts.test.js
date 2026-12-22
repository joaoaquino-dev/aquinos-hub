import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLang,
  parseFenceInfo,
  isPreviewable,
  inferTitle,
  artifactFilename,
  extractArtifactsFromText,
  extractArtifactsFromMessages,
  buildPreviewSrcdoc,
} from '../public/artifacts.js';

test('normalizeLang e isPreviewable reconhecem aliases e tipos visualizáveis', () => {
  assert.equal(normalizeLang('HTM'), 'html');
  assert.equal(normalizeLang('language-md'), 'markdown');
  assert.equal(normalizeLang('js'), 'javascript');
  assert.equal(isPreviewable('html'), true);
  assert.equal(isPreviewable('svg'), true);
  assert.equal(isPreviewable('md'), true);
  assert.equal(isPreviewable('javascript'), false);
});

test('parseFenceInfo extrai linguagem e título opcional da cerca', () => {
  assert.deepEqual(parseFenceInfo('html title="Calculadora"'), { lang: 'html', rawLang: 'html', title: 'Calculadora' });
  assert.deepEqual(parseFenceInfo('svg Logo Pellum'), { lang: 'svg', rawLang: 'svg', title: 'Logo Pellum' });
  assert.deepEqual(parseFenceInfo('js'), { lang: 'javascript', rawLang: 'js', title: '' });
});

test('inferTitle detecta <title>, <h1>, # heading e fallback', () => {
  assert.equal(inferTitle('html', '<title>Meu App</title><h1>Oi</h1>', '', 1), 'Meu App');
  assert.equal(inferTitle('html', '<h1>Painel</h1>', '', 1), 'Painel');
  assert.equal(inferTitle('md', '# Plano de Estudos\n\nTexto', '', 2), 'Plano de Estudos');
  assert.equal(inferTitle('js', 'const x = 1;', '', 3), 'Artefato JAVASCRIPT #3');
  assert.equal(inferTitle('html', '<p>a</p>', 'Custom', 1), 'Custom');
});

test('artifactFilename gera nome seguro com extensão correta', () => {
  assert.equal(artifactFilename({ title: 'Relatório Mensal (v2)', lang: 'markdown' }), 'relatorio-mensal-v2.md');
  assert.equal(artifactFilename({ title: 'index.html', lang: 'html' }), 'index-html.html');
  assert.equal(artifactFilename({ title: 'Ícone', lang: 'svg' }), 'icone.svg');
});

test('extractArtifactsFromMessages extrai só blocos de respostas do assistente', () => {
  const items = extractArtifactsFromMessages([
    { role: 'user', content: '```html\n<p>ignorar</p>\n```' },
    { role: 'assistant', content: 'Veja:\n```html title="Card"\n<div>Oi</div>\n```\nE também:\n```js\nconsole.log(1)\n```' },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Card');
  assert.equal(items[0].previewable, true);
  assert.equal(items[1].lang, 'javascript');
  assert.equal(items[1].previewable, false);
});

test('buildPreviewSrcdoc envolve fragmentos HTML/SVG e renderiza Markdown com segurança', () => {
  const frag = buildPreviewSrcdoc({ lang: 'html', code: '<h1>Olá</h1>' }, 'dark');
  assert.match(frag, /<!doctype html>/i);
  assert.match(frag, /<h1>Olá<\/h1>/);

  const fullDoc = '<!doctype html><html><body>Pronto</body></html>';
  assert.equal(buildPreviewSrcdoc({ lang: 'html', code: fullDoc }, 'light'), fullDoc);

  const svgDoc = buildPreviewSrcdoc({ lang: 'svg', code: '<svg><circle r="5"/></svg>' }, 'dark');
  assert.match(svgDoc, /<svg><circle r="5"\/><\/svg>/);

  const mdDoc = buildPreviewSrcdoc({ lang: 'markdown', code: '# Título\n\n<script>alert(1)</script>' }, 'light');
  assert.match(mdDoc, /<h1>Título<\/h1>/);
  assert.ok(!mdDoc.includes('<script>alert(1)</script>'));
});

test('extractArtifactsFromText ignora blocos vazios', () => {
  assert.equal(extractArtifactsFromText('```js\n   \n```').length, 0);
});

test('versões: mesmo artefato reemitido agrupa e o markdown do artefato vira bloco de código', async () => {
  const { artifactVersions, artifactMarkdown } = await import('../public/artifacts.js');
  const items = [
    { lang: 'html', title: 'Painel' }, { lang: 'css', title: 'Painel' }, { lang: 'html', title: 'Painel' },
    { lang: 'html', title: 'Artefato HTML #4' }, { lang: 'html', title: 'Painel', file: {} },
  ];
  assert.deepEqual(artifactVersions(items, 2), [0, 2]);
  assert.deepEqual(artifactVersions(items, 4), []);
  assert.equal(artifactMarkdown({ lang: 'markdown', title: 'x', code: '# a' }), '# a');
  assert.match(artifactMarkdown({ lang: 'html', title: 'P', code: '<b>' }), /^# P\n\n```html\n<b>\n```/);
});

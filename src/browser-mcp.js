#!/usr/bin/env node
// Servidor MCP (Model Context Protocol) em Node puro para controlar o navegador ao vivo do Aquino's Hub.
// Comunica-se com o processo principal do Hub em 127.0.0.1 usando um token por sessão.

const HUB_URL = process.env.HUB_URL || 'http://127.0.0.1:3777';
const HUB_TOKEN = process.env.HUB_BROWSER_TOKEN || '';

export const BROWSER_TOOLS = [
  {
    name: 'browser_navigate',
    description: 'Abre uma URL no navegador ao vivo do Aquino\'s Hub e devolve título, URL e elementos interativos ([e1], [e2]...).',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'URL para abrir (ex.: https://example.com ou http://127.0.0.1:3000)' } },
      required: ['url'],
    },
  },
  {
    name: 'browser_snapshot',
    description: 'Lê a página atual: URL, título, texto visível e lista numerada de elementos interativos ([e1], [e2]...). Campos de formulário mostram rótulo, obrigatório, valor atual e opções; campos de arquivo aparecem mesmo escondidos.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_click',
    description: 'Clica em um elemento da página usando a referência (ex.: "e3" obtida no snapshot), seletor CSS ou coordenadas x/y.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Referência do snapshot (ex.: e1, e2)' },
        selector: { type: 'string', description: 'Seletor CSS alternativo' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
  },
  {
    name: 'browser_type',
    description: 'Digita texto em um campo (use ref do snapshot ou selector). Opcionalmente limpa antes ou aperta Enter.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Referência do snapshot (ex.: e2)' },
        selector: { type: 'string', description: 'Seletor CSS alternativo' },
        text: { type: 'string', description: 'Texto a digitar' },
        clear: { type: 'boolean', description: 'Limpar conteúdo anterior do campo' },
        pressEnter: { type: 'boolean', description: 'Apertar Enter depois de digitar' },
      },
      required: ['text'],
    },
  },
  {
    name: 'browser_press_key',
    description: 'Pressiona uma tecla (Enter, Tab, Escape, Backspace, ArrowDown, ArrowUp, PageDown, Space...).',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
  {
    name: 'browser_scroll',
    description: 'Rola a página para cima ou para baixo.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['down', 'up'], default: 'down' },
        amount: { type: 'number', description: 'Pixels para rolar (padrão 500)' },
      },
    },
  },
  {
    name: 'browser_back',
    description: 'Volta para a página anterior no histórico do navegador.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_wait',
    description: 'Aguarda um tempo em milissegundos ou até um seletor/texto aparecer na página.',
    inputSchema: {
      type: 'object',
      properties: {
        ms: { type: 'number', description: 'Tempo máximo em ms (padrão 1500, máx 15000)' },
        selector: { type: 'string', description: 'Seletor CSS esperado' },
        text: { type: 'string', description: 'Texto esperado na página' },
      },
    },
  },
  {
    name: 'browser_screenshot',
    description: 'Captura a tela atual do navegador como imagem para inspeção visual.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_select',
    description: 'Escolhe uma opção de um <select> (ref do snapshot ou selector), pelo texto ou pelo valor da opção.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Referência do snapshot (ex.: e4)' },
        selector: { type: 'string', description: 'Seletor CSS alternativo' },
        label: { type: 'string', description: 'Texto da opção' },
        value: { type: 'string', description: 'Valor da opção (alternativa ao texto)' },
      },
    },
  },
  {
    name: 'browser_upload',
    description: 'Anexa arquivos a um campo input type=file (ref do snapshot). Só arquivos da pasta do projeto, e o usuário aprova cada envio.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Referência do campo de arquivo no snapshot' },
        selector: { type: 'string', description: 'Seletor CSS alternativo' },
        paths: { type: 'array', items: { type: 'string' }, description: 'Caminhos absolutos dos arquivos, dentro da pasta do projeto' },
      },
      required: ['paths'],
    },
  },
  {
    name: 'html_to_pdf',
    description: 'Gera um PDF A4 a partir de HTML (sem scripts e sem rede: imagens só embutidas em data:). Salva na pasta do projeto e devolve caminho e número de páginas. Cite o arquivo na resposta como link Markdown com o caminho devolvido.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'Documento HTML completo, com o CSS dentro de <style>' },
        filename: { type: 'string', description: 'Nome do arquivo, sem pasta (ex.: curriculo-empresa.pdf)' },
      },
      required: ['html'],
    },
  },
  {
    name: 'browser_eval',
    description: 'Executa uma expressão JavaScript na página atual e devolve o resultado.',
    inputSchema: {
      type: 'object',
      properties: { expression: { type: 'string' } },
      required: ['expression'],
    },
  },
];

async function callHub(action, args = {}) {
  const res = await fetch(`${HUB_URL}/api/browser/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Browser-Token': HUB_TOKEN,
    },
    body: JSON.stringify({ action, args, runId: process.env.HUB_RUN_ID || null }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erro HTTP ${res.status}`);
  return data;
}

function formatSnapshot(snap) {
  const header = `URL: ${snap.url}\nTítulo: ${snap.title || '(sem título)'}`;
  const els = snap.elements?.length ? `\n\nElementos interativos:\n${snap.elements.join('\n')}` : '\n\n(nenhum elemento interativo encontrado)';
  const text = snap.text ? `\n\nTexto visível:\n${snap.text}` : '';
  const cons = snap.consoleErrors?.length
    ? `\n\nErros/avisos no console (${snap.consoleErrors.length}):\n${snap.consoleErrors.map(e => `- [${e.level}] ${e.text}`).join('\n')}`
    : '';
  const net = snap.networkErrors?.length
    ? `\n\nFalhas de rede (${snap.networkErrors.length}):\n${snap.networkErrors.map(e => `- ${e.method} ${e.status || 'ERR'} ${e.url}${e.error ? ` (${e.error})` : ''}`).join('\n')}`
    : '';
  return `${header}${els}${text}${cons}${net}`;
}

async function handleToolCall(name, args = {}) {
  const result = await callHub(name, args);
  if (name === 'browser_screenshot' && result.data) {
    return {
      content: [
        { type: 'text', text: `Captura de ${result.url} (${result.title || 'sem título'})` },
        { type: 'image', data: result.data, mimeType: result.mimeType || 'image/jpeg' },
      ],
    };
  }
  if (name === 'browser_navigate' || name === 'browser_snapshot') {
    return { content: [{ type: 'text', text: formatSnapshot(result) }] };
  }
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'hub-browser', version: '1.0.0' },
        },
      });
    }
    if (method === 'ping') {
      return send({ jsonrpc: '2.0', id, result: {} });
    }
    if (method === 'tools/list') {
      return send({ jsonrpc: '2.0', id, result: { tools: BROWSER_TOOLS } });
    }
    if (method === 'tools/call') {
      const out = await handleToolCall(params?.name, params?.arguments || {});
      return send({ jsonrpc: '2.0', id, result: out });
    }
    if (id != null) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Método não suportado: ${method}` } });
    }
  } catch (err) {
    if (id != null) {
      if (method === 'tools/call') {
        send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Erro no navegador: ${err.message}` }] } });
      } else {
        send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
      }
    }
  }
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll('\\', '/')}` || process.argv[1]?.endsWith('browser-mcp.js')) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try { handleMessage(JSON.parse(line)); } catch {}
    }
  });
}

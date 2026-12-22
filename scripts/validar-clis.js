// Roteiro de validação com os CLIs reais (Claude, Antigravity, Codex).
// Uso: HUB_DATA=<cópia do data> PORT=3790 node server.js   (outro terminal)
//      node scripts/validar-clis.js http://127.0.0.1:3790 [claude|gemini|chatgpt ...]
// Nunca aponte para o servidor do banco real. Modo "plan" (só leitura), prompts curtos.
import { deflateSync } from 'node:zlib';

const base = process.argv[2] || 'http://127.0.0.1:3790';
if (new URL(base).port === '3777') { console.error('Recuso rodar no 3777 (banco real).'); process.exit(2); }
const VARIANT = { claude: 'haiku', gemini: 'gemini-4-carbon', chatgpt: '' };
const only = process.argv.slice(3);
const models = only.length ? only : Object.keys(VARIANT);

// PNG 64x64 vermelho sólido, sem dependência.
function redPng() {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(4); o.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([o, b, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3).map((_, i) => (i % 3 === 0 ? 255 : 0))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array(64).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

async function chat(body, timeoutMs = 400000) {
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return { error: `${res.status} ${await res.text()}`, text: '' };
  let buf = '', text = '', conv = null, err = null, perm = 0;
  for await (const chunk of res.body) {
    buf += Buffer.from(chunk).toString('utf8');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = /^event: (.+)$/m.exec(raw)?.[1]; const data = /^data: (.*)$/m.exec(raw)?.[1];
      if (!data) continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (ev === 'start') conv = j.conversationId;
      if (ev === 'text') text += j.text || '';
      if (ev === 'error') err = j.message || j.error || data;
      if (ev === 'permission') perm++;
    }
  }
  return { text, conv, error: err, perm };
}

async function upload(name, data) {
  const r = await fetch(`${base}/api/upload`, { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(name) }, body: data });
  return (await r.json()).path;
}

const results = [];
const note = (model, teste, ok, detalhe) => { results.push({ model, teste, ok, detalhe }); console.log(`${ok ? 'PASSA' : 'FALHA'}  ${model}  ${teste}  ${detalhe}`); };
const common = m => ({ model: m, variant: VARIANT[m], mode: 'plan', effort: 'low' });

const png = await upload('vermelho.png', redPng());
for (const m of models) {
  const code = `ZK-${Math.floor(Math.random() * 9000 + 1000)}`;
  const tag = `${m}${Date.now() % 10000}`;
  try {
    const a = await chat({ ...common(m), message: 'Qual é a cor dominante da imagem anexada? Responda com uma palavra.', attachments: [png] });
    note(m, 'visao-imagem', /vermelh|red/i.test(a.text), a.error || a.text.slice(0, 80).replace(/\s+/g, ' '));
    const b = await chat({ ...common(m), message: `Guarde isto: o cofre ${tag} abre com ${code}. Responda só "anotado".` });
    note(m, 'chat-basico', Boolean(b.text) && !b.error, b.error || b.text.slice(0, 60));
    const c = await chat({ ...common(m), message: `Qual senha abre o cofre ${tag}?` });
    note(m, 'memoria-nova-conversa', c.text.includes(code), c.error || c.text.slice(0, 100).replace(/\s+/g, ' '));
    // Mesma pergunta de novo: a cópia da pergunta anterior não pode esconder a resposta.
    const d = await chat({ ...common(m), message: `Qual senha abre o cofre ${tag}?` });
    note(m, 'memoria-pergunta-repetida', d.text.includes(code), d.error || d.text.slice(0, 100).replace(/\s+/g, ' '));
  } catch (e) { note(m, 'execucao', false, String(e.message || e)); }
}
const falhas = results.filter(r => !r.ok).length;
console.log(`\n${results.length - falhas}/${results.length} passaram`);
process.exit(falhas ? 1 : 0);

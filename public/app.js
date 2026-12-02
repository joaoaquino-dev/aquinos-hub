const $ = (s) => document.querySelector(s);
const state = { conversationId: null, model: localStorage.getItem('hub-model') || 'claude', busy: false };

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
// Markdown mínimo: blocos de código e `inline`
function render(text) {
  return escapeHtml(text)
    .replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => `<pre class="code">${code}</pre>`)
    .replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>');
}

function addMessage(role, text, model) {
  $('#empty')?.remove();
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const who = role === 'user' ? '> você' : role === 'error' ? '! erro' : `< ${model}`;
  el.innerHTML = `<div class="who">${who}</div><div class="body"></div>`;
  el.querySelector('.body').innerHTML = render(text);
  $('#messages').appendChild(el);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  return el.querySelector('.body');
}

async function loadModels() {
  const models = await fetch('/api/models').then((r) => r.json());
  $('#models').innerHTML = '';
  for (const m of models) {
    const b = document.createElement('button');
    b.textContent = m.label.toLowerCase();
    b.className = m.id === state.model ? 'on' : '';
    b.onclick = () => { state.model = m.id; localStorage.setItem('hub-model', m.id); loadModels(); };
    $('#models').appendChild(b);
  }
}

async function loadConversations() {
  const list = await fetch('/api/conversations').then((r) => r.json());
  const ul = $('#conversations');
  ul.innerHTML = '';
  for (const c of list) {
    const li = document.createElement('li');
    li.className = c.id === state.conversationId ? 'active' : '';
    li.innerHTML = `<span></span><em class="tag">${c.model}</em><button class="del" title="apagar">×</button>`;
    li.querySelector('span').textContent = c.title;
    li.onclick = () => openConversation(c.id);
    li.querySelector('.del').onclick = async (e) => {
      e.stopPropagation();
      if (!confirm('Apagar esta conversa?')) return;
      await fetch(`/api/conversations/${c.id}`, { method: 'DELETE' });
      if (state.conversationId === c.id) newChat();
      loadConversations();
    };
    ul.appendChild(li);
  }
}

async function openConversation(id) {
  const c = await fetch(`/api/conversations/${id}`).then((r) => r.json());
  state.conversationId = id;
  $('#messages').innerHTML = '';
  $('#conv-title').textContent = slug(c.title);
  for (const m of c.messages) addMessage(m.role, m.content, m.model);
  loadConversations();
}

function newChat() {
  state.conversationId = null;
  $('#conv-title').textContent = 'nova-sessao';
  $('#messages').innerHTML = '';
  loadConversations();
  $('#input').focus();
}

const slug = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 30);

async function send(text) {
  state.busy = true;
  $('#send').disabled = true;
  addMessage('user', text);
  const body = addMessage('assistant', '', state.model);
  body.classList.add('cursor');
  let full = '';

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: state.conversationId, model: state.model, message: text }),
    });
    if (!res.ok) throw new Error((await res.json()).error);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const events = buf.split('\n\n');
      buf = events.pop();
      for (const raw of events) {
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] || '{}');
        if (event === 'start' && !state.conversationId) {
          state.conversationId = data.conversationId;
          $('#conv-title').textContent = slug(text);
          loadConversations();
        }
        if (event === 'delta') {
          full += data.text;
          body.innerHTML = render(full);
          $('#messages').scrollTop = $('#messages').scrollHeight;
        }
        if (event === 'error') addMessage('error', data.message);
      }
    }
  } catch (err) {
    addMessage('error', err.message);
  } finally {
    body.classList.remove('cursor');
    if (!full) body.parentElement.remove();
    state.busy = false;
    $('#send').disabled = false;
    $('#input').focus();
  }
}

$('#composer').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#input').value.trim();
  if (!text || state.busy) return;
  $('#input').value = '';
  $('#input').style.height = 'auto';
  send(text);
};
$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); }
});
$('#input').addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = e.target.scrollHeight + 'px';
});
$('#new-chat').onclick = newChat;

loadModels();
loadConversations();

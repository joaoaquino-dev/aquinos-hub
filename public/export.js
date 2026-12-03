// Exportação de conversa para Markdown (.md) — módulo puro reutilizável em testes.

export function exportFilename(title) {
  const slug = String(title || 'conversa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'conversa'}.md`;
}

export function formatConversationMarkdown(conv, { project = null, modelNames = { claude: 'Claude', gemini: 'Antigravity' } } = {}) {
  const title = conv?.title || 'Conversa';
  const lines = [`# ${title}`, ''];
  const meta = [];
  if (project?.name) meta.push(`**Projeto:** ${project.name}${project.path ? ` (\`${project.path}\`)` : ''}`);
  if (conv?.updated_at) meta.push(`**Atualizado em:** ${conv.updated_at}`);
  if (meta.length) {
    lines.push(meta.join(' · '), '', '---', '');
  }

  for (const m of conv?.messages || []) {
    if (m.role === 'user') {
      lines.push('## Você', '', String(m.content || '').trim(), '');
      continue;
    }
    const baseName = modelNames[m.model] || m.model || 'Assistente';
    const realModel = m.meta?.modelId ? ` (${m.meta.modelId})` : '';
    lines.push(`## ${baseName}${realModel}`, '');
    if (Array.isArray(m.tools) && m.tools.length) {
      lines.push('<details>', `<summary>Ações executadas (${m.tools.length})</summary>`, '');
      for (const t of m.tools) {
        const what = t.title ? ` — \`${t.title}\`` : '';
        lines.push(`- **${t.name}**${what} (${t.status || 'done'})`);
      }
      lines.push('', '</details>', '');
    }
    lines.push(String(m.content || '').trim() || '*(sem resposta)*', '');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

# Aquino Code: regras do projeto

App desktop pessoal de IA que roda só em 127.0.0.1 e usa as assinaturas do Claude e do Google pelos CLIs oficiais (`claude` e `agy`, do Antigravity). Nunca usar chaves de API.

## Técnico
- Node.js 22.13+ puro. **Sem dependências npm** (use node:http, node:child_process, node:sqlite, node:test).
- Mensagens vão para os CLIs pelo **stdin** (stream-json no Claude, JSON-RPC/ACP no agy), nunca pela linha de comando. Spawn sem shell.
- Toda ação de agente (editar arquivo, rodar comando) passa pelo cartão de aprovação, salvo se o usuário escolher outro modo.
- O servidor escuta só em 127.0.0.1. Nunca expor na rede sem eu pedir.
- `data/` e `*.db` ficam fora do git.
- "App desktop" = `scripts/abrir.ps1` abrindo o navegador Chromium em modo `--app`. Electron só se eu pedir.

## Visual (parecido com o app do Claude)
- Neutros quentes, tema claro e escuro (tokens em `public/style.css`), roxo só como destaque.
- Fonte do sistema (Segoe UI) no texto; monoespaçada só em código e caminhos.
- Sidebar com projetos (pastas) e conversas; markdown bem renderizado. Detalhes na skill `hub-visual`.

## Git
- Trabalhar sempre em branch (`feat/...`, `fix/...`). Nunca commitar direto na main.
- Um assunto por commit/PR, mensagem em português no padrão `feat:`, `fix:`, `docs:`.
- `npm test` passando antes de cada commit.

## Fluxo
- Depois de mudar a interface, subir com `npm start` e conferir em http://127.0.0.1:3777 (skill `hub-ui-check`). Antes de mexer em `public/`, siga a skill `hub-visual`.
- Roadmap: 1 chat ✅ · 2 pasta de trabalho + aprovação de ações ✅ · 3 navegador (CDP + MCP próprio) ✅ · 4 artefatos + diff visual ✅ · 5 acesso remoto via Tailscale · 6 suporte macOS/Linux.

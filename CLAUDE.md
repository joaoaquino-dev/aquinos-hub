# Aquino's Hub: regras do projeto

App pessoal de IA que roda só em 127.0.0.1 e usa as assinaturas do Claude e do Gemini pelos CLIs oficiais (`claude`, `gemini`). Nunca usar chaves de API.

## Técnico
- Node.js 22.13+ puro. **Sem dependências npm** (use node:http, node:child_process, node:sqlite, node:test).
- Mensagens vão para os CLIs pelo **stdin**, nunca concatenadas no comando (no Windows o spawn usa shell).
- O servidor escuta só em 127.0.0.1. Nunca expor na rede sem eu pedir.
- `data/` e `*.db` ficam fora do git.

## Visual (roxo hacker, sem gradiente genérico de IA)
- Fundo #0B0A10, painel #110F18, borda 1px #241F33, texto #D8D4E3, apagado #6E6884
- Roxo #A855F7 só em destaques. Sem gradientes, cantos retos.
- Fonte monoespaçada em tudo, estilo terminal (`aquino@hub:~$`).

## Git
- Trabalhar sempre em branch (`feat/...`, `fix/...`). Nunca commitar direto na main.
- Um assunto por commit/PR, mensagem em português no padrão `feat:`, `fix:`, `docs:`.
- `npm test` passando antes de cada commit.

## Fluxo
- Depois de mudar a interface, subir com `npm start` e conferir em http://127.0.0.1:3777 (use o Playwright MCP ou a skill webapp-testing).
- Roadmap: 1 chat ✅ · 2 pasta de trabalho + aprovação de ações · 3 navegador (Playwright MCP) · 4 controle de tela + celular via Tailscale.

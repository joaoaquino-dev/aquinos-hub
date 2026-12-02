# Aquino's Hub `>_`

Hub pessoal de IA que roda **só no seu PC** e usa as suas assinaturas do **Claude** e do **Gemini** pelos CLIs oficiais.

## Requisitos
- Node.js **22.13+** (usa `node:sqlite` nativo, sem `npm install`)
- Claude Code: `npm i -g @anthropic-ai/claude-code` e depois `claude` uma vez pra logar
- Gemini CLI: `npm i -g @google/gemini-cli` e depois `gemini` uma vez pra logar

Teste no terminal: `claude -p "oi"` e `gemini -p "oi"`.

## Rodar
```bash
npm start
```
Abra http://127.0.0.1:3777

## Estrutura
- `server.js`: servidor HTTP + streaming (SSE)
- `src/models.js`: chama os CLIs
- `src/db.js`: histórico em SQLite (`data/hub.db`, fora do git)
- `public/`: interface

## Roadmap
1. ✅ Chat com Claude e Gemini + histórico
2. Pasta de trabalho e aprovação de ações pela interface
3. Navegador via Playwright MCP
4. Controle de tela, acesso pelo celular via Tailscale

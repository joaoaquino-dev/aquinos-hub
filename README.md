# >_ aquino's hub

App pessoal de IA que roda só no meu PC (`127.0.0.1:3777`) e junta o **Claude** e o **Gemini** num lugar só, usando as minhas assinaturas pelos CLIs oficiais. Nenhuma chave de API.

## Requisitos

- Node.js 22.13+ (usa `node:sqlite`, nativo). Zero dependências npm.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) instalado e logado: rode `claude` uma vez e faça `/login`.
- CLI do Antigravity (`agy`) instalado e logado com a conta do Google AI Pro. O Gemini CLI não aceita mais contas pessoais ("migrate to the Antigravity suite"), então o modelo `gemini` do Hub roda pelo `agy`.

Se algum CLI não estiver no PATH, aponte o caminho por variável de ambiente: `CLAUDE_BIN` ou `GEMINI_BIN`. O `claude.exe` em `~/.local/bin` e o `agy.exe` em `%LOCALAPPDATA%\agy\bin` são achados sozinhos.

## Como rodar

```powershell
npm start
```

Abra http://127.0.0.1:3777. Testes: `npm test`.

## Como funciona

- `server.js` serve `public/` e a API:
  - `GET /api/models`
  - `GET /api/conversations`, `GET/DELETE /api/conversations/:id`
  - `POST /api/chat {conversationId?, model, message}` → SSE com eventos `start`, `delta`, `end`, `error`
- `src/models.js` chama os CLIs com `spawn`, sempre com a mensagem pelo **stdin**:
  - Claude: `claude -p --output-format stream-json --verbose --include-partial-messages`, lendo os eventos linha a linha. O `session_id` fica salvo na conversa e as próximas mensagens usam `--resume <id>`.
  - Gemini: `agy --input-format stream-json --output-format stream-json -p=`, com a mensagem num JSON pelo stdin. O texto vem de `step_update` do tipo `agent_response`, e o `conversation_id` salvo é usado com `--conversation <id>`.
  - Se a página fecha no meio da resposta, o processo do CLI é encerrado.
- `src/db.js`: histórico em SQLite em `data/hub.db` (fora do git).
- O servidor só escuta em `127.0.0.1` e recusa outros `Host` (proteção contra DNS rebinding).

## Roadmap

1. Chat com Claude e Gemini ✅
2. Pasta de trabalho + aprovação de ações
3. Navegador via Playwright MCP
4. Controle de tela e acesso pelo celular via Tailscale

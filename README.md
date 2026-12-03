# Aquino's Hub

**App desktop local que junta o Claude Code e o Antigravity (Gemini) numa interface só, com projetos por pasta, aprovação de cada ação do agente e zero dependências npm.**

Usa as minhas assinaturas pelos CLIs oficiais (`claude` e `agy`), sem nenhuma chave de API, e roda só no meu PC (`127.0.0.1`).

![Agente pedindo aprovação para editar um arquivo](docs/aprovacao.jpg)

![Resposta com as ações feitas, código e verificação](docs/resultado.jpg)

## O que ele faz

- **Projetos = pastas.** Escolho uma pasta pelo seletor nativo do Windows e cada projeto guarda as próprias conversas, como no Antigravity e no Claude Desktop.
- **Agentes de verdade.** O Claude e o Antigravity leem e editam arquivos, buscam no código, rodam comandos e acessam a web dentro da pasta do projeto.
- **Você aprova cada ação.** Antes de editar um arquivo ou rodar um comando, aparece um cartão com o alvo, a prévia do trecho alterado e os botões **Permitir** / **Negar**. Há também os modos "Aceitar edições" e "Só planejar".
- **Escolha de modelo:** Claude Sonnet, Opus e Haiku; Gemini 4 (Neon, Carbon, Hydrogen) e Claude via Antigravity.
- **Anexos** por botão, colar ou arrastar.
- **Markdown completo** (código com botão copiar, tabelas, listas, citações), renderizado por um parser próprio que escapa todo HTML.
- **Tema claro e escuro**, histórico em SQLite, botão de parar que encerra o processo do agente.
- **Abre como app:** atalho na área de trabalho com ícone próprio, janela sem abas nem barra de endereço. Abrir sobe o servidor (sempre com o código mais novo); fechar a última janela desliga o servidor.

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| Node.js puro, **sem dependências npm** | `node:http`, `node:sqlite`, `node:child_process` e `node:test` bastam. Nada para atualizar, nenhuma superfície de supply chain. |
| CLIs oficiais em vez de API | Usa as assinaturas que já pago (Claude Pro, Google AI Pro), sem custo por token. |
| Protocolos estruturados dos CLIs | Claude Code em `stream-json` com `--permission-prompt-tool stdio`; Antigravity pelo **Agent Client Protocol** (JSON-RPC sobre stdio). Os dois viram o mesmo formato de evento no servidor. |
| Mensagem só pelo **stdin**, `spawn` sem shell | O texto do usuário nunca vira linha de comando: sem injeção de comando. |
| SSE para streaming | Uma resposta HTTP por turno, com eventos `text`, `tool`, `permission`, `end`. Simples de depurar e sem WebSocket. |
| Janela `--app` do navegador em vez de Electron | Experiência de app desktop sem baixar ~100 MB de dependências nem passo de build. |

## Arquitetura

```mermaid
flowchart LR
  UI["Interface<br/>public/ (HTML, CSS, JS)"] -- "POST /api/chat (SSE)" --> S["server.js<br/>node:http"]
  UI -- "POST /api/permission" --> S
  S --> DB[("SQLite<br/>data/hub.db")]
  S -- "stream-json via stdin/stdout" --> C["claude (Claude Code)"]
  S -- "ACP JSON-RPC via stdio" --> A["agy acp (Antigravity)"]
  C & A --> P["Pasta do projeto"]
```

- `src/models.js`: roda um turno do agente e traduz os eventos de cada CLI (`claudeEvents`, `agyEvents`) para um formato único. Pedidos de permissão ficam pendentes até a resposta da interface.
- `server.js`: API REST + SSE, upload de anexos, seletor de pasta nativo e proteção contra DNS rebinding e CSRF.
- `src/db.js`: projetos, conversas, mensagens e as ações de cada resposta, com migração automática de bancos antigos.
- `public/md.js`: markdown → HTML seguro, testado contra XSS.

## Segurança

- Escuta só em `127.0.0.1` e recusa qualquer `Host` diferente (DNS rebinding).
- Ações exigem `Content-Type: application/json` ou header próprio, o que bloqueia formulários de outros sites (CSRF).
- Anexos só são aceitos se estiverem na pasta de uploads do próprio hub.
- Modelo, versão e modo são validados contra listas fixas antes de chegar ao processo.

## Como rodar

Requisitos: Windows, Node.js 22.13+, [Claude Code](https://docs.claude.com/en/docs/claude-code) logado (`claude` e depois `/login`) e o CLI do Antigravity (`agy`) logado. O `claude.exe` em `~/.local/bin` e o `agy.exe` em `%LOCALAPPDATA%\agy\bin` são encontrados sozinhos; em outro lugar, use `CLAUDE_BIN` / `GEMINI_BIN`.

```powershell
npm run atalho
```

Cria o atalho **Aquino's Hub** na área de trabalho e no menu Iniciar. Depois é só abrir pelo atalho. Para desenvolver:

```powershell
npm start
```

```powershell
npm test
```

## Roadmap

1. ✅ Chat com Claude e Gemini, com histórico
2. ✅ Projetos por pasta, aprovação de ações, escolha de modelo, anexos e app desktop
3. Navegador controlado pelo agente (Playwright MCP)
4. Controle de tela e acesso pelo celular via Tailscale

---

Feito por [João Aquino](https://github.com/joaoaquino-dev).

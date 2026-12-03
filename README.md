# Aquino's Hub

> App desktop local que reúne **Claude Code** e **Antigravity (Gemini)** em uma única interface — com projetos por pasta, aprovação granular de ações, histórico unificado em SQLite e **zero dependências npm**.

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/depend%C3%AAncias%20npm-0-0d9488)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
![Platform](https://img.shields.io/badge/SO-Windows-0078D6?logo=windows&logoColor=white)

Usa diretamente as assinaturas locais pelos CLIs oficiais (`claude` e `agy`), sem nenhuma chave de API, rodando 100% em loopback (`127.0.0.1`).

![Agente pedindo aprovação para editar um arquivo](docs/aprovacao.jpg)

![Resposta com as ações feitas, código e verificação](docs/resultado.jpg)

---

## Principais recursos

- **Projetos por pasta com seletor integrado:** navegue por atalhos, unidades, breadcrumbs, pastas recentes e busca por teclado direto no Hub (com fallback para o seletor nativo do Windows). Cada pasta mantém suas próprias conversas.
- **Agentes completos + contexto compartilhado:** Claude Code e Antigravity leem/editam arquivos, buscam no código, rodam comandos e acessam a web dentro do projeto. Você pode alternar de IA na mesma conversa mantendo o histórico sincronizado, e cada conversa lembra o modelo escolhido.
- **Conversas em paralelo (background):** crie novas conversas ou alterne entre chats antigos enquanto outras execuções continuam rodando. A barra lateral exibe um indicador pulsante de atividade e destaca quando uma conversa em segundo plano pede aprovação.
- **Aprovação granular de ações:** antes de editar arquivos ou rodar comandos, um cartão mostra o alvo, a prévia da alteração e os botões **Permitir** / **Negar**. Suporta regras por conversa (**"Sempre permitir \<ação\>"** e **"Permitir tudo"**), mantendo confirmação obrigatória para ações fora da pasta do projeto, além dos modos **Aceitar edições** e **Só planejar**.
- **Painel de uso dos planos:** consulta o `/usage` dos CLIs (sem gastar tokens) e exibe barras de consumo por janela (5h / semanal) com contagem regressiva até a renovação.
- **Importação de histórico sem duplicatas:** em **Configurações → Importar**, traz sessões locais do **Claude Code** (`~/.claude/projects`) e do **Antigravity**, além de exports do **Claude.ai** (`.zip`/`.json`) e **Google Takeout do Gemini** (`.zip`/`.json`/`.html`), com progresso em tempo real via SSE e deduplicação no SQLite.
- **Escolha de IA, modelo e raciocínio:** Claude (Sonnet, Opus, Haiku), Gemini 4 (Neon, Carbon, Hydrogen) e Claude via Antigravity, exibindo o modelo real que respondeu e o total de tokens gastos na conversa.
- **Experiência de app desktop:** anexos por botão/colar/arrastar, parser Markdown próprio seguro contra XSS (código com botão copiar, tabelas, listas, citações), tema claro/escuro e atalho na área de trabalho que sobe o servidor ao abrir e desliga ao fechar a última janela.

---

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| **Node.js puro, zero dependências npm** | `node:http`, `node:sqlite`, `node:child_process`, `node:zlib` e `node:test` resolvem tudo — inclusive o leitor ZIP e o parser Markdown. Zero superfície de supply chain e zero `node_modules`. |
| **CLIs oficiais em vez de API paga** | Reaproveita assinaturas já existentes (Claude Pro / Google AI Pro), sem custo extra por token e sem guardar API keys. |
| **Protocolos estruturados** | Claude Code via `stream-json` + `--permission-prompt-tool stdio`; Antigravity via **Agent Client Protocol (ACP)** em JSON-RPC sobre `stdio`. Ambos são normalizados em um único fluxo de eventos no servidor. |
| **Entrada só por `stdin`, `spawn` sem shell** | O texto do usuário nunca entra na linha de comando — elimina risco de command injection. |
| **SSE para streaming e progresso** | Resposta HTTP por turno com eventos `start`, `text`, `tool`, `tool_done`, `permission`, `model`, `usage`, `limits` e `end` (e `progress`/`done` nas importações). Simples de depurar, sem WebSocket. |
| **Janela `--app` do navegador em vez de Electron** | Experiência nativa sem barra de endereço nem abas, sem empacotar Chromium (~100 MB) nem etapa de build. |

---

## Arquitetura

```mermaid
flowchart LR
  UI["Interface<br/>public/ (HTML, CSS, JS)"] -- "POST /api/chat (SSE)" --> S["server.js<br/>node:http"]
  UI -- "REST / SSE (projetos, uso, importação, permissões)" --> S
  S --> DB[("SQLite<br/>data/hub.db")]
  S -- "stream-json via stdio" --> C["claude (Claude Code)"]
  S -- "ACP JSON-RPC via stdio" --> A["agy acp (Antigravity)"]
  C & A --> P["Pasta do projeto"]
```

### Estrutura do projeto

- `server.js`: servidor HTTP (`127.0.0.1`), API REST + SSE, upload de anexos, permissões pendentes, importação e proteção contra DNS rebinding/CSRF.
- `src/models.js`: executa turnos dos agentes e traduz eventos dos dois CLIs (`claudeEvents`, `agyEvents`) para um contrato único, com detecção de escopo fora do projeto.
- `src/db.js`: persistência em `node:sqlite` (projetos, conversas, mensagens, ferramentas e metadados), migrações automáticas e deduplicação de importações.
- `src/usage.js`: consulta e faz cache das janelas de uso dos planos do Claude e do Antigravity.
- `src/fs.js`: navegação segura de diretórios para o seletor de pastas integrado (`/api/fs/list`).
- `src/importer.js` & `src/zip.js`: importadores para Claude Code, Claude.ai, Antigravity e Gemini Takeout, com leitor ZIP nativo (`STORE`/`DEFLATE`).
- `public/app.js` & `public/md.js`: interface SPA sem frameworks, gerenciamento de múltiplas conversas em background e parser Markdown seguro contra XSS.
- `test/`: suíte com `node:test` cobrindo modelos/protocolos, parser Markdown, uso dos planos, navegador de pastas e importadores.

---

## Segurança

- Escuta exclusivamente em `127.0.0.1` e bloqueia qualquer cabeçalho `Host` diferente (proteção contra DNS rebinding).
- Rotas `POST` exigem `Content-Type: application/json` ou cabeçalho customizado (`X-File-Name`), impedindo requisições cross-site via `<form>` (CSRF).
- Anexos são aceitos somente dentro da pasta `data/uploads` gerenciada pelo próprio Hub.
- Modelo, variante, modo e nível de raciocínio são validados contra listas fixas antes de acionar qualquer processo filho.
- Todo HTML de entrada é escapado pelo parser Markdown (`public/md.js`), e links permitem apenas `http:`, `https:` e `mailto:`.

---

## Como rodar

### Requisitos
- **Windows** com **Node.js 22.13+** (necessário para `node:sqlite`).
- [Claude Code](https://docs.claude.com/en/docs/claude-code) autenticado (`claude` → `/login`) e/ou CLI do **Antigravity** (`agy`) autenticado.
- Os binários em `~/.local/bin/claude.exe` e `%LOCALAPPDATA%\agy\bin\agy.exe` são detectados automaticamente; para caminhos customizados, defina `CLAUDE_BIN` / `GEMINI_BIN`.

### Uso diário (atalho desktop)
```powershell
npm run atalho
```
Cria o atalho **Aquino's Hub** na Área de Trabalho e no Menu Iniciar. Abrir o atalho inicia o servidor automaticamente; fechar a última janela encerra o processo.

### Desenvolvimento e testes
```powershell
npm start   # sobe em http://127.0.0.1:3777
npm test    # executa a suíte completa com node:test
```

---

## Roadmap

- [x] Chat com Claude Code e Antigravity (Gemini) com histórico em SQLite e contexto compartilhado
- [x] Projetos por pasta com seletor integrado, aprovação granular de ações, anexos e app desktop
- [x] Painel de uso dos planos (`/usage`) e contabilização de tokens por conversa
- [x] Importação de histórico (Claude Code, Claude.ai, Antigravity e Gemini Takeout) com deduplicação
- [x] Múltiplas conversas rodando em background sem travar a interface
- [ ] Notificações nativas do sistema e alerta sonoro ao concluir respostas/aprovações
- [ ] Navegador controlado pelo agente (Playwright MCP)
- [ ] Acesso remoto seguro via Tailscale

---

Feito por [João Aquino](https://github.com/joaoaquino-dev).

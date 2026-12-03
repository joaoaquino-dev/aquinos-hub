# Aquino Code

> App desktop local de IA que reúne **Claude Code** e **Antigravity (Gemini)** em uma única interface — com projetos por pasta, aprovação granular com diff visual, artefatos com preview seguro, navegador integrado controlado pela IA, histórico em SQLite e **zero dependências npm**.

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/depend%C3%AAncias%20npm-0-0d9488)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
[![CI](https://github.com/joaoaquino-dev/aquinos-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/joaoaquino-dev/aquinos-hub/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/SO-Windows-0078D6?logo=windows&logoColor=white)
![License: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-6366f1)

Usa diretamente as assinaturas locais pelos CLIs oficiais (`claude` e `agy`), sem nenhuma chave de API, rodando 100% em loopback (`127.0.0.1`).

![Aprovação granular com diff visual linha-a-linha (tema escuro)](docs/aprovacao.jpg)

![Resposta com código, verificação e opções clicáveis no chat (tema claro)](docs/resultado.jpg)

![Painel de Artefatos com preview HTML isolado ao lado da conversa](docs/artefatos.jpg)

---

## Principais recursos

- **Projetos por pasta e menção de arquivos:** seletor integrado com atalhos, unidades, breadcrumbs, pastas recentes e fallback nativo do Windows. Cada pasta mantém suas conversas, instruções próprias e busca/menção rápida de arquivos do projeto.
- **Agentes completos + contexto compartilhado:** Claude Code e Antigravity leem/editam arquivos, buscam no código, rodam comandos e acessam a web dentro do projeto. Alterne de IA na mesma conversa preservando o histórico sincronizado e o modelo escolhido por chat.
- **Aprovação granular com diff visual:** antes de editar arquivos ou rodar comandos, um cartão exibe o alvo, **diff linha-a-linha** (para `Edit` / `Write`) e os botões **Permitir** / **Negar**, com regras por conversa (**"Sempre permitir \<ação\>"** e **"Permitir tudo"**), alerta para ações fora da pasta do projeto e modos **Pedir aprovação**, **Aceitar edições**, **Turbo** e **Só planejar**.
- **Painel de Artefatos com preview seguro:** extrai blocos de código das respostas e abre um painel lateral com preview isolado em `iframe` (`srcdoc` sandbox) para **HTML**, **SVG** e **Markdown**, além de biblioteca de artefatos da conversa e download direto.
- **Navegador integrado controlado pela IA:** abre Chrome, Edge ou Brave com perfil dedicado via **CDP** + servidor **MCP próprio** (`src/browser-mcp.js`), com streaming da tela ao vivo no painel lateral e alternância entre controle da IA e controle manual.
- **Central de Extensões:** gerencie conectores **MCP** (com presets para Playwright, Context7 e Filesystem), **skills** e **plugins** dos CLIs direto na interface.
- **Conversas em paralelo e fila de mensagens:** execute vários chats simultaneamente em segundo plano, enfileire mensagens ou envie instruções em tempo real enquanto o agente ainda está rodando.
- **Notificações nativas do Windows:** helper WinForms (`NotifyIcon`) fora do navegador que traz a janela do Aquino Code para frente ao clicar na notificação (com fallback para Web Notifications e alertas sonoros).
- **Produtividade no chat:**
  - **Opções clicáveis** automáticas quando o agente faz perguntas com alternativas (`[1]`, `[2]`, ...), com suporte a múltiplas perguntas e observação opcional.
  - **Busca global (`Ctrl+K`)**, geração automática de títulos, fixar/renomear/arquivar/arrastar conversas entre projetos, editar, regenerar e ramificar mensagens, exportar conversa para **Markdown (`.md`)** e reinício seguro do servidor (`Ctrl+R`).
- **Painel de uso dos planos e importação sem duplicatas:** consulta o `/usage` dos CLIs (sem gastar tokens) com contagem regressiva por janela (5h / semanal) e importa sessões do **Claude Code**, **Claude.ai**, **Antigravity** e **Google Takeout do Gemini** via leitor ZIP nativo com progresso em SSE e deduplicação no SQLite.
- **Experiência de app desktop:** anexos por botão/colar/arrastar (com preview de imagens e lightbox), parser Markdown seguro contra XSS, tema claro/escuro e atalho na Área de Trabalho que sobe o servidor ao abrir e encerra ao fechar a última janela.

---

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| **Node.js puro, zero dependências npm** | `node:http`, `node:sqlite`, `node:child_process`, `node:zlib` e `node:test` resolvem tudo — inclusive leitor ZIP, parser Markdown, diff LCS e servidor MCP. Zero superfície de supply chain e zero `node_modules`. |
| **CLIs oficiais em vez de API paga** | Reaproveita assinaturas já existentes (Claude Pro / Google AI Pro), sem custo extra por token e sem armazenar API keys. |
| **Protocolos estruturados** | Claude Code via `stream-json` + `--permission-prompt-tool stdio`; Antigravity via **Agent Client Protocol (ACP)** em JSON-RPC sobre `stdio`. Ambos normalizados em um único contrato de eventos no servidor. |
| **Navegador via CDP + MCP próprio** | Controle real de Chrome/Edge/Brave sem instalar Playwright nem empacotar binários extras, expondo ferramentas de navegação via `src/browser-mcp.js`. |
| **Entrada só por `stdin`, `spawn` sem shell** | O texto do usuário nunca entra na linha de comando — elimina risco de command injection. |
| **SSE para streaming, notificações e progresso** | Eventos em tempo real (`start`, `text`, `tool`, `tool_done`, `permission`, `model`, `usage`, `limits`, `end`, além de streams dedicados para importação, navegador e notificações nativas) sem complexidade de WebSocket. |
| **Janela `--app` + helper WinForms em vez de Electron** | Experiência nativa sem barra de endereço e com notificações do Windows que focam a janela correta, sem empacotar Chromium (~100 MB) nem etapa de build. |

---

## Arquitetura

```mermaid
flowchart LR
  UI["Interface SPA<br/>public/ (HTML, CSS, JS)"] -- "POST /api/chat (SSE)" --> S["server.js<br/>node:http (127.0.0.1)"]
  UI -- "REST / SSE (projetos, uso, importação, extensões, browser, notify)" --> S
  S --> DB[("SQLite<br/>data/hub.db")]
  S -- "stream-json via stdio" --> C["claude (Claude Code)"]
  S -- "ACP JSON-RPC via stdio" --> A["agy acp (Antigravity)"]
  C & A --> P["Pasta do projeto"]
  C & A -- "MCP stdio" --> BMCP["src/browser-mcp.js"]
  BMCP --> S
  S -- "CDP" --> B["Chrome / Edge / Brave"]
  S -- "stdio JSON" --> WN["scripts/notify-helper.ps1<br/>(WinForms NotifyIcon)"]
```

### Estrutura do projeto

- `server.js`: servidor HTTP (`127.0.0.1`), API REST + SSE, upload e preview seguro de anexos, permissões pendentes, fila/injeção ao vivo, importação e proteção contra DNS rebinding/CSRF.
- `src/models.js`: executa turnos dos agentes e traduz eventos dos dois CLIs (`claudeEvents`, `agyEvents`) para um contrato único, com detecção de escopo fora do projeto.
- `src/db.js`: persistência em `node:sqlite` (projetos, conversas, mensagens, ferramentas, metadados e busca full-text), migrações automáticas e deduplicação de importações.
- `src/browser.js` & `src/browser-mcp.js`: automação de navegador via CDP com streaming de tela e servidor MCP stdio próprio para os agentes.
- `src/extensions.js`: gestão de conectores MCP (presets + customizados), skills e plugins dos CLIs.
- `src/usage.js`: consulta e cache das janelas de uso dos planos do Claude e do Antigravity.
- `src/fs.js`: navegação segura de diretórios (`/api/fs/list`) e indexação rápida de arquivos do projeto (`/api/projects/:id/files`).
- `src/importer.js` & `src/zip.js`: importadores para Claude Code, Claude.ai, Antigravity e Gemini Takeout, com leitor ZIP nativo (`STORE`/`DEFLATE`).
- `src/titles.js`, `src/settings.js` & `src/win-notify.js`: geração automática de títulos, configurações/limpeza de cache e ponte para notificações nativas do Windows.
- `public/`: SPA sem frameworks (`app.js`, `style.css`, `md.js`, `artifacts.js`, `diff.js`, `choices.js`, `queue.js`, `export.js`, `notify.js`).
- `scripts/`: inicialização em modo `--app` (`abrir.ps1`), instalação de atalhos (`instalar-atalho.ps1`) e helper de notificações WinForms (`notify-helper.ps1`).
- `test/`: suíte com `node:test` (80 testes) cobrindo modelos/protocolos, parser Markdown, artefatos, diff, opções clicáveis, fila, títulos, uso dos planos, extensões, navegador/configurações, notificações, navegador de pastas e importadores.

---

## Segurança

- Escuta exclusivamente em `127.0.0.1` e bloqueia qualquer cabeçalho `Host` diferente (proteção contra DNS rebinding).
- Rotas `POST` exigem `Content-Type: application/json` ou cabeçalho customizado (`X-File-Name`), impedindo requisições cross-site via `<form>` (CSRF).
- Anexos e previews de imagem são restritos à pasta `data/uploads` com validação de UUID, extensão e bloqueio de path traversal.
- Modelo, variante, modo e nível de raciocínio são validados contra listas fixas antes de acionar qualquer processo filho.
- Todo HTML de entrada é escapado pelo parser Markdown (`public/md.js`), links permitem apenas `http:`, `https:` e `mailto:`, e previews de artefatos rodam em `iframe` com `sandbox` isolado.

---

## Como rodar

### Requisitos
- **Windows** com **Node.js 22.13+** (necessário para `node:sqlite`).
- [Claude Code](https://docs.claude.com/en/docs/claude-code) autenticado (`claude` → `/login`) e/ou CLI do **Antigravity** (`agy`) autenticado.
- Os binários em `~/.local/bin/claude.exe` e `%LOCALAPPDATA%\agy\bin\agy.exe` são detectados automaticamente; para caminhos customizados, defina `CLAUDE_BIN` / `GEMINI_BIN`.

### Instalação
```powershell
git clone https://github.com/joaoaquino-dev/aquinos-hub.git
cd aquinos-hub
```

### Uso diário (atalho desktop)
```powershell
npm run atalho
```
Cria o atalho **Aquino Code** na Área de Trabalho e no Menu Iniciar. Abrir o atalho inicia o servidor automaticamente; fechar a última janela encerra o processo.

### Desenvolvimento e testes
```powershell
npm start   # sobe em http://127.0.0.1:3777
npm test    # executa a suíte completa (80 testes com node:test)
```

---

## Roadmap

- [x] Chat com Claude Code e Antigravity (Gemini) com histórico em SQLite e contexto compartilhado
- [x] Projetos por pasta com seletor integrado, instruções customizadas, aprovação granular e app desktop
- [x] Painel de uso dos planos (`/usage`) e contabilização de tokens por conversa
- [x] Importação de histórico (Claude Code, Claude.ai, Antigravity e Gemini Takeout) com deduplicação
- [x] Múltiplas conversas em background, fila de mensagens e envio em tempo real
- [x] Notificações nativas do Windows (WinForms) e alertas sonoros
- [x] Navegador integrado controlado pelo agente (CDP + servidor MCP próprio) e central de extensões
- [x] Painel de artefatos com preview seguro, diff visual de edições e opções clicáveis no chat
- [ ] Acesso remoto seguro via Tailscale (uso pelo celular)
- [ ] Suporte a macOS e Linux

---

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE) para mais detalhes.

Feito por [João Aquino](https://github.com/joaoaquino-dev).

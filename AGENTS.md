# Aquino Code: contexto do projeto

Fonte única de contexto para o Claude (`CLAUDE.md` importa este arquivo) e para o Antigravity/`agy` (lê `AGENTS.md`). Mantenha **abaixo de 200 linhas**: só o que muda o comportamento do agente. Detalhe longo vai em skill.

## O que é
App desktop pessoal de IA que roda só em 127.0.0.1 e usa as assinaturas do Claude e do Google pelos CLIs oficiais (`claude` e `agy`). Nunca usar chaves de API. Dono: João Aquino, vai usar por muitos anos: priorize clareza e manutenção sobre atalhos.

## Regras técnicas
- Node.js 22.13+ puro. **Sem dependências npm** (`node:http`, `node:child_process`, `node:sqlite`, `node:test`).
- Mensagens vão para os CLIs pelo **stdin** (stream-json no Claude, JSON-RPC/ACP no agy), nunca pela linha de comando. Spawn sem shell.
- Toda ação de agente (editar arquivo, rodar comando) passa pelo cartão de aprovação, salvo se o usuário escolher outro modo.
- Servidor só em 127.0.0.1. Nunca expor na rede sem pedido explícito.
- `data/` e `*.db` ficam fora do git.
- "App desktop" = `scripts/abrir.ps1` abrindo Chromium em `--app`. Electron só se pedirem.

## Mapa do código
- `server.js`: HTTP, rotas, ciclo dos CLIs (start/steer/kill), seletor de pasta.
- `src/models.js`: descoberta e chamada dos CLIs `claude` e `agy` (cada um com seu protocolo).
- `src/db.js`: SQLite (conversas, mensagens, rebobinar/editar, tabela `memories`).
- `src/memory-search.js` + `src/memory-recall.js`: memória central. Índice FTS5 (`memory_fts`) mantido por triggers em `messages` e `memories`, busca por assunto entre conversas e IAs, fatos do usuário (`memory_facts`). Conversa de projeto só vê o próprio projeto e as soltas.
- `src/memory.js`: memória compartilhada (bloco injetado no 1º turno de cada sessão de CLI + resumo automático da conversa parada). Global fica no `~/.aquino/perfil.md` via `src/profile.js` e `scripts/sync-perfil.js` (Claude, Antigravity e Codex).
- `src/extensions.js`: skills, conectores MCP e plugins; lê `.claude/skills` e `.agents/skills`.
- `src/browser.js` + `src/browser-mcp.js`: navegador ao vivo via CDP e o servidor MCP próprio.
- `src/settings.js`: configurações (incl. `agent.systemPrompt`). `src/usage.js`: uso dos planos via `/usage`.
- `src/files.js` + `src/docx.js`: arquivos locais visualizáveis (tabela `conversation_files`, só registrados abrem) e prévia aproximada de DOCX. `src/docx-write.js`: gera .docx (exportar conversa/artefato).
- `src/importer.js`: importa históricos do Claude/Gemini. `src/fs.js`: validação de caminhos. `src/titles.js`, `src/zip.js`, `src/win-notify.js`.
- `public/`: interface sem build (`app.js`, `style.css`, `diff.js`, `artifacts.js`, `choices.js`, `md.js`, `queue.js`).
- `test/`: um `*.test.js` por módulo (`npm test`).
- `scripts/`: `abrir.ps1`, `instalar-atalho.ps1`, `sync-skills.js`.

## Visual
Preto com profundidade visível (superfícies em camadas, realce de 1px no topo, poço para entrada), sem vidro, gradiente nem brilho colorido. Única cor: `--signal` (brasa, estado vivo). Tokens em `public/style.css`, escuro padrão. Referência: Zed/Linear. Antes de mexer em `public/`, use a skill `hub-visual`.

## Fluxo
- Branch sempre (`feat/...`, `fix/...`, `docs/...`), nunca commit direto na `main`. Um assunto por commit/PR, mensagem em português (`feat:`, `fix:`, `docs:`). `npm test` passando antes de commitar. Passo a passo na skill `hub-release`.
- Depois de mudar a interface: `npm start` e conferir em http://127.0.0.1:3777 (skill `hub-ui-check`).
- Roadmap: 1 chat ✅ · 2 pasta + aprovação ✅ · 3 navegador (CDP + MCP) ✅ · 4 artefatos + diff ✅ · 5 acesso remoto via Tailscale · 6 macOS/Linux.

## Eficiência (vale para qualquer agente)
- Procure com busca (`grep`/glob) antes de abrir arquivos; leia só o trecho necessário. Não releia o que não mudou.
- Filtre a saída de testes e git no próprio comando. Não cole código que já está no diff.
- Prefira o menor diff que resolve a causa raiz. Rode só o teste afetado durante o trabalho e `npm test` completo antes do commit.
- Subagentes só para pesquisa ampla; para 1–2 arquivos, busque direto.

## Skills: manutenção
- Escreva e edite skills **só em `.claude/skills/`**. `.agents/skills/` é cópia gerada para o Antigravity: rode `node scripts/sync-skills.js` depois de editar (o `npm test` falha se estiver defasada).
- Transforme em skill toda tarefa que o João pedir pela segunda vez.

## Memória e automelhoria
- Quando o João corrigir um jeito de trabalhar ou confirmar uma abordagem não óbvia, registre a regra com o motivo em vez de repetir o erro. Os dois modelos compartilham o mesmo aprendizado:
  - Sobre o João ou o jeito de trabalhar (vale em qualquer projeto): `~/.aquino/perfil.md`, seção "Aprendizados", e depois `node scripts/sync-perfil.js` (propaga para Claude e Antigravity).
  - Sobre este projeto: seção "Aprendizados" abaixo, neste arquivo.
- Não registre o que o código ou o git já mostram.

## Aprendizados
<!-- Uma linha por regra: "- regra (motivo)". Mantenha curto. -->
- Trigger do SQLite só com SQL puro (sem `db.function`): outro processo, como a versão antiga do app aberta, escreve no mesmo banco e quebraria. Nunca importe `src/db.js` fora do teste sem `HUB_DATA`: ele migra o banco real (2026-12-22).
- Chamada auxiliar ao `claude` (título, resumo, cota) sempre com `--restricted --strict-mcp-config --no-session-persistence`: sem isso um resumo curto entrou com 23 mil tokens em vez de 3 mil, e a cota gravou mais de 6 mil sessões. Evento frequente nunca dispara consulta de cota (2026-12-24).

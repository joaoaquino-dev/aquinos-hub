---
name: hub-visual
description: Design system do Aquino's Hub (visual parecido com o app desktop do Claude, tema claro/escuro). Use SEMPRE antes de criar ou mudar qualquer coisa em public/ (HTML, CSS, JS de interface), ao adicionar telas, botões, estados ou componentes novos, ou quando pedirem para deixar o app mais bonito, polido ou consistente.
---

# Visual do Aquino's Hub

Referência: apps desktop de IA (Claude Desktop, ChatGPT, Antigravity). Calmo, neutros quentes, muito respiro, roxo só como destaque. Bonito aqui = **consistente e contido**.

## Tokens (já em `public/style.css`, nos dois temas)

| var | uso |
|---|---|
| `--bg` | fundo da área de conversa |
| `--side` | sidebar |
| `--surface` | composer, cartões, linhas de ferramenta |
| `--hover` | hover e item ativo |
| `--border` | toda borda (1px) |
| `--text` / `--muted` | texto principal / secundário |
| `--user` | balão da mensagem do usuário |
| `--code` | fundo de código |
| `--accent` | roxo: botão enviar, foco, link, cartão de permissão |
| `--ok` / `--danger` / `--warn` | só status |

Cor nova ou hex solto fora dos blocos `:root`/`[data-theme]`: **não**. Toda cor nova entra nos dois temas.

## Regras

- Fonte do sistema (Segoe UI) em tudo; monoespaçada só em código, caminhos e comandos.
- Cantos arredondados: 6-8px em botões e itens, 10-12px em cartões, 18px no composer e no balão.
- Sem gradiente. Sombra só a do composer.
- Ícones: SVG de traço do objeto `ICONS` em `public/app.js` (estilo lucide, 2px). Nada de biblioteca externa.
- Texto da interface em português, frase normal ("Nova conversa", "Permitir", "Negar").
- Coluna de conversa com no máximo 768px, centralizada.

## Componentes

- **Sidebar**: marca, "Nova conversa", seção Projetos (pasta → conversas dentro) e Conversas soltas; ações (+, ×) aparecem no hover.
- **Mensagem do usuário**: balão `--user` à direita. **Resposta**: sem balão, rótulo com o nome do modelo, markdown de `public/md.js`.
- **Ferramenta**: linha `.tool` com nome amigável (`TOOL_NAMES`), alvo em mono com reticências e status (executando, feito, falhou, negado, interrompido).
- **Permissão**: cartão `.permission` com borda `--accent`, alvo, "Detalhes" com o JSON e botões Permitir/Negar. Some depois da resposta.
- **Carregando**: ponto roxo pulsando no fim da resposta; spinner só na linha de ferramenta.
- **Erro**: texto `--danger` dentro da resposta, sem modal.

## Estados obrigatórios

1. `:hover` sutil (fundo `--hover`).
2. `:focus-visible` com outline `--accent` (o app é usado no teclado).
3. `:disabled` com opacidade reduzida.
4. Animações desligadas em `prefers-reduced-motion: reduce`.

## Código

- Texto vindo de modelo ou usuário: `textContent`, ou `render()` do `md.js` (que escapa tudo). Nunca `innerHTML` com texto cru.
- Sem framework, sem CDN, sem fonte remota.
- Ajuste o CSS existente antes de criar classe nova; apague regra que ficou sem uso.

## Antes de dizer que terminou

Rode a skill `hub-ui-check`: os dois temas, foco visível no teclado, nada quebrando em 375px.

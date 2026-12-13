---
name: hub-visual
description: Design system do Aquino Code (preto, minimalista, profissional, tema escuro padrão e claro). Use SEMPRE antes de criar ou mudar qualquer coisa em public/ (HTML, CSS, JS de interface), ao adicionar telas, botões, estados ou componentes novos, ou quando pedirem para deixar o app mais bonito, polido ou consistente.
---

# Visual do Aquino Code

Direção: ferramenta de trabalho séria, preta, calma. Referência de postura: Claude Code e Codex (densidade, hierarquia, nenhum enfeite). Bonito aqui = **contido e consistente**. O João rejeitou a estética "cara de IA": nada de aurora, vidro, gradiente, brilho ou cor neon.

## Tokens (`public/style.css`, nos dois temas)

| var | uso |
|---|---|
| `--bg` | fundo da conversa (#0b0b0c no escuro) |
| `--side` | sidebar |
| `--surface` | composer, cartões, linhas de ferramenta (sólido) |
| `--hover` | hover e item ativo |
| `--border` / `--border-strong` | toda borda (1px) |
| `--text` / `--muted` | texto principal / secundário |
| `--user` | balão do usuário (sólido) |
| `--code` | fundo de código |
| `--accent` | monocromático: o próprio texto (claro no escuro, preto no claro). Botão enviar, foco, estado ativo |
| `--ok` / `--danger` / `--warn` | só status |

Cor nova ou hex solto fora dos blocos `:root`/`[data-theme]`: **não**. Toda cor nova entra nos dois temas. `--accent-2`, `--accent-glow` e `--specular` existem só por compatibilidade e valem transparente/igual ao accent.

## Proibido

`backdrop-filter`, `linear-gradient`/`radial-gradient` decorativo, `box-shadow` com brilho colorido, texto em gradiente, blobs/aurora/grade de pontos, pílula de status pulsando, ícones coloridos de marca no meio da interface, animação de flutuar. Profundidade vem de camadas de superfície + borda fina + sombra preta discreta (`--shadow-soft`, `--shadow-elev`).

## Regras

- Fonte do sistema (Segoe UI) em tudo; mono só em código, caminhos e comandos.
- Raios: 8px em botões e itens, 12px em cartões, 18-20px no composer.
- Ícones: SVG de traço do objeto `ICONS` em `public/app.js` (estilo lucide, 2px). Sem biblioteca externa.
- Texto da interface em português, frase normal. Sem travessão.
- Coluna de conversa com no máximo 780px, centralizada.
- Tema escuro é o padrão; o claro é um espelho neutro (mesma estrutura, sem cor extra).

## Estados obrigatórios

1. `:hover` sutil (fundo `--hover`).
2. `:focus-visible` com outline `--accent`.
3. `:disabled` com opacidade reduzida.
4. Animações desligadas em `prefers-reduced-motion: reduce`.

## Código

- Texto de modelo ou usuário: `textContent` ou `render()` do `md.js`. Nunca `innerHTML` com texto cru.
- Sem framework, sem CDN, sem fonte remota.
- Ajuste o CSS existente antes de criar classe nova; apague regra sem uso.

## Antes de dizer que terminou

Rode a skill `hub-ui-check`: os dois temas, foco visível no teclado, nada quebrando em 375px.

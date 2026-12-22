---
name: hub-visual
description: Design system do Aquino Code (preto, profundidade por camadas, minimalista e profissional; escuro padrão e claro). Use SEMPRE antes de criar ou mudar qualquer coisa em public/ (HTML, CSS, JS de interface), ao adicionar telas, botões, estados ou componentes novos, ou quando pedirem para deixar o app mais bonito, polido ou consistente.
---

# Visual do Aquino Code

Direção: ferramenta de trabalho séria, preta, densa e precisa. Referência: Zed e Linear no escuro, com a postura do Claude Code e do Codex. O João rejeitou a estética "cara de IA" (aurora, vidro, gradiente, neon) e também a versão chapada que só trocou a cor: **a profundidade precisa ser visível**, sem enfeite.

## Profundidade (o "3D" do app)

Quatro níveis de superfície, cada um um pouco mais claro: `--bg` (canvas) < `--side` < `--surface` (painéis) < `--surface-2` (controles). Três sombras prontas:

- `--shadow-raise`: elemento elevado (botão, chip, cartão, select). Inclui o realce branco de 1px no topo (`--specular`) mais sombra preta em camadas.
- `--shadow-well`: poço rebaixado (campo de texto do composer). Usa `--well` de fundo.
- `--shadow-soft` / `--shadow-elev`: popovers e diálogos.

Estado pressionado: `transform: translateY(1px)` + sombra interna. O realce branco de topo é permitido; brilho colorido não.

## Tokens (`public/style.css`, nos dois temas)

| var | uso |
|---|---|
| `--bg` / `--side` / `--surface` / `--surface-2` | os quatro níveis |
| `--hover` | hover e item ativo |
| `--well` | fundo rebaixado de entrada de texto |
| `--border` / `--border-strong` | toda borda (1px) |
| `--text` / `--muted` | texto principal / secundário |
| `--user` | balão do usuário |
| `--code` | fundo de código |
| `--accent` | monocromático: a cor do texto. Botão enviar, foco |
| `--signal` | **a única cor do app (brasa laranja)**: significa "vivo ou pede atenção" (IA executando, microfone gravando, ponto de conversa ativa, cartão de permissão). Não usar como decoração |
| `--ok` / `--danger` / `--warn` | só status. `--warn` (dourado) é o Modo Turbo e avisos; fica distinto da brasa |

Cor nova ou hex solto fora dos blocos `:root`/`[data-theme]`: **não**. Toda cor nova entra nos dois temas.

## Proibido

`backdrop-filter`, `linear-gradient`/`radial-gradient` decorativo, `box-shadow` com brilho colorido, texto em gradiente, blobs/aurora/grade de pontos, pílula de status pulsando, ícones de marca coloridos ou em bloco colorido, animação de flutuar, saudação gigante com chips de sugestão.

## Regras

- Fonte do sistema (Segoe UI); mono só em código, caminhos e comandos.
- Cantos curtos: 7-8px em botões, chips e selects; 10-12px em cartões e campos; 26px no composer (superfície única, como Claude, ChatGPT e Gemini).
- Ícones: SVG de traço do objeto `ICONS` em `public/app.js` (lucide, 2px). As marcas das IAs são `public/ai-claude.svg` (raios) e `public/ai-gemini.svg` (estrela de 4 pontas), brancas e sem fundo; no tema claro o CSS inverte.
- Logo: `public/icon.svg` (bloco escuro chanfrado com A claro em relevo e barra em brasa). O `.ico`, o favicon e os PNGs são gerados por `scripts/instalar-atalho.ps1`, que desenha o mesmo logo em GDI: mudou o SVG, mude o script e rode-o.
- Topo compacto: breadcrumb (`Projeto / Título`) + branch Git à esquerda; tokens, aprovação, `Artefatos`, `Navegador` e menu `...` à direita, todos sem caixa (fundo só no hover). Lateral em linhas planas (ícone + texto, sem botão elevado). Início: saudação de uma linha e composer no centro; atalhos, "Onde parei" e projetos ficam logo abaixo do composer, em `#home-below` (área de trabalho, sem chips de sugestão genérica). Ao enviar a primeira mensagem o composer desliza até o rodapé (`glideFrom` em `app.js`).
- Composer unificado: IA + modelo + raciocínio num único botão com popover customizado (atalhos `Alt+1` / `Alt+2`), sem múltiplos `<select>` nativos lado a lado. O campo de texto não tem caixa própria dentro do composer; os controles da barra não têm borda.
- Texto da interface em português, frase normal. Sem travessão.
- Coluna de conversa com no máximo 780px, centralizada.

## Estados obrigatórios

1. `:hover` sutil (fundo `--hover` ou borda `--border-strong`).
2. `:focus-visible` com outline `--accent`.
3. `:disabled` com opacidade reduzida.
4. Animações desligadas em `prefers-reduced-motion: reduce`.

## Código

- Texto de modelo ou usuário: `textContent` ou `render()` do `md.js`. Nunca `innerHTML` com texto cru.
- Sem framework, sem CDN, sem fonte remota.
- Seta de `select`: variável `--chev`. Não use o atalho `background:` num select (zera a seta); use `background-color`.
- Teste a interface com `HUB_DATA` apontando para uma cópia temporária do `data/` (nunca no banco real: clicar na UI altera conversas).

## Antes de dizer que terminou

Rode a skill `hub-ui-check`: os dois temas, uma conversa real (topo, cartão de permissão), foco visível no teclado e 375px.

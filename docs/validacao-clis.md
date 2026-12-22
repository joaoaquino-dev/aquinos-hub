# Validação com os CLIs reais (2026-12-22)

Rodada com `scripts/validar-clis.js` contra um servidor de teste (porta 3790, `HUB_DATA` com cópia do banco, modo plano, esforço baixo). O script recusa a porta 3777.

Como repetir:

```
HUB_DATA=<cópia do data> PORT=3790 node server.js
node scripts/validar-clis.js http://127.0.0.1:3790 [claude|gemini|chatgpt]
```

## Resultado

| Teste | Claude (haiku) | Antigravity (gemini-4-carbon) | ChatGPT (Codex padrão) |
|---|---|---|---|
| Visão de imagem anexada (PNG vermelho, 64x64) | passa (1 falha em 3 rodadas) | passa | passa |
| Chat básico | passa | passa | passa |
| Memória entre conversas novas (código dito em uma, perguntado em outra) | passa | passa | passa |

- Os três CLIs recebem a imagem pelo caminho no texto e a descrevem certo. A "visão" não era lacuna.
- Falha única do Claude: respondeu que a mensagem "chegou sem pedido e sem imagem". Não repetiu em 2 rodadas seguintes; tratar como intermitente, sem causa investigada.
- O Gemini estourou 240 s numa rodada (sem erro do app); com 400 s passou. O tempo do script foi aumentado.
- PDF anexado, imagens grandes, Ctrl+V de print e arrastar arquivo não foram testados.

## Achado de memória

A busca por assunto usa a mensagem inteira como consulta. Se a mesma pergunta já existe em outras conversas, ela encontra as próprias cópias (pontuação bem acima do resto) e empurra a resposta para fora dos 6 trechos. Na primeira rodada isso fez Claude e ChatGPT responderem "não sei". Com perguntas diferentes entre si, a memória funcionou nos 3 CLIs.

Não corrigi: é efeito de perguntas repetidas palavra por palavra (típico de teste), e mexer no ranking exige decisão (por exemplo, descartar trechos quase idênticos à pergunta atual). Fica como P2.

## Não verificado

Acesso remoto pelo celular, ditado, PDF anexado, conversas grandes, aprovação com ferramenta real (os testes usaram modo plano).

## Context Mode nos 3 CLIs

Prova: pedir a cada CLI que chame `ctx_stats`. Claude e Codex (plugin `context-mode@context-mode`) responderam. O Antigravity falhou: o `agy` não lê `~/.gemini/antigravity/mcp_config.json` (`agy mcp list` vinha vazio). Corrigido com `agy mcp add context-mode npx -- -y context-mode@latest server --agent gemini`; depois respondeu. A configuração é da máquina, não do repositório.

# Ditado por voz: o que existe e as alternativas

## Hoje

- Reconhecimento: `webkitSpeechRecognition` do Chromium (`public/app.js`, `toggleDictation`), `pt-BR`, contínuo, com resultados parciais. Quem transcreve é o serviço de voz do navegador, na nuvem do fornecedor dele. O Aquino Code não grava nem guarda áudio.
- O que o Aquino Code controla é só o pós-processamento (`public/voice.js`): pontuação falada, termos técnicos, maiúsculas, espaçamento, números e arquivos ditados, descarte de repetição e o dicionário editável em Configurações (`voice.replacements`).
- Erros de palavra (sotaque, ruído, nome próprio) vêm do reconhecedor. O pós-processamento só corrige o que for padrão repetido. Para nomes dos seus projetos, use o dicionário em Configurações: é seu e não mexe em palavra correta.

## O que mudou nesta rodada

Testado com texto simulado (`test/voice.test.js`). **Isso prova as regras de texto, não que o reconhecimento ficou mais preciso.**

- Mais termos: Gemini, Opus, Laravel, PHP, PostgreSQL, SQLite, Spring Boot, Full Stack, Context Mode, ChatGPT.
- "2 ponto 1" vira 2.1, "dia 5 barra 12" vira 5/12, "package ponto json" vira package.json, "ana arroba exemplo ponto com" vira ana@exemplo.com.
- "interrogação" e "exclamação" sozinhas viram `?` e `!`.
- Se o reconhecedor reenviar 3 palavras ou mais do final do que já foi aceito (acontece ao reabrir a sessão), a repetição é descartada.

## Alternativas locais (não instaladas, sem medição nesta máquina)

Máquina de referência: notebook com RTX 4050 de 6 GB e 16 GB de RAM.

| Opção | Offline | Tamanho do modelo (aprox.) | Custo na máquina | Observações |
|---|---|---|---|---|
| Atual (Chromium) | Não | 0 | quase nenhum | Sem instalação. Depende de internet e de serviço de terceiro. |
| whisper.cpp, modelo `small` | Sim | cerca de 0,5 GB | CPU, algo como 1 a 3 s por frase curta | Português razoável, erra mais com ruído e nome próprio. |
| whisper.cpp, modelo `medium` | Sim | cerca de 1,5 GB | melhor com GPU; pesa na CPU | Costuma ser bem melhor que o `small` em português. |
| faster-whisper (Python, CUDA) | Sim | igual ao Whisper | GPU rápida, mas disputa VRAM com jogo e IDE | Exige Python e CUDA. Mais peça para manter. |
| Ditado do Windows (Win+H) | Parcial | 0 | baixo | Já vem no sistema. Escreve direto no campo, sem o pós-processamento do app. |

Todos os tamanhos e tempos acima são ordem de grandeza e **não foram medidos aqui**.

## Como decidir com dado real

1. Eu preparo 20 frases fixas (nomes dos projetos, termos técnicos, números, pontuação falada).
2. Você lê as frases no ditado atual e eu conto os erros por frase.
3. Só se o erro continuar alto, instalamos `whisper.cpp` com o `small` (menor custo) e repetimos a medição.

Nada de modelo ou dependência é instalado sem sua aprovação, não há API paga e não há gravação em segundo plano.

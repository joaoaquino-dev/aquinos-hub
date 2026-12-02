---
name: hub-ui-check
description: Confere a interface do Aquino's Hub rodando de verdade no navegador. Use depois de qualquer mudança em public/ ou na API de chat, antes de commitar, ou quando pedirem para testar, revisar ou tirar print da interface.
---

# Conferir a interface do Aquino's Hub

Não declare uma mudança visual pronta sem ver a tela. Use o navegador que estiver disponível: Playwright MCP, o navegador embutido do Claude ou o Claude in Chrome.

## 1. Subir

```powershell
npm test
```

```powershell
npm start
```

Abra http://127.0.0.1:3777. Porta ocupada: veja se já é o Hub rodando antes de matar qualquer processo.

## 2. Roteiro (desktop ~1280px, depois 375px)

Para não mexer nos dados reais, suba uma cópia de teste: `$env:PORT='3790'; $env:HUB_DATA="$env:TEMP\hub-teste"; npm start`. Dentro de uma sessão do Claude Code o hub já limpa as variáveis `CLAUDE_CODE_*` antes de chamar o CLI.

1. **Tela vazia**: saudação centralizada, composer embaixo com pasta, modo e modelo.
2. **Projeto**: "+" em Projetos abre o seletor de pasta do Windows (pode surgir atrás da janela); cancelado, pede o caminho. A pasta aparece na sidebar e no chip do topo.
3. **Ação com aprovação**: no projeto, peça ao Claude Haiku "crie o arquivo teste.md". Aparece a linha "Criar arquivo" e o cartão Permitir/Negar; Permitir cria o arquivo, Negar mostra "negado". Repita com o Antigravity (ele não pede para escrever arquivo no modo padrão, só para comandos: peça "rode dir").
4. **Markdown**: peça título, tabela e bloco de código. O bloco tem "Copiar" e rolagem horizontal sem estourar a largura.
5. **Anexo**: arraste um arquivo para o composer; o chip aparece e o agente consegue ler.
6. **Parar**: o botão vira quadrado durante a resposta e cancela o CLI.
7. **Tema**: alterne claro/escuro e recarregue; o tema fica salvo.
8. **Teclado**: Tab/Enter/Shift+Enter, foco sempre visível.
9. **Apagar**: o `×` apaga a conversa; remover projeto apaga só as conversas do hub, nunca a pasta.
10. **Recarregar**: o histórico continua (SQLite), com as linhas de ferramenta.
## 3. Olhar com olho crítico

Tire print de cada estado e compare com a skill `hub-visual`:

- alguma cor fora dos tokens, gradiente ou sombra nova?
- roxo demais competindo por atenção? (só enviar, foco, links e permissão)
- alinhamento: rótulos, corpo e blocos de código no mesmo eixo?
- console do navegador sem erros?

## 4. Relatar

Diga o que foi verificado, com prints, o que falhou e o que não deu para testar (ex.: CLI sem login). Não marque como feito o que não viu funcionando.

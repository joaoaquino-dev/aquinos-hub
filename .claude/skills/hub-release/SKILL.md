---
name: hub-release
description: Fluxo de entrega do Aquino's Hub: branch, testes, commit em português, push e PR. Use quando o João pedir para commitar, abrir PR, entregar, finalizar ou publicar uma mudança.
---

# Entregar uma mudança do Hub

1. **Branch:** `git branch --show-current`. Se for `main`, crie `feat/`, `fix/`, `docs/` ou `chore/` + assunto curto. Nunca commite na `main`.
2. **Escopo:** `git status --short`. Se houver arquivos de outro assunto, não os inclua: adicione só os seus com `git add <arquivos>` (nunca `git add -A`). Avise o João do que ficou de fora.
3. **Testes:** `npm test 2>&1 | tail -15`. Se falhar, corrija a causa antes de seguir. Mudou `public/`? Confira antes na skill `hub-ui-check`.
4. **Commit:** uma linha em português no padrão `feat:`, `fix:`, `docs:`, `chore:` (escopo opcional), no imperativo e sem ponto final. Corpo só se o porquê não for óbvio.
5. **Push e PR:** `git push -u origin <branch>` e `gh pr create` com título igual ao commit e corpo curto: o que mudou, por que, como foi verificado. Sem force push; não apague branches.
6. **Resposta:** link do PR, testes que rodaram e pendências. Não faça merge sem o João pedir.

Mudou `.claude/skills/`? Rode `node scripts/sync-skills.js` antes do commit e inclua `.agents/skills/` no mesmo commit.

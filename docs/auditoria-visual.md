# Aquino Code | Auditoria visual da fase 0

## 1. Inventário

Base 423a5c2. Todos os arquivos abaixo ficam em public/. Os intervalos incluem as regras posteriores que mudam a aparência inicial. A coluna de JavaScript serve para conferir os vínculos antes de tocar na marcação.

| Área | index.html | style.css | app.js |
| --- | --- | --- | --- |
| Janela, topo e abas | 80 a 154 | 86 a 113, 274 a 330, 2056 a 2091, 2786 a 2815, 2951 a 2955 | 1636 a 1648 |
| Lateral, histórico e cota | 16 a 81 | 114 a 273, 2008 a 2055, 2289 a 2312, 2930 a 2950 | 540 e 675 |
| Projetos e início | 41 a 50, 155 a 160, 274 a 277 | 2184 a 2201, 2374 a 2409, 2978 a 2992 | 675 e 1029 |
| Chat, Markdown e ferramentas | 155 a 199 | 346 a 596, 774 a 810, 854 a 856, 2325 a 2373, 2588 a 2607, 2956 a 2963 | 4033, 5352 a 5365 |
| Composer, fila e seletor | 200 a 273 | 634 a 718, 1405 a 1433, 2092 a 2183, 2214 a 2262, 2964 a 2977 | 1708 e 6295 |
| Permissão, diff e seleção por trecho | dentro de 155, cartão dinâmico | 597 a 633, 1342 a 1374, 2410 a 2439 | 4673 a 4839, 4879 |
| Artefatos e biblioteca | 321 a 354, 401 a 416 | 1180 a 1331, 1434 a 1598 | 2884 a 3015, 3085 |
| Navegador | 282 a 319 | 1180 a 1331, 1496 a 1498, 2993 a 2995 | 2805 a 2853 |
| Configurações e importação | 451 a 864 | 1076 a 1158, 2202 a 2209 | 2246, 2526 a 2538, 3497 |

Conferir também os modos estreito (719 a 741 e 2471 a 2487), Zen e Split (2621 a 2661), Estúdio (2662 a 2759) e paleta (2263 a 2288). Linhas de style.css.

## 2. Problemas por impacto

1. **O campo muda de lugar quando a cota chega.** No início, a saudação e o campo sobem após carregar o aviso. Em 375 px, a ação de continuar no Antigravity ocupa três linhas. A faixa usa flex com 10 px de intervalo e padding assimétrico (688 a 690). Testar a chegada tardia e uma conta sem aviso. Preservar a ação e o espaço de escrita.
2. **O foco pode ficar invisível.** O botão de fechar aba começa com opacidade zero e aparece por hover ou aba ativa (2798 a 2801). Conferir Tab em duas abas, incluindo a inativa. O campo remove o contorno e depende da borda do composer (2970 a 2973). Dar foco visível ao conjunto e distinguir pressionado de selecionado. O botão de tema tem hover próprio no fim da folha (2997 a 2998), sem indicação local de pressão.
3. **O aviso abaixo do campo perde contraste.** A regra 1977 reduz o texto de 12 para 11,5 px e a opacidade de 82% para 60% sobre a cor secundária (717). Na captura clara ele quase desaparece. Medir contraste após composição, com meta de 4,5 para 1 no texto comum.
4. **A aba ativa perde o realce.** Em 2791, box-shadow recebe apenas a cor de --specular. Como a variável existe, o fallback não entra. Usar --shadow-highlight. A sombra de foco em 2970 também fixa duas camadas de preto nos dois temas.
5. **A cascata espalha as decisões visuais.** O tema claro redefine oito cores no fim (2920 a 2927). O composer passa por 662, 1945 e 2964. O resultado mistura padding de 10, 12 e 14 px, texto de 15,5 px e raios de 5 px na aba, 10 px no aviso e 26 px no campo. Padronizar controles equivalentes e reservar o raio maior para o composer.
6. **Movimento longo em ações frequentes.** As durações de 280 e 460 ms (36 a 38) superam o limite de 200 ms. O composer anima borda e sombra (2968). Manter mudanças de cor instantâneas e animar apenas transform e opacity. Verificar redução de movimento (2760 e 2911) e a passagem do início ao chat em app.js 6295.

## 3. Fundação

[tokens.css](../public/tokens.css) fica fora da página nesta fase. index.html 13 continua carregando apenas style.css. O arquivo reúne as cores efetivas de cada tema, superfícies, texto, bordas e sombras. Os acentos de Claude, Codex e Antigravity ficam reservados ao seletor, acompanhados do nome. A brasa continua indicando atividade ou atenção.

Usar --space-N em múltiplos de 4 px, raios por função e fontes de interface e código separadas. Durações de 120, 160 e 200 ms caem a zero com movimento reduzido. Os nomes --dur-* e --ease mantêm compatibilidade. Na integração, preservar color-scheme com --theme-scheme e retirar definições duplicadas na origem. Evitar alterar globalmente o tempo de componentes ainda fora da fase.

## 4. Próximas fases

Cada etapa exige autorização, npm test e capturas comparáveis com a mesma conversa, tema, largura e estado de cota. Antes do desenho, abrir e capturar as referências instaladas. Observar hierarquia e espaço de escrita em Claude, ChatGPT/Codex e Gemini, organização de painéis em Antigravity e Muse, densidade e foco em Linear e Raycast.

| Fase | Arquivos previstos | Risco e aceite |
| --- | --- | --- |
| 1. Janela, lateral, topo e composer | public/index.html para carregar tokens, public/style.css e public/tokens.css | Médio. Regras globais podem atingir o chat. Comparar antes e depois nos dois temas, testar abrir projeto, alternar conversa, teclado, seletor, envio, parada, 375 px e movimento reduzido. |
| 2. Chat, aprovação e artefatos | public/style.css e public/tokens.css | Alto. Preservar rolagem, seleção por trecho e isolamento do iframe. Conferir streaming, código longo, permitir e negar em tarefa real, preview e cópia. Capturar antes e depois. |
| 3. Coerência e acessibilidade | public/style.css, public/tokens.css e, se preciso, atributos existentes em public/index.html | Médio. Conferir configurações, navegador, Estúdio, vazios, carregamento, atalhos, contraste e foco. Auditar valores literais restantes e entregar capturas finais nos dois temas com alterações e exceções por arquivo. |

Se algum ajuste depender de lógica, interromper antes de editar JS. Nesta fase a conferência visual cobriu início e conversa de teste em cópia isolada. Aprovação ao vivo e execução de agentes dentro do chat ficam para a validação funcional.

# Acessibilidade das superfícies críticas (UI-03)

Laudo de 14 de dezembro de 2026, gerado por `node apps/web/tests/accessibility.mjs`
(da raiz, depois de `cargo build -p baak-cli` e `npm run build` em `apps/web`).
O script sobe `baak serve` com um projeto SQLite descartável (dois nós, uma
relação suspeita e duas Changes dependentes) e termina com `OK •` quando
todos os mínimos abaixo passam. Ele falha com a lista do que ficou abaixo.

Ambiente: Chromium do Playwright, build de produção, service worker
bloqueado. Rotas: Projetos, Início, Busca com resultado, Grafo, Roadmap em
linha, Roadmap em lista, Pendências e Diário.

## Contraste por tema

Menor contraste de cada token contra `--sup-0`, `--sup-1` e `--sup-2`,
calculado das cores computadas pelo navegador. Mínimos: 4,5:1 para texto,
links e texto do botão primário; 3:1 para contorno de foco e borda de
controle (WCAG 1.4.3 e 1.4.11). As colunas de foco vêm do percurso por Tab
em todas as rotas: paradas percorridas e menor contraste do contorno contra
o fundo efetivo onde ele foi desenhado. A coluna axe soma as violações de
`color-contrast` e `target-size` (regras WCAG 2.2 A/AA) nas oito rotas,
com movimento reduzido.

| Tema | Texto | Texto 2 | Texto 3 | Link | Primário | Foco | Borda de controle | Paradas de foco | Menor contorno | axe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Grafite | 14,28 | 8,17 | 6,09 | 6,64 | 5,96 | 9,46 | 3,22 | 165 | 8,58 | 0 |
| Forja | 14,75 | 7,73 | 6,00 | 10,34 | 9,18 | 10,30 | 3,29 | 165 | 8,04 | 0 |
| Ultravioleta | 15,23 | 7,81 | 6,03 | 7,50 | 6,82 | 10,00 | 3,27 | 165 | 8,39 | 0 |
| Ácido | 16,20 | 7,84 | 5,71 | 15,62 | 14,63 | 9,97 | 3,19 | 165 | 6,78 | 0 |
| Papel | 13,74 | 7,38 | 5,48 | 7,55 | 6,60 | 4,66 | 3,09 | 165 | 4,58 | 0 |
| Pergaminho | 12,05 | 6,89 | 5,52 | 7,03 | 4,78 | 6,45 | 3,16 | 165 | 6,16 | 0 |
| Algodão-doce | 13,85 | 6,83 | 5,40 | 7,45 | 6,32 | 5,40 | 3,17 | 165 | 5,01 | 0 |
| Maresia | 13,21 | 6,61 | 5,24 | 7,06 | 6,16 | 6,87 | 3,11 | 165 | 6,39 | 0 |

Ajustes feitos porque a medição falhou:

- `--borda-controle` em Papel, Pergaminho e Algodão-doce estava em 2,89:1,
  2,95:1 e 2,96:1. Foi escurecida para 3,09:1, 3,16:1 e 3,17:1.
- O link de escopo da Busca (`.pb-escopo a`) dependia só da cor dentro do
  texto (`link-in-text-block` em todos os temas). Agora é sublinhado.
- Todas as outras regras WCAG A/AA do axe ficaram sem violação nas oito
  rotas e nos oito temas. O script trata qualquer violação como falha.

## Transição de tema

Troca feita pelo seletor de tema, com movimento normal, sobre a fila de
Pendências. O script mede, a cada quadro, o menor contraste entre a cor e o
fundo efetivo dos botões e links da página durante 40 quadros. O controle
repete o fluxo sem a classe `baak-trocando-tema`, que suspende as transições
de fundo e borda durante dois quadros.

| Troca | Sem a correção | Com a correção | Final |
| --- | ---: | ---: | ---: |
| Grafite → Papel | 1,08:1 no 1º quadro | 7,38:1 | 7,38:1 |
| Papel → Grafite | 1,00:1 no 1º quadro | 8,17:1 | 8,17:1 |

Sem a correção, o texto trocava de cor antes do fundo do botão. Com ela,
texto, fundo e borda chegam juntos ao primeiro quadro do tema novo. As
transições de passagem do ponteiro voltam nos quadros seguintes.

## Reflow, zoom e alvos de toque

O reflow foi medido a 320 × 640 CSS px com toque emulado. O zoom de 200%
foi emulado por uma janela de 640 × 400 CSS px, o espaço útil de uma janela
de 1.280 × 800 px a 200%. Cada rota foi medida em Grafite e em Papel, com os
`<details>` abertos. Nenhuma rota rolou na horizontal. Nenhum elemento
visível ficou cortado fora de uma região com rolagem própria.

Ajuste feito porque a medição falhou: a tabela "Ver tabela" do gráfico de
escritas por dia do Início passava de 320 px. Agora ela rola dentro da
região focável que já a envolvia.

Os alvos contados são links, botões, campos, abas e elementos com
`tabindex="0"` visíveis. Links dentro de frases ficam de fora, conforme a
exceção do critério 2.5.8. Nenhum alvo ficou abaixo de 24 × 24 CSS px. A
contagem de 44 × 44 é informativa.

| Rota | Alvos a 320 px | 44 × 44 ou mais | Alvos a 200% | 44 × 44 ou mais |
| --- | ---: | ---: | ---: | ---: |
| Projetos | 7 | 4 | 7 | 4 |
| Início | 27 | 21 | 27 | 24 |
| Busca | 18 | 12 | 18 | 14 |
| Grafo | 16 | 15 | 16 | 15 |
| Roadmap em linha | 29 | 15 | 29 | 17 |
| Roadmap em lista | 23 | 10 | 23 | 12 |
| Pendências | 20 | 14 | 20 | 15 |
| Diário | 24 | 19 | 24 | 21 |

Os alvos entre 24 e 44 px atendem ao AA (2.5.8), mas não ao AAA (2.5.5).

## Foco pelo teclado

Em cada rota e tema, o script percorre até 30 paradas com Tab. Em cada
parada, ele compara os estilos com e sem foco no controle, no rótulo que o
envolve e nas partes internas. Toda parada mostrou um indicador. No Roadmap
em linha, o contorno é desenhado no nó do cartão. Os contornos medidos
tiveram pelo menos 4,58:1, no tema Papel.

## Alternativas a arrasto e o palco bidimensional

- Grafo: o palco do mapa é bidimensional. Arrastar para deslocar e pinçar
  para ampliar ficam como exceção, porque a posição relativa dos nós é a
  informação. As mesmas tarefas existem sem arrasto. Há os botões Aproximar,
  Afastar e Ajustar à tela; no celular, os dois primeiros ficam em "Mais
  controles do grafo". Há também a Lista do recorte com a mesma seleção, e
  `grafo-investigacao.mjs` a percorre pelo teclado. O axe não avalia o
  `<canvas>` do mapa (Sigma), então o contraste dos rótulos desenhados nele não
  entra neste laudo.
- Análises do Grafo: cada resposta desenhada no mapa também sai em lista, com
  botão para ir ao nó. A data do mapa é um controle deslizante nativo, que
  anda pelas setas e diz a data e quantos objetos existiam nela. A Vizinhança
  e a bússola são escolhas em botões de opção e lista. `grafo-analises.mjs`
  percorre as cinco análises.
- Roadmap em linha: o gesto lateral da linha do tempo tem botões "Change
  anterior" e "Change seguinte" e a leitura em Lista. O fundo em gradiente da
  linha não tem contraste calculável pelo axe; o texto sobre ele usa os
  tokens medidos acima.
- Prévia do nó no celular: puxar a alça tem o botão "Detalhes" como
  alternativa.

## Limitações

- Somente Chromium, com toque e zoom emulados. O zoom nativo do navegador
  não foi acionado, e não houve teste em dispositivo físico.
- Não houve sessão com leitor de tela real (NVDA, VoiceOver ou TalkBack).
  Os testes conferem papéis, nomes e regiões vivas pelo DOM e pela árvore de
  acessibilidade.
- O axe verifica um subconjunto automático das WCAG. Contraste sobre
  gradientes, imagens e `<canvas>` fica como revisão manual.
- A fixture é pequena. Títulos longos e listas extensas são cobertos por
  `responsive-nav.mjs`, `grafo-investigacao.mjs` e `governanca.mjs`, não por
  este script.

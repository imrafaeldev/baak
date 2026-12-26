# Desempenho do cache de leitura

Medição de 12 de dezembro de 2026 com o binário de desenvolvimento.
Cada linha usa uma requisição inicial e 100 repetições HTTP sequenciais
ao servidor em loopback. Os percentis usam os tempos das repetições,
incluindo a leitura do corpo da resposta. Todos os tempos estão em ms.

## PostgreSQL no Neon

Projeto real com 1.208 nós e 1.417 relações. Sessão autenticada e
conexão com channel binding obrigatório. O servidor foi reiniciado com o
arquivo de cache SQLite já populado. Os valores de p95 anteriores foram
medidos consultando a versão do banco remoto a cada requisição.

| Rota | Primeiro acesso | Origem inicial | p50 | p95 | p99 | p95 anterior |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| graph/page?preview=true | 267,24 | SQLite | 0,61 | 0,80 | 0,95 | 124,32 |
| search?q=tenant&limit=20 | 2.736,85 | Construção do índice | 0,53 | 0,69 | 1,03 | 124,58 |
| schema | 0,78 | SQLite | 0,55 | 0,68 | 0,74 | 132,62 |
| sync/status | 124,27 | Neon | 118,20 | 124,82 | 125,34 | 125,00 |

A rajada de leituras quentes cabe na janela de reutilização da revisão
de 750 ms. Uma leitura depois dessa janela volta a consultar o Neon.
O status de sincronização consulta a origem a cada pedido.

## Escala em SQLite local

Projetos sintéticos em cadeia, com N nós e N − 1 relações. Um título
a cada 30 contém o termo de busca. Cache HTTP em disco desativado,
processo reiniciado para cada tamanho.

| Nós | Rota | Primeiro acesso | p50 | p95 | p99 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 10.000 | graph/page?preview=true | 198,70 | 0,56 | 0,65 | 0,87 |
| 10.000 | search?q=tenant&limit=20 | 1.446,40 | 0,51 | 0,62 | 0,80 |
| 50.000 | graph/page?preview=true | 1.008,20 | 0,57 | 0,72 | 0,79 |
| 50.000 | search?q=tenant&limit=20 | 7.513,19 | 0,56 | 1,05 | 1,16 |
| 100.000 | graph/page?preview=true | 2.119,41 | 0,70 | 0,85 | 1,02 |
| 100.000 | search?q=tenant&limit=20 | 17.548,29 | 1,14 | 1,48 | 1,80 |

O custo de classificar o grafo e construir o índice continua visível
no primeiro acesso. As repetições usam a mesma URL. Consultas variadas,
renderização do grafo, dispositivos móveis e carga concorrente exigem
medições próprias.

## Entrada em Projetos após separar Grafo e Canvas (PERF-01)

Medição de 14 de dezembro de 2026 em Chromium, com o build de produção
servido por `baak serve`. A fixture é um catálogo SQLite com dois projetos em
loopback. "Antes" é o build do commit 987c71c, e "depois" é o build com
`GraphView` e o leitor de Canvas carregados sob demanda (`screens.tsx`).
Os valores são medianas de cinco contextos frios por linha. O tempo até o
cartão do projeto e até a barra do Grafo é medido na própria página, por
`performance.now()`. O tempo de script vem do CDP (`ScriptDuration`). O
perfil limitado usa 80 ms de latência, 1,5 Mbit/s nos dois sentidos e CPU
4× mais lenta.

### Build

| Arquivo | Antes | Depois |
| --- | ---: | ---: |
| Entrada `index-*.js` | 1.384,7 kB (435,7 kB gzip) | 746,3 kB (240,2 kB gzip) |
| `GraphView-*.js` (cytoscape e Grafo) | na entrada | 598,0 kB (185,1 kB gzip) |
| `canvas-*.js` (leitor de Canvas) | na entrada | 44,3 kB (13,1 kB gzip) |
| CSS da entrada | 203,4 kB (41,3 kB gzip) | 181,1 kB (37,0 kB gzip) |
| Precache do service worker | 12 entradas, 1.562,4 KiB | 15 entradas, 1.566,6 KiB |

### Entrada fria em Projetos

| Perfil | Requisições | Transferido | Cartão antes → depois | Script antes → depois |
| --- | ---: | ---: | ---: | ---: |
| Loopback, SW bloqueado | 8 → 8 | 1.555 → 910 KiB | 153 → 123 ms | 78 → 56 ms |
| Limitado, SW bloqueado | 8 → 8 | 1.555 → 910 KiB | 8.966 → 5.497 ms | 314 → 228 ms |
| Loopback, SW ligado | 8 → 8 | 1.555 → 910 KiB | 148 → 104 ms | 76 → 55 ms |
| Limitado, SW ligado | 8 → 8 | 1.554 → 909 KiB | 8.927 → 5.413 ms | 348 → 234 ms |

A entrada fria de Projetos não pede `GraphView-*.js` nem `canvas-*.js`.
`entrada.mjs` confere isso. O número de requisições não muda, porque o
script de entrada continua sendo um só. O transferido é maior que o gzip
do build porque `baak serve` entrega os arquivos estáticos sem compressão.
O `CompressionLayer` cobre só a API. Comprimir os estáticos reduziria a
entrada a cerca de 280 kB e fica como próximo passo fora do PERF-01.

### Primeira ida ao Grafo depois de Projetos

Tempo entre trocar a rota e a barra do Grafo aparecer.

| Perfil | Antes | Depois |
| --- | ---: | ---: |
| Loopback, SW bloqueado | 43 ms | 66 ms |
| Limitado, SW bloqueado | 262 ms | 3.769 ms |
| Loopback, SW ligado | 47 ms | 97 ms |
| Limitado, SW ligado | 181 ms | 236 ms |

O custo do Grafo passa para a primeira ida a ele. Sem cópia local e com
rede lenta, essa ida espera o download do pedaço, cerca de 3,5 s. A soma de
Projetos e Grafo fica igual: 9.228 ms antes e 9.266 ms depois. Com o
service worker, o pedaço já foi baixado durante a instalação e o acréscimo
fica entre 50 e 55 ms. A limitação do CDP vale para a página, não para o
service worker. Por isso, a instalação em segundo plano nesse perfil é
otimista.

A primeira versão usava `React.lazy` com `Suspense` e levava cerca de
380 ms em loopback. O React 19 segura o conteúdo por pelo menos 300 ms
depois de mostrar um fallback. `lazyScreen` (`screens.tsx`) troca o
`<Loading/>` pela tela assim que o módulo chega. Se o pedaço falhar sem rede
e sem cópia, a tela mostra o erro com "Tentar de novo".

`offline.mjs` baixa a cópia, desliga a rede e abre o Grafo e a Biblioteca
pela primeira vez a partir do precache.

## Prévia, caminho e consulta salva em projeto grande (piloto de integração)

Medição de 22 de dezembro de 2026 com o binário de desenvolvimento
(`target/debug/baak`), SQLite local e servidor em loopback. O projeto é uma
cadeia sintética de nós `concept` ligados por `depends-on`: N nós e N − 1
relações, com um nó em cada 30 contendo "Tenant" no título. Cada rota usa um
servidor recém-iniciado para o primeiro acesso e depois 50 repetições
sequenciais. Os percentis usam as repetições, incluindo a leitura do corpo.
Todos os tempos estão em ms.

- Prévia: `GET /nodes/<id>` e `GET /nodes/<id>/neighbors?depth=1` do nó do
  meio da cadeia, somados.
- Caminho: `GET /paths?from=<meio>&to=<meio + 3>`, três saltos.
- Consulta salva: `GET /queries/tenants/run`, busca por "tenant" restrita a
  nós.

| Rota | Nós | Relações | Primeiro acesso | p50 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| prévia (nó + vizinhos) | 2.000 | 1.999 | 115,17 | 99,08 | 103,73 |
| caminho (3 saltos) | 2.000 | 1.999 | 64,39 | 46,49 | 49,59 |
| consulta salva | 2.000 | 1.999 | 124,72 | 5,38 | 6,57 |
| prévia (nó + vizinhos) | 10.000 | 9.999 | 534,00 | 495,68 | 511,63 |
| caminho (3 saltos) | 10.000 | 9.999 | 253,17 | 233,36 | 242,80 |
| consulta salva | 10.000 | 9.999 | 568,11 | 14,12 | 14,91 |

A consulta salva paga o primeiro acesso para montar o índice de busca e
depois responde do cache: o p50 sobe de 5 para 14 ms com cinco vezes mais
nós. A prévia e o caminho não ficam mais rápidos depois do primeiro acesso e
crescem quase em proporção ao tamanho do projeto (cerca de 5 vezes entre
2.000 e 10.000 nós). Isso indica que as duas rotas ainda percorrem o grafo
inteiro a cada requisição, sem um índice de vizinhança. Fica como próximo
passo fora do piloto; os números do binário de release devem ser menores.

Para repetir: `BAAK_LATENCIA_NOS=10000 node apps/web/tests/colaboracao.mjs`
depois de `cargo build -p baak-cli` e `npm run build` em `apps/web`. A montagem
do projeto de 10.000 nós leva cerca de 35 minutos com o binário de
desenvolvimento, porque a escrita aceita até 100 operações por lote.

## Mapa do Grafo com layout em worker

Medição de 22 de dezembro de 2026 em Chromium sem GPU, viewport de
1440 × 900, com dois grafos sintéticos (104 e 600 nós na visão). "Antes" é o
layout `cose` na própria página; "depois" é o `d3-force` em
`layout.worker.ts`, com o mapa salvo no navegador. Faixa de três execuções
quando há duas medidas.

| Medida | Antes | Depois |
| --- | ---: | ---: |
| Página travada em "Reorganizar", 600 nós | 7.476 ms | nenhuma tarefa acima de 50 ms |
| Maior tarefa na abertura, 600 nós | 277 a 297 ms | 256 a 275 ms |
| Maior tarefa ao reabrir com mapa salvo, 600 nós | não havia | 145 a 151 ms |
| Deslocamento mediano com um nó a mais, 104 nós | 32,1% da diagonal | 5,4%; 0% com mapa salvo |
| Deslocamento mediano com um nó a mais, 600 nós | 18,5% da diagonal | 4,3%; 0% com mapa salvo |
| Aresta p90, 600 nós | 716 px | 241 px |

O que resta na abertura é o primeiro desenho do canvas. Grafos reais e
aparelhos móveis exigem medições próprias.

## Mapa do Grafo na placa de vídeo (Sigma 4)

Medição de 26 de dezembro de 2026. O mapa trocou o Cytoscape, que desenhava
no processador, pelo Sigma 4, que desenha com WebGL 2. As linhas da tabela de
PERF-01 acima são do motor antigo.

Grafo sintético com 3.000 nós e 10.000 ligações, no aplicativo de produção,
em Chromium com uma GTX 1660. "Celular" é 402 × 680 com densidade 3 e CPU 4×
mais lenta, emulado no mesmo computador: não houve teste em aparelho físico.

| Gesto | Antes | Depois |
| --- | ---: | ---: |
| Mover o mapa, computador | 17 quadros/s | 60 quadros/s |
| Zoom, computador | 58 quadros/s | 60 quadros/s |
| Mover o mapa, celular | 13 quadros/s | 60 quadros/s |
| Zoom, celular | 41 quadros/s | 60 quadros/s |

| Outros custos | Antes | Depois |
| --- | ---: | ---: |
| `GraphView-*.js` | 707,1 kB (220,4 kB gzip) | 734,3 kB (203,1 kB gzip) |
| Abrir o Grafo no computador, com placa | 0,46 s | 0,48 s |
| Abrir o Grafo no celular, até as comunidades | 1,0 s | 0,9 s |

Sem placa de vídeo o navegador imita uma no processador (SwiftShader, llvmpipe),
e cada quadro custa caro. O motor reconhece esse caso pelo nome da placa: a
imagem pronta desliza com a câmera, o mapa é redesenhado quando ela para, a
acomodação vai direto ao lugar final e o recorte padrão fica em 600 nós, contra
2.000 com placa. Assim, mover o mapa fica em 17 ms no p95 e selecionar um nó em
124 ms (`edge-styles.mjs` limita a 150 e 250 ms). Abrir o mapa no computador
continua mais lento que antes: 2,4 s contra 0,5 s. Sem WebGL 2, a tela avisa e
oferece a Lista.

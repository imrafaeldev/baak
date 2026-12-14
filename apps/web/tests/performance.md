# Desempenho do cache de leitura

Medição de 12 de dezembro de 2026 com o binário de desenvolvimento.
Cada linha usa uma requisição inicial e 100 repetições HTTP sequenciais
ao servidor em loopback. Os percentis usam os tempos das repetições,
incluindo a leitura do corpo da resposta. Todos os tempos estão em ms.

## PostgreSQL no Neon

Projeto Shop com 1.208 nós e 1.417 relações. Sessão autenticada e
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

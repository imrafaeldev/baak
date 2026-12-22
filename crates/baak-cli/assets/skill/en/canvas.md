# Canvas DSL (version 1)

A JSON document validated before it is written. The DSL keys are Portuguese and stay as they are in every language. System fields (`id`, `revisao`, dates, authors, `historico`, `estado`, `divergencias`, `impressoes`) are never sent by the agent.

```json
{"versao": 1, "titulo": "…", "descricao": "…", "tema": "grafite|papel|forja|ultravioleta|acido|pergaminho|algodao-doce|maresia", "tags": ["…"],
 "nos": ["servico:shop-wallet"], "fontes": ["codigo:shop-wallet:internal/withdraw/service.go:4-8"],
 "apresentacao": {"foco": false},
 "semantica": {"termos": [{"texto": "KYC", "papel": "conceito|mecanismo|evidencia|risco|conclusao"}]},
 "blocos": [ … ],
 "secoes": [{"id": "visao", "titulo": "…", "pergunta": "…", "lead": "…", "blocos": [ … ]}],
 "roteiro": {"cenas": [ … ]}, "documentacao": { … }}
```

**Reading:** the reader shows the continuous document with a section index (current section, progress and a list with questions and leads) and a Focus button that shows one section at a time. `apresentacao.foco: true` opens with Focus on; use it when the explanation should be followed step by step. `apresentacao.perfil` is legacy (`guiado` equals `foco: true`) and raises a warning; do not send both. Links: `#c=<id>&secao=<id>&foco=1`.

## Reading trails

A trail is a canvas with a normal introduction in `blocos` and `trilha` at the top. Keep one trail per domain, with 2–30 steps in the recommended order:

```json
{"trilha": {"publico": "iniciante", "dominio": "carteira", "passos": [
  {"id": "fluxo", "canvas": "saque-com-kyc", "secao": "fluxo", "porque": "Understand the main path.", "minutos": 5},
  {"id": "regra", "no": "regra-negocio:saque-exige-kyc-aprovado", "porque": "Then see the rule.", "minutos": 3}
]}}
```

`publico` is `iniciante`, `intermediario` or `avancado`; `dominio` is optional and must exist in the schema. Each step needs `id` and `porque` (up to 280 characters), exactly one `canvas` or `no`, and an optional `minutos` (1–120). `secao` only applies to canvases. References are checked on write; do not point to another trail or to an obsolete node. `canvas_list` also shows the trails that use a node; referenced canvases show `trilhasReferenciando`. `baak_maintenance` (which checks the canvases) flags removed or obsolete steps, and the list marks outdated target canvases without invalidating the trail. In the viewer, open the trail from the panel or with `#t=<id>&passo=1`; the guide keeps the last step in the browser.

Every block has `id` (`[a-z0-9][a-z0-9_-]{0,63}`, unique in the document, children included) and `tipo`; optional: `titulo`, `importancia` (`primaria|secundaria|apoio`), `composicao` (`auto|linha|grade|pilha|foco|dividida|assimetrica`), `densidade` (`compacta|confortavel|espacosa`), `span` (1–4).

## Core blocks

| tipo | fields |
|---|---|
| `markdown` | `texto` (sanitized Markdown) |
| `cabecalho` | `texto`, `nivel?` 1–4 |
| `destaque` | `titulo`, `subtitulo?`, `texto?` |
| `aviso` | `texto`, `variante?` `info|sucesso|atencao|perigo` |
| `lista` | `itens` (texts), `ordenada?` |
| `checklist` | `itens` `[{id, rotulo, detalhes?}]` (up to 100; checking happens only in the browser) |
| `tabela` | `colunas`, `linhas` (same width), `legenda?` |
| `codigo` | `codigo` (inert text), `linguagem?`, `arquivo?` |
| `metrica` | `rotulo`, `valor`, `variacao?`, `contexto?`, `tendencia?` `alta|baixa|estavel` |
| `cartoes` | `itens` `[{titulo, texto?, rotulo?, no?}]` — `no` opens the node in the graph |
| `etapas` | `itens` `[{titulo, texto?}]` |
| `comparacao` | `colunas` (2–4) `[{titulo, itens?, texto?, destaque?}]` |
| `abas` | `abas` (2–8) `[{id, titulo, blocos}]` |
| `sanfona` | `itens` `[{id, titulo, blocos}]` |
| `arvore` | `raiz` `{rotulo, detalhes?, filhos?}` |
| `grade` | `blocos` (1–12), columns computed from the width |
| `grafo` | `nos` (baak ids), `profundidade?` 0–2, `relacoes?` — live slice with the current status |
| `consulta` | `consulta` (id of a saved query), `modo?` `vivo`\|`congelado`, `resultado?` `{revisao, calculadoEm, itens:[{id, titulo?, tipo?, natureza?, status?}]}` — `vivo` computes when opened and shows the coverage; `congelado` requires `resultado` and compares it with the current result |
| `diagrama` | `nos` `[{id, rotulo, natureza?, grupo?, importancia?, no?, detalhes?, procedencia?}]`, `arestas` `[{de, para, id?, rotulo?, procedencia?}]`, `direcao?` `LR|TB`, `distribuicao?` `camadas|grupos` |
| `visual` | `padrao`, `dados`, `titulo?`, `importancia?`, `apresentacao?` `{densidade?, enfase?}` |

## Patterns of the `visual` block (pick by the question)

Entities: `{id, rotulo, detalhes?, procedencia?}`. Relations: `{id, de, para, rotulo?, detalhes?, procedencia?}`. Ids are unique in the visual; relations only link entities of the same visual.

- `anatomia` — *what is it made of?* `partes` (1–30) with `pai?`, no cycles.
- `matriz` — *where do they sit on two criteria?* `eixos.x/y` `{rotulo, baixo, alto}`, `itens` (1–24) with `x`, `y` in 0..1 (conceptual).
- `maquina-estados` — *which states and changes?* `estados` (1–24, at most one `inicial`), `transicoes` with `rotulo` and `condicao?`.
- `vista-explodida` — *which layers?* `camadas` (2–12) with `partes` (up to 30 in total).
- `sequencia` — *who talks to whom, in what order?* `participantes` (2–12), `mensagens` (1–48) with `rotulo` and `natureza?` `pedido|resposta|evento`; the order is the list order.
- `causa-efeito` — *why does it happen?* `fatores` with `natureza` `causa|efeito`, `ligacoes` without cycles.
- `espectro` — *how do they vary along one dimension?* `eixo`, `itens` with `posicao` 0..1.
- `antes-depois` — *what changed?* `antes` and `depois` `{id, rotulo, itens}`, `mudancas` from before to after.
- `arvore-decisao` — *which path depends on which condition?* `raiz`, `nos` with `natureza` `decisao|resultado`, `ramos` with `rotulo`; one parent per node, decisions with 2+ exits.
- `fluxo-dados` — *where does the data come from and go to?* `etapas` with `natureza` `origem|transformacao|destino` (at least one origin and one destination), `fluxos` with `rotulo`.
- `codigo-anotado` — *which excerpt backs it?* `codigo`, `linguagem?`, `arquivo?`, `anotacoes` `{id, inicio, fim, texto}` (1-based inclusive lines, inside the excerpt).
- `linha-tempo` — *what evolves?* `eventos` with `quando` (a label); the order is the list order. Write the change and its consequence in `detalhes`.

Good: states with implemented transitions and conditions taken from the code. Bad: inventing measurements, dates or relations to "complete" a drawing.

## Statistical charts (`visual` block)

Besides the explanatory patterns, `visual` accepts six charts for measured or inferred values. All of them use `unidade?` and a `procedencia?` per series; the reader shows a text legend and the full data in a table.

- `barras` — *how do the categories compare?* `categorias` (1–12) and `series` (1–4), each `{id, rotulo, valores, procedencia?}` with one number per category. Negative values are accepted.
- `linhas` — *how does the series evolve?* `categorias` (2–24, in the order of the horizontal axis) and `series` (1–6), one value per category. Use it for trends, not for unordered categories.
- `area` — same shape as `linhas`, to show accumulated volume or magnitude along the axis.
- `pizza` — *which part of the whole?* `categorias` (1–8), a single series with values ≥ 0; the sum must be greater than zero.
- `dispersao` — *do two measures vary together?* `pontos` (1–60) `{id, rotulo, x, y, procedencia?}`, with `eixoX?` and `eixoY?` naming the measures.
- `histograma` — *how are the values distributed?* `valores` (1–200 numbers), `bins?` (1–20), `unidade?` and `procedencia?`; the reader computes the ranges and counts.

Example:

```json
{"id": "g-latency", "tipo": "visual", "padrao": "linhas", "titulo": "p95 latency per month", "dados": {
  "categorias": ["Jul", "Aug", "Sep"],
  "series": [{"id": "p95", "rotulo": "p95", "valores": [120, 104, 96], "procedencia": "verificado"}],
  "unidade": "ms"}}
```

### Live chart from a measurement query

`barras`, `linhas` and `area` can replace `dados` with `medicoes`: the reader builds the chart from the **current** graph,
as the live slice does with nodes — a newly recorded measurement shows up on the next read, without editing the canvas.
The block has exactly one of `dados` or `medicoes`; the metric must be in the catalog (`baak_metrics`) and the `alvos` must
exist in the graph when it is written. Provenance is `verificado` by default: each point carries its source ("Measurements
and sources" detail).

- `medicoes` `{metrica}` is required; optional `alvos` (node ids), `tarefa`, `ambiente`, `condicoes`, `desde`, `ate`
  (ISO dates) and `agrupar`: `"alvo"` (one category per target with the latest value) or `"data"` (default: one series
  per target over the days; a day without a measurement becomes a gap in the line).
- Without points, the block shows an empty state that explains the query — record with `baak_measure` and read again.

```json
{"id": "g-suites", "tipo": "visual", "padrao": "barras", "titulo": "Suite duration per service", "medicoes": {
  "metrica": "duracao-suite", "tarefa": "shop-582", "agrupar": "alvo"}}
```

Good: numbers checked at the sources, with `unidade` and `procedencia`; few series and categories. Bad: inventing values, mixing units in the same series or using a pie for parts that do not add up to a whole.

## Script (animated narrative over a `diagrama`)

```json
{"roteiro": {"cenas": [{"id": "withdrawal", "titulo": "A withdrawal", "passos": [
  {"id": "p1", "explicacao": "The customer asks for the withdrawal.", "operacoes": [
    {"op": "revelar", "alvo": {"bloco": "fluxo", "no": "cli"}},
    {"op": "transferir", "de": {"bloco": "fluxo", "no": "cli"}, "para": {"bloco": "fluxo", "no": "api"}, "rotulo": "POST"}]},
  {"id": "p2", "explicacao": "…", "operacoes": [
    {"op": "transformar", "alvo": {"bloco": "fluxo", "no": "api"}, "estado": "ativo|sucesso|atencao|erro|concluido|ocioso"},
    {"op": "focar", "alvo": {"bloco": "fluxo", "aresta": "api->svc"}},
    {"op": "explicar", "texto": "…", "procedencia": "inferido"},
    {"op": "ramificar", "opcoes": [{"rotulo": "approved", "passo": "p3"}, {"rotulo": "pending", "passo": "p4"}]}]}]}]}}
```

Targets point to nodes or edges of a `diagrama` block (edges without `id` use `de->para`).

### Choreography: hide, frame and comment

Operations that drive the camera, take elements off stage and annotate the diagram without changing it. Example (diagram `pedido` with nodes `api`, `fila`, `legado`):

```json
{"id": "p1", "explicacao": "The legacy integration leaves the stage; the API receives the order.", "operacoes": [
  {"op": "ocultar", "alvo": {"bloco": "pedido", "no": "legado"}, "transicao": "fade", "duracao_ms": 300},
  {"op": "comentar", "id": "nota-api", "alvo": {"bloco": "pedido", "no": "api"}, "texto": "Entry point", "transicao": "fade"}]},
{"id": "p2", "explicacao": "Zooms into the API and the queue.", "operacoes": [
  {"op": "enquadrar", "alvos": [{"bloco": "pedido", "no": "api"}, {"bloco": "pedido", "no": "fila"}], "duracao_ms": 600},
  {"op": "remover-comentario", "id": "nota-api", "transicao": "fade"}]},
{"id": "p3", "explicacao": "Back to the whole.", "operacoes": [
  {"op": "enquadrar-tudo", "bloco": "pedido"},
  {"op": "revelar", "alvo": {"bloco": "pedido", "no": "legado"}, "transicao": "fade"}]}
```

- `ocultar {alvo, transicao?, duracao_ms?}` removes the node or edge from the screen, from interaction and from assistive technologies; `revelar` (same optional fields) brings it back. An edge disappears while either end is hidden and comes back according to its own intent (an edge hidden explicitly only comes back with `revelar`). A `revelar` that only undoes an `ocultar` of the scene does not fade the rest of the diagram.
- `enquadrar {alvos, duracao_ms?}` zooms into one or more nodes or edges of **the same** diagram (default 800 ms); `enquadrar-tudo {bloco, duracao_ms?}` shows the whole diagram fitted to the screen (never enlarged beyond its real size). No coordinates: the reader computes the frame from the geometry and the screen. The frame lasts until another camera operation; leaving the script restores the full diagram.
- `comentar {id, alvo, texto, transicao?, duracao_ms?}` places a note next to the node or edge (plain text, up to 300 characters; HTML is shown literally); `remover-comentario {id, transicao?, duracao_ms?}` removes it. Comment ids are unique in the script and the removal references a comment of the same scene. A comment on a hidden target is kept and comes back with the target.
- `transicao`: `fade` or `instantanea`; without it the change is instant, as before. `duracao_ms` (an integer from 0 to 5000; fade default 400) only applies with `"transicao": "fade"`.
- The operations of a step start together; on the same target the last one declared wins. The player speed scales the durations; autoplay waits for the longest transition of the step. Jumps, going back, branches and reduced motion show the final state directly, and the "Script as text" describes hidden elements, frames and comments.
- **Export video**: the script player has an "Export video" button that restarts the current scene, plays it to the end at the chosen speed, records only the diagram (1280×720, theme background) and downloads a `.webm`. Everything happens in the browser, without a server. "Stop recording" delivers the partial video; leaving the script cancels without a file. Limits: WebM only and no audio, the tab must stay visible while recording, the duration is the real playback time, and scenes that end in `ramificar` record only the linear path. Without `MediaRecorder` or WebM in the browser, the button is disabled with the reason.
- **Conflicting revisions:** when you get `CANVAS_REVISAO_CONFLITANTE`, use `canvas_diff` (`from` = yours, `to` = the current one) to see what the other agent changed before reapplying your edit; the snapshots of every revision are kept.
- **Export out of baak**: to publish the result (PR, ticket, Slack), use `canvas_export` with `format: "md"` (optional `section` and `baseUrl`; CLI: `baak canvas export <id> --format md [--section <id>] [--base-url <url>]`). The Markdown has no HTML: texts, tables and code go as they are; diagrams, visual patterns and graph slices become lists of entities and relations with their provenance, charts become a table with the unit, and the end lists the sources and cited nodes, with links to the viewer. The labels the converter writes follow the installation language (`BAAK_LANG`), or the `lang` query of the route; authored text is never translated. A section that does not exist returns an error with the list of sections. In the reader, the "Export" menu has a scope (document or current section) and the HTML, SVG, PNG (2× scale, theme background) and Markdown formats (the same text as the CLI, through the `/canvas/<id>.md` route), plus "Print / PDF" (open sections, one per page, light theme); each diagram, visual pattern, chart and graph slice has "Export image" (PNG or SVG) on the block itself. A PNG of a very long document (over 16,000 px) fails with the suggestion to export by section.

Good: zooming into the part the explanation discusses and commenting on why. Bad: using comments for content that belongs in `explicacao`, or hiding elements to cover gaps.

## Deep documentation

`canvas_deep` (`id` of the index) returns the progress of the collection — index and N1/N2/N3 pages — and what is missing for the review (`DEEP_REVISAO_INCOMPLETA`, `DEEP_NAO_E_INDICE`).

Index: `documentacao` with `versao: 1`, `papel: "indice"`, `estado: "rascunho"`, `pedido {resumo, publico?, escopo?, perguntas[{id, texto}]}`, `etapas` (all 7: `descoberta`, `pesquisa`, `modelagem`, `narrativa`, `visual`, `composicao`, `revisao`, each `{id, estado: pendente|concluida|bloqueada, resumo?, lacunas?}`), `fontes [{id, fonte, examinada}]`, `alegacoes [{id, texto, natureza: observada|inferida|incerta|hipotetica, fontes?, base?, nos?, justificativa?, lacuna?, destinos?}]`, `conceitos`, `capitulos [{id, titulo, objetivo?}]`, `paginas [{id, canvas, capitulo, nivel: 1|2|3, titulo, objetivo?}]`, `ligacoes [{id, de, para, tipo: aprofundar|resumir|relacionado|prerequisito}]`, `cobertura [{pergunta, destinos, lacuna?}]`, `revisao {verificacoes [{tipo, estado: aprovada|reprovada|nao-executada, por?, resumo?}], achados [{id, severidade: bloqueante|aviso, motivo, estado: aberto|resolvido, alvo?, resolucao?}]}`.

Page: `documentacao: {versao: 1, papel: "pagina", indice: "<index id>", pagina: "<id in the plan>", nivel: 1|2|3}`.

Destinations: `{pagina, secao?, bloco?}` or `{indice: true, secao?, bloco?}`.

## Block generators (`canvas_generate`)

`canvas_generate` (`generator` plus the parameters below; CLI: `baak canvas generate <generator> --json`) returns ready, valid DSL blocks, with ids prefixed by `prefix` (default: the generator name), **without writing**. Include the blocks in the document (`blocos` or in a section), merge the returned `nos` and `fontes`, and write with `canvas_create`/`canvas_update`. Invalid parameters come back with `codigo`, `caminho` and `dica`.

| generator | parameters | returns |
|---|---|---|
| `nos` | `nodes` (1–40 ids), `cards?`, `title?` | `tabela` (title, type, summary, status), optional `cartoes` and a `grafo` with the nodes |
| `relacoes` | `node`, `depth?` 1–2, `title?` | `diagrama` with the neighbors and edges (label = description; details = type and description); up to 24 edges, specific ones before `relacionado-a`, with a warning when cut |
| `dados` | `columns` (category + series), `rows`, `unit?`, `chart?` `barras|linhas|nenhum`, `title?`, `sources?`, `provenance?` | `tabela` and the chart `visual`; series values must be numbers (`312`, not `"312 s"`: use `unidade`) |
| `linha-tempo-tarefa` | `task`, `title?` | `visual` `linha-tempo` with the creation and revalidations of the nodes tagged `tarefa-<id>` (up to 40 events) |
| `modelo` | `canvas` (the template canvas id) | `topo`, `secoes` and `blocos` of the given canvas, with the same ids and types (no `prefixo`) and the texts and numbers replaced by `[[preencher: ...]]`; `nos`, `fontes`, `tags` and `documentacao` are not copied |

Provenance: items taken from the graph get `verificado` when the node or edge has a source and is active, and `inferido` otherwise (with a `gerador` warning for suspect, expired or obsolete nodes); in `dados`, `verificado` when there are `sources`, otherwise `inferido` (or the requested `provenance`).

**Placeholders:** a text with `[[preencher: <description>]]` (any field, except `codigo` and `codigo-anotado` blocks) makes writing and `canvas_validate` fail with `DSL_MARCADOR_PENDENTE`, listing the path of each placeholder (in `erros`) and the description in the hint. Replace all of them with the real content.

## Editorial inspection

Besides the structure, `canvas_create`, `canvas_update` and `canvas_validate` return warnings with `nivel: "editorial"` (`codigo`, `caminho`, `mensagem`, `dica`); they **do not block** writing:

- `EDITORIAL_VERIFICADO_SEM_SUSTENTACAO`: an item with `procedencia: verificado` while the canvas has no `fontes` and no cited nodes (the script's `no` does not count).
- `EDITORIAL_DATA_RELATIVA`: "yesterday", "last week", "recently", "ontem", "semana passada"... Use the date or the milestone. "Today"/"hoje" and code do not count.
- `EDITORIAL_TERMO_AUSENTE`: a `semantica.termos` term that does not appear in the text (the highlight is literal).
- `EDITORIAL_SECAO_SEM_ANCORA`: a section, in a document with more than one, without a node, a `grafo` block, code with `arquivo`, a source cited in the text, a `#sel=` link, a mention of a top-level source (file name) or of a node of `nos` (id, slug or title).
- `EDITORIAL_METRICA_SEM_UNIDADE`: a `metrica` whose value has no unit and no `contexto`.
- `EDITORIAL_LINK_INEXISTENTE`: a Markdown link `#c=<canvas>&secao=<secao>` or `index.html#sel=<node>` to a canvas, section or node that does not exist.

`canvas_validate` with `strict: true` returns these warnings as a `DSL_EDITORIAL_ESTRITO` error (all of them in `erros`); use it before delivering.

## Error codes

`DSL_ESQUEMA_INVALIDO`, `DSL_CAMPO_DO_SISTEMA`, `DSL_ID_DUPLICADO`, `DSL_REFERENCIA_INVALIDA`, `DSL_LIMITE_EXCEDIDO`, `DSL_VERSAO_NAO_SUPORTADA`, `DSL_SEGREDO`, `DSL_MARCADOR_PENDENTE`, `DSL_EDITORIAL_ESTRITO`, `CANVAS_JA_EXISTE`, `CANVAS_NAO_ENCONTRADO`, `CANVAS_REVISAO_CONFLITANTE`, `CANVAS_REVISAO_AUSENTE`, `CANVAS_ID_INVALIDO`, `DEEP_REVISAO_INCOMPLETA`, `DEEP_NAO_E_INDICE`.

Messages follow the installation language (`BAAK_LANG`); the codes, `caminho` and the DSL keys never change.

Limits: 512,000 bytes, 16 nesting levels, 200 blocks, 64 items per collection unless a block has its own limit.

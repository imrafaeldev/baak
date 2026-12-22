# Integration pilot

Portuguese version: [piloto-de-integracao.md](piloto-de-integracao.md).

This protocol checks whether Baak became easier to understand and operate after
fronts F7 to F11 of the proposal "Baak · Conhecimento conectado em todas as
telas" (canvas `baak-da-intencao-a-prova`, section 10). It compares the current
version with the proposal on the same data, and records each round as a
project measurement.

The targets guide how results are read and do not block conclusions
(decision `metas-orientam` of the Change `escala-e-colaboracao`).

## Data and versions

- Demo project described in [demo-project-selector.md](demo-project-selector.md),
  loaded the same way in both versions.
- Version A: the build before front F7.
- Version B: the build with the relation ontology, the cross-screen preview,
  relation confidence and time, actions and agents from the selection, saved
  queries, simulation and collaboration.
- Record the evaluated Baak revision (`revision` from
  `GET /api/projects/<p>/graph`) before the first task. It goes into every
  measurement of the round.

## Participants and order

Each participant performs the six tasks in both versions. The version order
alternates between participants, so that learning from the first version does
not always favor the same one:

| Participant | First version | Second version |
| --- | --- | --- |
| P1, P3, P5… | A | B |
| P2, P4, P6… | B | A |

Between versions, rotate the opening task (the first of the six becomes the
last) to reduce the order effect within the round.

## Tasks

| # | Task | Success criterion |
| --- | --- | --- |
| 1 | Exploration without a Work item | Explain who reads the catalog, find the source and return to the right passage without creating an operational record. |
| 2 | Change with an agent | Recognize which proof is missing, request the verification and find the result without copying IDs. |
| 3 | Concurrent revision | Change the revision during the test. The old evidence stays identified and does not automatically approve the new version. |
| 4 | Partial confidence | Tell apart missing data, an empty result, a failed test and an unreachable source. |
| 5 | Accessibility and continuity | Complete both paths on a phone and with the keyboard. Restore selection, position and focus when going back. |
| 6 | Compatibility | Open older links and get the same interpretation for the same authorized context in web, CLI and MCP. |

## Metrics

Measure correctness before speed. A task only counts time when the answer is
correct.

| Metric | ID | Unit | Direction | How to measure |
| --- | --- | --- | --- | --- |
| Correctness | `piloto-acerto` | % | higher is better | Tasks completed by the table criterion, out of six. |
| Time to the correct answer | `piloto-tempo-ate-resposta` | s | lower is better | From reading the prompt to the correct answer, per task. |
| Repeated searches | `piloto-buscas-repetidas` | count | lower is better | Searches with the same terms within the same task. |
| Lost positions | `piloto-perdas-de-posicao` | count | lower is better | Times the person loses the selection, the passage or the focus when going back. |
| Manual context switches | `piloto-trocas-de-contexto` | count | lower is better | IDs copied, or project or Work item switched by hand. |
| Undue acceptances | `piloto-aceites-indevidos` | count | lower is better | Evidence or review accepted without proof of the current revision. |

Latency lives in [performance.md](../apps/web/tests/performance.md), with the
first access and the cached access of the preview, the path and the saved
query, and the number of nodes and relations queried.

## Initial targets

- No undue acceptance in the test cases.
- No manual copy of an identifier.
- 30% reduction in the median time to the correct answer, with no loss of
  correctness.

## Recording a round

Declare the metrics once per project:

```sh
baak metrics add piloto-acerto --name "Acerto nas tarefas do piloto" --unit % --direction higher-better
baak metrics add piloto-tempo-ate-resposta --name "Tempo até a resposta correta" --unit s --direction lower-better
baak metrics add piloto-buscas-repetidas --name "Buscas repetidas" --unit contagem --direction lower-better
baak metrics add piloto-perdas-de-posicao --name "Perdas de posição" --unit contagem --direction lower-better
baak metrics add piloto-trocas-de-contexto --name "Trocas manuais de contexto" --unit contagem --direction lower-better
baak metrics add piloto-aceites-indevidos --name "Aceites indevidos" --unit contagem --direction lower-better
```

The `baak` project already has these six metrics in its catalog.

Record each value on the node `concept:piloto-de-integracao`, with the
conditions that identify the round. The evaluated Baak revision goes in
`revisao-baak`:

```sh
baak measure concept:piloto-de-integracao --metric piloto-tempo-ate-resposta --value 95 \
  --at 2026-12-22 --environment piloto --source doc:docs/piloto-de-integracao.md \
  --condition rodada=1 --condition participante=p2 --condition versao=B \
  --condition ordem=B-A --condition tarefa=1 --condition revisao-baak=<revision> --by "$USER"
```

Through MCP, use `baak_measure` with the same fields. The conditions are part of
the idempotency key. Repeating the command with another value corrects the
measurement.

To compare the versions:

```sh
baak measurements piloto-tempo-ate-resposta --condition rodada=1 --condition versao=A
baak measurements piloto-tempo-ate-resposta --condition rodada=1 --condition versao=B
```

`apps/web/tests/colaboracao.mjs` records a sample round and checks that the
evaluated revision comes back when reading.

## Decision after the pilot

Semantic zoom in the Graph stays out until the pilot measures how many
projects have enough `part-of` composition (decision
`zoom-depois-do-piloto`). Record that count with the round, as a project
measurement.

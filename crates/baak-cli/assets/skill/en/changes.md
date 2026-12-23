# Specs and Changes in baak

The graph keeps **observed facts**. What the product **must** do lives in current specs and Changes, per project:

```
data/<project>/specs/<capability>.toon           current (a capability can have levels: grafo/modelo)
data/<project>/changes/<id>/change.toon          contract of the current revision (normative source)
data/<project>/changes/<id>/canvas.json          presentation, bound to the revision and the hash
data/<project>/changes/<id>/estado.json          progress, approval, evidence and audit
data/<project>/changes/<id>/historico/<rev>/     the pair of each revision
```

Do not edit these files by hand: use the `baak_spec_*`, `baak_change_*` and `baak_orchestrate_*` tools (CLI: `baak spec`,
`baak change`, `baak orchestrate`). The ready flows are `baak:explore`, `baak:propose`, `baak:apply`, `baak:verify`, `baak:archive`
and `baak:config` (texts in `fluxos/`).

The contract keys and the state names (`proposta`, `em-implementacao`, `concluida`, `adicionar`, ...) are Portuguese and
stay as they are in every language; write the content (titles, statements, scenarios) in the language of the project.

## Contract

```toon
esquema: 1
id: withdrawal-limit
titulo: Daily withdrawal limit
objetivo: Refuse withdrawals above the daily limit.
escopo[1]: withdrawal service
naoObjetivos[1]: monthly limit
design: Validate before the debit.
decisoes[1]{id,titulo,texto,origem}:
  dec1,Validate in the service,The rule stays in the domain.,suposicao
deltas[1]:
  - id: d1
    capacidade: withdrawal/limit
    operacao: adicionar
    requisito: daily-limit
    nome: Daily limit
    conteudo:
      enunciado: The system MUST refuse withdrawals above the daily limit.
      cenarios[1]:
        - id: above-the-limit
          nome: Above the limit
          passos[2]: WHEN the withdrawal goes over the limit,THEN the withdrawal is refused
tarefas[1]:
  - id: "1.1"
    titulo: Validate the limit
    escopo[1]: wallet/internal/withdraw
```

It can be sent as JSON with the same fields. Rules:

- `adicionar` needs `nome` and `conteudo`; `modificar` needs the **complete** requirement (a scenario that leaves goes in
  `cenariosRemovidos`); `remover` needs `motivo`; `renomear` needs `novoNome`. The identity (`requisito`) never changes
  and is never reused.
- A statement with `SHALL`, `MUST`, `DEVE` or `DEVEM`; every requirement has a scenario with `WHEN/QUANDO` and
  `THEN/ENTÃO`.
- baak fills in the base of each delta. If the current spec moves on, only `baak_change_rebase` solves it (`resolutions`: one
  decision per delta).
- A source that does not exist yet is accepted in a proposal; it does not make the requirement a verified fact.
- A decision says who decided it in `origem` (`pessoa`, `delegada`, `spec`, `suposicao`) and, while undecided, carries
  `situacao: aberta` and `pergunta`; the fields of each case are in `fluxos/propose.md`. `baak_change_confirm` records that
  a person confirmed an assumption: it creates no revision and discards no proof, and a revision that changes the
  decision discards the confirmation.

## Lifecycle

Three states: `proposta → em-implementacao → concluida` (or `cancelada`, with history). Changes written with the old
names (rascunho, aprovada, verificada, arquivada) are read in the matching new state.

- **Approval and verification are records, not gates.** They show as badges on the Change and in `baak_change_get`, but do
  not change the state or block any step. `baak_change_approve` records an explicit human approval, with `approvedBy`
  (the person) and `confirmation` (their answer); agent names are refused. `baak_change_verify` records the conformance
  matrix. In the tools that change the Change, also pass the current `revision`. Skipping the UI cycle, accepting a
  divergent model and a conformance exception still require the person.
- Changing the contract creates a revision and clears the approval and verification records of the previous one (the
  state stays). Progress, evidence and task levels are operational and do not change the revision.
- **Start** (`baak_change_start`, the `baak:apply` flow): `proposta → em-implementacao`. Needs concluded dependencies and no
  blocking conflict.
- **Conclude** (`baak_change_archive`, the `baak:archive` flow): `em-implementacao → concluida`, consolidating the deltas into
  the specs. Pending tasks, scenarios without evidence and missing approval or verification become warnings (`notes` in
  `baak_change_next`), not blocks; it needs concluded dependencies, no blocking conflict and a consolidation that applies to
  the current specs. Repeating it is safe; an interruption leaves the old version or the new one, never a mix.
  In the same transaction, decisions of `pessoa`, `delegada` or a confirmed assumption become `decision` nodes; the
  response says in `decisions` what was created, what already existed and what stayed out of the graph.

## Change canvas

The default one is generated along with the Change and cites every item by id in `norma` blocks (the content comes from
the contract when it is read, in the reader's language). To explain, publish a `narrative` (ordinary blocks) with
`baak_change_publish_canvas`; a narrative does not create requirements. A new revision leaves the canvas `desatualizada`
until it is regenerated.

## Conflicts, impact and conformance

- `baak_change_impact` (`depth`): degrees `direto`, `transitivo`, `inferido`, `desconhecido`, with a path and **gaps**. Never
  say the impact is complete.
- `baak_change_conflicts`: structural conflicts block (same requirement, repeated identity, removed dependency, divergent
  baseline); a similar file, node or text only warns. Resolve with `baak_change_resolve` (`conflict`, `precedent`,
  `justification`: who goes first).
- `baak_change_evidence`: `teste` (command, environment, source or commit), `inspecao` (sources and justification) or
  `excecao` (human approval; still "without proof"). Prefer `baak change evidence ... --run -- <command>`.
  A source that changes makes the evidence outdated. A run in which no test ran is `nao-executado` and proves nothing;
  declaring `aprovado` with such an output is refused (`EVIDENCIA_SEM_TESTE`). baak recognizes cargo test, pytest,
  unittest, go test, node --test, vitest, jest and playwright; other commands are judged by the exit code.
- An effect outside the contract (`effects` of `baak_change_verify`; CLI `--effects`) is what the code does and the
  contract does not ask for. It stays open, without blocking, until resolved by its `id` with `situacao`: `aceito` (by a
  person: `aceitoPor`, `confirmacao`), `removido` (`justificativa`) or `no-contrato` (`requisito`).
- `baak_drift`: current spec × sources. Never rewrite the spec to match the code.

## Orchestration

Levels by risk and structure (0 to 3 in `risco`, `ambiguidade`, `alcance`, `concorrencia`, `criticidade`,
`testabilidade`): **complexo** if concurrency ≥ 2, criticality 3 or risk 3; otherwise **alto** if reach, risk or
criticality ≥ 2, or ambiguity/testability 3; **simples** only without reach, concurrency or criticality and with risk,
ambiguity and testability ≤ 1; the rest is **medio**. The orchestrator coordinates and is not a level.

`baak_orchestrate_plan` → `baak_orchestrate_dispatch` (`lease` and minimal `package`) → delegate as `howToDelegate` says →
`baak_orchestrate_result` with the `effectiveConfig` the harness reported (or nothing). The session dropped:
`baak_orchestrate_resume`, check the real state, `baak_orchestrate_reconcile`.
Escalation only for complexity, if the local policy allows it, never downgrading and never overriding a level chosen by
the user.

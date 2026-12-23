# baak:propose — create a Change in TOON + Canvas

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

This flow only plans. Do not edit code or specs and do not start the implementation in the same answer, even if the
request says "implement" or "fix": that does not apply here. Implementing is `baak:apply`, in a new request.

1. Understand the request. Without a clear request, ask what to change, without offering ready-made options. Before
   closing the contract, look for a concrete case in which the plausible readings of the request give different results
   (in scope, behavior, compatibility or acceptance). If the request, a spec or a delegation already settles it, go on
   without asking. Otherwise ask about that case, without building the answer into the question; if the person cannot
   answer now, record the decision with `situacao: aberta`, `pergunta` and `cenarios`. A minor detail: assume what is
   reasonable and record it as an assumption.
2. Context: `baak_context`, `baak_spec_list`/`baak_spec_get` and `baak_change_list`. If an active Change on the same subject
   already exists, show it and ask whether the user wants to revise it (`baak_change_revise`) or create another one.
3. Read the sources before writing: the code, the tests and the configuration the change touches (`baak_about_file` on
   each file) and confirm what baak brings as suspect, expired or divergent (`baak_drift`). An unavailable source: state the
   limitation and ask whether it affects the plan. In the contract, separate observed behavior from what is assumption
   and from what is proposal. A conflict with a current spec is shown to the user, not decided silently.
4. Write the contract (`change.toon`, or the same object in JSON) with every field: `id`, `titulo`, `motivacao`,
   `objetivo`, `escopo`, `naoObjetivos`, `design`, `decisoes`, `deltas` and `tarefas`. The keys stay in Portuguese; the
   content is written in the language of the project.
   Before writing, read `escrita.md` from the baak skill.
   - deltas: `{id, capacidade, operacao: adicionar|modificar|remover|renomear, requisito, nome?, novoNome?, motivo?,
     conteudo: {enunciado with SHALL/MUST/DEVE, cenarios: [{id, nome, passos: ["WHEN ...", "THEN ..."]}], nos, fontes,
     depende}}`. `modificar` carries the complete requirement; a current scenario that leaves goes in
     `cenariosRemovidos`.
     One obligation per sentence; the scenario name says its case and does not repeat the requirement's.
   - tarefas: `{id, titulo, depende, escopo: [paths the task edits], cenarios: [capability#requirement#scenario],
     criterios}`. A precise scope allows running in parallel; without a scope the task runs alone. Discovery happens
     now: no generic task such as "explore the code" or "plan". Whatever stays open becomes a task with the specific
     question.
   - decisoes: `{id, titulo, texto, origem, por?, confirmacao?, requisito?, situacao?, pergunta?, cenarios?}`. The case
     that separates the readings becomes a scenario, cited in `cenarios` (`capability#requirement#scenario`). Every
     decision taken has an `origem`: `pessoa` or `delegada`, with `por` (the person's name) and `confirmacao` (their
     answer, copied); `spec`, with a `requisito` in force (`capability#requirement`); `suposicao`, for what you assumed.
     Never attribute to the person what they did not say.
5. Classify each task: `classifications = {"<id>": {criterios: {risco, ambiguidade, alcance, concorrencia,
   criticidade, testabilidade}, justificativa}}` (0 to 3). The level comes from risk and structure, never from the
   length of the text: simples (local and reversible), medio (conventional), alto (integrates several components),
   complexo (architecture, critical invariants, concurrency, delicate migration).
6. `baak_change_create` (`contract` + `classifications`). Fix each error by its `codigo`, `caminho` and `dica`.
7. Presentation: the default canvas already references every item. To explain better, publish a narrative with
   `baak_change_publish_canvas` (`narrative`, with ordinary blocks); the narrative explains, it does not create
   requirements.
8. `baak_change_validate` and handle `problemas` and `conflitos`. `baak_change_impact` for the impact and the gaps
   (validating does not bring impact). The Change is born `proposta`.
9. Present to the user: goal, before and after, scenarios, decisions with their origin,
   open questions, tasks with level and reason, impact and gaps, and the `baak_change_open` URL. Ask whether they want to adjust anything (levels included). Do not ask
   for approval: approval is only a record and is not a prerequisite of `baak:apply`.
10. Stop here. The next step is `baak:apply`, when the user asks for it.

Refining is `baak_change_revise` with the current `revision`; changing the content clears the approval record of the
previous revision.

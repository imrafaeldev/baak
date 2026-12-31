# Commands and MCP tools

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](reference.pt-BR.md)

Generated from `baak 0.13.0` by `scripts/gen_reference.py`. Do not edit by hand.

`baak <command> --help` shows every option. The output is JSON, except where the product of the command is text.

- [Commands](#commands)
- [MCP tools](#mcp-tools)

## Commands

| Command | What it does |
| --- | --- |
| `serve` | Serves the HTTP API and, when built, the PWA |
| `mcp` | MCP server over stdio (configure it in the agent harness) |
| `migrate` | Applies pending migrations and prints the backend |
| `project` | Projects |
| `import` | Imports legacy JSON data: a project directory (data/&lt;p>, named by --project, default the directory name) or the data/ directory with all of them |
| `export` | Exports the current project as legacy JSON into a new directory (never overwrites) |
| `search` | Search nodes and canvases (stems, typo tolerance, synonyms, aliases, highlighted snippet) |
| `show` | A node or an edge (`from\|type\|to`) in full: sources, cycle, provenance and relations |
| `neighbors` | Nodes and edges within a few hops of a node |
| `references` | Who cites a node, canvas, Change, capability or capability#requirement (canvases, requirements, Changes, work items, evidence) |
| `context` | Briefing to start a task in one call: nodes, relations, attention and gaps |
| `pending` | Expired and suspect items (suspect first) |
| `health` | Graph health: authorship, review backlog, never-reviewed items, hubs and usage |
| `validate` | Checks the integrity of the graph (exits 1 on errors) |
| `useful` | Rates an item you read: useful, useless or misleading |
| `session` | What a session wrote (or declared as nothing to record) |
| `changes` | What changed in a period: counts by operation, type and domain, and the items touched |
| `measurements` | Series of one metric over the graph, by target |
| `semantics` | Inspect or precompute the optional embeddings cache |
| `stats` | Counts by type, status and domain |
| `query` | Saved queries: a search with its filters, reopened by id and computed on demand |
| `what-if` | What a removal or a change of a node would reach, without writing anything |
| `add-node` | Creates a node (needs title, summary and at least one source) |
| `update-node` | Updates a node: content changes count as a review and make dependents suspect |
| `link` | Creates or updates an edge from → to |
| `retype` | Changes the type of an edge |
| `revalidate` | Records a review of a node or edge |
| `record` | Atomic batch of writes from a JSON file (all or nothing; up to 100 operations) |
| `merge` | Merges a duplicate node into another (the duplicate becomes obsolete, pointing at the kept one) |
| `synonyms` | Synonym groups of the project: list, add or remove |
| `measure` | Records a measurement on a node |
| `metrics` | Metric catalog every measurement draws from |
| `canvas` | Canvases: visual explanations linked to the graph |
| `spec` | Current specifications (what the product MUST do) |
| `change` | Changes: three states (proposta → em-implementacao → concluida); approval and verification are records |
| `orchestrate` | Delegation of the tasks of a Change to the agents of a harness |
| `config` | Models and efforts per harness (local to the machine) |
| `task` | Tasks (tag task-&lt;id>): dossier, links, report and closing with consolidation |
| `ui` | Optional GLM then Muse cycle for visual tasks (state in $BAAK_UI_DIR) |
| `verify-sources` | Marks as suspect what has a changed source, relocates moved lines and propagates the suspicion |
| `maintenance` | Upkeep: expired items, sources and validation (exits 1 on validation errors) |
| `extract` | Runs the structural extraction configured in the schema (endpoints, tables and events) |
| `suggest` | Suggests first facts from the decision records in the repository, as a batch for `baak record`. Writes nothing |
| `seed` | Creates the anchor nodes of the services and of the documentation (idempotent) |
| `hook` | Session event of an agent host (JSON on stdin; called by the hooks and the opencode plugin). Never fails: on any problem it prints the neutral output |
| `about` | Knowledge citing a file; with --hook, reads a Claude Code tool event on stdin and injects context |
| `nothing-to-record` | Declares that the session left no new knowledge (satisfies the stop check) |
| `review` | Periodic review of expired and suspect knowledge by an agent, without a session |
| `engineering-review` | Capture, investigate and revisit local Git changes with project context |
| `install` | Registers the MCP server, skill, session hooks and opencode plugin in the agent hosts (with backups) |
| `uninstall` | Removes what `baak install` added, keeping user and third-party entries |
| `doctor` | Checks the installation in every host and whether the core answers |
| `wizard` | Configure the database and agent profiles without opening an existing store |
| `accounts` | People who may sign in to the viewer: readers, writers and admins |

### Inside `baak project`

| Command | What it does |
| --- | --- |
| `project list` | — |
| `project create` | — |
| `project add` | Registers a folder as a project named after it |
| `project set-root` | — |
| `project set-layout` | Says where the repositories and the documentation of a project live inside its root. Replaces the previous layout |

### Inside `baak semantics`

| Command | What it does |
| --- | --- |
| `semantics status` | Situation of the semantic layer |
| `semantics warm` | Precomputes the vectors of the documents |

### Inside `baak query`

| Command | What it does |
| --- | --- |
| `query list` | Saved queries of the project |
| `query show` | One saved query |
| `query save` | Saves a query (same id replaces it, keeping its creator) |
| `query run` | Computes a saved query against the current graph |
| `query remove` | Removes a saved query |

### Inside `baak metrics`

| Command | What it does |
| --- | --- |
| `metrics list` | Lists the catalog |
| `metrics add` | Declares a metric |

### Inside `baak canvas`

| Command | What it does |
| --- | --- |
| `canvas create` | Creates a canvas from a DSL document (JSON, never HTML) |
| `canvas update` | Patches a canvas that is still at the expected revision |
| `canvas show` | A canvas, whole or by section; --revision reads an earlier one |
| `canvas list` | The canvases (by cited node or tag), with the summary of the snapshot index |
| `canvas texts` | Searchable text of every canvas (the corpus of the snapshot search) |
| `canvas diff` | Structural diff between two revisions of a canvas |
| `canvas search` | Lexical search over the canvases |
| `canvas remove` | Removes a canvas (and its revision snapshots) that is still at the expected revision |
| `canvas validate` | Validates a document or the stored canvases (exits 1 when one is invalid) |
| `canvas generate` | Generates validated canvas blocks without writing |
| `canvas deep` | Progress of a deep documentation collection |
| `canvas export` | Exports a canvas or a section as Markdown |
| `canvas verify` | Marks outdated the canvases with a changed source or node, and relocates moved blocks |

### Inside `baak spec`

| Command | What it does |
| --- | --- |
| `spec list` | Lists the current capabilities and requirements |
| `spec show` | The spec of a capability, or one requirement with traceability and history |

### Inside `baak change`

| Command | What it does |
| --- | --- |
| `change list` | Lists the Changes (revision, progress, presentation, phase, blocking conflicts) |
| `change create` | Creates a Change (state proposta) and its canvas from a change.toon or JSON |
| `change revise` | Publishes a new revision of the contract |
| `change show` | Reads the Change whole, by section or by item |
| `change canvas` | The published canvas, or --resolved the one built from the contract, state and specs |
| `change publish-canvas` | Publishes or regenerates the presentation of the revision |
| `change diff` | Semantic differences between revisions of the contract |
| `change validate` | What is missing to propose (exits 1 when it is not ready) |
| `change simulate` | How the specs would look if the Change were concluded now |
| `change conflicts` | Conflicts with the baseline and between active Changes |
| `change conformance` | Traceability and conformance matrix: scenario to evidence |
| `change impact` | Impact report of the revision |
| `change drift` | Divergences between the current specs and their sources (the specs never change) |
| `change propose` | Checks that the contract, classification and canvas are complete (every open Change is already 'proposta') |
| `change approve` | Records the HUMAN approval of the revision (only after a clear yes from the person); a record, not a gate |
| `change confirm` | Records that a PERSON confirmed an assumption (a decision of origin suposicao); keeps the revision and the evidence |
| `change start` | Starts the implementation: proposta → em-implementacao (dependencies concluded, no blocking conflict) |
| `change task` | Progress of a task |
| `change phase` | Sets the planning phase (does not change the revision) |
| `change classify` | Changes the level of a task before execution |
| `change evidence` | Records the evidence of a scenario; --run executes the test and records its result |
| `change verify` | Records the conformance verification (approved only with every task done and every scenario proved); a record, not a gate |
| `change archive` | Concludes the Change: em-implementacao → concluida, consolidating the deltas into the specs (one transaction; repeating it changes nothing) |
| `change cancel` | Cancels the Change keeping its history |
| `change rebase` | Moves the Change to the current baseline with explicit resolutions |
| `change resolve` | Resolves a conflict between Changes saying which goes first |
| `change open` | The address of the Change (or of the list) in the app |

### Inside `baak orchestrate`

| Command | What it does |
| --- | --- |
| `orchestrate plan` | What can be delegated now in this harness |
| `orchestrate dispatch` | Opens the lease of a ready task and returns the context package |
| `orchestrate result` | End of an attempt |
| `orchestrate resume` | Marks the expired dispatches for reconciliation; nothing is redispatched |
| `orchestrate reconcile` | Closes an interrupted dispatch with what was observed in the workspace |

### Inside `baak config`

| Command | What it does |
| --- | --- |
| `config open` | Opens the local panel in the browser (reuses the one that answers, else starts it) |
| `config panel` | Serves the panel on loopback until it stays idle |
| `config show` | Profiles, escalation policy, parallelism and project overrides |
| `config capabilities` | What each installed harness supports (providers, models, efforts, delegation) |
| `config set` | Sets the profile of a role |
| `config remove` | Removes the profile of a role |
| `config policy` | Escalation policy and parallelism of the orchestration |
| `config preview` | Shows what `apply` would change, file by file, without writing |
| `config apply` | Writes the agents and commands of the harness (with backup) |
| `config revert` | Undoes the last application |
| `config recover` | Restores an interrupted application |
| `config doctor` | Situation of the applied configuration (exits 1 on divergence) |

### Inside `baak task`

| Command | What it does |
| --- | --- |
| `task dossier` | Material to consolidate the task: nodes by type, absorption candidates, canvases and sources (read only) |
| `task report` | Markdown ready for a PR or ticket (read only) |
| `task link` | Links or unlinks nodes, canvases and specs to the task (idempotent; every error at once) |
| `task close` | Closes the task: creates the syntheses and absorbs the nodes asked, atomically |

### Inside `baak ui`

| Command | What it does |
| --- | --- |
| `ui detect` | Says whether the task changes visual presentation (audit required or not) |
| `ui open` | Opens the cycle of a visual task |
| `ui audit` | Records the Muse report (aprovado, reprovado or bloqueado) |
| `ui tests` | Marks the result of the technical tests |
| `ui close` | The gate: exits 0 only with an approved audit and passing tests |
| `ui show` | The state of the cycle |
| `ui summary` | Payload to persist the result in the graph (nodes and canvas) |

### Inside `baak review`

| Command | What it does |
| --- | --- |
| `review configure` | Sets the executor and the limits; only the options given change |
| `review run` | Investigates one round of every registered project |
| `review report` | Accounts for every item of the backlog recorded when its recovery started |
| `review status` | Shows the settings and the last round of each project |
| `review pause` | Stops new investigations until `resume` |
| `review resume` | Allows investigations again |
| `review schedule` | Installs the timer that runs `baak review run` (systemd, launchd or the Windows Task Scheduler) |

### Inside `baak engineering-review`

| Command | What it does |
| --- | --- |
| `engineering-review create` | Create a review and capture its first Git snapshot |
| `engineering-review impact` | Show the facts, requirements and Changes a diff touches, without saving a review |
| `engineering-review list` | List saved reviews, optionally filtered by Change, Spec or graph node |
| `engineering-review get` | Read a saved review and its findings |
| `engineering-review context` | Read captured changes and their project context |
| `engineering-review submit` | Submit observations as hypotheses, or report an interrupted attempt |
| `engineering-review validate` | Record a finding's validation with evidence and an attempt to refute it |
| `engineering-review finish` | Close the review with an optional summary |
| `engineering-review rerun` | Capture a new run of the same review |
| `engineering-review propose` | Draft a corrective Change from selected confirmed findings |

### Inside `baak accounts`

| Command | What it does |
| --- | --- |
| `accounts list` | Lists the accounts and their roles |
| `accounts add` | Adds a person and prints a generated password, shown only once |
| `accounts role` | Changes what a person may do. It takes effect at once |
| `accounts password` | Sets another password and ends the open sessions of the account |
| `accounts remove` | Removes a person, who loses access at once |

## MCP tools

`baak mcp` serves these 92 tools over stdio. Agents see the full description of each one, with its parameters.

### Knowledge

| Tool | What it does |
| --- | --- |
| `baak_projects` | Projects and session default. linkedOnly returns names/revisions for default and allowed context peers. |
| `baak_context` | Active facts and edges, quarantine alerts, gaps. failedAttempts lists what already failed around the request: read it before repeating. |
| `baak_review_queue` | Preview the project review queue with causes, sources, dependencies and revisions. |
| `baak_review_acquire` | Acquire an investigation for the id and revision returned by baak_context or baak_review_queue. |
| `baak_search` | Rank nodes and canvases (and, when natures lists them, Work items, Changes, requirements and evidence; an exact id comes first). |
| `baak_show` | A node or edge (id from\|type\|to) in full: sources, cycle, provenance and, for a node, relations. |
| `baak_neighbors` | Active paths up to depth 3. |
| `baak_references` | Who cites a node, canvas, Change, capability or capability#requirement: canvases, requirements, Changes, work items and evidence, each with the citing field (via). |
| `baak_pending` | Items to review (expired) or suspect, suspect first; without filters, includes at the end what concluded Changes left to review (nature review, origin.change, reason, file). |
| `baak_stats` | Counts by type, status and domain. |
| `baak_journal` | Most recent writes. |
| `baak_about_file` | Nodes, edges and canvases citing a file or directory, with the current state of each source (ok, moved, changed, removed, unavailable). |
| `baak_measurements` | Metric series per target. |
| `baak_changes` | What changed in a period (default: last 7 days): counts by operation/type/domain and the items touched. |
| `baak_session` | Audit of what an agent session wrote (or declared as nothing to record). |
| `baak_health` | Health, evidence, contradictions, emerging groups and review backlog. |
| `baak_add_node` | Creates a node. id defaults to &lt;type>:&lt;slug of title>. |
| `baak_update_node` | Updates a node. |
| `baak_link` | Creates or updates an edge from → to. |
| `baak_revalidate` | Records a review of a node or edge: unchanged (consolidates), changed (demotes, dependents become suspect) or invalid (obsolete). |
| `baak_record` | Atomic batch, all or nothing: validates every operation and writes once, or returns ALL errors with their path (operations[3].sources[0]). ops: {op: create_node (with optional ref '$name'), update_node, link, revalidate, ...fields of the single tools}; ids accept '$name' refs. |
| `baak_nothing_to_record` | Declares that this session left no new knowledge (the graph does not change). |
| `baak_metrics` | Metric catalog every measurement draws from: 'list', or 'add' one (id in kebab-case, name, unit, direction). |
| `baak_measure` | Records a measurement on a node: a number with a metric of the catalog, the node measured ('target', default the node itself), the ISO date 'at', the environment and a source. |
| `baak_merge` | Merges a duplicate into the node kept: relations move (duplicates merge), aliases/tags/sources unite, the absorbed node becomes obsolete with a 'replaces' edge. |
| `baak_retype` | Changes a relation's type keeping its lifecycle and history (the edge id follows the new type). |
| `baak_synonyms` | Synonym groups used by search: list, add (2-12 one-word terms) or remove (the group containing group[0]). |
| `baak_maintenance` | Mechanical upkeep: persists expired statuses, verifies local sources (changed/removed → suspect, moved lines updated), validates, and marks canvases outdated (source or node changed, node removed or merged). |
| `baak_drift` | Divergences between the current specs and the sources linked to them (reports only; the specs never change). |
| `baak_useful` | Rates an item (node, edge or canvas) you read: 'useful', 'useless' or 'misleading', with the reason (up to 280 characters). |
| `baak_extract` | Runs the structural extraction configured in the schema (`extraction`): reads the code of the repositories and creates or updates the endpoint, table and event nodes, links the owning service, relocates sources that moved and marks as obsolete (or suspect, if uncertain) what disappeared. |

### Canvas

| Tool | What it does |
| --- | --- |
| `canvas_list` | Canvases filtered by cited node and tags. |
| `canvas_get` | A canvas or only the requested sections; 'revision' reads an earlier revision. |
| `canvas_validate` | Validates a canvas document without writing: errors carry code, path and hint; warnings come back. |
| `canvas_create` | Creates a canvas from the JSON DSL (never HTML/CSS/JS), linked to the graph nodes in 'nodes'. |
| `canvas_update` | Patches top fields of a canvas (each replaced whole; null removes) if it is still at 'revision'. |
| `canvas_remove` | Removes a canvas (and its revision snapshots) if it is still at 'revision'. |
| `canvas_diff` | Structural diff between two revisions of a canvas (default: previous → current). |
| `canvas_open` | URL of the canvas in the local viewer, already at the section ('section') or in focus ('focus', one section at a time). |
| `canvas_search` | Lexical search over canvases. |
| `canvas_generate` | Generate validated canvas blocks without writing. |
| `canvas_deep` | Progress of a deep documentation collection: pages, stages, coverage, open findings and what blocks the review. |
| `canvas_export` | Export a canvas or section as Markdown. |

### Changes

| Tool | What it does |
| --- | --- |
| `baak_change_list` | Changes with revision, progress, presentation, phase and blocking conflicts; 'state' (a state or a list) filters. |
| `baak_change_get` | Reads a Change whole (compact), by 'sections' (motivacao, objetivo, escopo, naoObjetivos, design, dependencias, decisoes, deltas, tarefas, estado, progresso, aprovacao, verificacao, consolidacao, evidencias, efeitos, historico) or by 'items' (delta:&lt;id>, requisito:&lt;cap>#&lt;req>, cenario:&lt;cap>#&lt;req>#&lt;scn>, tarefa:&lt;id>, decisao:&lt;id>); 'revision' reads the history; 'format' toon returns TOON. |
| `baak_change_create` | Creates a Change (state proposta) and its canvas. |
| `baak_change_revise` | Publishes a new contract revision from the current one (a stale revision returns the diff). |
| `baak_change_canvas` | Published canvas (references), or with resolved=true (content from the contract, state and specs). |
| `baak_change_publish_canvas` | Publishes the presentation of the current revision: a 'narrative' (explanatory blocks), your own 'canvas', or nothing to regenerate. |
| `baak_change_diff` | Semantic differences between revisions of a Change (default: previous → current). |
| `baak_change_validate` | What is missing in the contract and its presentation: problems with paths, conflicts and canvas. |
| `baak_change_simulate` | How the specs would look if the Change were concluded now (writes nothing). |
| `baak_change_impact` | Impact of the revision: entities with path and degree (direto, transitivo, inferido, desconhecido), files and gaps. |
| `baak_change_conflicts` | Conflicts with the baseline and between active Changes; 'bloqueia' keeps it from moving on. |
| `baak_change_resolve` | Resolves a conflict between Changes saying which goes first (with justification and actor). |
| `baak_change_rebase` | Explicit rebase: resolutions = {delta: {acao: manter\|substituir\|descartar, justificativa, delta?}} for each divergent delta. |
| `baak_change_propose` | Checks that the contract, classification and canvas are complete. |
| `baak_change_approve` | Records the HUMAN approval of the revision, obtained in the conversation. |
| `baak_change_confirm` | Records that a PERSON confirmed a decision of origin suposicao, obtained in the conversation; the agent does not confirm. |
| `baak_change_start` | Starts the implementation (apply): proposta → em-implementacao. |
| `baak_change_task` | Progress of a task (keeps the revision). |
| `baak_change_classify` | Changes a task's level before execution, with a reason; a level chosen by the user only changes with approvedBy and confirmation. |
| `baak_change_evidence` | Records the evidence of one scenario for the current revision. |
| `baak_change_verify` | Evaluates the conformance matrix and records the verification (approved only with every task done and every scenario proved). |
| `baak_change_archive` | Concludes the Change: em-implementacao → concluida, consolidating the deltas into the specs (one transaction); repeating it changes nothing. |
| `baak_change_cancel` | Cancels the Change keeping its history (reason required). |
| `baak_change_phase` | Sets (or removes, with null) the planning phase {id: F&lt;n>, nome?}; keeps the revision and the approval. |
| `baak_change_conformance` | Traceability and conformance matrix of the current revision. |
| `baak_change_open` | Makes sure the local viewer is running and returns the URL of the Change (before/after, scenarios, tasks, impact and evidence); without 'id', the one of the Change list. |

### Specs

| Tool | What it does |
| --- | --- |
| `baak_spec_list` | Current capabilities (specs) with purpose, requirements and who holds the authority. |
| `baak_spec_get` | A capability spec, or with 'requirement' one requirement with traceability and history; 'format' toon returns the TOON text. |

### Engineering review

| Tool | What it does |
| --- | --- |
| `baak_engineering_review_create` | Capture local Git changes and project context in a saved engineering review. |
| `baak_engineering_review_list` | List saved engineering reviews. |
| `baak_engineering_review_get` | Read a saved engineering review with its findings, decisions and run history. |
| `baak_engineering_review_context` | Read the captured Git diff and graph, Spec and Change context. |
| `baak_engineering_review_submit` | Submit findings as hypotheses, record an empty result, or explain why the run failed. |
| `baak_engineering_review_validate` | Record a validation with evidence and an attempt to refute the finding. |
| `baak_engineering_review_finish` | Close a review with an optional summary and preserve its history. |
| `baak_engineering_review_rerun` | Capture a new run for a saved review and preserve its prior runs. |
| `baak_engineering_review_propose` | Draft a corrective Change for selected confirmed findings after the person's decision. |

### Orchestration

| Tool | What it does |
| --- | --- |
| `baak_orchestrate_plan` | Tasks ready to delegate in this harness (DAG, scope, parallelism and profile) and why the others are blocked. |
| `baak_orchestrate_dispatch` | Opens the lease of a ready task and returns the context package and how to delegate. |
| `baak_orchestrate_result` | End of an attempt: result, cause, evidence, summary and effectiveConfiguration {modelo, esforco, fonte} ONLY from metadata the harness showed (session, usage by model); the requested profile or the agent's own report do not count: send null then. |
| `baak_orchestrate_resume` | Resume: marks expired dispatches (or, with assume=true, those of other sessions) for reconciliation. |
| `baak_orchestrate_reconcile` | Closes an interrupted dispatch with what you observed in the workspace. |

### Work items

| Tool | What it does |
| --- | --- |
| `baak_task_dossier` | Everything a task gathered: nodes, relations, canvases, specs, closure. |
| `baak_task_link` | Links existing nodes, canvases, specs and Changes to a task (shown as a work item) and unlinks those under remove. |
| `baak_task_report` | Task data and Markdown across the selected projects. |
| `baak_task_close` | Closes a task: creates syntheses (decision/flow/concept) and absorbs research/concept nodes into them (consolidatedInto), marking them extracted. |
| `baak_tasks` | Task index across the selected projects. |

### Configuration

| Tool | What it does |
| --- | --- |
| `baak_config_show` | Profiles per harness (with global or project origin), escalation policy and parallelism. |
| `baak_config_open` | baak:config — opens the local panel (loopback) of models and efforts per harness and returns the URL. |

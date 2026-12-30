# Context and evidence

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](contexto-baak.md)

This is the detailed guide to how Baak builds a briefing, keeps its evidence and was measured. To start using Baak, read the
[quickstart](quickstart.en.md) and the [concepts](concepts.en.md) first.

- [Getting a briefing](#getting-a-briefing)
- [Second stage of retrieval](#second-stage-of-retrieval)
- [Diagnosis and priorities](#diagnosis-and-priorities)
- [First-stage trial](#first-stage-trial)
- [Second-stage trial](#second-stage-trial)

## Getting a briefing

```sh
baak context "payment contract" --file src/payments.rs --budget 1000
baak context --group architecture/persistence
baak context --group architecture/persistence --if-none-match "$ETAG"
baak health
```

In MCP, use `baak_context` with `query`, `files`, `task` or `group`. The prompt `baak-comecar` already brings the briefing. Keep
the result and its `etag` together. Send the same arguments again with `ifNoneMatch`. If the answer is `unchanged`, reuse the
previous one. The server rebuilds the projection, including the expiry dates, before deciding. The comparison covers the project
and the visible content. A change outside that slice may keep the tag. To investigate changes outside it, use `baak_changes` and
the history of the items.

The limit, from 500 to 20,000, uses an estimate of four bytes per token over the compact JSON, including repeated entries,
relations, alerts, gaps and metadata. The MCP transport may duplicate the payload as text and `structuredContent`. The command line
prints with indentation. Inputs that exceed the reserve on their own need fewer files or a larger budget. The lexical search
considers up to 12 candidates, besides citations and the task. The field `truncated` counts what was left out while building that
slice, including alerts that did not fit. `omitted` holds the ids that did. An empty slice does not prove that there is no
knowledge.

### Integrity while you use it

1. Check the project and the revision of the source that applies. An active item is eligible for reading. For important decisions,
   confirm the interpretation too.
2. Use `files` with paths relative to the root, qualified by repository, or absolute. The engine looks for citations of nodes and
   relations in the graph it has loaded, and checks only the local matches. A text search alone does not read files from disk. The
   hash of an excerpt that moved preserves the evidence. When the evidence consulted diverges, was removed or is unavailable, the item
   is set apart in that reading. The propagation follows the configured direction and depth. An incident edge may need a review even
   when the neighbor stays active.
3. Use `baak_show` to examine the cause and `baak_about_file` to select lines. A default search in the command line or MCP returns ids
   and state for inactive items. Filter `statuses` explicitly to investigate. The normal expansion requires active paths.
   `includeObsolete` includes inactive paths for auditing. Direct inspection, history and the administration screens stay available.
4. To persist divergences, use the maintenance of the project after checking the checkout. Compare versions before concluding that
   there is a contradiction. If a source disappeared, restore or replace the evidence. The explicit review fails with
   `SOURCE_UNVERIFIABLE` when it cannot normalize a local source. Reviewing the fact as invalid is still possible.
5. Edit the statement if it changed. Revalidate as unchanged only after checking. Updates to tags or evidence alone keep the cycle.
   Readings may generate telemetry, kept apart from the graph. Use `baak_pending` to investigate dependents and
   `baak_health.evidence` to tell coverage by source, by local hash and the state of the edges. The presence of a hash does not
   measure truth.
6. Check for duplicates before writing. Use one verifiable statement per node and one reason per edge. Relate a consumer to its
   prerequisite with `depends-on`, a component to the whole with `part-of`, an implementation to the contract with `implements`.
   Preserve versions and scope when splitting statements. Record causality only with evidence. See the
   [operating guide for agents](../skills/baak/evidence.md) (in Portuguese).

### Organization and isolation

The schema accepts domains in kebab-case and already infers them from the repository, neighbors, task and text. The first component
of `group` selects a domain or a tag. Each following component requires one more tag. A node with domain `architecture` and tags
`persistence` and `security` shows up in both subgroups. For a group made only of tags, also give the tag of the parent. They are
overlapping filters. No classification node is materialized. A domain and a tag with the same name share the initial selection.

To authorize automatic registration, set in the environment of the process that runs Baak, for example on Linux,
`BAAK_AUTO_ROOTS=/home/team/repos:/home/team/labs`. Use specific absolute directories. The root of the system is ignored.
Registration happens when the project is resolved, and may write the local root to the configured database, including a remote one.
Without the variable there is no automatic registration. An explicit project and a registered root have priority. A folder with the
same name as a project linked to another root requires an explicit choice.

An authorized Git repository receives a name made of the folder and 12 hexadecimal digits of the SHA-256 of the main canonical path.
Concurrent creation is accepted only when the stored root matches. Subdirectories of a monorepo share the registered root. Linked
worktrees require Git metadata and a main checkout inside the authorized roots. A process started in the worktree uses its local
sources, unless `BAAK_ROOT` is set. On hosts that change the directory at each event, check the effective root before reviewing. Do not
run global maintenance from a divergent branch without weighing the impact on the shared graph.

The resolver does not contact the remote and does not store credentials. Clones and path changes need explicit reconciliation. For a
contract between projects, consult the producer and the consumer separately with `project`, and compare version, event and evidence.
Graphs are never merged automatically. The project argument selects the destination and does not replace access control on the
database.

## Second stage of retrieval

### Consulting contracts in more than one project

In the environment of the Baak process, `BAAK_CONTEXT_LINKS=app=identity,app=billing` allows a joint query started in `app` to include
`identity` and `billing`. Each pair has a direction, with no wildcards and no transitivity. The setting is read at startup. The
default is an empty list. The MCP option `baak_projects` with `{"linkedOnly":true}` returns names and revisions of the default project
and of the registered pairs, without loading each graph, listing roots or counting documents.

```sh
baak --project app context --group contract-login --also identity --budget 1800
```

In MCP, send `{"project":"app","group":"contract-login","also":["identity"],"budget":1800}` to `baak_context`. The result keeps the
projects apart in `projects`. Refer to each fact by the pair of project and id. Use the same contract tag on both ends and compare
versions in the producer and in the consumer. The inclusion is explicit and creates no persisted edges or copies.

Up to three additional pairs are accepted. The budget is divided equally after reserving the envelope, and requires at least 500 per
project. The call rejects repeated or unauthorized destinations, files, a task, adaptive ranking and partial deltas. It accepts
`ifNoneMatch` for the set. Each project is read separately, with no transaction between databases. The control limits how the briefing
is composed. Permission to read other projects directly stays the one of the storage and of the host. Do not use this option to
isolate clients from each other.

### Reusing entries of an earlier reading

1. On the same MCP server, send `{"group":"clients","delta":true}`. Keep the whole answer.
2. Repeat with `delta: true` and `ifNoneMatch` equal to the `etag` you kept. An answer with `unchanged` authorizes reusing the previous
   one. A complete answer replaces it.
3. When there is `deltaFrom`, check the tag of the base. For each list `nodes`, `relations` and `attention`, replace each integer with
   the item of the same previous list at that index, starting at zero. Keep literal objects, the new order and only the entries present.
   Do not concatenate lists. Copy the other new fields and discard `deltaFrom` and `patchTokens`. If you lost the base, repeat without
   the validator.
4. In the command line, save a complete briefing and use `baak context --group clients --previous briefing.json`. The engine checks the
   content and the project. A patch that was not rebuilt yet cannot be used as the base.

The engine recomputes eligibility, including changes that remove trust. It sends the delta only when it is smaller. The cache keeps
SHA-256 fingerprints and positions of up to 64 projections per instance, without the bodies of the facts. Restarting or losing the
entry leads to a complete reading when the content changed. `estimatedTokens` describes the reconstruction and `patchTokens` estimates
the delta in bytes divided by four, rounded up.

### Reviewing conflicts and groups

- `baak_health.contradictions` shows the flagged nodes and up to 12 examples. Opposite obligations with the same subject and predicate,
  type, domain and set of tags outside the task enter a derived quarantine. The detector recognizes explicit forms of `deve` and `must`
  with a negation. It does not interpret synonyms, irony, implicit exceptions or versions written in different ways. Both sides stay
  available for investigation with `baak_show`. The suspicion propagates in the slice according to the dependency policy. Reading alone
  does not record a review. Expiry does not resolve a divergence. Compare the sources before fixing the text, clarifying the scope or
  invalidating a fact.
- In series, the key is metric, target, instant normalized to UTC, environment and conditions. Different values for the same key stay in
  `conflicts`, outside `best`, `last` and the variations. By default only active carriers count. Fix the observation in the original
  carrier after checking the sources. The detail of the carriers is still available by id.
- `baak_health.emergingGroups` suggests up to 12 groups with three or more distinct active origins linked to the same destination by
  `depends-on`, `implements`, `calls`, `consumes` or `part-of`. Use `baak context --group '@depends-on/module:router'` to get the anchor
  and its direct dependents. The count excludes the anchor. Suspect relations and `related-to` do not count. Record a manual tag only if
  the group is a lasting concept.
- With `adaptive: true` or `--adaptive`, the order uses the balance of ratings only to break ties between candidates with the same
  coverage, score and level in the first 12 lexical results. The last rating of each declared author counts once. It requires at least
  two authors and considers the last 512 ratings of the project within 30 days, linked to the content and the sources that were rated. A
  change in the text makes old votes ineligible. Legacy ratings without a content signature are ignored. `BAAK_TELEMETRY=0` turns off the
  use of these votes. There is no model training and no promotion of trust. Author names do not authenticate people.

## Diagnosis and priorities

| Priority | Evidence and decision | Remaining cost or risk |
| --- | --- | --- |
| High | The old budget added up only the nodes. There were up to 40 relations with no state. The engine now limits the envelope and separates the alerts before delivery. | Fewer nodes per short answer. The complete task has to be measured when there is expansion. |
| High | The cycle promoted a tag change to a review and tolerated a source failure during revalidation. The evidence tests reproduce the problem. | The semantic confirmation still depends on the reviewer. |
| High | MCP and hooks chose the project with duplicated algorithms. An unknown directory could match by name. | The authorization is local. Sharing identity between clones would need authorized and auditable links. |
| Medium | The initial prompt loaded up to five complete resources. The hook deduplicated by path even after drift. Now the prompt uses the briefing and the hook compares the projection. | The conditional reading reduces transmission. Building the graph and the temporary lexical index still has a cost. |
| Medium | The web app and the faceted search could promote expired facts. The highlight duplicated the first line. | The inspection list still shows states and content. Offline snapshots may be behind. |
| Medium | The copies in `skills/baak` used old names. The batch example with strings failed in the trial itself. | The command line embeds `crates/baak-cli/assets/skill`. Distribute the same files and run the parity test. Existing installations need an update. |

The architecture keeps `baak-core` for invariants, `baak-engine` for readings and operations, and `baak-store` for persistence and
optimistic control by revision. The command line and the MCP server call the same engine. HTTP and the PWA also use faceted search and
snapshots. Optimistic revision protects persistence against write conflicts. An agent may still resend a decision based on an old
reading. When reconciling concurrent work, compare the sources and the revision before repeating a batch. No migration or change to a
normative contract was needed.

### Hypotheses that still need validation

- **Ranking, memory and prefetch.** Using raw frequency as trust would favor hubs and repeated pages. Compare labeled queries, diversity
  and accuracy among the first five results before training with `useful` and `misleading` ratings. Also measure the prefetch bytes that are
  discarded. The current trial does not measure general accuracy.
- **Drift and impact.** Compare structural extractions of endpoints, tables and events with the history and the Specs. A commit change is a
  signal to select sources. The hash of the excerpt reduces invalidations by neighboring edits. Contradictions require separating version,
  environment and scope before automating blocks.
- **Maintenance.** Follow series of coverage, alerts, reviews and orphans by project. More isolated nodes may be legitimate new knowledge.
  Review candidate pairs with the evidence, validate references and preserve the history before merging. There is no automatic merge or
  split.
- **Deltas and multiple agents.** The tag avoids storing private context by session. The delta preserves exclusions and withdrawals of trust
  by replacing the lists completely. Use the register of Changes and the orchestration leases for normative work. There is no new scheduler
  and no automatic replication across projects.

## First-stage trial

The table below records the first stage, before the deltas and the expansion of the schema. Run it at the root of the matching version. The
script reads the skill of the checkout. To compare with `fa05d13`, use a separate copy of that revision with the same script and omit
`--check` in the baseline. It needs Git, Python 3, stable Rust and a writable temporary directory. No model provider is called.

```sh
CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 cargo build --locked -p baak-cli
python3 scripts/context_bench.py target/debug/baak --check
python3 scripts/test_discovery.py
python3 scripts/test_evidence.py
cargo test --locked --workspace
cd apps/web
npm run build
npx --no-install vitest run src/views/search/model.test.ts src/merge.test.ts
```

The scenario creates a temporary SQLite database with 24 nodes and 23 edges. A semantic review in the center makes the incident relations and
one dependent suspect. The task queries Router and repeats the query, using the tag when available. The partial cost of the task adds the
initial skill, the declaration of one tool, the two arguments and the two compact payloads in UTF-8. It does not include reasoning, the
final answer, the preamble of the host or the other tools. The catalog is measured separately. The two readings in the transport row count
the MCP result objects, including text and `structuredContent`.

| Local measurement | fa05d13 | After the change |
| --- | ---: | ---: |
| Tools | 79 | 79 |
| Catalog, bytes | 64,428 | 58,087 |
| Declaration of baak_context, bytes | 837 | 599 |
| SKILL.md, bytes | 7,896 | 1,998 |
| First payload with budget 500, bytes | 7,791 | 1,916 |
| Estimate given by the engine | 488 | 479 |
| Estimate recomputed as bytes / 4, rounded up | 1,948 | 479 |
| Repetition with budget 500, bytes | 7,791 | 44 |
| Transport of two readings with budget 500, bytes | 32,836 | 4,314 |
| Active nodes delivered with budget 500 | 9 | 6 |
| Suspect nodes exposed in nodes | 1 | 0 |
| Suspect relations exposed in relations | 23 | 0 |
| Task with budget 500, bytes | 24,377 | 4,652 |
| Active nodes delivered with budget 3,000 | 11 | 11 |
| Task with budget 3,000, bytes | 25,053 | 8,662 |
| Median of the medians of a new reading with budget 500 | 13.453 ms | 7.791 ms |

There were five alternating runs per version and 21 new readings per local debug process. The medians ranged from 8.220 to 14.252 ms before
and from 5.563 to 9.675 ms after. This variation does not allow projecting latency in production. The bytes fell 65.4% with 11 active nodes
in both slices. With 500, the saving includes the reduced coverage: the baseline exceeded the budget. The test does not measure the tokens
of a real tokenizer, quality on a labeled corpus or savings against a manual investigation of the code. The integrations of Neon, Supabase
and Turso need dedicated databases and were left out of this trial.

## Second-stage trial

The comparison uses the local binary and skill kept from the beginning of this stage and the binary rebuilt at the end. The test runs two
Router queries with a budget of 3,000, keeping 11 active nodes. In the scenario with a change, an external write replaces the summary of the
central node between the two queries. The test rebuilds the three lists and compares them with the complete query. The second test also
compares the whole object and the removal of an invalidated item.

```sh
cargo build --locked -p baak-cli
uv run --no-project --with tiktoken==0.14.0 python scripts/context_bench.py target/debug/baak --check --tokens
uv run --no-project --with tiktoken==0.14.0 python scripts/test_context_v2.py target/debug/baak --tokens
```

To measure another compatible binary, replace the path and pass `--skill path/SKILL.md` to the first script. Without `--tokens`, both use only
the standard library of Python. The optional count uses `o200k_base` locally, with each string or compact JSON object tokenized separately. It
includes SKILL.md, the declaration of baak_context, the arguments and the payloads of two queries. It excludes the write that simulates the
external change, the JSON-RPC envelope, the instructions of the host, optional reference files and the generation of the final answer. These
values are not billed consumption, and do not demonstrate savings against reading the code directly.

| Tokens in the Router scenario | First stage | Second stage |
| --- | ---: | ---: |
| Skill and tool schema | 568 | 556 |
| Two readings without a change | 2,104 | 2,092 |
| Two readings with one summary changed | 3,555 | 2,286 |
| Only the second payload after the change | 1,473 | 208 |

The cost of the two readings with a change fell 35.7%. The declaration of the tool grew from 599 to 800 bytes. The initial skill fell from
1,998 to 1,753 bytes. The catalog still had 79 tools. The second scenario, in a group with eight consumers, reduced the changed payload from
1,534 to 470 bytes. The cost of two calls in that group, counting only arguments and answers, went from 754 to 552 tokens. For a single query,
or a slice that changed completely, the delta may not pay off.

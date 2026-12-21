# Landing-page strategy and copy

Build the page around a specific change to software that already exists. Explain the shared project model in the hero, then demonstrate it with the same project, endpoint, and acceptance scenarios throughout. The copy below is for a future public site. The [capability matrix](capability-matrix.md) sets the boundaries for present-tense claims, and the [organic strategy](seo-aeo-geo.md) maps the proposed routes.

## 1. Hero

**Category line:** Engineering knowledge platform for teams using coding agents

**H1:** Connect what your system does to what you change.

**Subtitle:** Baak gives developers and coding agents a shared view of how software works, what a change should do, and what evidence supports the result.

**Primary CTA:** Run Baak locally → the [English quickstart](../quickstart.en.md) or the proposed `/docs/getting-started/` once available.

**Secondary CTA:** See a change walkthrough → `#walkthrough`.

**Visual brief.** Show one Change and its linked evidence using current surfaces. In the Change view, highlight the scenario that preserves the existing API response. Pair it with the Canvas section that explains how the selector uses the endpoint. Use the same revision label where the artifacts apply to the same Change. A reviewer should be able to answer which behavior must stay compatible and where to inspect the source. Caption the fixture as a local demonstration. Any future concept appears later in the page.

## 2. Problem

**H2:** The next agent still needs to know why the system works this way

> A change can look right in a diff and still miss a rule or break a consumer. The explanation is often spread across source files, design decisions, API contracts, old pull requests, and the chat that started the work. Each handoff makes someone connect those pieces again.

## 3. Value proposition

**H2:** Keep the reasoning with the change

> Record how the system works with links to its sources. Use that knowledge to write a Change with explicit scenarios. As your team implements it, attach the tests and inspections that show what changed and what still needs proof.

## 4. How the platform works

**H2:** How Baak works

> Baak gives each project a knowledge graph of components, dependencies, rules and decisions. A Spec states the expected behavior. A Change proposes a revision to it. Agents read and update those records through CLI or MCP. Developers can follow the same sources and relationships in the browser.

Show a four-step diagram with text links: **Understand the system → Specify the change → Execute in your tools → Verify and update knowledge.** Use a return link from Verify to Understand. Place Canvas beside the steps it helps explain and label each visible object. The diagram should collapse to a readable ordered list. Keep a link to the terminology and workflow documentation next to it.

## 5. Core capabilities

**H2:** From system knowledge to scenario evidence

| Workflow | Heading and public copy | Evidence to show |
| --- | --- | --- |
| Understand | **Follow a rule back to its source.** Ask for a focused briefing, trace dependencies in the graph, or open a Canvas that explains how the system works. | Graph path → Canvas section → source range. Include a visible alert or known gap. |
| Specify | **Describe what should change.** Define a Change against the current Spec, with requirements, scenarios and implementation tasks that can be reviewed by revision. | Baseline requirement next to its proposed delta, both with stable IDs. |
| Execute | **Work in your existing tools.** Use your coding agent or terminal to implement a scoped task. Keep progress and results connected to the Change. | A CLI or MCP handoff and a result shown on the corresponding Change. |
| Verify | **See which scenarios have evidence.** Inspect tests, source-based checks and missing proof against the same revision. Update project knowledge when you've confirmed the new behavior. | One supported scenario and one visibly unverified or stale scenario. |

**Canvas treatment.** Caption a real reader screen with “Explore an architecture or Change through a guided explanation linked to project knowledge and source files.” The screen should show a sequence, revision, and a clickable source or graph reference. Graph navigation and Canvas authoring can be explained in docs using their own screenshots.

## 6. Walkthrough

**H2:** Walk through a change to the project selector

**Anchor:** `walkthrough`

> How do you let a page show its project list while detailed metrics load, and keep the API response that other callers rely on?

Base the walkthrough on the implemented Baak behavior. `GET /api/projects?light=true` returns lightweight project records. The default `GET /api/projects` keeps the full summary. The web selector requests both. The page uses a local fixture and reconstructs a representative Change around that shipped behavior. Confirmed links describe the current code. The demonstration creates its own records and evidence and makes no claim about the original implementation team's process. [HTTP handler and compatibility test](../../crates/baak-server/src/routes/api.rs#L130) · [Web caller](../../apps/web/src/views/home/ProjectsView.tsx#L30) · [Operation guide](../operacao.md#diagnóstico-de-carregamento)

| Step | What the visitor sees and reads | How production should show it |
| --- | --- | --- |
| 1. Investigate | “The agent asks how the project selector gets its list and who depends on the full summary.” | **Available workflow.** Seed the demo with source-backed records for the viewer, catalog endpoint and metadata/count reads. Show a focused `baak_context` briefing, a graph path and a coverage gap for external callers. |
| 2. Specify | “The Change proposes a lightweight response when requested and preserves the default response.” | **Available workflow.** Show scenarios `light-list` and `default-summary`. The first checks that a known project appears without the node count. The second checks the same name and includes the node count. Show the current behavior and proposed deltas. |
| 3. Explore impact | “The web selector can render project names before the detailed summary arrives. The existing default path remains relevant to other clients.” | **Available workflow.** Navigate a graph slice and open an authored Canvas sequence for browser → API → project store. Show the route and caller source, the Change revision, and the gap for unmodeled consumers. |
| 4. Implement | “The agent adds the optional query path and uses it in the selector.” | **External execution.** Show the coding agent working in its harness. Record task progress in Baak. Use two frames for source edits and Baak progress to make the tool boundary clear. |
| 5. Consult the API contract | “Check the query option and the response shapes before updating the caller.” | **Available workflow using source inspection.** Open the handler and compatibility test. **Product vision:** browse the same operation, query parameter and two response examples from an illustrative OpenAPI document linked to the service and Change. Mark the document and screen as a concept. |
| 6. Execute and inspect | “Run the two requests against a local fixture and compare their response bodies.” | **External execution.** Show terminal requests to `/api/projects?light=true` and `/api/projects` against a disposable server. Baak can record an inspection or the result of a command that asserts the shapes. **Product vision:** opt-in capture places a sanitized request/response pair in the Workbench with the contract and Change references. |
| 7. Review in context | “Does the lightweight path leave the default response intact?” | **Available workflow.** A person or agent checks the implementation against the source and scenarios, then records the result. Show the compatibility test and Baak's conformance states. **Product vision:** a contextual reviewer would flag a candidate regression if the default path lost the node count. Show the hypothetical finding with a file reference, affected caller (if known), scenario, severity, confidence and suggested fix. |
| 8. Update | “Record the confirmed behavior and the source that establishes it. The next task can recover it.” | **Available workflow.** Record observed behavior in the graph. Show verification as its own record and completion as consolidation of applicable Spec deltas. Link the new Spec and cited evidence back to the Change. |

**Terminal caption:** Both responses identify the same project. The default response includes its node count. The lightweight response omits that count.

```sh
curl -fsS 'http://127.0.0.1:7420/api/projects?light=true'
curl -fsS 'http://127.0.0.1:7420/api/projects'
```

Use these requests on a disposable local instance with preloaded demo data. The requests let viewers inspect the bodies. The [compatibility test](../../crates/baak-server/src/routes/api.rs#L149) provides assertions for the demonstration.

**Presentation rules.** Show the available workflow first as an end-to-end recording or annotated sequence. After it, present the future API and review views using the heading **“Product direction · Concept preview”** and repeat the relevant steps with visible status text. In the demo, use compact identifiers for the same project and Change across frames. Publish an accessible transcript and source map. Label observations by environment and fixture. Use representative screenshots or an actual local capture. Keep concept images visually distinguishable, with labels on the image and in its caption.

## 7. Technical differentiation

**H2:** One project model across the handoff

> A requirement can point to the decision behind it. A Canvas can explain the dependency path. A result can point back to the scenario it exercised. These links help the next reviewer check the reasoning without reading the original agent conversation.

Support with three illustrated links: **Requirement → decision and source**, **Canvas → graph relationship**, **Scenario → evidence and Change revision**. Link to the architecture explanation and CLI/MCP reference from the technical captions. Keep storage, cache and optional embedding-provider configuration in docs.

## 8. Integrations

**H2:** Use the coding agents already in your workflow

> Connect Codex, Claude Code, or OpenCode through Baak's setup paths. Use the CLI or connect a compatible MCP client over stdio. Skills guide the workflow where the harness supports them. Setup and agent capabilities vary by host.

**CTA:** View integration guides → `/docs/integrations/`, with the existing [operations guide](../operacao.md#agentes-e-mcp) as the initial destination. Add per-host links once the guides exist. Include “CLI and MCP” in searchable text. Use logos only after checking usage rights and compatibility details.

## 9. Reliability and evidence

**H2:** See what supports a claim

> Open its source, inspect its revision, and check whether the evidence is current. A test result applies to the scenario and environment it exercised. Baak can show missing or outdated proof even when a Change has been completed.

Show a source reference, a source-change alert, and the scenario evidence panel. Captions should identify the tested behavior and environment. Link the [context benchmark methodology](../contexto-baak.md#ensaio-da-primeira-etapa) and [web performance report](../../apps/web/tests/performance.md) in documentation. Keep benchmark figures out of the hero.

## 10. Documentation

**H2:** Start with one service and one Change

> Run Baak locally, connect a coding agent, and record one fact from your repository. Then create a Change with a scenario and attach the evidence that shows how it behaves.

| Link label | Initial destination | Proposed destination |
| --- | --- | --- |
| Run Baak locally | [Quickstart](../quickstart.en.md) | `/docs/getting-started/` |
| Connect a coding agent | [Agents and MCP](../operacao.md#agentes-e-mcp) | `/docs/integrations/` |
| Understand Specs and Changes | [Workflow guide](../../skills/baak/changes.md) | `/docs/specs-and-changes/` |
| Explore with Canvas | [Canvas authoring and reading](../../skills/baak/canvas.md) | `/docs/canvas/` |
| Check context and evidence | [Context guide](../contexto-baak.md) | `/docs/context-and-evidence/` |

## 11. Final CTA

**H2:** Trace your next change from source to evidence

> Start with a service you already know. See whether another developer or agent can follow the same reasoning on the next task.

**Primary CTA:** Run Baak locally → quickstart.

**Secondary CTA:** View the repository → [GitHub](https://github.com/imrafaeldev/baak).

Before publishing, replay the demonstration on a disposable project, check each CTA and source link, confirm availability labels at mobile and desktop sizes, and provide a readable transcript beside any video. Keep homepage and roadmap metadata within the same claim boundaries.

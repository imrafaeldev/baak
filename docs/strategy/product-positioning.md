# Baak product positioning

**Recommended category**

Engineering knowledge platform for teams using coding agents.

**Headline**

Connect what your system does to what you change.

**Subtitle**

Baak gives developers and coding agents a shared view of how software works, what a change should do, and what evidence supports the result.

**Positioning statement.** For software teams introducing coding agents into existing systems, Baak connects source-backed engineering knowledge to versioned changes and scenario-level evidence. Developers explore the system and inspect the work in a web viewer. Agents use the same project knowledge and change records through CLI and MCP, from investigation and specification to recording results.

## 1. What the current message gets right and misses

The earlier README led with “A knowledge graph for coding agents.” The current bilingual READMEs give shared repository memory the headline and retain the graph definition in the introduction. Both messages identify an immediate use case and the technical foundation. The local setup, sample graph and first-fact walkthrough make that use case concrete. The dominant expectation is retrieval across sessions. Versioned Changes, current Specs, scenario evidence and Canvas as an engineering explanation are absent from the primary promise. The Codex-first quickstart demonstrates one route and can be read as a product dependency. [English README](../../README.md) · [Portuguese README](../../README.pt-BR.md) · [Public repository](https://github.com/imrafaeldev/baak)

The higher-value problem is continuity across an engineering change. A locally plausible edit can violate a business rule, an API consumer's expectations or an architectural decision that the current agent session has never read. A handoff often loses the path from the reason for a change to the outcomes that were actually checked. Baak addresses this through a versioned Change informed by the graph and tied to acceptance scenarios, sources and evidence.

## 2. Inventory before positioning

| Dimension | What the audit established | Where the strategy extends it |
| --- | --- | --- |
| Engineering knowledge | Typed nodes and directed relationships represent components, dependencies, decisions, business rules and contracts. Sources, review state and history make recorded knowledge inspectable. Scoped briefings include known links, gaps and alerts. | Broader ingestion and stronger curation across repositories and sources. |
| Spec-driven development | Specs hold current normative behavior. Changes carry deltas, decisions, scenarios and tasks. The engine supports revision, baseline simulation, conflicts, impact, evidence, conformance and consolidation. | Lower-friction workflow and clearer evidence coverage across surfaces. |
| Canvas and graph | Interactive graph exploration, versioned Canvas documents, source links, live graph slices, sequences and guided explanations. Change Canvas can render current contract references with an authored narrative. | Better navigation from predicted impact through graph paths to observed execution and review. |
| Agentic development | Shared CLI/MCP operations, skills, prompts and per-harness setup. Coordination primitives package ready work, track leases and ingest results. Agents implement in their harness. | Repeatable handoffs between harnesses with visible execution provenance. |
| Verification and review | Existing knowledge revalidation, Change conformance, source drift and scenario proof. Approval and verification are recorded separately from completion. | Context-aware code, architecture and spec review with linked findings. |
| API understanding | Generic graph representation for services and contracts plus limited structural extraction of Go routes, migrations and Kafka topics. | OpenAPI import and versioned navigation through operations, parameters, schemas and responses. |
| Agent-operated API Workbench | Agents can execute curl externally. Baak can record scoped test or inspection evidence. | Opt-in capture of sanitized request/response observations, history and contract/Change links. |
| Retrieval | Lexical and graph-scoped briefing, hybrid search with corpus associations and optional embeddings. | Evaluate richer fusion and evidence-aware retrieval for briefings. |

The [capability matrix](capability-matrix.md) supplies classifications, source paths, verification scope and next steps. It records the documented consolidation discrepancy and the distinction between hybrid search and agent briefing.

## 3. Market and category analysis

This qualitative review draws on first-party product documentation. Public descriptions establish the first two columns. The third column is a strategic hypothesis.

| Reference and category | Confirmed job and overlap | Where Baak could earn adoption |
| --- | --- | --- |
| GitHub Spec Kit · spec-driven development | Toolkit for structuring specs, plans, tasks and implementation with agent workflows, plus extensibility. Closest overlap is the change authoring workflow. [Spec Kit](https://github.com/github/spec-kit) | Show where a proposed requirement sits against the current Spec and source-backed graph. Treat external artifact handoff as a possible integration. |
| Kiro · agent development with specs | Specs cover requirements, design, acceptance criteria and tasks. Kiro documents parallel task execution and analysis on specified surfaces. [Kiro Specs](https://kiro.dev/docs/specs/) | Demonstrate one change record crossing harnesses and rendering in Canvas. Task decomposition alone has little differentiation. |
| Backstage · internal developer portal | Software catalog, TechDocs, templates and plugins, including OpenAPI viewing through API Docs. Overlap includes service discovery, architecture documentation and relationships. [Backstage overview](https://backstage.io/docs/overview/what-is-backstage/) · [API Docs plugin](https://backstage.io/api/stable/modules/_backstage_plugin-api-docs.html) | Let the catalog remain the team's ownership and discovery surface. Use Baak for a revisioned engineering Change with supporting evidence. |
| Graphiti · temporal agent knowledge graph | Builds temporal graphs and documents hybrid retrieval through embeddings, keyword search and graph traversal. Overlap includes changing facts and graph-backed agent context. [Graphiti](https://github.com/getzep/graphiti) | Prove the engineering workflow on top of knowledge: requirements, scenario proof and a human-readable change history. |
| Cognee · agent memory SDK | Provides persistent graph-backed agent memory and recall. The documented remember/recall workflow overlaps durable context. [Cognee](https://github.com/topoteretes/cognee) | Lead with the shared change record and review mechanisms. Memory is an entry intent and a poor identity for the full product. |
| Cursor · coding environment | Its first-party workflow guide describes on-demand repository context, coding agents, editing and review. Overlap is where engineers ask implementation questions or verify a change. [Cursor agent guide](https://cursor.com/blog/agent-best-practices) | Give teams a project-level workflow they can share across tools. Avoid claims about current indexing internals and avoid IDE replacement language. |
| Continue · customizable coding assistant | Open-source IDE extensions, CLI, agent/edit modes and configurable models, rules and MCP. Overlap is model choice and contextual assistance. [Continue docs](https://docs.continue.dev/) | Position as an upstream provider of structured work context and a downstream ledger for results. Continue-specific compatibility needs validation. |
| OpenHands · software agent platform | Documents coding-agent surfaces, SDK, automations, skills and MCP. Overlap includes execution coordination and review workflows. [OpenHands docs](https://docs.openhands.dev/overview/introduction) | External agents can be potential operators. Prove shared context and traceability independently of execution hosting. |
| Postman · API platform | Documents API requests, cURL import, API specifications and agent surfaces. Context Graph maps services and APIs and exposes queries through CLI/MCP and API. This is real overlap in graph-backed API context. [Postman import](https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data) · [Postman Context Graph](https://learning.postman.com/docs/use/context-graph/get-started) | Link terminal observations to a general software Change and its scenario. Evaluate that workflow alongside existing API workspaces and contracts. |
| Insomnia · API client and design workflow | OpenAPI design, collections, request debugging, environments, mocks and automated tests. Overlap is exploration of APIs and requests. [Insomnia docs](https://developer.konghq.com/insomnia/) | Make a terminal run intelligible to other reviewers in the context of a change. Teams can keep existing API clients. |
| CodeRabbit, GitHub Copilot and Qodo · AI code review and governance | CodeRabbit documents PR review, linked issues, code guidelines and multi-repository analysis. Copilot documents project-context gathering, MCP and skills. Qodo documents persistent structured codebase knowledge, graph research and review agents. [CodeRabbit docs](https://docs.coderabbit.ai/) · [GitHub Copilot Code Review](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review) · [Qodo architecture](https://docs.qodo.ai/core-concepts/qodo-platform-architecture) | Treat “context-aware” as a competitive baseline. Test whether versioned engineering intent, explicit scenario evidence and Canvas make findings easier to resolve and reuse. |
| Specsource · engineering specifications and agent context | Structured features, decisions, constraints and specs supplied through MCP cover two parts of Baak's core bundle. [Specsource agent documentation](https://specsource.dev/en/platform/ai-agent-documentation) | Test the combination of evidence validity, explainable graph relationships and a continuously consolidated baseline. |

**Fragmentation hypothesis.** A team may have a service catalog, an ADR repository, a spec workflow, terminal logs, and a PR reviewer. The recurring manual work is tracing why a requirement changed, which consumers or rules it touches, and which observation supports the new behavior. Adjacent products already bridge parts of this chain. Baak's competitive test is whether the same project and Change can preserve these links through investigation, handoff and review with less context reconstruction. Adoption, relative performance and willingness to switch require separate research.

**Vocabulary.** “Spec-driven development,” “API documentation,” “AI code review,” “coding agents,” and “software architecture documentation” communicate established jobs. “Engineering knowledge platform” describes the product category when immediately paired with the change outcome. “Agentic software development” gives useful market context and can otherwise imply that Baak runs every agent. “Context engineering” has credible practitioner usage around selecting and maintaining input to agents. Use it in educational content and explain the engineering objects before using the term on a product page. [Prisma engineering practice](https://www.prisma.io/blog/agentic-engineering-at-prisma) · [Acquisition strategy](seo-aeo-geo.md)

## 4. Three positioning alternatives

| Alternative | Short description and core problem | Primary audience and promise | Differentiation | Communication risk | Fit now and later |
| --- | --- | --- | --- | --- | --- |
| **A. Engineering knowledge platform for teams using coding agents** | Connect how a system works, what will change, and what evidence supports the result. Solves loss of reasoning and evidence across sessions, tools and roles. | Senior engineers, tech leads and developer experience teams maintaining existing services. One shared representation from investigation through change evidence. | Evidence-aware graph, versioned Changes and Specs, and Canvas for human investigation alongside CLI/MCP operations. | “Knowledge platform” alone sounds like a wiki or memory product. Lead with the change outcome and a concrete example. | Best fit for capabilities today. OpenAPI adds knowledge, Workbench adds observations, review adds findings. Each reinforces the same workflow. |
| **B. Spec-driven development platform for coding agents** | Turn desired behavior into revisioned requirements and changes with scenario evidence. Solves ambiguous intent and inconsistent acceptance. | Teams standardizing how agents implement changes. A baseline that evolves with the work. | Explicit deltas, baseline and rebase, links to graph knowledge, Canvas and recorded conformance. | “Platform” can mean a bundled coding agent. SDD draws close comparison with Spec Kit, Kiro and Specsource. Knowledge maintenance and architecture exploration become secondary. | High current fit and strong acquisition terminology. Future APIs and review fit best when attached to a Change. |
| **C. Context-aware engineering verification platform** | Assess a change against its architecture, contracts, decisions and stated behavior. Solves review findings that are hard to reproduce or ground. | Maintainers, reviewers and technical leaders overseeing agent-written code. Actionable findings with sources and a clear evidence trail. | Link expected behavior, observed tests or requests, and a review outcome to precise revisions. | Implies a production AI reviewer, policy enforcement or CI gates. Competitors already gather context, and Baak's review proposition is still conceptual. | Partial fit for recorded conformance today. Potential future category only after contextual findings are proven useful. |

| Decision criterion | A | B | C |
| --- | --- | --- | --- |
| Commercial clarity | Clear with a change-oriented headline | Strong for an audience already adopting SDD | Easy to recognize, but implies a reviewer |
| Differentiation | Strongest across stages if the example proves continuity | Strong inside baseline-aware specification, with crowded terminology | Strong hypothesis, direct competition from contextual reviewers |
| Room to expand | High within understanding and verifying changes | Moderate, with API exploration hard to explain outside a Change | Moderate, with Canvas and agent context subordinated to review |
| Current product fit | High | High within normative work | Partial |

Choose **A**. Use **B** as a workflow and acquisition page. Develop **C** as a future verification capability and measure the value of findings before promoting it. Adoption should start with engineers changing a real service, then expand to teams who need repeatable evidence and mixed-harness collaboration. An engineering lead or developer experience owner is the likely sponsor. An individual developer is a plausible first adopter. Both are audience hypotheses.

## 5. Narrative and message hierarchy

An agent can find files quickly, but a file search does not establish which rule applies, why it exists, or whether the source has changed since an earlier session. Persistent project knowledge gives the next engineer or agent a place to pick up the same investigation. Structure preserves dependency direction, applicability, sources and review state. Text remains useful inside each record as explanation or evidence.

A change begins with the existing system. Engineers and agents use the graph and Canvas to understand what the change may touch, then define intended behavior in a versioned Change. The harness edits code and runs its own tools. Baak keeps track of the relevant scenarios and their evidence. People can inspect what was shown, what is still unproven, and what became the current Spec when the Change was completed. Reconfirmed observations can update the shared graph, so the next task starts with newer knowledge backed by sources.

“From understanding your software to delivering verified changes” describes the long-term arc. “Delivering” suggests deployment ownership, and “verified changes” reads like an automatic delivery guarantee. Today the product can record verification and also permits completion with warnings. Use **“Connect what your system does to what you change.”** The subtitle carries the additional promise that people can see what evidence supports the result. Use “verified” for a known scenario or a scoped review outcome with evidence.

## 6. Communicate the workflow through four verbs

| Stage | What people do | How it connects to the Baak core |
| --- | --- | --- |
| **Understand** | Find the governing rule, trace the dependency, and see where the evidence came from. | Typed graph facts, lexical and optionally hybrid search, project briefings, Graph and Canvas. API understanding extends this stage. |
| **Specify** | Define what should change, what should hold, and how to check it. | Versioned Change deltas over current Specs, with requirements, scenarios, sources and tasks. Canvas can explain scope and impact. |
| **Execute** | Work in the chosen harness using a scoped task and return the result. | CLI, MCP, skills and host-specific coordination connect work to the Change. The future Workbench attaches external observations to this stage. |
| **Verify** | Inspect scenario evidence, missing proof and drift. Update knowledge when behavior is confirmed. | Conformance and knowledge review today. Contextual findings and contract comparison extend this stage. |

**Visualize** is a cross-cutting experience. Canvas explains architecture in Understand, the proposed shift in Specify, and state or evidence in Verify. The Graph is the navigable view of project relationships. Canvas is an authored, reviewable reading surface that can refer to those same entities.

| Layer | Public language and boundary |
| --- | --- |
| Technical foundation | Project knowledge graph with typed relationships, source references, validity and history. Structured Specs/Changes model expected behavior and proposed deltas. Retrieval and storage serve these records. |
| Product capabilities | Understand, Specify, Execute and Verify describe an engineering workflow. Only publish today's supported behavior under each verb. |
| Interfaces and experiences | Web Graph, Canvas, Search, Change and Spec views for people. CLI and MCP operate on shared project data. |
| Integrations | Codex, Claude Code and OpenCode setup paths with different hooks and capabilities. Other clients can use compatible MCP stdio subject to configuration. Third-party editor, API and CI workflows remain separate tools. |
| Future | OpenAPI ingestion and linking, observed API exchanges, and contextual findings. Optional embeddings already exist in search. Broader evidence-aware retrieval remains an evaluation and product direction. |

## 7. Risks and evidence required for a stronger promise

| Risk | Decision and evidence required |
| --- | --- |
| Category sounds like a better wiki or an all-purpose engineering suite | Lead with one concrete existing-service change. Ask engineers and leads to explain the product and where it fits after reading only the hero and first example. |
| Credibility lost through graph completeness or “verified” language | Show an unknown impact and a scenario with missing proof. Reproduce the path from current Spec through a Change revision to recorded evidence and source review. |
| Capture costs exceed the value of the graph | Start with one service and facts used by the change. Measure maintenance effort, source review time and how often another session reuses the record. |
| Harness independence reads as feature parity | Show one authoring harness and a second harness or CLI reading the same records. Publish setup differences and what ran in the host. |
| Review/API concepts overpower the available product | Keep them in a separately labeled vision walkthrough. Advance claims only after a real contract can be imported and traced, a redacted exchange can be inspected, and contextual findings can be checked against sources. |
| Friction before the first useful result | Build from source is the documented entry point. Keep the CTA grounded in local setup. The manifest currently declares `UNLICENSED`. Review distribution and licensing language before making broader availability claims. [Quickstart](../quickstart.en.md) · [Manifest](../../Cargo.toml#L16) |
| Duplicate sources of truth | Give each artifact authority: code and observations for observed behavior, Specs for current expectations, Changes for intended transitions, Canvas for explanation. Use IDs and sources across tools. |

Field validation should test unprompted comprehension, completion of the local walkthrough, and whether a second engineer can find the governing rule, affected consumer and scenario evidence without reading the original chat. Compare the three category descriptions against that same exercise. Measure observed outcomes and report denominators and environment before making public claims.

[Product vision](product-vision.md) · [Landing-page copy](landing-page.md) · [Acquisition strategy](seo-aeo-geo.md)

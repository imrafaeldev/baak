# Baak product vision

Baak should let a team change an existing software system with coding agents while preserving the reasoning a future engineer will need. When someone revisits a change, they should be able to recover the current behavior, intended change, dependencies examined, evidence collected, and decisions that still need review.

The [product positioning](product-positioning.md) defines the public promise. The [capability matrix](capability-matrix.md) defines the audited product. The [local engineering review](../engineering-review.md) is available in this checkout. OpenAPI import and the API Workbench remain proposed directions.

## Product principles

1. **Keep facts and intent distinct.** The graph records what is observed or asserted about the system, with provenance and validity. A Spec states what should hold. A Change states how that expectation should evolve. Divergence should prompt an investigation, an implementation fix, or a deliberate new Change.
2. **Preserve the evidence behind each consequential claim.** Cite the repository, source range, revision, environment, or other evidence that supports it. Treat a matching source hash, a reviewer decision, and a passing test as different signals. Keep unknown or stale evidence visible.
3. **Put people and agents on the same project records.** A developer should be able to open a source or requirement cited by an agent. An agent should be able to retrieve the same identity and scope through a supported interface.
4. **Make agents operators.** Let agents investigate, propose scoped changes, carry work across sessions, record proofs and update knowledge through established operations. Host permissions and human decisions still govern execution and approval.
5. **Build for heterogeneous tools.** CLI and MCP carry portable operations. Host adapters and skills adapt the workflow. Editors, terminals, API clients and CI remain independent execution environments.
6. **Expose uncertainty at the point of use.** Coverage of the graph limits impact analysis. An incomplete result should identify what is missing. Absence of a relationship is insufficient evidence of independence.
7. **Earn each expansion through the same Change.** An API operation, review finding or semantic hit should help explain a dependency, specify behavior, or establish an observation. Its link to the workflow is the reason for supporting it.

## Conceptual model

| Concept | Meaning | Relationship to engineering work |
| --- | --- | --- |
| **Project knowledge** | Typed facts about components, services, decisions, rules and dependencies. Each claim can carry sources, provenance and lifecycle state. | A source can support many facts. A graph path can explain why a service or consumer may be affected. |
| **Spec and requirement** | Current expected behavior, grouped by capability. Acceptance scenarios describe observable behavior. | A requirement can reference relevant knowledge and source files. It is the baseline a delta applies to. |
| **Change and revision** | A proposed transition with deltas, scope, decisions, tasks and scenario links. | Tracks the intended change separately from implementation progress. Compatible deltas are consolidated when the Change is completed. |
| **Canvas** | An authored document with sources, node references, narrative, diagrams, sequences or live graph slices. | Can make one view of architecture or a Change explainable. An authored diagram represents its document revision. A live block can resolve current graph data. |
| **Task and execution result** | Work assigned to a person or agent and what that work produced. | Change tasks execute the contract. Project task dossiers collect related knowledge and evidence. The harness executes code and tools. |
| **Evidence and verification** | A test run or inspection related to a specific scenario, with source or environment information. | A conformance record records what was checked. Gaps, stale evidence and exceptions remain distinguishable. |
| **API operation and observed exchange** *(future)* | A versioned declared contract and a separately captured interaction in one environment. | An operation links to a service and relevant requirement. An exchange can support a scenario or reveal a discrepancy for review. |
| **Contextual finding** | A reviewable conclusion about a particular code revision with relevant evidence. | Links the modified code and governing behavior, shows the possible effect, and records how the issue was resolved. |

## The change lifecycle

| Stage | Current mechanics | Desired progression |
| --- | --- | --- |
| **Understand** | Search and contextual briefing return a scoped subset of the graph with source pointers, validity alerts and gaps. Graph and Canvas make paths and explanations accessible. | Bring in structured API contracts and improve context ranking under explicit scope, provenance and freshness rules. |
| **Specify** | Describe desired behavior in requirements and scenarios. A versioned Change references the evidence and applies deltas over the current Spec. Analyze dependencies, conflicts and impact. | Make the transition from a selected graph path or Canvas section to the affected scenario easier to follow across surfaces. |
| **Execute** | The developer or agent uses its harness, editor, terminal and CI. Baak offers scoped work packages and progress/results capture where supported. | Make cross-harness handoffs verifiable. Capture selected terminal API exchanges with explicit attribution and consent. |
| **Verify and learn** | Record tests and inspections, inspect conformance and potentially stale sources, update graph facts against evidence, and consolidate compatible deltas when completing the Change. | Extend local reviews with API observations. Evaluate review precision and recall on independently labeled changes. |

The cycle can repeat within a revision or lead to a new one. A failing test can send work back to execution. A conflict between implementation and intended behavior may require a scoped implementation fix or an explicit contract revision. A completed Change may contain gaps. Approval and verification records describe different events and are optional in the current lifecycle.

## Context-aware engineering review

The first implementation reviews local Git snapshots through the agent skill and MCP. Work → Reviews presents the evidence and creates corrective Changes from selected findings. See the [guide and reproducible trial](../engineering-review.md) for supported inputs and limits.

Use a specific diff or commit pair as the starting point. Identify modified components, then retrieve candidate dependencies, business rules, decisions, current Specs and the proposed Change revision. Check the applicability and freshness of cited evidence before forming a finding. Expand the review along known paths, flag missing coverage, and allow the reviewer to inspect the supporting files.

Support three jobs with a shared finding record:

- **Code review:** describe an issue on a precise file and range, the linked constraint, a plausible consequence, and a concrete correction or focused test.
- **Architecture review:** show a dependency or boundary change along with the decision or dependency path that makes it relevant. Mark the finding inferred when the evidence is indirect.
- **Specification and contract review:** show which scenario, requirement or API operation is affected and whether its evidence passes, fails, is stale or is missing.

A finding should carry the base/head commits and Change revision, location, relevant Baak or requirement IDs, cited source snapshots, expected and observed behavior, impact path or coverage gap, severity, confidence with rationale, and a suggested correction. Severity describes consequence. Confidence describes support for the conclusion. Reviewers can confirm, dispute, dismiss with rationale, or resolve a finding against a newer revision. Findings and approvals remain separately attributable. A model can propose a finding. Test runs, inspections and human judgment establish its disposition.

Start with one known Change and a reviewer-labeled set of seeded and genuine mismatches. Measure supported findings, false positives, unreviewable findings and missed issues over that fixture. Show when a rerun controls a finding and when a gap requires additional proof. PR delivery and enforcement can be evaluated after the findings are actionable.

## API understanding

Use an OpenAPI document as a structured description of declared HTTP behavior, with its own repository source, version and revision. A first importer should name the versions and reference types it supports. Preserve a stable scoped identity using the owning service and document identity plus operation identifiers, with an explicit method/path fallback. Track modifications, renames and removals across versions. Expose unresolved references and unsupported constructs as coverage gaps. [OpenAPI specification](https://spec.openapis.org/oas/latest.html)

Users should be able to browse a service's operations and move from method and path to parameters, payloads, response schemas and source pointers. Connect operations to components, consumers, requirements and Changes when evidence supports the relationship. Make authorship visible for recorded links and inference visible for candidates. A Canvas can explain a flow through those operations with references to the exact contract version. Evidence from code or an observed exchange can confirm an implementation detail or surface a difference with the declaration.

## Agent-operated API Workbench

A developer or agent continues to work in the terminal. A selected curl invocation can be captured by a voluntary wrapper, or the caller can submit a structured record from its own tooling. Use the executed request and response data where available, with display-safe fields. An imported command describes an intended request. An observation requires evidence that a request was sent and returned a result.

1. Attach an optional project, Change revision and scenario reference before or after the command.
2. Record useful request metadata, response status, duration and bounded payload excerpts if the capture policy permits. Store environment labels separately from variable values.
3. Redact sensitive fields before persistence, apply payload limits and retention, and expose redaction and truncation in the viewer. Default to selected runs with minimal metadata.
4. Match a candidate operation by service, method, path template and contract revision. Allow confirming or correcting the match. Keep ambiguous and unmatched observations visible.
5. Let a developer inspect two exchanges in context and deliberately attach a fitting one to a scenario as evidence. A single exchange documents an observation in that environment.

The first target is readable request/response history beside a Change, with a clear link to the relevant contract. Command replay, collections, environment credential management, mock servers, scheduling and test-suite orchestration are outside the initial scope.

## Hybrid retrieval and provenance

The existing engine already supports lexical, hybrid and auto search, with corpus associations and optional command or HTTP embedding providers. Its vector path caches embeddings locally and ranks using cosine similarity. The agent briefing uses a separate scoped lexical and graph pipeline. See [matrix K4–K6](capability-matrix.md#engineering-knowledge-and-retrieval).

Future retrieval should preserve four properties: structured filters retain project and validity boundaries, lexical search provides stable exact anchors, vectors retrieve semantically related candidates, and graph traversal explains relevant relationships. Fusion should return project-qualified IDs, source pointers, status and an interpretable retrieval reason. Search relevance and trust are separate. A semantic match can be useful while the cited fact is under review. Provider input, fallback and cache boundaries should be visible to the operator.

Evaluate exact identifiers, paraphrases, ambiguous terms, stale facts and cross-project boundaries. Compare lexical, hybrid and graph-expanded candidates on relevance, citation availability, latency and coverage. Decide whether briefing integration or a different vector index is warranted by results.

## Sequence and acceptance evidence

| Priority | Scope | Evidence needed before expanding public claims |
| --- | --- | --- |
| 1 | Repeat the current knowledge-to-change workflow | An engineer in a fresh session can trace one real behavior change through graph/Canvas, its Change revision and scenario evidence. A second harness can retrieve the same identity, with setup differences documented. |
| 2 | Improve evidence and review ergonomics | Current, stale and missing proof are distinguishable in the walkthrough. A reviewer can confirm an observation or recover a conflict without reconstructing the original session. |
| 3 | Pilot contextual review and OpenAPI understanding | For review, inspect supported and unsupported findings from a real diff and exact scenario or decision. For OpenAPI, trace a parameter and response schema from a versioned document to a service, consumer and Change. These pilots can proceed independently. |
| 4 | Pilot API exchange inspection | A sanitized local run appears in history with environment, matching status and optional scenario linkage. A failing or ambiguous exchange is easy to recognize and inspect. |
| Parallel evaluation | Improve retrieval relevance | A labeled engineering corpus shows whether optional hybrid retrieval helps important questions while preserving evidence and scope. |

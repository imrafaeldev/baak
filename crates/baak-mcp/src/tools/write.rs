//! Write tools: nodes, relations, reviews, atomic batches, metrics and measurements.

use baak_core::ops::{NewEdge, NewNode, NodePatch};
use baak_core::{BaakError, ReviewResult};
use baak_engine::BatchOperation;
use serde_json::{Value, json};

use crate::{Server, arg, body, required, tool, write_props};

pub fn tools() -> Vec<Value> {
    let source = json!({"type": "object", "description": "{kind: code|doc|research|conversation, repo?, path?, lines?: [start, end], url?, reference?}"});
    vec![
        tool(
            "baak_add_node",
            "Creates a node. id defaults to <type>:<slug of title>. Needs title, summary (<= schema.maxSummary) and at least one source. Record what was tried and did not work as type 'failed-attempt' (what was done, why it failed, when to try again) and link the affected node to it with documented-in.",
            write_props(json!({"id": {"type": "string"}, "type": {"type": "string"}, "title": {"type": "string"}, "summary": {"type": "string"}, "details": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}}, "sources": {"type": "array", "items": source}, "domain": {"type": "string"}, "noDomain": {"type": "boolean"}, "aliases": {"type": "array", "items": {"type": "string"}}, "distinctFrom": {"type": "array", "items": {"type": "string"}}, "note": {"type": "string"}})),
            &["type", "title", "summary", "sources"],
        ),
        tool(
            "baak_update_node",
            "Updates a node. Content changes count as a 'changed' review and make dependents suspect; domain/aliases alone do not.",
            write_props(json!({"id": {"type": "string"}, "title": {"type": "string"}, "summary": {"type": "string"}, "details": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}}, "removeTags": {"type": "array", "items": {"type": "string"}}, "sources": {"type": "array", "items": source}, "removeSources": {"type": "array", "items": source}, "domain": {"type": "string"}, "removeDomain": {"type": "boolean"}, "aliases": {"type": "array", "items": {"type": "string"}}, "removeAliases": {"type": "array", "items": {"type": "string"}}, "distinctFrom": {"type": "array", "items": {"type": "string"}}, "note": {"type": "string"}, "validity": {"type": "object", "description": "when it holds: {since?, until?, condition?} (ISO dates); needs note", "properties": {"since": {"type": "string"}, "until": {"type": "string"}, "condition": {"type": "string"}}, "additionalProperties": false}, "removeValidity": {"type": "boolean"}})),
            &["id"],
        ),
        tool(
            "baak_link",
            "Creates or updates an edge from → to. 'description' must say why and how they relate.",
            write_props(json!({"from": {"type": "string"}, "type": {"type": "string"}, "to": {"type": "string"}, "description": {"type": "string"}, "proximity": {"type": "number", "minimum": 0, "maximum": 1}, "sources": {"type": "array", "items": source}, "note": {"type": "string"}, "validity": {"type": "object", "description": "when it holds: {since?, until?, condition?} (ISO dates); needs note", "properties": {"since": {"type": "string"}, "until": {"type": "string"}, "condition": {"type": "string"}}, "additionalProperties": false}})),
            &["from", "type", "to", "description"],
        ),
        tool(
            "baak_revalidate",
            "Records a review of a node or edge: unchanged (consolidates), changed (demotes, dependents become suspect) or invalid (obsolete). To settle expired or suspect alerts, send 'decisions', each with the lease from baak_review_acquire, result, justification and evidence: {source: {kind: 'code', repo: 'workspace', path} or {kind: 'doc', path}, version: 'sha256:' followed by the sha256sum of the file, locator: passage, observation: what it says, comparison: how that bears on the claim}. 'correction' rewrites a claim that changed; 'blocked' takes attempts and retryWhen instead of evidence.",
            write_props(json!({"id": {"type": "string"}, "result": {"type": "string", "enum": ["unchanged", "changed", "invalid"]}, "note": {"type": "string"},
                "preview": {"type": "boolean"},
                "decisions": {"type": "array", "minItems": 1, "maxItems": baak_engine::MAX_OPERATIONS, "items": {
                    "type": "object", "required": ["lease", "result", "justification"],
                    "properties": {
                        "lease": {"type": "object", "required": ["project", "item", "revision", "session", "generation", "expiresAtMs"]},
                        "result": {"enum": ["unchanged", "changed", "invalid", "blocked"]},
                        "justification": {"type": "string"},
                        "evidence": {"type": "array", "items": {"type": "object",
                            "required": ["source", "version", "locator", "observation", "comparison"],
                            "properties": {"source": {"type": "object"}, "version": {"type": "string"}, "locator": {"type": "string"},
                                "observation": {"type": "string"}, "comparison": {"type": "string"}}}},
                        "correction": {"type": "object", "properties": {"title": {"type": "string"}, "summary": {"type": "string"},
                            "details": {"type": "string"}, "description": {"type": "string"}}},
                        "impact": {"type": "string"}, "attempts": {"type": "array", "items": {"type": "string"}}, "retryWhen": {"type": "string"}
                    }, "additionalProperties": false
                }}
            })),
            &[],
        ),
        tool(
            "baak_record",
            "Atomic batch, all or nothing: validates every operation and writes once, or returns ALL errors with their path (operations[3].sources[0]). ops: {op: create_node (with optional ref '$name'), update_node, link, revalidate, ...fields of the single tools}; ids accept '$name' refs. Up to 100 operations; a created node must end the batch with a relation or carry 'isolatedAllowed' (the reason). Each op may set its own 'task', 'note' and 'secretConfirmed' (which covers only that op). 'simulate' validates without writing.",
            {
                let mut props = write_props(json!({"operations": {"type": "array", "items": {"type": "object"}, "minItems": 1, "maxItems": baak_engine::MAX_OPERATIONS}, "simulate": {"type": "boolean"}, "note": {"type": "string"}}));
                props.as_object_mut().expect("object").remove("secretConfirmed");
                props
            },
            &["operations"],
        ),
        tool(
            "baak_nothing_to_record",
            "Declares that this session left no new knowledge (the graph does not change). 'reason' is required (<= 280 chars).",
            json!({"reason": {"type": "string"}, "host": {"type": "string"}, "session": {"type": "string"}, "by": {"type": "string"}}),
            &["reason"],
        ),
        tool(
            "baak_metrics",
            "Metric catalog every measurement draws from: 'list', or 'add' one (id in kebab-case, name, unit, direction). An id already declared or an invalid metric is refused and nothing changes.",
            json!({"action": {"type": "string", "enum": ["list", "add"]}, "id": {"type": "string"}, "name": {"type": "string"}, "unit": {"type": "string"}, "direction": {"type": "string", "enum": ["lower-better", "higher-better"]}}),
            &["action"],
        ),
        tool(
            "baak_measure",
            "Records a measurement on a node: a number with a metric of the catalog, the node measured ('target', default the node itself), the ISO date 'at', the environment and a source. Same metric, target, date, environment and conditions: the value is corrected. Does not review the node. Use it for durations, counts and rates you measured.",
            {
                let mut props = write_props(json!({"node": {"type": "string"}, "metric": {"type": "string"}, "value": {"type": "number"}, "at": {"type": "string"}, "environment": {"type": "string"}, "target": {"type": "string"}, "unit": {"type": "string"}, "conditions": {"type": "object", "additionalProperties": {"type": "string"}}, "note": {"type": "string"},
                    "source": {"description": "source object or its short form: conversation:<ref> for the agent's own benchmarks", "type": ["object", "string"]}}));
                props.as_object_mut().expect("object").remove("task");
                props
            },
            &["node", "metric", "value", "at", "environment", "source"],
        ),
    ]
}

/// Runs one of this area's tools; `None` when `name` is not one of them.
pub async fn call(server: &Server, p: &str, name: &str, args: &Value) -> Option<Result<Value, BaakError>> {
    let baak = &server.baak;
    let r = async {
        Ok::<Option<Value>, BaakError>(Some(match name {
                "baak_add_node" => {
                    let meta = server.meta(args)?;
                    json!(baak.add_node_with_report(p, body::<NewNode>(args)?, &meta).await?)
                }
                "baak_update_node" => {
                    let meta = server.meta(args)?;
                    let id: String = required(args, "id")?;
                    let mut b = args.clone();
                    b.as_object_mut().map(|o| o.remove("id"));
                    json!(baak.update_node(p, &id, body::<NodePatch>(&b)?, &meta).await?)
                }
                "baak_link" => {
                    let meta = server.meta(args)?;
                    json!(baak.link(p, body::<NewEdge>(args)?, &meta).await?)
                }
                "baak_revalidate" => {
                    let meta = server.meta(args)?;
                    if let Some(decisions) = args.get("decisions") {
                        if args.get("id").is_some() || args.get("result").is_some() || args.get("note").is_some() {
                            return Err(BaakError::invalid("reserved decisions carry their own item, result and justification").at("decisions"));
                        }
                        return baak.submit_reviews(p, decisions, arg(args, "preview")?.unwrap_or(false), &meta).await.map(Some);
                    }
                    // nobody watches the periodic review: it may not confirm without evidence
                    if server.env.agent.as_deref() == Some("baak-review") {
                        return Err(BaakError::invalid("the periodic review records reserved decisions with evidence").at("decisions"));
                    }
                    if args.get("preview").is_some() {
                        return Err(BaakError::invalid("preview requires reserved decisions").at("preview"));
                    }
                    let id: String = required(args, "id")?;
                    let result: ReviewResult = required(args, "result")?;
                    json!(baak.revalidate(p, &id, result, &meta).await?)
                }
                "baak_record" => {
                    let meta = server.meta(args)?;
                    let raw: Vec<Value> = required(args, "operations")?;
                    let mut ops = Vec::with_capacity(raw.len());
                    let mut errors = Vec::new();
                    for (i, v) in raw.into_iter().enumerate() {
                        match serde_json::from_value::<BatchOperation>(v) {
                            Ok(op) => ops.push(op),
                            Err(e) => errors.push(BaakError::invalid(e.to_string()).at(format!("operations[{i}]"))),
                        }
                    }
                    if !errors.is_empty() {
                        return Ok(Some(json!({"errors": errors})));
                    }
                    match baak.record(p, ops, &meta, arg(args, "simulate")?.unwrap_or(false)).await {
                        Ok(out) => json!(out),
                        Err(batch) => json!({"errors": batch.errors}),
                    }
                }
                "baak_nothing_to_record" => {
                    let reason: String = required(args, "reason")?;
                    json!(
                        baak
                            .nothing_to_record(
                                p,
                                &reason,
                                arg::<String>(args, "by")?.or_else(|| server.env.agent.clone()),
                                arg(args, "host")?,
                                arg::<String>(args, "session")?.or_else(|| server.env.session.clone()),
                            )
                            .await?
                    )
                }
                "baak_metrics" => match required::<String>(args, "action")?.as_str() {
                    "list" => json!({"metrics": baak.metrics(p).await?}),
                    "add" => {
                        let metric = baak_core::measurements::Metric {
                            id: required(args, "id")?,
                            name: required(args, "name")?,
                            unit: required(args, "unit")?,
                            direction: required(args, "direction")?,
                        };
                        json!({"metrics": baak.add_metric(p, metric).await?})
                    }
                    other => {
                        return Err(BaakError::invalid(format!("unknown action: {other:?} (list, add)")).at("action"));
                    }
                },
                "baak_measure" => {
                    let meta = server.meta(args)?;
                    json!(baak.measure(p, body(args)?, &meta).await?)
                }
            _ => return Ok(None),
        }))
    }
    .await;
    let r = r.transpose();
    if let Some(Ok(_)) = &r {
        if matches!(name, "baak_add_node" | "baak_update_node" | "baak_link" | "baak_revalidate" | "baak_record" | "baak_measure") {
            let mut ids = Vec::new();
            cited(args, &mut ids);
            ids.sort();
            ids.dedup();
            // best effort: counts as "used" only what this session had read (see record_used)
            baak.record_used(p, &ids, server.env.session.as_deref()).await;
        }
    }
    r
}

/// Ids a write refers to (`id`, `from`, `to`, `node`, `target`, also inside `operations`).
fn cited(args: &Value, out: &mut Vec<String>) {
    for key in ["id", "from", "to", "node", "target"] {
        if let Some(Value::String(id)) = args.get(key) {
            if !id.starts_with('$') {
                out.push(id.clone());
            }
        }
    }
    if let Some(Value::Array(ops)) = args.get("operations") {
        ops.iter().for_each(|o| cited(o, out));
    }
}

#[cfg(test)]
mod reserved_reviews {
    use super::*;
    use baak_core::lifecycle;
    use baak_core::model::{Actor, SuspicionCause};
    use baak_core::{Status, sources};
    use baak_engine::{Baak, WriteMeta};

    const IDS: [&str; 3] = ["module:alpha", "module:beta", "module:gamma"];

    async fn fixture(project: &str) -> Server {
        let url = std::env::var("BAAK_TEST_REVIEW_DECISIONS_URL")
            .unwrap_or_else(|_| "sqlite::memory:".into());
        let baak = Baak::new(baak_store::open(&url, Default::default()).await.unwrap());
        let root = env!("CARGO_MANIFEST_DIR");
        baak.create_project(project, Some(root), None).await.unwrap();
        for (id, title) in IDS.into_iter().zip(["Alpha", "Beta", "Gamma"]) {
            baak.add_node(
                project,
                NewNode {
                    id: Some(id.into()),
                    kind: "module".into(),
                    title: title.into(),
                    summary: format!("{title} routes requests directly"),
                    sources: vec![sources::parse_short("doc:Cargo.toml:1-3").unwrap()],
                    ..Default::default()
                },
                &WriteMeta {
                    by: Some("fixture".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        }
        Server::with_env(
            baak,
            root.into(),
            crate::Env {
                project: Some(project.into()),
                session: Some("review-test-session".into()),
                ..Default::default()
            },
        )
    }

    async fn lease(server: &Server, project: &str, id: &str) -> Value {
        let revision = server.baak.graph(project).await.unwrap().1;
        let reply = server
            .call(
                "baak_review_acquire",
                &json!({"project": project, "id": id, "revision": revision}),
            )
            .await
            .unwrap();
        assert_eq!(reply["acquired"], true, "{reply}");
        reply["lease"].clone()
    }

    fn proof() -> Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let version = sources::file_hash(&path, Some([1, 3])).unwrap().unwrap();
        json!({"source": {"kind": "doc", "path": "Cargo.toml", "lines": [1, 3]}, "version": version,
            "locator": "package declaration, lines 1–3", "observation": "The manifest identifies baak-mcp as the server package",
            "comparison": "The package remains responsible for exposing graph requests from agents"})
    }

    fn decision(lease: Value, result: &str) -> Value {
        json!({"lease": lease, "result": result, "justification": "Compared the recorded responsibility with the package declaration", "evidence": [proof()]})
    }

    async fn submit(server: &Server, decisions: Vec<Value>, preview: bool) -> Result<Value, Value> {
        let mut args = json!({"by": "reviewer", "decisions": decisions, "preview": preview});
        if let Some(project) = args["decisions"][0]["lease"]["project"].as_str() {
            args["project"] = json!(project.to_owned());
        }
        server.call("baak_revalidate", &args).await
    }

    async fn depends(server: &Server, project: &str, from: &str, to: &str) -> String {
        server
            .baak
            .link(
                project,
                NewEdge {
                    from: from.into(),
                    to: to.into(),
                    kind: "depends-on".into(),
                    description: format!("{from} sends its routing requests to {to}"),
                    sources: vec![],
                    proximity: None,
                    note: None,
                    validity: None,
                },
                &WriteMeta {
                    by: Some("fixture".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap()
            .edge
            .id
    }

    #[tokio::test]
    async fn review_dependents_retirada() {
        let p = "review-retirada";
        let server = fixture(p).await;
        let overdue = depends(&server, p, IDS[1], IDS[0]).await;
        let reversible = depends(&server, p, IDS[2], IDS[0]).await;
        let schema = server.baak.schema(p).await.unwrap();
        server
            .baak
            .write(p, &WriteMeta::default(), false, |graph, _| {
                let now = baak_core::time::now();
                let edge = graph.edge_mut(&overdue).unwrap();
                edge.cycle.status = Status::Expired;
                edge.cycle.next_review_at = "2020-01-01T00:00:00Z".parse().unwrap();
                let gamma = &mut graph.node_mut(IDS[2]).unwrap().cycle;
                lifecycle::mark_suspect(gamma, vec!["gamma source changed".into()], now);
                let alpha = &mut graph.node_mut(IDS[0]).unwrap().cycle;
                lifecycle::mark_suspect(alpha, vec!["alpha source changed".into()], now);
                lifecycle::propagate_suspicion(
                    graph,
                    IDS[0],
                    &schema,
                    now,
                    &Actor::default(),
                    SuspicionCause::SourceChanged,
                    true,
                );
                Ok(())
            })
            .await
            .unwrap();
        let before = server.baak.graph(p).await.unwrap().0;
        assert_eq!(before.node(IDS[1]).unwrap().cycle.status, Status::Suspect);

        let confirm = decision(lease(&server, p, IDS[0]).await, "unchanged");
        submit(&server, vec![confirm], false).await.unwrap();

        let after = server.baak.graph(p).await.unwrap().0;
        for cycle in [
            &after.node(IDS[0]).unwrap().cycle,
            &after.node(IDS[1]).unwrap().cycle,
            &after.edge(&reversible).unwrap().cycle,
        ] {
            assert_eq!(cycle.status, Status::Active);
            assert!(cycle.suspect_by.is_empty() && cycle.divergences.is_empty());
        }
        // Another cause survives the withdrawal, and so does the overdue review.
        let gamma = &after.node(IDS[2]).unwrap().cycle;
        assert_eq!(gamma.status, Status::Suspect);
        assert_eq!(gamma.divergences, ["gamma source changed"]);
        let overdue = &after.edge(&overdue).unwrap().cycle;
        assert_eq!(overdue.status, Status::Expired);
        assert!(overdue.suspect_by.is_empty());
    }

    #[tokio::test]
    async fn review_dependents_cascata() {
        const DEPENDENTS: usize = 203;
        let p = "review-cascata";
        let server = fixture(p).await;
        let template = depends(&server, p, IDS[1], IDS[0]).await;
        let cycle_back = depends(&server, p, IDS[0], IDS[1]).await;
        server
            .baak
            .write(p, &WriteMeta::default(), false, |graph, _| {
                let node = graph.node(IDS[2]).unwrap().clone();
                let edge = graph.edge(&template).unwrap().clone();
                for i in 0..DEPENDENTS {
                    let id = format!("module:dependent-{i:03}");
                    let mut node = node.clone();
                    node.id = id.clone();
                    node.title = format!("Dependent {i:03}");
                    graph.nodes.push(node);
                    let mut edge = edge.clone();
                    edge.id = format!("{id}|depends-on|{}", IDS[0]);
                    edge.from = id;
                    graph.edges.push(edge);
                }
                Ok(())
            })
            .await
            .unwrap();
        let stale = lease(&server, p, &template).await;
        let mut origin = decision(lease(&server, p, IDS[0]).await, "changed");
        origin["correction"] = json!({"summary": "Alpha now queues every routing request"});
        submit(&server, vec![origin], false).await.unwrap();

        // The cycle does not mark the origin again, and every affected item has one cause.
        let graph = server.baak.graph(p).await.unwrap().0;
        assert_eq!(graph.node(IDS[0]).unwrap().cycle.status, Status::Active);
        let mut affected: Vec<String> = graph.edges.iter().map(|e| e.id.clone()).collect();
        affected.push(IDS[1].into());
        affected.extend((0..DEPENDENTS).map(|i| format!("module:dependent-{i:03}")));
        for id in &affected {
            let cycle = graph
                .node(id)
                .map(|n| &n.cycle)
                .or_else(|| graph.edge(id).map(|e| &e.cycle))
                .unwrap();
            assert_eq!(cycle.status, Status::Suspect, "{id}");
            assert_eq!(cycle.suspect_by.len(), 1, "{id}");
        }
        assert!(
            submit(&server, vec![decision(stale, "unchanged")], false)
                .await
                .is_err(),
            "a reservation older than the origin change must not be accepted"
        );

        // Each round reads the persisted queue again, as a new session would.
        let blocked = cycle_back;
        let mut decided = std::collections::HashSet::new();
        for _round in 0..affected.len() {
            let mut args = json!({"limit": 100});
            let mut pending = Vec::new();
            loop {
                let page = server.call("baak_review_queue", &args).await.unwrap();
                for item in page["items"].as_array().unwrap() {
                    let id = item["id"].as_str().unwrap().to_owned();
                    if item["status"] == "suspect" && !decided.contains(&id) {
                        pending.push(id);
                    }
                }
                let Some(cursor) = page.get("nextCursor") else {
                    break;
                };
                args["cursor"] = cursor.clone();
            }
            if pending.is_empty() {
                break;
            }
            let mut batch = Vec::new();
            for id in pending.into_iter().take(50) {
                let lease = lease(&server, p, &id).await;
                batch.push(if id == blocked {
                    json!({"lease": lease, "result": "blocked", "justification": "The source is inaccessible",
                        "attempts": ["Searched the workspace"], "retryWhen": "The record is restored"})
                } else {
                    decision(lease, "unchanged")
                });
                assert!(decided.insert(id), "an item must not be decided twice");
            }
            submit(&server, batch, false).await.unwrap();
        }
        assert_eq!(decided.len(), affected.len());
        let graph = server.baak.graph(p).await.unwrap().0;
        let still_suspect: Vec<&str> = graph
            .nodes
            .iter()
            .map(|n| (n.id.as_str(), &n.cycle))
            .chain(graph.edges.iter().map(|e| (e.id.as_str(), &e.cycle)))
            .filter(|(_, c)| c.status == Status::Suspect)
            .map(|(id, _)| id)
            .collect();
        assert_eq!(still_suspect, [blocked.as_str()]);
    }

    #[tokio::test]
    async fn review_session_continuidade() {
        let p = "review-sessao";
        let server = fixture(p).await;
        server
            .baak
            .write(p, &WriteMeta::default(), false, |graph, _| {
                let now = baak_core::time::now();
                for id in &IDS[..2] {
                    let cycle = &mut graph.node_mut(id).unwrap().cycle;
                    lifecycle::mark_suspect(cycle, vec!["source changed".into()], now);
                }
                Ok(())
            })
            .await
            .unwrap();
        let nothing = json!({"reason": "only answered a question"});
        // Nothing delivered yet: nothing to ask for.
        let reply = server.call("baak_nothing_to_record", &nothing).await.unwrap();
        assert!(reply.get("pendingReviews").is_none(), "{reply}");

        server
            .call("baak_context", &json!({"query": "routes requests"}))
            .await
            .unwrap();
        let held = lease(&server, p, IDS[1]).await;
        let reply = server.call("baak_nothing_to_record", &nothing).await.unwrap();
        assert_eq!(reply["pendingReviews"]["ids"], json!(IDS[..2]), "{reply}");
        // The unfinished lease was released, so the item can be resumed at once.
        let resumed = lease(&server, p, IDS[1]).await;
        assert!(resumed["generation"].as_i64() > held["generation"].as_i64());

        let confirm = decision(lease(&server, p, IDS[0]).await, "unchanged");
        submit(&server, vec![confirm], false).await.unwrap();
        let blocked = json!({"lease": lease(&server, p, IDS[1]).await, "result": "blocked",
            "justification": "The source is inaccessible", "attempts": ["Searched the workspace"],
            "retryWhen": "The record is restored"});
        submit(&server, vec![blocked], false).await.unwrap();
        let reply = server.call("baak_nothing_to_record", &nothing).await.unwrap();
        assert!(reply.get("pendingReviews").is_none(), "{reply}");
    }

    #[tokio::test]
    async fn review_decisions_retira_fonte_removida() {
        let p = "review-fonte-removida";
        let server = fixture(p).await;
        server
            .baak
            .write(p, &WriteMeta::default(), false, |graph, _| {
                let node = graph.node_mut(IDS[0]).unwrap();
                let mut gone = node.sources[0].clone();
                gone.path = Some("moved-away.md".into());
                node.sources = vec![gone];
                lifecycle::mark_suspect(
                    &mut node.cycle,
                    vec!["source removed: workspace:moved-away.md".into()],
                    baak_core::time::now(),
                );
                Ok(())
            })
            .await
            .unwrap();
        let confirm = decision(lease(&server, p, IDS[0]).await, "unchanged");
        submit(&server, vec![confirm], false).await.unwrap();
        // The next source check finds nothing dead to suspect the item for again.
        server.baak.maintenance(p, Some("check".into()), false).await.unwrap();
        let graph = server.baak.graph(p).await.unwrap().0;
        let node = graph.node(IDS[0]).unwrap();
        assert_eq!(node.cycle.status, Status::Active);
        assert_eq!(node.sources.len(), 1);
        assert_eq!(node.sources[0].path.as_deref(), Some("Cargo.toml"));
    }

    #[tokio::test]
    async fn review_painel_saldo() {
        let p = "review-saldo";
        let server = fixture(p).await;
        depends(&server, p, IDS[1], IDS[0]).await;
        server
            .baak
            .write(p, &WriteMeta::default(), false, |graph, _| {
                let now = baak_core::time::now();
                for id in IDS {
                    let cycle = &mut graph.node_mut(id).unwrap().cycle;
                    lifecycle::mark_suspect(cycle, vec!["source changed".into()], now);
                }
                Ok(())
            })
            .await
            .unwrap();
        let confirm = decision(lease(&server, p, IDS[0]).await, "unchanged");
        submit(&server, vec![confirm], false).await.unwrap();
        let blocked = json!({"lease": lease(&server, p, IDS[1]).await, "result": "blocked",
            "justification": "The source is inaccessible", "attempts": ["Searched the workspace"],
            "retryWhen": "The record is restored"});
        submit(&server, vec![blocked], false).await.unwrap();

        let health = server.baak.health(p).await.unwrap();
        let summary = &health["autonomousReview"];
        let pending = server.baak.pending(p).await.unwrap();
        for (nature, key) in [(baak_core::Nature::Node, "nodes"), (baak_core::Nature::Edge, "edges")] {
            let listed = pending.iter().filter(|i| i.nature == nature).count() as u64;
            assert_eq!(
                summary[key]["suspect"].as_u64().unwrap() + summary[key]["expired"].as_u64().unwrap(),
                listed,
                "{summary}"
            );
        }
        assert_eq!(summary["nodes"]["suspect"], health["review"]["suspect"]);
        assert_eq!(summary["nodes"]["blocked"], 1);
        assert_eq!(summary["decisions30d"]["unchanged"], 1);
        assert_eq!(summary["decisions30d"]["blocked"], 1);
        assert_eq!(summary["byResponsible"]["reviewer"], 2);
        let stuck = pending.iter().find(|i| i.id == IDS[1]).unwrap();
        let block = stuck.blocked.as_ref().unwrap();
        assert_eq!(block["by"], "reviewer");
        assert_eq!(block["retryWhen"], "The record is restored");
    }

    /// Recovery rehearsal: five projects with the same ids, an origin with 203 dependants, a
    /// removed source, a cycle and an abandoned reservation.
    #[tokio::test]
    async fn review_recuperacao_ensaio() {
        let projects = ["baak", "shop", "shop-api", "site", "back-office"];
        let server = fixture(projects[0]).await;
        let root = env!("CARGO_MANIFEST_DIR");
        for project in &projects[1..] {
            server.baak.create_project(project, Some(root), None).await.unwrap();
            let (graph, _) = server.baak.graph(projects[0]).await.unwrap();
            server
                .baak
                .write(project, &WriteMeta::default(), false, |target, _| {
                    target.nodes = graph.nodes.clone();
                    Ok(())
                })
                .await
                .unwrap();
        }
        let p = "shop";
        let template = depends(&server, p, IDS[1], IDS[0]).await;
        depends(&server, p, IDS[0], IDS[1]).await;
        for project in projects {
            server
                .baak
                .write(project, &WriteMeta::default(), false, |graph, _| {
                    let alpha = graph.node_mut(IDS[0]).unwrap();
                    alpha.sources[0].path = Some("moved-away.md".into());
                    lifecycle::mark_suspect(
                        &mut alpha.cycle,
                        vec!["source removed: workspace:moved-away.md".into()],
                        baak_core::time::now(),
                    );
                    if graph.edges.is_empty() {
                        return Ok(());
                    }
                    let node = graph.node(IDS[2]).unwrap().clone();
                    let edge = graph.edge(&template).unwrap().clone();
                    for i in 0..202 {
                        let mut node = node.clone();
                        node.id = format!("module:dependent-{i:03}");
                        let mut edge = edge.clone();
                        edge.id = format!("{}|depends-on|{}", node.id, IDS[0]);
                        edge.from = node.id.clone();
                        graph.nodes.push(node);
                        graph.edges.push(edge);
                    }
                    Ok(())
                })
                .await
                .unwrap();
        }
        assert_eq!(server.baak.graph(p).await.unwrap().0.edges.len(), 204);

        // A session is interrupted holding a reservation: another one cannot take it, and it
        // confirms nothing.
        let abandoned = lease(&server, p, IDS[0]).await;
        let revision = server.baak.graph(p).await.unwrap().1;
        let other = server
            .baak
            .acquire_review(p, IDS[0], revision, "another-session")
            .await
            .unwrap();
        assert!(other.is_none());
        // Without evidence nothing is confirmed.
        let mut empty = decision(abandoned.clone(), "unchanged");
        empty["evidence"] = json!([]);
        assert!(submit(&server, vec![empty], false).await.is_err());

        // Resume: the removed source is replaced by the evidence, here and nowhere else.
        let before = server.baak.graph("site").await.unwrap();
        submit(&server, vec![decision(abandoned, "unchanged")], false)
            .await
            .unwrap();
        let alpha = server.baak.graph(p).await.unwrap().0.node(IDS[0]).unwrap().clone();
        assert_eq!(alpha.cycle.status, Status::Active);
        assert_eq!(alpha.sources[0].path.as_deref(), Some("Cargo.toml"));
        let after = server.baak.graph("site").await.unwrap();
        assert_eq!((after.0.node(IDS[0]), after.1), (before.0.node(IDS[0]), before.1));

        // A wrong confirmation is undone by a later review, and both stay in the history.
        server
            .baak
            .update_node(
                p,
                IDS[0],
                NodePatch {
                    summary: Some("Alpha routes requests through a queue".into()),
                    ..Default::default()
                },
                &WriteMeta {
                    by: Some("reviewer".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let graph = server.baak.graph(p).await.unwrap().0;
        let alpha = graph.node(IDS[0]).unwrap();
        assert_eq!(alpha.cycle.reviews, 2);
        // the compensating change reaches the 202 dependants and Beta, one cause each
        let affected = graph
            .nodes
            .iter()
            .filter(|n| n.id != IDS[0] && n.cycle.suspect_by.len() == 1)
            .count();
        assert_eq!(affected, 203);
    }

    #[tokio::test]
    async fn review_decisions_confirmar() {
        let p = "review-confirmar";
        let server = fixture(p).await;
        let first = decision(lease(&server, p, IDS[0]).await, "unchanged");
        let second = decision(lease(&server, p, IDS[1]).await, "unchanged");
        let mut hash_only = second.clone();
        hash_only["evidence"][0]["comparison"] = json!("");
        let (before, rev) = server.baak.graph(p).await.unwrap();
        assert!(
            submit(&server, vec![first.clone(), hash_only], false)
                .await
                .is_err()
        );
        assert_eq!(server.baak.graph(p).await.unwrap().1, rev);
        let batch = vec![first.clone(), second.clone()];
        let (receipt, concurrent) = tokio::join!(
            submit(&server, batch.clone(), false),
            submit(&server, batch.clone(), false),
        );
        let receipt = receipt.unwrap();
        assert_eq!(concurrent.unwrap(), receipt);
        assert_eq!(receipt["revision"], rev + 1);
        assert_eq!(receipt["session"], "review-test-session");
        assert_eq!(receipt["by"], "reviewer");
        assert_eq!(
            receipt["decisions"][0]["decision"]["evidence"][0]["localVersionVerified"],
            true
        );
        assert_eq!(
            receipt["decisions"][0]["decision"]["evidence"][0]["version"],
            proof()["version"]
        );
        assert_eq!(submit(&server, batch, false).await.unwrap(), receipt);
        assert!(submit(&server, vec![first.clone()], false).await.is_err());
        let mut edited = second;
        edited["justification"] = json!("Different justification for the same reservation");
        assert!(submit(&server, vec![first, edited], false).await.is_err());
        let (after, revision) = server.baak.graph(p).await.unwrap();
        assert_eq!(revision, rev + 1);
        for id in &IDS[..2] {
            assert_eq!(
                after.node(id).unwrap().cycle.reviews,
                before.node(id).unwrap().cycle.reviews + 1
            );
        }
        let entries = server.baak.store().journal(p, 30).await.unwrap();
        assert_eq!(
            entries
                .iter()
                .filter(|entry| entry.operation == "revalidate")
                .count(),
            2
        );
    }

    #[tokio::test]
    async fn review_decisions_corrigir() {
        let p = "review-corrigir";
        let server = fixture(p).await;
        let relation = server
            .baak
            .link(
                p,
                NewEdge {
                    from: IDS[1].into(),
                    to: IDS[0].into(),
                    kind: "depends-on".into(),
                    description: "Beta sends its routing requests to Alpha".into(),
                    sources: vec![],
                    proximity: None,
                    note: None,
                    validity: None,
                },
                &WriteMeta {
                    by: Some("fixture".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap()
            .edge
            .id;
        let mut changed = decision(lease(&server, p, &relation).await, "changed");
        changed["correction"] =
            json!({"description": "Beta sends routing requests and retries to Alpha"});
        changed["evidence"] = json!([{"source": {"kind": "conversation", "reference": "routing decision archive"},
            "version": "meeting minute 6 dated 2026-12-22", "locator": "section 2, retry policy",
            "observation": "Beta routes retries to the same service", "comparison": "The previous relation described only initial routing"}]);
        let mut corrected_node = decision(lease(&server, p, IDS[2]).await, "changed");
        corrected_node["correction"] = json!({"summary": "Gamma routes requests through a queue"});
        let changes = vec![changed, corrected_node];
        let changed_receipt = submit(&server, changes.clone(), false).await.unwrap();
        assert_eq!(
            changed_receipt["decisions"][0]["decision"]["evidence"][0]["localVersionVerified"],
            false
        );
        assert_eq!(
            submit(&server, changes, false).await.unwrap(),
            changed_receipt
        );
        let (intermediate, revision) = server.baak.graph(p).await.unwrap();
        let node = intermediate.node(IDS[2]).unwrap();
        assert_eq!(node.cycle.reviews, 1);
        assert_eq!(node.summary, "Gamma routes requests through a queue");
        let edge = intermediate.edge(&relation).unwrap();
        assert_eq!(edge.cycle.reviews, 1);
        assert!(edge.description.contains("retries"));
        assert_eq!(edge.from, IDS[1]);
        assert_eq!(edge.to, IDS[0]);
        let mut invalid = decision(lease(&server, p, IDS[0]).await, "invalid");
        assert!(submit(&server, vec![invalid.clone()], false).await.is_err());
        let preview = submit(&server, vec![invalid.clone()], true).await.unwrap();
        let impact = &preview["decisions"][0]["decision"]["impact"];
        assert_eq!(impact["obsolete"], json!([relation]));
        assert_eq!(server.baak.graph(p).await.unwrap().1, revision);
        invalid["impact"] = impact["token"].clone();
        submit(&server, vec![invalid], false).await.unwrap();
        let (final_graph, _) = server.baak.graph(p).await.unwrap();
        let node = final_graph.node(IDS[0]).unwrap();
        assert_eq!(node.cycle.status, Status::Obsolete);
        assert_eq!(node.cycle.reviews, 1);
        assert_eq!(node.sources, intermediate.node(IDS[0]).unwrap().sources);
        let edge = final_graph.edge(&relation).unwrap();
        assert_eq!(edge.cycle.status, Status::Obsolete);
        assert_eq!(edge.cycle.reviews, 2);
        assert_eq!(edge.sources, intermediate.edge(&relation).unwrap().sources);
    }

    #[tokio::test]
    async fn review_decisions_bloquear() {
        let p = "review-bloquear";
        let server = fixture(p).await;
        let a = lease(&server, p, IDS[0]).await;
        let b = lease(&server, p, IDS[1]).await;
        let mut unavailable = decision(b.clone(), "unchanged");
        unavailable["evidence"][0]["source"]["path"] = json!("missing-proof.md");
        let (before, revision) = server.baak.graph(p).await.unwrap();
        let first = decision(a, "unchanged");
        let err = submit(&server, vec![first.clone(), unavailable], false)
            .await
            .unwrap_err();
        assert_eq!(err["error"]["code"], "SOURCE_UNVERIFIABLE");
        assert!(err["error"]["attempt"].is_string());
        let mut blocked = json!({"lease": b, "result": "blocked", "justification": "The source is inaccessible",
            "attempts": ["Searched the workspace and the project document index"], "retryWhen": "The archived record is restored"});
        let mut rejected = blocked.clone();
        rejected["attempts"] = json!(["password=fixture_secret_value_12345"]);
        assert!(
            submit(&server, vec![first.clone(), rejected], false)
                .await
                .is_err()
        );
        let (unchanged, current) = server.baak.graph(p).await.unwrap();
        assert_eq!(current, revision);
        assert_eq!(unchanged.node(IDS[0]), before.node(IDS[0]));
        assert_eq!(unchanged.node(IDS[1]), before.node(IDS[1]));

        let receipt = submit(&server, vec![blocked.clone()], false).await.unwrap();
        assert_eq!(receipt["revision"], revision);
        assert_eq!(
            submit(&server, vec![blocked.clone()], false).await.unwrap(),
            receipt
        );
        // The released reservation can fail the SQL fence even when the graph version still matches.
        assert!(
            submit(
                &server,
                vec![first.clone(), decision(b.clone(), "unchanged")],
                false
            )
            .await
            .is_err()
        );
        assert_eq!(
            server.baak.graph(p).await.unwrap().0.node(IDS[0]),
            before.node(IDS[0])
        );
        blocked["retryWhen"] = json!("An alternative record becomes available");
        assert!(submit(&server, vec![blocked], false).await.is_err());
        let next = lease(&server, p, IDS[1]).await;
        assert!(next["generation"].as_i64() > b["generation"].as_i64());
        assert_eq!(
            server.baak.graph(p).await.unwrap().0.node(IDS[1]),
            before.node(IDS[1])
        );
        submit(&server, vec![first, decision(next, "unchanged")], false)
            .await
            .unwrap();
        let journal = server.baak.store().journal(p, 30).await.unwrap();
        assert_eq!(
            journal
                .iter()
                .filter(|entry| entry.operation == "review_blocked")
                .count(),
            1
        );
        assert_eq!(
            journal
                .iter()
                .filter(|entry| entry.operation == "review_rejected")
                .count(),
            4
        );
        let log = serde_json::to_string(&journal).unwrap();
        assert!(!log.contains("fixture_secret_value"));
        assert!(!log.contains("missing-proof.md"));
    }
}

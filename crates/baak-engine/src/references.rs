//! Reverse references: who cites a node, canvas, Change, capability or requirement of a project.
//!
//! References in Baak point one way: a canvas cites nodes, a requirement cites nodes and depends on other
//! requirements, a Change cites requirements and depends on Changes, a work item (task) tags nodes and canvases and
//! links specs and Changes. This read turns them around in a single pass over data the other reads already load:
//! the graph with its task records, the normative documents (specs and Changes) and the canvases. Graph edges stay
//! with `baak_neighbors`.

use std::collections::{BTreeMap, BTreeSet};

use baak_core::norms::model::{arr, s, strs};
use baak_core::{BaakError, tasks};
use serde_json::{Value, json};

use crate::extra::{CANVAS_KIND, cited_nodes};
use crate::{Baak, Result, store_error};

/// Kinds a reference target can be.
pub const KINDS: &[&str] = &["node", "canvas", "change", "capability", "requirement"];
/// Groups of the answer, by the kind of what cites the target.
pub const GROUPS: &[&str] = &["canvases", "requirements", "changes", "tasks", "evidence"];

struct Canvas {
    id: String,
    title: String,
    state: Option<String>,
    tags: Vec<String>,
    cites: BTreeSet<String>,
}

impl Baak {
    /// Objects of `project` that cite `target` (a node, canvas, Change, capability or `capability#requirement`),
    /// grouped by the kind of the citing object, each with the field that creates the reference (`via`).
    /// `kind` disambiguates an id that matches more than one kind.
    pub async fn references(
        &self,
        project: &str,
        target: &str,
        kind: Option<&str>,
    ) -> Result<Value> {
        let target = target.trim();
        if target.is_empty() {
            return Err(BaakError::invalid("id must not be empty").at("id"));
        }
        if let Some(k) = kind
            && !KINDS.contains(&k)
        {
            return Err(BaakError::invalid(format!("unknown kind: {k}"))
                .at("kind")
                .hint(format!("use one of {}", KINDS.join(", "))));
        }
        // fixed reads: the normative transaction (graph, id map, specs, Changes) and the canvas documents
        let (norms, canvas_docs) = tokio::try_join!(
            self.changes_read(project, |tx| {
                let mut gaps = Vec::new();
                let mut changes = Vec::new();
                for cid in tx.change_ids() {
                    match tx.read_change(&cid) {
                        Ok(c) => changes.push(c),
                        Err(e) => {
                            gaps.push(json!({"kind": "change", "id": cid, "reason": e.message}))
                        }
                    }
                }
                let specs = tx.read_specs()?;
                Ok((tx.graph.clone(), tx.id_map.clone(), specs, changes, gaps))
            }),
            async {
                self.store
                    .current_documents(project, CANVAS_KIND)
                    .await
                    .map_err(store_error)
            },
        )?;
        let (graph, id_map, specs, changes, mut gaps) = norms;
        let canon = |id: &str| id_map.get(id).cloned().unwrap_or_else(|| id.to_string());
        let mut canvases = Vec::new();
        for doc in canvas_docs {
            let Some(name) = doc
                .meta
                .id
                .strip_prefix("canvas/")
                .and_then(|r| r.strip_suffix(".json"))
            else {
                continue;
            };
            if name.contains('/') || name.starts_with('.') {
                continue;
            }
            let v: Value = match serde_json::from_str(&doc.body) {
                Ok(v) => v,
                Err(e) => {
                    gaps.push(json!({"kind": "canvas", "id": name, "reason": e.to_string()}));
                    continue;
                }
            };
            canvases.push(Canvas {
                id: v
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or(name)
                    .to_string(),
                title: v
                    .get("titulo")
                    .and_then(Value::as_str)
                    .unwrap_or(name)
                    .to_string(),
                state: v.get("estado").and_then(Value::as_str).map(str::to_string),
                tags: v["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect(),
                cites: cited_nodes(&v).iter().map(|c| canon(c)).collect(),
            });
        }

        // ------------------------------------------------------------------ resolve the target
        let node_id = canon(target);
        let capability_known = |cap: &str| {
            specs.contains_key(cap)
                || changes.iter().any(|c| {
                    arr(&c["contrato"], "deltas")
                        .iter()
                        .any(|d| s(d, "capacidade") == cap)
                })
        };
        let mut matches: Vec<&str> = Vec::new();
        if target.contains('#') {
            let (cap, req) = target.split_once('#').unwrap_or_default();
            let exists = specs
                .get(cap)
                .is_some_and(|sp| arr(sp, "requisitos").iter().any(|r| s(r, "id") == req))
                || changes.iter().any(|c| {
                    arr(&c["contrato"], "deltas")
                        .iter()
                        .any(|d| s(d, "capacidade") == cap && s(d, "requisito") == req)
                });
            if exists {
                matches.push("requirement");
            }
        } else {
            if graph.node(&node_id).is_some() {
                matches.push("node");
            }
            if canvases.iter().any(|c| c.id == target) {
                matches.push("canvas");
            }
            if changes.iter().any(|c| s(&c["contrato"], "id") == target) {
                matches.push("change");
            }
            if capability_known(target) {
                matches.push("capability");
            }
        }
        let resolved = match (kind, matches.as_slice()) {
            (Some(k), m) if m.contains(&k) => k,
            (Some(k), _) => {
                return Err(BaakError::not_found(format!("no {k} with id {target}"))
                    .at("id")
                    .hint(if matches.is_empty() {
                        "check the id".to_string()
                    } else {
                        format!("the id exists as {}", matches.join(", "))
                    }));
            }
            (None, []) => {
                return Err(BaakError::not_found(format!("nothing with id {target} in the project"))
                    .at("id")
                    .hint("a node (type:slug), canvas, Change, capability or capability#requirement"));
            }
            (None, [one]) => one,
            (None, many) => {
                let mut e = BaakError::new(
                    "AMBIGUOUS",
                    format!("{target} matches more than one kind: {}", many.join(", ")),
                )
                .at("id")
                .hint("pass kind");
                e.extra
                    .get_or_insert_with(Default::default)
                    .insert("kinds".into(), json!(many));
                return Err(e);
            }
        };

        // ------------------------------------------------------------------ collect who cites it
        let mut groups: BTreeMap<&str, Vec<Value>> =
            GROUPS.iter().map(|g| (*g, Vec::new())).collect();
        let mut push = |group: &'static str, item: Value| groups.get_mut(group).unwrap().push(item);
        let change_title = |c: &Value| c["contrato"]["titulo"].clone();
        let change_state = |c: &Value| c["estado"]["estado"].clone();
        let (title, target_id) = match resolved {
            "node" => {
                let n = graph.node(&node_id).expect("resolved node");
                for c in canvases.iter().filter(|c| c.cites.contains(&node_id)) {
                    push(
                        "canvases",
                        json!({"kind": "canvas", "id": c.id, "title": c.title, "state": c.state, "via": "canvas.nos"}),
                    );
                }
                for (cap, spec) in &specs {
                    for r in arr(spec, "requisitos") {
                        if strs(r, "nos").iter().any(|x| canon(x) == node_id) {
                            push("requirements", requirement_item(cap, r, "requisito.nos"));
                        }
                    }
                }
                for c in &changes {
                    let deltas: Vec<&Value> = arr(&c["contrato"], "deltas")
                        .iter()
                        .filter(|d| {
                            strs(&d["conteudo"], "nos")
                                .iter()
                                .any(|x| canon(x) == node_id)
                        })
                        .collect();
                    if !deltas.is_empty() {
                        let ids: Vec<&str> = deltas.iter().map(|d| s(d, "id")).collect();
                        push(
                            "changes",
                            json!({"kind": "change", "id": c["contrato"]["id"], "title": change_title(c),
                            "state": change_state(c), "via": "delta.nos", "deltas": ids}),
                        );
                        // agentes/delegacao#resultado-na-origem: the evidence of the scenarios of those deltas, by
                        // revision; a proof of an earlier revision is shown as stale and does not prove the current one
                        let prefixes: Vec<String> = deltas
                            .iter()
                            .map(|d| format!("{}#{}#", s(d, "capacidade"), s(d, "requisito")))
                            .collect();
                        for ev in arr(&c["estado"], "evidencias")
                            .iter()
                            .filter(|e| prefixes.iter().any(|p| s(e, "cenario").starts_with(p.as_str())))
                        {
                            push("evidence", evidence_item(c, ev, "evidencia.no"));
                        }
                    }
                }
                for t in tasks::tasks_of(&n.tags) {
                    push("tasks", task_item(&graph, &t, "tarefa.tag"));
                }
                (Value::from(n.title.clone()), node_id.clone())
            }
            "canvas" => {
                let c = canvases
                    .iter()
                    .find(|c| c.id == target)
                    .expect("resolved canvas");
                for t in tasks::tasks_of(&c.tags) {
                    push("tasks", task_item(&graph, &t, "tarefa.tag"));
                }
                (Value::from(c.title.clone()), c.id.clone())
            }
            "change" => {
                let me = changes
                    .iter()
                    .find(|c| s(&c["contrato"], "id") == target)
                    .expect("resolved change");
                for c in changes.iter().filter(|c| {
                    strs(&c["contrato"], "dependencias")
                        .iter()
                        .any(|d| d == target)
                }) {
                    push(
                        "changes",
                        json!({"kind": "change", "id": c["contrato"]["id"], "title": change_title(c),
                        "state": change_state(c), "via": "dependencias"}),
                    );
                }
                for t in tasks::tasks_linking_change(&graph, target) {
                    push("tasks", task_item(&graph, &t, "tarefa.changes"));
                }
                (change_title(me), target.to_string())
            }
            "capability" => {
                for c in &changes {
                    let deltas: Vec<&str> = arr(&c["contrato"], "deltas")
                        .iter()
                        .filter(|d| s(d, "capacidade") == target)
                        .map(|d| s(d, "id"))
                        .collect();
                    if !deltas.is_empty() {
                        push(
                            "changes",
                            json!({"kind": "change", "id": c["contrato"]["id"], "title": change_title(c),
                            "state": change_state(c), "via": "delta.capacidade", "deltas": deltas}),
                        );
                    }
                }
                for (cap, spec) in specs.iter().filter(|(cap, _)| cap.as_str() != target) {
                    for r in arr(spec, "requisitos") {
                        if strs(r, "depende")
                            .iter()
                            .any(|d| d.split('#').next() == Some(target))
                        {
                            push(
                                "requirements",
                                requirement_item(cap, r, "requisito.depende"),
                            );
                        }
                    }
                }
                for t in tasks_linking_spec(&graph, target) {
                    push("tasks", task_item(&graph, &t, "tarefa.specs"));
                }
                let purpose = specs
                    .get(target)
                    .and_then(|sp| sp.get("proposito"))
                    .cloned()
                    .unwrap_or(Value::Null);
                (purpose, target.to_string())
            }
            _ => {
                let (cap, req) = target.split_once('#').unwrap_or_default();
                for c in &changes {
                    let deltas: Vec<&str> = arr(&c["contrato"], "deltas")
                        .iter()
                        .filter(|d| s(d, "capacidade") == cap && s(d, "requisito") == req)
                        .map(|d| s(d, "id"))
                        .collect();
                    if !deltas.is_empty() {
                        push(
                            "changes",
                            json!({"kind": "change", "id": c["contrato"]["id"], "title": change_title(c),
                            "state": change_state(c), "via": "delta.requisito", "deltas": deltas}),
                        );
                    } else {
                        let depending: Vec<&str> = arr(&c["contrato"], "deltas")
                            .iter()
                            .filter(|d| strs(&d["conteudo"], "depende").iter().any(|x| x == target))
                            .map(|d| s(d, "id"))
                            .collect();
                        if !depending.is_empty() {
                            push(
                                "changes",
                                json!({"kind": "change", "id": c["contrato"]["id"], "title": change_title(c),
                                "state": change_state(c), "via": "delta.depende", "deltas": depending}),
                            );
                        }
                    }
                    let prefix = format!("{target}#");
                    for ev in arr(&c["estado"], "evidencias")
                        .iter()
                        .filter(|e| s(e, "cenario").starts_with(&prefix))
                    {
                        push("evidence", evidence_item(c, ev, "evidencia.cenario"));
                    }
                }
                for (other, spec) in &specs {
                    for r in arr(spec, "requisitos") {
                        if strs(r, "depende").iter().any(|d| d == target) {
                            push(
                                "requirements",
                                requirement_item(other, r, "requisito.depende"),
                            );
                        }
                    }
                }
                for t in tasks_linking_spec(&graph, cap) {
                    push("tasks", task_item(&graph, &t, "tarefa.specs"));
                }
                let name = specs
                    .get(cap)
                    .and_then(|sp| {
                        arr(sp, "requisitos")
                            .iter()
                            .find(|r| s(r, "id") == req)
                            .map(|r| r["nome"].clone())
                    })
                    .unwrap_or(Value::Null);
                (name, target.to_string())
            }
        };
        let counts: BTreeMap<&str, usize> =
            groups.iter().map(|(g, items)| (*g, items.len())).collect();
        let total: usize = counts.values().sum();
        let mut out = json!({
            "project": project,
            "target": {"id": target_id, "kind": resolved, "title": title},
            "counts": counts, "total": total, "gaps": gaps,
            "edges": "graph edges are not repeated here: use baak_neighbors",
        });
        for (g, items) in groups {
            out[g] = Value::Array(items);
        }
        Ok(out)
    }
}

impl Baak {
    /// What belongs to the work item `id` (a project task): the nodes and canvases it tags, the capabilities it links,
    /// its Changes and, from each linked Change, the capabilities, requirements and nodes its deltas cite. The screens
    /// use it to focus on the active work item; one report read plus one normative read.
    pub async fn work_scope(&self, project: &str, id: &str) -> Result<Value> {
        let report = self
            .task_report_multi(&[project.to_string()], id, None)
            .await?;
        let d = &report["data"];
        let ids = |k: &str| -> Vec<String> {
            d[k].as_array()
                .into_iter()
                .flatten()
                .filter_map(|x| x["id"].as_str().map(str::to_string))
                .collect()
        };
        let mut nodes: BTreeSet<String> = BTreeSet::new();
        for g in [
            "decisions",
            "rulesAndFlows",
            "knowledge",
            "pending",
            "obsolete",
        ] {
            nodes.extend(ids(g));
        }
        if let Some(groups) = d["groups"].as_object() {
            for g in groups.values() {
                nodes.extend(
                    g.as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|x| x["id"].as_str().map(str::to_string)),
                );
            }
        }
        let canvases: BTreeSet<String> = ids("canvases").into_iter().collect();
        let mut capabilities: BTreeSet<String> = d["specs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| x["capability"].as_str().map(str::to_string))
            .collect();
        let changes: Vec<String> = ids("changes");
        let mut requirements: BTreeSet<String> = BTreeSet::new();
        if !changes.is_empty() {
            let wanted = changes.clone();
            let (id_map, read) = self
                .changes_read(project, move |tx| {
                    let read: Vec<Value> = wanted
                        .iter()
                        .filter_map(|c| tx.read_change(c).ok())
                        .collect();
                    Ok((tx.id_map.clone(), read))
                })
                .await?;
            for c in read {
                for delta in arr(&c["contrato"], "deltas") {
                    let cap = s(delta, "capacidade");
                    if cap.is_empty() {
                        continue;
                    }
                    capabilities.insert(cap.to_string());
                    let req = s(delta, "requisito");
                    if !req.is_empty() {
                        requirements.insert(format!("{cap}#{req}"));
                    }
                    for n in strs(&delta["conteudo"], "nos") {
                        nodes.insert(id_map.get(n.as_str()).cloned().unwrap_or(n));
                    }
                }
            }
        }
        Ok(
            json!({"id": id, "nodes": nodes, "canvases": canvases, "capabilities": capabilities,
            "requirements": requirements, "changes": changes}),
        )
    }
}

fn requirement_item(cap: &str, r: &Value, via: &str) -> Value {
    json!({"kind": "requirement", "id": format!("{cap}#{}", s(r, "id")), "title": r.get("nome").cloned().unwrap_or(r["id"].clone()),
        "capability": cap, "via": via})
}

fn task_item(graph: &baak_core::Graph, id: &str, via: &str) -> Value {
    let state = graph
        .tasks
        .get(id)
        .map(|t| json!(t.state))
        .unwrap_or(Value::Null);
    json!({"kind": "task", "id": id, "title": id, "state": state, "via": via})
}

fn tasks_linking_spec(graph: &baak_core::Graph, cap: &str) -> Vec<String> {
    graph
        .tasks
        .iter()
        .filter(|(_, t)| {
            t.extra
                .get("specs")
                .and_then(Value::as_array)
                .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(cap)))
        })
        .map(|(id, _)| id.clone())
        .collect()
}


/// An evidence as a reference: where it was evaluated and whether it proves the Change's current revision.
fn evidence_item(change: &Value, ev: &Value, via: &str) -> Value {
    // a concluded Change keeps its normative revision in the consolidation (`estado.revisao` becomes the review list)
    let current = change["estado"]["revisao"]
        .as_i64()
        .or_else(|| change["estado"]["consolidacao"]["revisao"].as_i64());
    json!({"kind": "evidence", "id": ev["id"], "title": ev["cenario"], "state": ev["resultado"], "via": via,
        "change": change["contrato"]["id"], "type": ev["tipo"], "revision": ev["revisao"], "environment": ev["ambiente"],
        "changeRevision": current, "current": current.is_some() && ev["revisao"].as_i64() == current})
}

#[cfg(test)]
mod tests {
    use crate::changes::ChangeInput;
    use crate::{Baak, WriteMeta};
    use baak_core::tasks::LinkRequest;
    use serde_json::json;

    fn meta() -> WriteMeta {
        WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        }
    }

    fn input(id: &str, cap: &str, deps: &[&str], nos: &[&str]) -> ChangeInput {
        input_req(id, cap, "req", deps, nos, &[])
    }

    fn input_req(
        id: &str,
        cap: &str,
        req: &str,
        deps: &[&str],
        nos: &[&str],
        depende: &[&str],
    ) -> ChangeInput {
        ChangeInput {
            contract: json!({"esquema":1,"id":id,"titulo":format!("Change {id}"),"objetivo":"a","escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"dependencias":deps,"deltas":[{"id":"d1","capacidade":cap,"operacao":"adicionar","requisito":req,
            "nome":format!("Req {req}"),"conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":nos,"fontes":[],"depende":depende}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("{cap}#{req}#c1")],"escopo":["x"],"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        }
    }

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store.clone());
        let m = WriteMeta {
            task: Some("trab".into()),
            ..meta()
        };
        let batch = json!([{"op":"create_node","ref":"$a","type":"concept","title":"Alvo","summary":"o nó citado",
            "sources":[{"kind":"conversation","reference":"teste"}],"isolatedAllowed":"fixture"}]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        assert!(baak.record("p", ops, &m, false).await.is_ok());
        // a Change cites the node in a delta and becomes the base the spec is consolidated from
        baak.changes_write("p", &meta(), false, |tx| {
            tx.create(&input("base", "area/cap", &[], &["concept:alvo"]), false)
        })
        .await
        .unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.start("base", Some(1)))
            .await
            .unwrap();
        baak.changes_write("p", &meta(), false, |tx| {
            tx.record_evidence("base", Some(1), &json!({"cenario":"area/cap#req#c1","tipo":"teste","comando":"true","ambiente":"local","resultado":"aprovado","commit":"0000000"}), None)
        })
        .await
        .unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.archive("base", Some(1)))
            .await
            .unwrap()
            .unwrap();
        // a dependent Change, and a canvas that cites the node
        baak.changes_write("p", &meta(), false, |tx| {
            tx.create(
                &input_req(
                    "seguinte",
                    "area/cap",
                    "outro",
                    &["base"],
                    &[],
                    &["area/cap#req"],
                ),
                false,
            )
        })
        .await
        .unwrap();
        baak.canvas_create("p", &json!({"versao":1,"titulo":"Guia","fontes":["conversa:teste"],"nos":["concept:alvo"],"blocos":[{"id":"a","tipo":"markdown","texto":"Ver o alvo."}]}), Some("guia"), &meta(), false).await.unwrap();
        let link = LinkRequest {
            changes: vec!["seguinte".into()],
            specs: vec!["area/cap".into()],
            ..Default::default()
        };
        baak.task_link("p", "trab", &link, &meta(), false)
            .await
            .unwrap()
            .unwrap();
        baak
    }

    fn ids(v: &serde_json::Value, group: &str) -> Vec<String> {
        v[group]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["id"].as_str().unwrap().to_string())
            .collect()
    }

    /// visualizador/foco-no-trabalho#foco: the scope of a work item joins its tags, links and linked Changes.
    #[tokio::test]
    async fn work_scope_joins_tags_links_and_changes() {
        let baak = fixture().await;
        let scope = baak.work_scope("p", "trab").await.unwrap();
        let list = |k: &str| -> Vec<String> {
            scope[k]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_string())
                .collect()
        };
        assert_eq!(list("nodes"), ["concept:alvo"]);
        assert_eq!(list("changes"), ["seguinte"]);
        assert_eq!(list("capabilities"), ["area/cap"]);
        assert_eq!(list("requirements"), ["area/cap#outro"]);
        assert!(list("canvases").is_empty());
    }

    /// grafo-conhecimento/referencias#consulta-de-referencias: node, requirement, Change and ambiguous targets.
    #[tokio::test]
    async fn who_cites_each_kind() {
        let baak = fixture().await;
        let node = baak.references("p", "concept:alvo", None).await.unwrap();
        assert_eq!(node["target"]["kind"], "node");
        assert_eq!(ids(&node, "changes"), ["base"]);
        assert_eq!(node["changes"][0]["via"], "delta.nos");
        assert_eq!(ids(&node, "tasks"), ["trab"]);
        assert_eq!(node["tasks"][0]["via"], "tarefa.tag");
        assert_eq!(ids(&node, "canvases"), ["guia"]);
        assert_eq!(node["canvases"][0]["via"], "canvas.nos");
        // the archived Change consolidated the requirement, which cites the node too
        assert_eq!(ids(&node, "requirements"), ["area/cap#req"]);
        assert_eq!(node["requirements"][0]["via"], "requisito.nos");

        let req = baak.references("p", "area/cap#req", None).await.unwrap();
        assert_eq!(req["target"]["kind"], "requirement");
        assert_eq!(ids(&req, "changes"), ["base", "seguinte"]);
        assert_eq!(req["changes"][0]["via"], "delta.requisito");
        assert_eq!(req["changes"][1]["via"], "delta.depende");
        assert_eq!(ids(&req, "tasks"), ["trab"]);
        assert_eq!(req["tasks"][0]["via"], "tarefa.specs");
        let evidence = req["evidence"].as_array().unwrap();
        assert_eq!(evidence.len(), 1);
        assert!(
            evidence
                .iter()
                .all(|e| e["change"] == "base" && e["via"] == "evidencia.cenario")
        );

        let change = baak.references("p", "base", None).await.unwrap();
        assert_eq!(change["target"]["kind"], "change");
        assert_eq!(ids(&change, "changes"), ["seguinte"]);
        assert_eq!(change["changes"][0]["via"], "dependencias");
        let seguinte = baak
            .references("p", "seguinte", Some("change"))
            .await
            .unwrap();
        assert_eq!(ids(&seguinte, "tasks"), ["trab"]);
        assert_eq!(seguinte["tasks"][0]["via"], "tarefa.changes");

        let cap = baak.references("p", "area/cap", None).await.unwrap();
        assert_eq!(cap["target"]["kind"], "capability");
        assert_eq!(ids(&cap, "changes"), ["base", "seguinte"]);
        assert_eq!(cap["total"], 3);

        let missing = baak.references("p", "nada:aqui", None).await.unwrap_err();
        assert_eq!(missing.code, "NOT_FOUND");
        let wrong = baak
            .references("p", "base", Some("canvas"))
            .await
            .unwrap_err();
        assert_eq!(wrong.code, "NOT_FOUND");
        assert!(wrong.hint.unwrap_or_default().contains("change"));
        let bad = baak
            .references("p", "base", Some("arquivo"))
            .await
            .unwrap_err();
        assert_eq!(bad.path.as_deref(), Some("kind"));
    }

    /// An id that is both a Change and a canvas needs `kind`.
    #[tokio::test]
    async fn ambiguous_id_asks_for_kind() {
        let baak = fixture().await;
        let made = baak.canvas_create("p", &json!({"versao":1,"titulo":"Canvas homônimo","fontes":["conversa:teste"],"blocos":[{"id":"a","tipo":"markdown","texto":"x"}]}), Some("base"), &meta(), false).await;
        made.unwrap();
        let e = baak.references("p", "base", None).await.unwrap_err();
        assert_eq!(e.code, "AMBIGUOUS");
        assert_eq!(
            e.extra.unwrap().get("kinds"),
            Some(&json!(["canvas", "change"]))
        );
        assert_eq!(
            baak.references("p", "base", Some("canvas")).await.unwrap()["target"]["kind"],
            "canvas"
        );
    }

    /// grafo-conhecimento/referencias#custo-limitado: many documents, the same reads; an unreadable canvas is a gap.
    #[tokio::test]
    async fn fixed_reads_and_gaps() {
        let baak = fixture().await;
        for i in 0..40 {
            baak.changes_write("p", &meta(), false, |tx| {
                tx.create(
                    &input(&format!("extra-{i:02}"), &format!("area/c{i}"), &[], &[]),
                    false,
                )
            })
            .await
            .unwrap();
        }
        let r = baak.references("p", "concept:alvo", None).await.unwrap();
        assert_eq!(ids(&r, "changes"), ["base"]);
        // a broken canvas document is listed in gaps and the answer goes on
        let cs = baak_core::ChangeSet {
            put_documents: vec![baak_core::DocumentWrite {
                kind: crate::extra::CANVAS_KIND.into(),
                id: "canvas/quebrado.json".into(),
                content_type: "application/json".into(),
                body: "{ não é json".into(),
            }],
            ..Default::default()
        };
        let (_, rev) = baak.graph("p").await.unwrap();
        baak.store.commit("p", rev, &cs, &[]).await.unwrap();
        let r = baak.references("p", "concept:alvo", None).await.unwrap();
        let gaps = r["gaps"].as_array().unwrap();
        assert!(
            gaps.iter()
                .any(|g| g["kind"] == "canvas" && g["id"] == "quebrado")
        );
        assert_eq!(ids(&r, "changes"), ["base"]);
    }
}

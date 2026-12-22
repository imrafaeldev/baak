//! Recorded paths between two objects (visualizador/selecao#caminho-entre-dois): the same answer for the viewer
//! (`GET /paths`), the MCP (`baak_neighbors` with `to`) and the CLI (`baak neighbors --to`).
//!
//! The walk ignores direction (a path may cross an edge against it) but every step says its verb, whether it was
//! walked along or against the edge, and the reading of the catalog for that sense (the inverse when against).
//! Obsolete nodes and edges are left out and counted; "no path" always states the hop limit that was searched,
//! never that the two objects are unrelated.

use std::collections::{HashMap, HashSet, VecDeque};

use baak_core::lifecycle::effective_status;
use baak_core::ontology;
use baak_core::{Edge, Graph, BaakError, Status, time};
use serde_json::{Value, json};

use crate::{Baak, Result};

/// Longest path searched.
pub const MAX_HOPS: u32 = 3;
/// Paths returned, shortest first.
pub const MAX_PATHS: usize = 5;
/// Candidate paths enumerated before the limit is declared.
const MAX_CANDIDATES: usize = 200;

impl Baak {
    /// Up to [`MAX_PATHS`] simple paths of at most `max_hops` (1 to [`MAX_HOPS`]) between `from` and `to`, with
    /// the verbs that may connect them directly (`connect`) and the declared gaps.
    pub async fn paths(&self, project: &str, from: &str, to: &str, max_hops: Option<u32>) -> Result<Value> {
        let (graph, revision) = self.graph(project).await?;
        let schema = self.schema(project).await?;
        let (from, to) = (from.trim(), to.trim());
        let hops = max_hops.unwrap_or(MAX_HOPS).clamp(1, MAX_HOPS);
        for (id, path) in [(from, "from"), (to, "to")] {
            if graph.node(id).is_none() {
                return Err(BaakError::not_found(format!("node not found: {id:?}")).at(path));
            }
        }
        if from == to {
            return Err(BaakError::invalid("'from' and 'to' must be different nodes").at("to"));
        }
        let now = time::now();
        let obsolete_node: HashSet<&str> = graph
            .nodes
            .iter()
            .filter(|n| effective_status(&n.cycle, now) == Status::Obsolete)
            .map(|n| n.id.as_str())
            .collect();
        let mut excluded = 0usize;
        let mut adjacency: HashMap<&str, Vec<&Edge>> = HashMap::new();
        for e in &graph.edges {
            let usable = e.from != e.to
                && effective_status(&e.cycle, now) != Status::Obsolete
                && !obsolete_node.contains(e.from.as_str())
                && !obsolete_node.contains(e.to.as_str());
            if !usable {
                excluded += 1;
                continue;
            }
            adjacency.entry(e.from.as_str()).or_default().push(e);
            adjacency.entry(e.to.as_str()).or_default().push(e);
        }
        let other = |e: &'_ Edge, at: &str| -> String { if e.from == at { e.to.clone() } else { e.from.clone() } };

        // distance to `to` bounds the walk: only steps that can still arrive in time are taken
        let mut dist: HashMap<String, u32> = HashMap::from([(to.to_string(), 0)]);
        let mut queue = VecDeque::from([to.to_string()]);
        while let Some(u) = queue.pop_front() {
            let d = dist[&u];
            if d >= hops {
                continue;
            }
            for e in adjacency.get(u.as_str()).into_iter().flatten() {
                let v = other(e, &u);
                if !dist.contains_key(&v) {
                    dist.insert(v.clone(), d + 1);
                    queue.push_back(v);
                }
            }
        }

        let mut found: Vec<Vec<&Edge>> = Vec::new();
        let mut truncated = false;
        if dist.contains_key(from) {
            let mut stack: Vec<(String, Vec<&Edge>, Vec<String>)> = vec![(from.to_string(), vec![], vec![from.to_string()])];
            while let Some((at, path, seen)) = stack.pop() {
                if found.len() >= MAX_CANDIDATES {
                    truncated = true;
                    break;
                }
                if at == to {
                    found.push(path);
                    continue;
                }
                let left = hops - path.len() as u32;
                let mut next: Vec<&Edge> = adjacency.get(at.as_str()).cloned().unwrap_or_default();
                next.sort_by(|a, b| b.id.cmp(&a.id));
                for e in next {
                    let v = other(e, &at);
                    if seen.contains(&v) || dist.get(&v).is_none_or(|d| *d + 1 > left) {
                        continue;
                    }
                    let mut p = path.clone();
                    p.push(e);
                    let mut s = seen.clone();
                    s.push(v.clone());
                    stack.push((v, p, s));
                }
            }
        }
        found.sort_by(|a, b| {
            a.len().cmp(&b.len()).then_with(|| {
                let ka: Vec<&str> = a.iter().map(|e| e.id.as_str()).collect();
                let kb: Vec<&str> = b.iter().map(|e| e.id.as_str()).collect();
                ka.cmp(&kb)
            })
        });
        let total = found.len();
        if total > MAX_PATHS {
            truncated = true;
        }
        let title = |id: &str| graph.node(id).map(|n| n.title.clone());
        let paths: Vec<Value> = found
            .iter()
            .take(MAX_PATHS)
            .map(|p| {
                let mut at = from.to_string();
                let steps: Vec<Value> = p
                    .iter()
                    .map(|e| {
                        let along = e.from == at;
                        let next = other(e, &at);
                        let spec = ontology::spec_for(&schema, &e.kind);
                        let reading = if along || spec.symmetric { Some(e.kind.clone()) } else { spec.inverse.clone() };
                        let step = json!({
                            "edge": e.id, "type": e.kind, "from": at, "to": next, "toTitle": title(&next),
                            "along": along, "reading": reading,
                        });
                        at = next;
                        step
                    })
                    .collect();
                json!({"hops": steps.len(), "steps": steps})
            })
            .collect();

        let mut gaps: Vec<Value> = Vec::new();
        if paths.is_empty() {
            gaps.push(json!({"code": "SEM_CAMINHO_NO_LIMITE", "message": baak_core::lf!(
                "nenhum caminho registrado até {} saltos (isso não quer dizer que não haja relação)",
                "no recorded path within {} hops (this does not mean they are unrelated)", hops)}));
        }
        if truncated {
            gaps.push(json!({"code": "LIMITE_DE_CAMINHOS", "message": baak_core::lf!(
                "limite atingido: mostrando os {} caminhos mais curtos",
                "limit reached: showing the {} shortest paths", MAX_PATHS)}));
        }
        if excluded > 0 {
            gaps.push(json!({"code": "OBSOLETOS_EXCLUIDOS", "message": baak_core::lf!(
                "{} relações obsoletas (ou com ponta obsoleta) ficaram de fora",
                "{} obsolete relations (or with an obsolete end) were left out", excluded)}));
        }
        Ok(json!({
            "from": {"id": from, "title": title(from), "type": graph.node(from).map(|n| n.kind.clone())},
            "to": {"id": to, "title": title(to), "type": graph.node(to).map(|n| n.kind.clone())},
            "maxHops": hops,
            "revision": revision,
            "paths": paths,
            "connect": connectable(&graph, &schema, from, to),
            "gaps": gaps,
        }))
    }
}

/// Verbs whose expected types accept `from` → `to`, and whether that edge already exists.
fn connectable(graph: &Graph, schema: &baak_core::Schema, from: &str, to: &str) -> Value {
    let (Some(a), Some(b)) = (graph.node(from), graph.node(to)) else {
        return json!([]);
    };
    let accepts = |list: &[String], kind: &str| list.is_empty() || list.iter().any(|t| t == kind);
    let verbs: Vec<Value> = ontology::catalog(schema)
        .into_iter()
        .filter(|s| accepts(&s.from, &a.kind) && accepts(&s.to, &b.kind))
        .map(|s| {
            let id = format!("{from}|{}|{to}", s.id);
            json!({"type": s.id, "inverse": s.inverse, "exists": graph.edges.iter().any(|e| e.id == id)})
        })
        .collect();
    json!(verbs)
}

#[cfg(test)]
mod tests {
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let src = json!([{"kind":"conversation","reference":"t"}]);
        let batch = json!([
            {"op":"create_node","ref":"$ui","type":"module","title":"Seletor web","summary":"s","sources":src},
            {"op":"create_node","ref":"$api","type":"endpoint","title":"Catálogo de projetos","summary":"c","sources":src},
            {"op":"create_node","ref":"$svc","type":"service","title":"Servidor","summary":"v","sources":src},
            {"op":"create_node","ref":"$far","type":"concept","title":"Longe","summary":"l","sources":src,"isolatedAllowed":"t"},
            {"op":"link","from":"$ui","type":"calls","to":"$api","description":"o seletor chama o catálogo"},
            {"op":"link","from":"$svc","type":"exposes","to":"$api","description":"o servidor expõe o catálogo"},
            {"op":"link","from":"$ui","type":"depends-on","to":"$svc","description":"o seletor depende do servidor"}
        ]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        let meta = WriteMeta { by: Some("tester".into()), ..Default::default() };
        baak.record("p", ops, &meta, false).await.ok().unwrap();
        baak
    }

    #[tokio::test]
    async fn explains_the_paths_with_verb_and_sense() {
        let baak = fixture().await;
        let r = baak.paths("p", "endpoint:catalogo-de-projetos", "module:seletor-web", None).await.unwrap();
        let paths = r["paths"].as_array().unwrap();
        assert_eq!(paths.len(), 2, "{r:#}");
        // the shortest first: the catalog is called by the selector (walked against `calls`, read by its inverse)
        let step = &paths[0]["steps"][0];
        assert_eq!(step["type"], "calls");
        assert_eq!(step["along"], false);
        assert_eq!(step["reading"], "called-by");
        assert_eq!(paths[1]["hops"], 2);
        assert!(r["gaps"].as_array().unwrap().is_empty());
        // the verbs that may connect an endpoint to a module, and which already exist
        let connect = r["connect"].as_array().unwrap();
        assert!(connect.iter().any(|v| v["type"] == "related-to"));
        assert!(!connect.iter().any(|v| v["type"] == "persists-to"), "persists-to only reaches tables");
    }

    #[tokio::test]
    async fn no_path_states_the_limit_never_unrelated() {
        let baak = fixture().await;
        let r = baak.paths("p", "concept:longe", "module:seletor-web", Some(9)).await.unwrap();
        assert_eq!(r["maxHops"], 3, "the limit is capped");
        assert!(r["paths"].as_array().unwrap().is_empty());
        assert_eq!(r["gaps"][0]["code"], "SEM_CAMINHO_NO_LIMITE");
        let one = baak.paths("p", "endpoint:catalogo-de-projetos", "service:servidor", Some(1)).await.unwrap();
        assert_eq!(one["paths"].as_array().unwrap().len(), 1, "{one:#}");
        let err = baak.paths("p", "concept:nada", "module:seletor-web", None).await.unwrap_err();
        assert_eq!(err.path.as_deref(), Some("from"));
    }
}

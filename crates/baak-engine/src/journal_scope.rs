//! Following one object in the journal (visualizador/diario#seguir-objeto): which journal ids belong to an object.
//! A node brings its own events and those of its direct relations; an edge, its own; a Change, its own; a
//! requirement (`capability#requirement`), the events of the Changes with a delta on it and of the nodes it cites
//! (in the spec and in those deltas). The same scope serves the viewer (`/journal?objeto=`, `diario.json?objeto=`)
//! and `baak_journal` with `object`, so the three show the same events.

use std::collections::BTreeSet;

use baak_core::{JournalEntry, BaakError, time::Timestamp};
use serde_json::{Value, json};

use crate::{Baak, Result, store_error};

/// What an object id is in the journal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObjectKind {
    Node,
    Edge,
    Change,
    Requirement,
}

impl ObjectKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ObjectKind::Node => "node",
            ObjectKind::Edge => "edge",
            ObjectKind::Change => "change",
            ObjectKind::Requirement => "requirement",
        }
    }
}

/// The journal ids that belong to an object.
#[derive(Debug, Clone)]
pub struct JournalScope {
    pub object: String,
    pub kind: ObjectKind,
    pub title: Option<String>,
    /// ids followed exactly (the object, the Changes of a requirement, the nodes it cites)
    pub ids: BTreeSet<String>,
    /// nodes whose direct relations are followed too
    pub nodes_with_edges: BTreeSet<String>,
}

impl JournalScope {
    pub fn matches(&self, id: &str) -> bool {
        if self.ids.contains(id) {
            return true;
        }
        let parts: Vec<&str> = id.split('|').collect();
        parts.len() == 3 && (self.nodes_with_edges.contains(parts[0]) || self.nodes_with_edges.contains(parts[2]))
    }

    pub fn describe(&self) -> Value {
        json!({"id": self.object, "kind": self.kind.as_str(), "title": self.title, "follows": self.ids})
    }
}

impl Baak {
    /// The scope of `object` in the journal of `project`; an id that is no node, edge, Change or requirement is
    /// `NOT_FOUND` with the path `object`.
    pub async fn journal_scope(&self, project: &str, object: &str) -> Result<JournalScope> {
        let object = object.trim().to_string();
        let (graph, _) = self.graph(project).await?;
        if let Some(node) = graph.node(&object) {
            return Ok(JournalScope {
                title: Some(node.title.clone()),
                kind: ObjectKind::Node,
                ids: BTreeSet::from([object.clone()]),
                nodes_with_edges: BTreeSet::from([object.clone()]),
                object,
            });
        }
        if graph.edge(&object).is_some() || object.split('|').count() == 3 {
            return Ok(JournalScope {
                title: None,
                kind: ObjectKind::Edge,
                ids: BTreeSet::from([object.clone()]),
                nodes_with_edges: BTreeSet::new(),
                object,
            });
        }
        let target = object.clone();
        self.changes_read(project, move |tx| {
            if tx.exists(&target) {
                let c = tx.read_change(&target)?;
                return Ok(JournalScope {
                    title: c["contrato"]["titulo"].as_str().map(str::to_string),
                    kind: ObjectKind::Change,
                    ids: BTreeSet::from([target.clone()]),
                    nodes_with_edges: BTreeSet::new(),
                    object: target,
                });
            }
            let Some((cap, req)) = target.rsplit_once('#') else {
                return Err(not_found(&target));
            };
            let mut ids = BTreeSet::from([target.clone()]);
            let mut title = None;
            let spec = tx.read_spec(cap)?;
            let in_spec = spec.as_ref().and_then(|s| {
                s["requisitos"].as_array().and_then(|l| l.iter().find(|r| r["id"].as_str() == Some(req))).cloned()
            });
            if let Some(r) = &in_spec {
                title = r["nome"].as_str().map(str::to_string);
                ids.extend(strings(&r["nos"]));
            }
            let mut touched = false;
            for c in tx.all_changes()? {
                for d in c["contrato"]["deltas"].as_array().into_iter().flatten() {
                    if d["capacidade"].as_str() == Some(cap) && d["requisito"].as_str() == Some(req) {
                        touched = true;
                        if let Some(id) = c["contrato"]["id"].as_str() {
                            ids.insert(id.to_string());
                        }
                        ids.extend(strings(&d["conteudo"]["nos"]));
                        if title.is_none() {
                            title = d["nome"].as_str().map(str::to_string);
                        }
                    }
                }
            }
            if in_spec.is_none() && !touched {
                return Err(not_found(&target));
            }
            let ids = ids.into_iter().map(|id| tx.id_map.get(&id).cloned().unwrap_or(id)).collect();
            Ok(JournalScope { title, kind: ObjectKind::Requirement, ids, nodes_with_edges: BTreeSet::new(), object: target })
        })
        .await
    }

    /// The events of an object between `since` and `until` (newest first, at most `limit`), with the scope followed.
    pub async fn object_journal(
        &self,
        project: &str,
        object: &str,
        since: Option<Timestamp>,
        until: Option<Timestamp>,
        limit: usize,
    ) -> Result<(JournalScope, Vec<JournalEntry>)> {
        let scope = self.journal_scope(project, object).await?;
        let mut entries = self.store.journal_range(project, since, until).await.map_err(store_error)?;
        entries.retain(|e| scope.matches(&e.id));
        entries.reverse();
        entries.truncate(limit);
        Ok((scope, entries))
    }
}

impl Baak {
    /// `baak_journal` with `object`: for a node, its timeline (relations added, changed and removed) plus the events
    /// followed; for an edge, a Change or a requirement, the events followed. Same scope as the viewer's Diário.
    pub async fn object_journal_view(
        &self,
        project: &str,
        object: &str,
        since: Option<Timestamp>,
        until: Option<Timestamp>,
        limit: usize,
    ) -> Result<Value> {
        let (scope, entries) = self.object_journal(project, object, since, until, limit).await?;
        let mut out = if scope.kind == ObjectKind::Node {
            self.timeline(project, &scope.object, since, until).await?
        } else {
            json!({"id": scope.object, "title": scope.title, "since": since.map(baak_core::time::format),
                "until": until.map(baak_core::time::format)})
        };
        out["kind"] = json!(scope.kind.as_str());
        out["followed"] = scope.describe();
        out["journal"] = json!(entries);
        Ok(out)
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

fn not_found(object: &str) -> BaakError {
    BaakError::not_found(format!("no node, relation, Change or requirement {object:?} in this project"))
        .at("object")
        .hint("use a node id, an edge id (from|type|to), a Change id or capability#requirement")
}

#[cfg(test)]
mod tests {
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    #[tokio::test]
    async fn a_requirement_follows_its_changes_and_cited_nodes() {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let meta = WriteMeta { by: Some("tester".into()), ..Default::default() };
        let src = json!([{"kind":"conversation","reference":"t"}]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(json!([
            {"op":"create_node","ref":"$api","type":"endpoint","title":"Catálogo","summary":"s","sources":src},
            {"op":"create_node","ref":"$ui","type":"module","title":"Seletor","summary":"s","sources":src},
            {"op":"create_node","ref":"$far","type":"concept","title":"Longe","summary":"s","sources":src,"isolatedAllowed":"t"},
            {"op":"link","from":"$ui","type":"calls","to":"$api","description":"chama"}
        ]))
        .unwrap();
        baak.record("p", ops, &meta, false).await.ok().unwrap();
        let contract = json!({"esquema": 1, "id": "contadores", "titulo": "Contadores", "objetivo": "o", "escopo": ["x"], "naoObjetivos": ["y"],
            "design": "d", "decisoes": [], "dependencias": [],
            "deltas": [{"id": "d1", "capacidade": "catalogo/resposta", "operacao": "adicionar", "requisito": "contadores", "nome": "Contadores",
                "conteudo": {"enunciado": "O catálogo DEVE devolver os contadores.", "cenarios": [{"id": "c", "nome": "c", "obrigatorio": true,
                "passos": ["WHEN peço", "THEN vêm"]}], "nos": ["endpoint:catalogo"], "fontes": [], "depende": []}}],
            "tarefas": [{"id": "t1", "titulo": "t", "obrigatoria": true, "depende": [], "cenarios": ["catalogo/resposta#contadores#c"], "escopo": ["x"], "criterios": ["y"]}]});
        let input = crate::changes::ChangeInput {
            contract,
            canvas: None,
            classifications: json!({"t1": {"nivel": "simples", "justificativa": "teste"}}),
            note: None,
        };
        baak.changes_write("p", &meta, false, |tx| tx.create(&input, false)).await.unwrap();

        let (scope, events) = baak.object_journal("p", "catalogo/resposta#contadores", None, None, 100).await.unwrap();
        assert_eq!(scope.kind.as_str(), "requirement");
        let ids: Vec<&str> = events.iter().map(|e| e.id.as_str()).collect();
        assert!(ids.contains(&"contadores") && ids.contains(&"endpoint:catalogo"), "{ids:?}");
        assert!(!ids.contains(&"concept:longe") && !ids.contains(&"module:seletor"), "{ids:?}");

        // a node follows its own events and its direct relations
        let (_, events) = baak.object_journal("p", "module:seletor", None, None, 100).await.unwrap();
        let ids: Vec<&str> = events.iter().map(|e| e.id.as_str()).collect();
        assert!(ids.contains(&"module:seletor|calls|endpoint:catalogo") && !ids.contains(&"endpoint:catalogo"), "{ids:?}");

        assert_eq!(baak.journal_scope("p", "nada#aqui").await.unwrap_err().path.as_deref(), Some("object"));
    }
}

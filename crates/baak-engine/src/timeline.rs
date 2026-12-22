//! What changed around an object between two instants (grafo-conhecimento/confianca#mudancas-no-periodo).
//!
//! The store keeps no snapshot of the graph per revision, so the comparison is rebuilt from the journal: the
//! relations of the object added, changed or removed in the period, and the object's own events. When the journal
//! does not reach back to the start of the period (an object imported or created before the journal existed), the
//! answer says which stretch has no record instead of presenting it as "no changes".

use std::collections::BTreeMap;

use baak_core::time::{self, Timestamp};
use baak_core::{JournalEntry, BaakError};
use serde_json::{Value, json};

use crate::{Baak, Result, store_error};

/// The endpoints and type of an edge id (`from|type|to`).
fn edge_parts(id: &str) -> Option<(&str, &str, &str)> {
    let mut parts = id.splitn(3, '|');
    Some((parts.next()?, parts.next()?, parts.next()?))
}

fn event(e: &JournalEntry) -> Value {
    json!({"at": time::format(e.at), "operation": e.operation, "by": e.by, "task": e.task})
}

impl Baak {
    /// Relations of `id` added, changed and removed in `[since, until)`, its own events, and the stretch the journal
    /// does not cover (`unrecorded`). `since` absent means "from the start"; `until` absent means "now".
    pub async fn timeline(
        &self,
        project: &str,
        id: &str,
        since: Option<Timestamp>,
        until: Option<Timestamp>,
    ) -> Result<Value> {
        let id = id.trim();
        if id.is_empty() {
            return Err(BaakError::invalid("id must not be empty").at("id"));
        }
        if let (Some(a), Some(b)) = (since, until)
            && a >= b
        {
            return Err(BaakError::invalid("'since' must be before 'until'").at("since"));
        }
        let (graph, revision) = self.graph(project).await?;
        // the whole history up to `until`: what came before `since` tells whether the journal covers the period
        let entries = self
            .store
            .journal_range(project, None, until)
            .await
            .map_err(store_error)?;
        let touches = |e: &JournalEntry| {
            e.id == id || (e.nature == "edge" && edge_parts(&e.id).is_some_and(|(f, _, t)| f == id || t == id))
        };
        let mine: Vec<&JournalEntry> = entries.iter().filter(|e| touches(e)).collect();
        let node = graph.node(id);
        if node.is_none() && mine.is_empty() {
            return Err(BaakError::not_found(format!("node not found: {id:?}")).at("id"));
        }

        // coverage: complete when the journal saw the object being created; otherwise it starts at its first entry
        let created_in_journal = mine.iter().any(|e| e.id == id && e.operation == "create");
        let known_since: Option<Timestamp> = if created_in_journal {
            None
        } else {
            Some(mine.first().map(|e| e.at).unwrap_or_else(time::now))
        };
        let unrecorded = match (known_since, since) {
            (Some(k), Some(s)) if s < k => Some(json!({"since": time::format(s), "until": time::format(k)})),
            (Some(k), None) => Some(json!({"since": null, "until": time::format(k)})),
            _ => None,
        };

        // per relation, the first and last operation inside the period
        let mut relations: BTreeMap<&str, Vec<&JournalEntry>> = BTreeMap::new();
        let mut own = Vec::new();
        for e in mine.iter().filter(|e| since.is_none_or(|s| e.at >= s)) {
            if e.id == id {
                own.push(event(e));
            } else {
                relations.entry(e.id.as_str()).or_default().push(e);
            }
        }
        let (mut added, mut changed, mut removed) = (Vec::new(), Vec::new(), Vec::new());
        for (edge, ops) in relations {
            let Some((from, kind, to)) = edge_parts(edge) else { continue };
            let first = ops.first().expect("grouped entries are not empty");
            let last = ops.last().expect("grouped entries are not empty");
            let created = first.operation == "link";
            let deleted = last.operation == "delete";
            let outgoing = from == id;
            let other = if outgoing { to } else { from };
            let item = json!({
                "edge": edge,
                "type": kind,
                "outgoing": outgoing,
                "other": other,
                "otherTitle": graph.node(other).map(|n| n.title.as_str()),
                "at": time::format(last.at),
                "by": last.by,
                "events": ops.iter().map(|e| event(e)).collect::<Vec<_>>(),
            });
            match (created, deleted) {
                (true, true) => {} // came and went inside the period: nothing to compare at the ends
                (true, false) => added.push(item),
                (false, true) => removed.push(item),
                (false, false) => changed.push(item),
            }
        }
        Ok(json!({
            "id": id,
            "title": node.map(|n| n.title.as_str()),
            "since": since.map(time::format),
            "until": until.map(time::format),
            "revision": revision,
            "added": added,
            "changed": changed,
            "removed": removed,
            "events": own,
            "coverageStart": known_since.map(time::format),
            "unrecorded": unrecorded,
        }))
    }
}

#[cfg(test)]
mod tests {
    use crate::{Baak, WriteMeta};
    use baak_core::ops::NewEdge;
    use serde_json::json;

    fn meta() -> WriteMeta {
        WriteMeta { by: Some("tester".into()), ..Default::default() }
    }

    fn edge(from: &str, kind: &str, to: &str, description: &str) -> NewEdge {
        NewEdge {
            from: from.into(),
            kind: kind.into(),
            to: to.into(),
            description: description.into(),
            ..Default::default()
        }
    }

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let batch = json!([
            {"op":"create_node","type":"service","title":"Busca","summary":"s","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"t"},
            {"op":"create_node","type":"module","title":"Visualizador","summary":"v","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"t"},
            {"op":"create_node","type":"module","title":"Motor","summary":"m","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"t"}
        ]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &meta(), false).await.ok().unwrap();
        baak
    }

    #[tokio::test]
    async fn compares_two_instants_from_the_journal() {
        let baak = fixture().await;
        baak.link("p", edge("module:visualizador", "calls", "service:busca", "pede seis tipos"), &meta()).await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        let between = baak_core::time::now();
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        baak.link("p", edge("module:motor", "depends-on", "service:busca", "preserva nós e Canvas"), &meta()).await.unwrap();
        baak.link("p", edge("module:visualizador", "calls", "service:busca", "pede seis tipos quando não há filtro"), &meta()).await.unwrap();

        // the whole history: both relations were added; the journal saw the node being created
        let all = baak.timeline("p", "service:busca", None, None).await.unwrap();
        assert_eq!(all["added"].as_array().unwrap().len(), 2);
        assert!(all["unrecorded"].is_null());
        // from `between`: one added, one changed
        let later = baak.timeline("p", "service:busca", Some(between), None).await.unwrap();
        let ids = |k: &str| -> Vec<String> {
            later[k].as_array().unwrap().iter().map(|e| e["edge"].as_str().unwrap().to_string()).collect()
        };
        assert_eq!(ids("added"), vec!["module:motor|depends-on|service:busca"]);
        assert_eq!(ids("changed"), vec!["module:visualizador|calls|service:busca"]);
        assert_eq!(later["changed"][0]["outgoing"], false);
        assert_eq!(later["changed"][0]["otherTitle"], "Visualizador");
        assert!(ids("removed").is_empty());

        // a relation removed after `between` is listed as removed, with who removed it
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        let cut = baak_core::time::now();
        baak.write("p", &meta(), false, |g, _| {
            g.edges.retain(|e| e.id != "module:visualizador|calls|service:busca");
            Ok(())
        })
        .await
        .unwrap();
        let after_cut = baak.timeline("p", "service:busca", Some(cut), None).await.unwrap();
        assert_eq!(after_cut["removed"][0]["edge"], "module:visualizador|calls|service:busca");
        assert_eq!(after_cut["removed"][0]["by"], "tester");
        assert!(after_cut["added"].as_array().unwrap().is_empty());
        // from `between`: it was changed and then removed, so the end of the period reads "removed"
        let later = baak.timeline("p", "service:busca", Some(between), None).await.unwrap();
        assert_eq!(later["removed"][0]["edge"], "module:visualizador|calls|service:busca");
    }

    #[tokio::test]
    async fn declares_the_stretch_without_record() {
        let baak = fixture().await;
        // an imported node: written straight to the store with no journal entry (as an import of legacy data)
        let (before, revision) = baak.graph("p").await.unwrap();
        let mut after = before.clone();
        let schema = baak.schema("p").await.unwrap();
        let root = std::path::PathBuf::from(".");
        let ctx = baak_core::ops::Ctx {
            schema: &schema,
            root: &root,
            now: baak_core::time::now(),
            actor: baak_core::Actor::new("import", None),
            secret_confirmed: false,
        };
        let input: baak_core::ops::NewNode = serde_json::from_value(json!({"type":"research","title":"Diagnóstico antigo","summary":"busca só nós e Canvas","sources":[{"kind":"conversation","reference":"t"}]})).unwrap();
        baak_core::ops::add_node(&mut after, input, &ctx).unwrap();
        let cs = baak_core::ChangeSet::between(&before, &after);
        baak.store.commit("p", revision, &cs, &[]).await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        baak.link("p", edge("service:busca", "documented-in", "research:diagnostico-antigo", "diagnóstico da busca"), &meta()).await.unwrap();

        let long_ago = baak_core::time::parse("2020-01-01T00:00:00Z").unwrap();
        let t = baak.timeline("p", "research:diagnostico-antigo", Some(long_ago), None).await.unwrap();
        // the journal only knows the object from the link on: the stretch before it has no record
        assert_eq!(t["unrecorded"]["since"], "2020-01-01T00:00:00Z");
        assert_eq!(t["unrecorded"]["until"], t["coverageStart"]);
        assert_eq!(t["added"].as_array().unwrap().len(), 1);
        // a node created inside the journal is fully covered
        let covered = baak.timeline("p", "service:busca", Some(long_ago), None).await.unwrap();
        assert!(covered["unrecorded"].is_null());
        let err = baak.timeline("p", "concept:nada", None, None).await.unwrap_err();
        assert_eq!(err.code, "NOT_FOUND");
        let err = baak.timeline("p", "service:busca", Some(long_ago), Some(long_ago)).await.unwrap_err();
        assert_eq!(err.path.as_deref(), Some("since"));
    }
}

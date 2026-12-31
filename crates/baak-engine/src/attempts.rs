//! What was tried and did not work, brought to whoever is about to touch the same place.
use std::collections::HashSet;

use baak_core::lifecycle::effective_status;
use baak_core::schema::FAILED_ATTEMPT;
use baak_core::{Graph, Node, Status, time::Timestamp};
use serde_json::{Value, json};

/// Attempts shown in one answer.
pub(crate) const MAX_SHOWN: usize = 5;

/// Failed attempts among `near` or one relation away from it, the ones in `near` first. An attempt awaiting review
/// still counts: it says what to check, and its status tells that it may work by now.
pub(crate) fn touching<'a>(graph: &'a Graph, near: &HashSet<&str>, now: Timestamp) -> Vec<&'a Node> {
    let mut linked = HashSet::new();
    for edge in &graph.edges {
        if edge.cycle.status == Status::Obsolete {
            continue;
        }
        if near.contains(edge.from.as_str()) {
            linked.insert(edge.to.as_str());
        }
        if near.contains(edge.to.as_str()) {
            linked.insert(edge.from.as_str());
        }
    }
    let mut found: Vec<&Node> = graph
        .nodes
        .iter()
        .filter(|n| {
            n.kind == FAILED_ATTEMPT
                && (near.contains(n.id.as_str()) || linked.contains(n.id.as_str()))
                && effective_status(&n.cycle, now) != Status::Obsolete
        })
        .collect();
    found.sort_by_key(|n| (!near.contains(n.id.as_str()), n.id.as_str()));
    found
}

pub(crate) fn summary(node: &Node, now: Timestamp) -> Value {
    json!({
        "id": node.id, "title": node.title, "summary": node.summary,
        "status": effective_status(&node.cycle, now),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Baak, WriteMeta, briefing::ContextOptions};
    use baak_core::ops::{NewEdge, NewNode};
    use baak_core::sources::parse_short;
    use std::path::PathBuf;

    async fn shop(name: &str) -> (Baak, PathBuf) {
        let root = std::env::temp_dir().join(format!("baak-attempts-{name}-{}", std::process::id()));
        std::fs::create_dir_all(root.join("shop")).unwrap();
        std::fs::write(root.join("shop/stock.rs"), "fn reserve() {}\n").unwrap();
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        let baak = Baak::new(store);
        baak.create_project("p", Some(&root.display().to_string()), None).await.unwrap();
        // a project created before the type existed
        let mut schema = baak.schema("p").await.unwrap();
        schema.node_types.retain(|t| t != FAILED_ATTEMPT);
        baak.store.put_schema("p", &schema).await.unwrap();
        let meta = WriteMeta { by: Some("fixture".into()), ..Default::default() };
        for (kind, title, summary, source) in [
            ("module", "Stock reservation", "Reserves items before the payment.", "code:shop:stock.rs"),
            ("module", "Newsletter", "Sends the weekly newsletter.", "conversation:fixture"),
            (FAILED_ATTEMPT, "Lock table for concurrency", "Locking the whole table stopped the checkout; try again only with row locks.", "conversation:fixture"),
            (FAILED_ATTEMPT, "Emails through cron", "Cron lost messages during deploys.", "conversation:fixture"),
        ] {
            baak.add_node("p", NewNode {
                kind: kind.into(), title: title.into(), summary: summary.into(),
                sources: vec![parse_short(source).unwrap()], ..Default::default()
            }, &meta).await.unwrap();
        }
        for (from, to) in [
            ("module:stock-reservation", "failed-attempt:lock-table-for-concurrency"),
            ("module:newsletter", "failed-attempt:emails-through-cron"),
        ] {
            let link = baak.link("p", NewEdge {
                from: from.into(), kind: "documented-in".into(), to: to.into(),
                description: "The attempt explains what not to repeat here.".into(), ..Default::default()
            }, &meta).await.unwrap();
            let warnings = serde_json::to_string(&link).unwrap();
            assert!(!warnings.contains("ONTOLOGY") && !warnings.contains("expects"), "{warnings}");
        }
        (baak, root)
    }

    #[tokio::test]
    async fn the_cited_file_brings_the_attempt_linked_to_it() {
        let (baak, root) = shop("file").await;
        let out = baak
            .briefing_for("p", "", &["shop/stock.rs".into()], None, 2000, &ContextOptions::default())
            .await
            .unwrap();
        assert_eq!(out["failedAttempts"].as_array().unwrap().len(), 1, "{out}");
        assert_eq!(out["failedAttempts"][0]["id"], "failed-attempt:lock-table-for-concurrency");
        assert_eq!(out["failedAttempts"][0]["status"], "active");
        assert_eq!(out["relations"].as_array().unwrap().len(), 1);

        let about = baak.about_file_report("p", None, "shop/stock.rs", None).await.unwrap();
        assert_eq!(about["failedAttempts"][0]["id"], "failed-attempt:lock-table-for-concurrency");
        let path = baak.about_path("p", &root.join("shop/stock.rs"), None).await.unwrap();
        assert_eq!(path[0]["failedAttempt"], true, "{path:?}");
        assert_eq!(path.len(), 2);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn a_matching_attempt_is_a_warning_and_not_a_fact() {
        let (baak, root) = shop("query").await;
        let ask = |query: &'static str| {
            let baak = baak.clone();
            async move { baak.briefing_for("p", query, &[], None, 2000, &ContextOptions::default()).await.unwrap() }
        };
        let out = ask("lock table concurrency").await;
        assert_eq!(out["failedAttempts"][0]["id"], "failed-attempt:lock-table-for-concurrency");
        assert!(out["nodes"].as_array().unwrap().iter().all(|n| n["type"] != FAILED_ATTEMPT), "{out}");
        // nothing failed there: the answer keeps its usual shape
        assert!(ask("unrelated").await.get("failedAttempts").is_none());

        // the smallest budget still respects its limit
        let tight = baak
            .briefing_for("p", "lock table concurrency", &[], None, 500, &ContextOptions::default())
            .await
            .unwrap();
        assert!(tight.to_string().len() <= 2000, "{}", tight.to_string().len());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn an_attempt_awaiting_review_keeps_warning_until_it_is_retired() {
        let (baak, root) = shop("review").await;
        let id = "failed-attempt:lock-table-for-concurrency";
        let set = |status: Status| {
            let baak = baak.clone();
            async move {
                baak.write("p", &WriteMeta { by: Some("fixture".into()), ..Default::default() }, false, move |graph, _| {
                    graph.nodes.iter_mut().find(|n| n.id == id).unwrap().cycle.status = status;
                    Ok(())
                }).await.unwrap();
                baak.briefing_for("p", "", &["shop/stock.rs".into()], None, 2000, &ContextOptions::default()).await.unwrap()
            }
        };
        assert_eq!(set(Status::Suspect).await["failedAttempts"][0]["status"], "suspect");
        assert!(set(Status::Obsolete).await.get("failedAttempts").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}

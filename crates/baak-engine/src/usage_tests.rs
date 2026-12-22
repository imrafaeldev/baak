//! The trail agents leave on the graph: what a session read and wrote, what nobody read and the searches without answer.

use crate::usage::UsageEvent;
use crate::{Baak, WriteMeta};
use serde_json::json;

fn meta(session: &str) -> WriteMeta {
    WriteMeta { by: Some("tester".into()), session: Some(session.into()), task: Some("t-1".into()), ..Default::default() }
}

async fn fixture() -> Baak {
    let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
    for p in ["p", "other"] {
        store.create_project(p, None, &Default::default()).await.unwrap();
    }
    let baak = Baak::new(store);
    let src = json!([{"kind":"conversation","reference":"t"}]);
    let batch = json!([
        {"op":"create_node","ref":"$a","type":"service","title":"Busca","summary":"s","sources":src},
        {"op":"create_node","ref":"$b","type":"module","title":"Motor","summary":"m","sources":src},
        {"op":"link","from":"$a","type":"depends-on","to":"$b","description":"a busca usa o motor"}
    ]);
    let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
    baak.record("p", ops, &meta("writer"), false).await.ok().unwrap();
    baak
}

#[tokio::test]
async fn the_trail_counts_items_and_lists_sessions_that_read_or_wrote() {
    let baak = fixture().await;
    let ids = vec!["service:busca".to_string(), "module:motor".to_string()];
    baak.record_usage("p", UsageEvent::Returned, &ids, Some("reader")).await;
    baak.record_usage("p", UsageEvent::Read, &ids[..1], Some("reader")).await;
    baak.record_used("p", &ids, Some("reader")).await;

    let trail = baak.usage_trail("p", 30).await.ok().unwrap();
    assert_eq!(trail["items"]["service:busca"], json!({"read": 1, "returned": 1, "used": 1}));
    // only what the session read counts as used
    assert_eq!(trail["items"]["module:motor"], json!({"returned": 1}));
    let sessions = trail["sessions"].as_array().unwrap();
    let find = |id: &str| sessions.iter().find(|s| s["session"] == id).unwrap_or_else(|| panic!("{sessions:#?}"));
    assert_eq!((&find("reader")["read"], &find("reader")["wrote"]), (&json!(1), &json!(0)));
    assert_eq!((&find("writer")["read"], &find("writer")["wrote"]), (&json!(0), &json!(3)));
    assert_eq!((&find("writer")["by"], &find("writer")["task"]), (&json!("tester"), &json!("t-1")));
    // another project does not see it
    let other = baak.usage_trail("other", 30).await.ok().unwrap();
    assert_eq!((&other["items"], &other["sessions"]), (&json!({}), &json!([])));
}

#[tokio::test]
async fn a_session_shows_what_it_read_and_wrote_and_an_unknown_one_is_not_found() {
    let baak = fixture().await;
    baak.record_usage("p", UsageEvent::Read, &["module:motor".to_string()], Some("writer")).await;
    let s = baak.usage_session("p", " writer ").await.ok().unwrap();
    assert_eq!(s["read"], json!(["module:motor"]));
    let mut wrote: Vec<&str> = s["wrote"].as_array().unwrap().iter().map(|w| w["id"].as_str().unwrap()).collect();
    wrote.sort_unstable();
    assert_eq!(wrote, ["module:motor", "service:busca", "service:busca|depends-on|module:motor"]);
    assert!(baak.usage_session("p", "nobody").await.is_err());
    assert!(baak.usage_session("other", "writer").await.is_err());
    assert!(baak.usage_session("p", " ").await.is_err());
}

#[tokio::test]
async fn the_window_is_clamped_to_what_the_telemetry_keeps() {
    let baak = fixture().await;
    assert_eq!(baak.usage_trail("p", 0).await.ok().unwrap()["days"], json!(1));
    assert_eq!(baak.usage_trail("p", 9_999).await.ok().unwrap()["days"], json!(180));
    assert!(baak.usage_trail("missing", 30).await.is_err());
}

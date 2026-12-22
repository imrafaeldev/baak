//! grafo-conhecimento/confianca#validade: delimitar sem apagar, recusar o inválido pelo caminho do campo, e o impacto
//! atual deixando de fora o que só valeu até uma data passada.

use crate::{Baak, WriteMeta};
use baak_core::model::HistoryKind;
use baak_core::ops::{NewEdge, NodePatch};
use baak_core::validity::ValidityInput;
use serde_json::json;

fn meta(note: Option<&str>) -> WriteMeta {
    WriteMeta { by: Some("tester".into()), note: note.map(str::to_string), ..Default::default() }
}

fn until(v: &str) -> Option<ValidityInput> {
    Some(ValidityInput { until: Some(v.into()), ..Default::default() })
}

async fn fixture() -> Baak {
    let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
    store.create_project("p", None, &Default::default()).await.unwrap();
    let baak = Baak::new(store);
    let src = json!([{"kind":"conversation","reference":"t"}]);
    let batch = json!([
        {"op":"create_node","ref":"$busca","type":"service","title":"Busca","summary":"s","sources":src},
        {"op":"create_node","ref":"$vis","type":"module","title":"Visualizador","summary":"v","sources":src},
        {"op":"create_node","ref":"$motor","type":"module","title":"Motor","summary":"m","sources":src},
        {"op":"link","from":"$vis","type":"depends-on","to":"$busca","description":"o visualizador busca"},
        {"op":"link","from":"$busca","type":"depends-on","to":"$motor","description":"a busca usa o motor"}
    ]);
    let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
    baak.record("p", ops, &meta(None), false).await.ok().unwrap();
    baak
}

fn impact_of(graph: &baak_core::Graph, nodes: &[&str]) -> serde_json::Value {
    let contract = json!({"deltas": [{"capacidade": "c", "requisito": "r", "operacao": "adicionar", "conteudo": {"nos": nodes}}]});
    baak_core::norms::impact::analyze(&contract, 1, "h", &Default::default(), graph, &json!({}), Some(3), None, baak_core::time::now())
}

fn ids(impact: &serde_json::Value) -> Vec<String> {
    impact["entidades"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_string()).collect()
}

#[tokio::test]
async fn bounding_keeps_the_node_readable_and_leaves_the_current_impact() {
    let baak = fixture().await;
    // mudar o motor alcança a busca (que depende dele) e, por ela, o visualizador
    let (before, _) = baak.graph("p").await.unwrap();
    let found = ids(&impact_of(&before, &["module:motor"]));
    assert!(found.contains(&"service:busca".to_string()) && found.contains(&"module:visualizador".to_string()), "{found:?}");

    let patch = NodePatch { validity: until("2026-01-01"), ..Default::default() };
    baak.update_node("p", "service:busca", patch, &meta(Some("replaced by the cross-cutting search"))).await.unwrap();

    // continua consultável, com o período gravado e o histórico dizendo "delimitado" (não é revisão)
    let node = baak.node("p", "service:busca").await.unwrap();
    assert_eq!(node.extra["validade"]["ate"], json!("2026-01-01T00:00:00Z"));
    assert_eq!(node.cycle.history.last().unwrap().result, HistoryKind::Bounded);
    let details = baak.item_details("p", "service:busca").await.unwrap();
    assert_eq!(details["validityReading"], json!("ended"));
    // sem validade: período desconhecido, nunca "sempre valeu"
    assert_eq!(baak.item_details("p", "module:motor").await.unwrap()["validityReading"], json!("unknown"));

    // o impacto atual não passa pela busca e diz por quê
    let (after, _) = baak.graph("p").await.unwrap();
    let impact = impact_of(&after, &["module:motor"]);
    let found = ids(&impact);
    assert!(!found.contains(&"service:busca".to_string()), "{found:?}");
    assert!(!found.contains(&"module:visualizador".to_string()), "{found:?}");
    let gaps = impact["lacunas"].to_string();
    assert!(gaps.contains("service:busca"), "{gaps}");

    // limpar a validade devolve a busca ao impacto
    let clear = NodePatch { remove_validity: true, ..Default::default() };
    baak.update_node("p", "service:busca", clear, &meta(Some("voltou a valer"))).await.unwrap();
    let (cleared, _) = baak.graph("p").await.unwrap();
    assert!(ids(&impact_of(&cleared, &["module:motor"])).contains(&"service:busca".to_string()));
}

#[tokio::test]
async fn an_ended_relation_leaves_the_impact_but_its_ends_stay() {
    let baak = fixture().await;
    let edge = NewEdge {
        from: "service:busca".into(),
        kind: "depends-on".into(),
        to: "module:motor".into(),
        description: "a busca usava o motor".into(),
        note: Some("a busca deixou de usar o motor".into()),
        validity: until("2026-02-01"),
        ..Default::default()
    };
    baak.link("p", edge, &meta(None)).await.unwrap();
    let (g, _) = baak.graph("p").await.unwrap();
    // a relação encerrada não leva mais o impacto do motor à busca; as pontas continuam no grafo
    let found = ids(&impact_of(&g, &["module:motor"]));
    assert!(!found.contains(&"service:busca".to_string()), "{found:?}");
    assert!(g.node("service:busca").is_some() && g.node("module:motor").is_some());
    let from_search = ids(&impact_of(&g, &["service:busca"]));
    assert!(from_search.contains(&"module:visualizador".to_string()), "{from_search:?}");
    let details = baak.item_details("p", "service:busca|depends-on|module:motor").await.unwrap();
    assert_eq!(details["validityReading"], json!("ended"));
    assert_eq!(details["recordedAs"], json!("declared"));
}

#[tokio::test]
async fn invalid_validity_is_refused_with_the_field_path() {
    let baak = fixture().await;
    let note = Some("motivo");
    let bad = |v: ValidityInput| NodePatch { validity: Some(v), ..Default::default() };

    let reversed = ValidityInput { since: Some("2026-05-01".into()), until: Some("2026-01-01".into()), ..Default::default() };
    let e = baak.update_node("p", "module:motor", bad(reversed), &meta(note)).await.unwrap_err();
    assert_eq!(e.path.as_deref(), Some("validity.since"), "{e:?}");

    let e = baak.update_node("p", "module:motor", bad(ValidityInput { until: Some("ontem".into()), ..Default::default() }), &meta(note)).await.unwrap_err();
    assert_eq!(e.path.as_deref(), Some("validity.until"), "{e:?}");

    let e = baak.update_node("p", "module:motor", bad(ValidityInput::default()), &meta(note)).await.unwrap_err();
    assert_eq!(e.path.as_deref(), Some("validity"), "{e:?}");

    let e = baak.update_node("p", "module:motor", NodePatch { validity: until("2026-01-01"), ..Default::default() }, &meta(None)).await.unwrap_err();
    assert_eq!((e.code.as_str(), e.path.as_deref()), ("VALIDADE_SEM_NOTA", Some("note")), "{e:?}");

    let edge = NewEdge {
        from: "module:visualizador".into(),
        kind: "depends-on".into(),
        to: "service:busca".into(),
        description: "o visualizador busca".into(),
        validity: until("2026-01-01"),
        ..Default::default()
    };
    let e = baak.link("p", edge, &meta(None)).await.unwrap_err();
    assert_eq!(e.path.as_deref(), Some("note"), "{e:?}");

    // nada foi gravado
    assert!(baak.node("p", "module:motor").await.unwrap().extra.get("validade").is_none());
}

/// grafo-conhecimento/confianca#natureza-da-relacao#extraida: an edge kept by the structural extraction reads
/// "extracted", not a human author; the same derived field in every read (no new stored field).
#[tokio::test]
async fn an_extracted_relation_reads_extracted() {
    let baak = fixture().await;
    let (before, revision) = baak.graph("p").await.unwrap();
    let mut after = before.clone();
    let edge = after.edges.iter_mut().find(|e| e.id == "service:busca|depends-on|module:motor").unwrap();
    edge.extracted = true;
    let cs = baak_core::ChangeSet::between(&before, &after);
    baak.store.commit("p", revision, &cs, &[]).await.unwrap();

    let details = baak.item_details("p", "service:busca|depends-on|module:motor").await.unwrap();
    assert_eq!(details["recordedAs"], json!("extracted"));
    assert_eq!(baak.item_details("p", "module:visualizador|depends-on|service:busca").await.unwrap()["recordedAs"], json!("declared"));
    let hood = baak
        .read_neighbors("p", "service:busca", &crate::NeighborOptions { depth: 1, ..Default::default() }, &Default::default())
        .await
        .unwrap();
    let readings: Vec<(String, String)> = hood["edges"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["id"].as_str().unwrap().to_string(), e["recordedAs"].as_str().unwrap().to_string()))
        .collect();
    assert!(readings.contains(&("service:busca|depends-on|module:motor".into(), "extracted".into())), "{readings:?}");
    assert!(readings.contains(&("module:visualizador|depends-on|service:busca".into(), "declared".into())), "{readings:?}");
    // derived on read: nothing named recordedAs is stored
    let stored = serde_json::to_value(&baak.graph("p").await.unwrap().0.edges).unwrap();
    assert!(!stored.to_string().contains("recordedAs"));
}

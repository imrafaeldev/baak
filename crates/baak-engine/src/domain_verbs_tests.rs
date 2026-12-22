//! grafo-conhecimento/ontologia#vocabulario-de-dominio: a verb a domain adds is written like any relation, keeps on
//! the edge the common verb it is equivalent to, and impact and propagation read it as that verb.

use crate::{Baak, WriteMeta};
use baak_core::ops::{NewEdge, NodePatch};
use baak_core::Status;
use serde_json::json;

fn meta() -> WriteMeta {
    WriteMeta { by: Some("tester".into()), ..Default::default() }
}

async fn fixture() -> Baak {
    let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
    store.create_project("p", None, &Default::default()).await.unwrap();
    let mut schema = baak_core::Schema::default();
    schema.domains.push(
        serde_json::from_value(json!({"id": "pagamentos", "name": "Pagamentos", "verbos": [{"id": "liquida", "equivale": "calls"}]}))
            .unwrap(),
    );
    store.put_schema("p", &schema).await.unwrap();
    let baak = Baak::new(store);
    let src = json!([{"kind":"conversation","reference":"t"}]);
    let batch = json!([
        {"op":"create_node","ref":"$fat","type":"module","title":"Faturamento","summary":"fecha a fatura","sources":src,"isolatedAllowed":"t"},
        {"op":"create_node","ref":"$gw","type":"service","title":"Gateway de pagamento","summary":"settles charges","sources":src,"isolatedAllowed":"t"}
    ]);
    let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
    let out = baak.record("p", ops, &meta(), false).await;
    assert!(out.is_ok(), "{:?}", out.err());
    baak
}

fn edge(kind: &str) -> NewEdge {
    serde_json::from_value(json!({"from": "module:faturamento", "type": kind, "to": "service:gateway-de-pagamento", "description": "o faturamento liquida no gateway"}))
        .unwrap()
}

#[tokio::test]
async fn a_domain_verb_is_written_and_read_as_its_common_verb() {
    let baak = fixture().await;
    // an undeclared verb is still refused, and the hint lists the domain verbs too
    let err = baak.link("p", edge("estorna"), &meta()).await.unwrap_err();
    assert!(err.hint.as_deref().unwrap_or_default().contains("liquida"), "{err:?}");

    baak.link("p", edge("liquida"), &meta()).await.unwrap();
    let (graph, _) = baak.graph("p").await.unwrap();
    let e = graph.edges.iter().find(|e| e.kind == "liquida").expect("edge written with the domain verb");
    assert_eq!(e.extra[baak_core::ontology::EQUIVALENT_KEY], json!("calls"));

    // impact: changing the gateway reaches the billing as a `calls` dependent (transitive, not inferred)
    let contract = json!({"deltas": [{"capacidade": "c", "requisito": "r", "operacao": "adicionar", "conteudo": {"nos": ["service:gateway-de-pagamento"]}}]});
    let impact = baak_core::norms::impact::analyze(&contract, 1, "h", &Default::default(), &graph, &json!({}), Some(3), None, baak_core::time::now());
    let billing = impact["entidades"].as_array().unwrap().iter().find(|x| x["id"] == "module:faturamento").expect("billing reached");
    assert_eq!(billing["grau"], json!("transitivo"), "{impact:#}");

    // propagation: a substantive change of the gateway makes the billing suspect, as `calls` does
    let patch = NodePatch { summary: Some("settles and refunds charges".into()), ..Default::default() };
    baak.update_node("p", "service:gateway-de-pagamento", patch, &meta()).await.unwrap();
    let billing = baak.node("p", "module:faturamento").await.unwrap();
    assert_eq!(billing.cycle.status, Status::Suspect);
}

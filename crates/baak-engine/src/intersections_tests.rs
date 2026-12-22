//! changes#intersecao-no-roadmap: two open Changes with a delta on the same requirement meet in the Roadmap.

use crate::changes::ChangeInput;
use crate::{Baak, WriteMeta};
use serde_json::json;

fn input(id: &str, req: &str) -> ChangeInput {
    ChangeInput {
        contract: json!({"esquema":1,"id":id,"titulo":format!("Change {id}"),"objetivo":"a","escopo":["x"],"naoObjetivos":["y"],
        "design":"d","decisoes":[],"dependencias":[],"deltas":[{"id":"d1","capacidade":"catalogo/resposta","operacao":"adicionar","requisito":req,
        "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
        "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
        "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("catalogo/resposta#{req}#c1")],"escopo":["x"],"criterios":["y"]}]}),
        canvas: None,
        classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
        note: None,
    }
}

#[tokio::test]
async fn open_changes_on_the_same_requirement_meet_in_the_roadmap() {
    let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
    store.create_project("p", None, &Default::default()).await.unwrap();
    let baak = Baak::new(store);
    let meta = WriteMeta { by: Some("tester".into()), ..Default::default() };
    for (id, req) in [("leve", "contadores"), ("pesada", "contadores"), ("outra", "nomes")] {
        let i = input(id, req);
        baak.changes_write("p", &meta, false, |tx| tx.create(&i, false)).await.unwrap();
    }
    let roadmap = baak.roadmap("p", false).await.unwrap();
    let list = roadmap["intersections"].as_array().unwrap();
    assert_eq!(list.len(), 1, "{roadmap:#}");
    assert_eq!(list[0]["requirement"], json!("catalogo/resposta#contadores"));
    let ids: Vec<&str> = list[0]["changes"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["leve", "pesada"]);
    let card = roadmap["phases"][0]["changes"].as_array().unwrap().iter().find(|c| c["id"] == "outra").unwrap().clone();
    assert_eq!(card["intersects"], json!([]));
}

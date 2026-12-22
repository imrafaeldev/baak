//! "What if" on a selection (grafo-conhecimento/consultas#simulacao-descartavel): removing or changing one object is
//! simulated on in-memory copies of the graph and the norms, with the same impact rule the Changes use (direct,
//! transitive, inferred, unknown). Nothing is written: discarding is doing nothing, and converting returns a draft
//! contract checked by `baak_change_create` with `simulate` — it is only recorded by an explicit create.

use baak_core::norms::impact;
use baak_core::norms::model::{arr, s, strs};
use baak_core::{BaakError, lf, text};
use serde_json::{Value, json};

use crate::changes::ChangeInput;
use crate::{Baak, Result, WriteMeta};

/// What the simulation does to the object.
pub const OPERATIONS: &[&str] = &["remover", "alterar"];

fn check(operation: &str) -> Result<()> {
    if OPERATIONS.contains(&operation) {
        return Ok(());
    }
    Err(BaakError::invalid(format!("unknown operation: {operation:?}")).at("operation").hint("use remover or alterar"))
}

impl Baak {
    /// Requirements, scenarios and consumers affected by removing or changing `object`, with degree and gaps.
    pub async fn what_if(&self, project: &str, object: &str, operation: &str, fields: &[String]) -> Result<Value> {
        check(operation)?;
        let object = object.trim().to_string();
        let operation = operation.to_string();
        let fields = fields.to_vec();
        self.changes_read(project, move |tx| {
            let Some(node) = tx.graph.node(&object).cloned() else {
                return Err(BaakError::not_found(format!("node not found: {object:?}")).at("object"));
            };
            let specs = tx.read_specs()?;
            let trace = tx.remap(&tx.read_registry("rastreabilidade")?);
            let canon = |id: &str| tx.id_map.get(id).cloned().unwrap_or_else(|| id.to_string());
            // the requirements that cite the object (in the spec or in the traceability)
            let mut citing: Vec<(String, Value)> = Vec::new();
            for (cap, spec) in &specs {
                for r in arr(spec, "requisitos") {
                    let key = format!("{cap}#{}", s(r, "id"));
                    let traced = strs(&trace[&key], "nos");
                    if strs(r, "nos").iter().chain(traced.iter()).any(|n| canon(n) == object) {
                        citing.push((cap.clone(), r.clone()));
                    }
                }
            }
            let mut gaps: Vec<Value> = Vec::new();
            let deltas: Vec<Value> = if citing.is_empty() {
                gaps.push(json!({"item": object, "motivo": lf!(
                    "nenhum requisito cita {}: o impacto vem só do grafo", "no requirement cites {}: the impact comes from the graph only", object)}));
                vec![json!({"id": "s1", "capacidade": "simulacao", "requisito": text::slugify(&node.title), "operacao": "modificar",
                    "conteudo": {"nos": [object]}})]
            } else {
                citing
                    .iter()
                    .enumerate()
                    .map(|(i, (cap, r))| json!({"id": format!("s{}", i + 1), "capacidade": cap, "requisito": r["id"],
                        "operacao": "modificar", "conteudo": {"nos": [object]}}))
                    .collect()
            };
            let contract = json!({"id": "simulacao", "deltas": deltas});
            let result = impact::analyze(&contract, 0, "", &specs, &tx.graph, &trace, None, Some(&tx.root), tx.now_ts);

            let requirements: Vec<Value> = citing
                .iter()
                .map(|(cap, r)| json!({"ref": format!("{cap}#{}", s(r, "id")), "nome": r["nome"], "grau": "direto"}))
                .collect();
            // a scenario whose steps name a changed field is in conflict with the simulation
            let lower: Vec<String> = fields.iter().map(|f| f.to_lowercase()).collect();
            let scenarios: Vec<Value> = citing
                .iter()
                .flat_map(|(cap, r)| {
                    let lower = lower.clone();
                    let removing = operation == "remover";
                    arr(r, "cenarios").iter().map(move |c| {
                        let steps = c["passos"].to_string().to_lowercase();
                        let named: Vec<&String> = lower.iter().filter(|f| steps.contains(f.as_str())).collect();
                        json!({"ref": format!("{cap}#{}#{}", s(r, "id"), s(c, "id")), "nome": c["nome"],
                            "obrigatorio": c["obrigatorio"], "passos": c["passos"],
                            "conflito": removing || !named.is_empty(), "campos": named})
                    })
                })
                .collect();
            let mut consumers: Vec<Value> = arr(&result, "entidades").iter().filter(|e| s(e, "id") != object).cloned().collect();
            consumers.sort_by_key(|e| match s(e, "grau") {
                "direto" => 0,
                "transitivo" => 1,
                "inferido" => 2,
                _ => 3,
            });
            for g in arr(&result, "lacunas") {
                if s(g, "item") != "simulacao" {
                    gaps.push(g.clone());
                }
            }
            if !fields.is_empty() && operation == "alterar" {
                gaps.push(json!({"item": object, "motivo": lf!(
                    "os campos ({}) não são lidos pelo grafo: o efeito em cada consumidor precisa ser conferido na fonte",
                    "the fields ({}) are not read by the graph: the effect on each consumer must be checked at the source", fields.join(", "))}));
            }
            Ok(json!({
                "objeto": {"id": object, "titulo": node.title, "tipo": node.kind},
                "operacao": operation,
                "campos": fields,
                "revisao": tx.graph_revision(),
                "requisitos": requirements,
                "cenarios": scenarios,
                "consumidores": consumers,
                "arquivos": result["arquivos"],
                "lacunas": gaps,
                "aviso": result["aviso"],
                "gravado": false,
            }))
        })
        .await
    }

    /// The simulation as a draft Change contract, checked by `baak_change_create` with `simulate`; nothing is written.
    pub async fn what_if_draft(&self, project: &str, object: &str, operation: &str, fields: &[String], meta: &WriteMeta) -> Result<Value> {
        let sim = self.what_if(project, object, operation, fields).await?;
        let title = sim["objeto"]["titulo"].as_str().unwrap_or(object).to_string();
        let verb = if operation == "remover" { lf!("Remover {}", "Remove {}", title) } else { lf!("Alterar {}", "Change {}", title) };
        let id = text::slugify(&verb);
        let specs = self.changes_read(project, |tx| tx.read_specs()).await?;
        let mut deltas = Vec::new();
        for (i, r) in arr(&sim, "requisitos").iter().enumerate() {
            let (cap, req) = s(r, "ref").split_once('#').unwrap_or_default();
            let Some(current) = specs.get(cap).and_then(|sp| arr(sp, "requisitos").iter().find(|x| s(x, "id") == req).cloned()) else {
                continue;
            };
            deltas.push(json!({"id": format!("d{}", i + 1), "capacidade": cap, "operacao": "modificar", "requisito": req, "nome": current["nome"],
                "conteudo": {"enunciado": current["enunciado"], "cenarios": current["cenarios"], "nos": current["nos"],
                    "fontes": current["fontes"], "depende": current["depende"]}}));
        }
        let scenarios: Vec<Value> = arr(&sim, "cenarios").iter().map(|c| c["ref"].clone()).collect();
        let mut scope: Vec<Value> = arr(&sim, "arquivos").iter().map(|f| f["arquivo"].clone()).collect();
        if scope.is_empty() {
            scope.push(json!(baak_core::locale::l("a definir a partir dos consumidores", "to be defined from the consumers")));
        }
        let consumers: Vec<&str> = arr(&sim, "consumidores").iter().map(|e| s(e, "id")).collect();
        let contract = json!({
            "esquema": 1, "id": id, "titulo": verb,
            "objetivo": lf!("{} sem quebrar os requisitos e consumidores que dependem dele.", "{} without breaking the requirements and consumers that depend on it.", verb),
            "escopo": scope,
            "naoObjetivos": [baak_core::locale::l("Mudar o que a simulação não alcançou sem nova análise", "Changing what the simulation did not reach without a new analysis")],
            "design": lf!("Rascunho gerado pela simulação ({}): consumidores conhecidos {}; lacunas: {}.",
                "Draft generated by the simulation ({}): known consumers {}; gaps: {}.",
                operation, consumers.join(", "), arr(&sim, "lacunas").len()),
            "decisoes": [], "dependencias": [],
            "deltas": deltas,
            "tarefas": [{"id": "ajustar", "titulo": verb, "obrigatoria": true, "depende": [], "cenarios": scenarios,
                "escopo": scope, "criterios": [baak_core::locale::l("Consumidores conferidos na fonte", "Consumers checked at the source")]}],
        });
        let input = ChangeInput { contract: contract.clone(), canvas: None, classifications: json!({}), note: None };
        let validation = match self.changes_write(project, meta, false, |tx| tx.create(&input, true)).await {
            Ok(v) => json!({"valido": true, "resultado": v}),
            Err(e) => json!({"valido": false, "erro": e}),
        };
        Ok(json!({"simulacao": sim, "rascunho": contract, "validacao": validation, "gravado": false,
            "comando": format!("baak change create --from <arquivo com o rascunho> --project '{project}'")}))
    }
}

#[cfg(test)]
mod tests {
    use crate::changes::ChangeInput;
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    fn meta() -> WriteMeta {
        WriteMeta { by: Some("tester".into()), ..Default::default() }
    }

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let src = json!([{"kind":"conversation","reference":"t"}]);
        let batch = json!([
            {"op":"create_node","ref":"$api","type":"endpoint","title":"Catálogo de projetos","summary":"devolve nodes e canvases","sources":src},
            {"op":"create_node","ref":"$ui","type":"module","title":"Seletor web","summary":"lê os totais","sources":src},
            {"op":"link","from":"$ui","type":"consumes","to":"$api","description":"o seletor lê os contadores"}
        ]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &meta(), false).await.ok().unwrap();
        let contract = json!({"esquema":1,"id":"totais","titulo":"Totais","objetivo":"o","escopo":["x"],"naoObjetivos":["y"],"design":"d",
            "decisoes":[],"dependencias":[],"deltas":[{"id":"d1","capacidade":"catalogo/projetos","operacao":"adicionar","requisito":"contadores",
            "nome":"Contadores","conteudo":{"enunciado":"O catálogo DEVE devolver nodes e canvases.","cenarios":[{"id":"padrao","nome":"Resposta padrão",
            "obrigatorio":true,"passos":["WHEN peço o catálogo","THEN vejo nodes e canvases"]}],"nos":["endpoint:catalogo-de-projetos"],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"t","obrigatoria":true,"depende":[],"cenarios":["catalogo/projetos#contadores#padrao"],"escopo":["x"],"criterios":["y"]}]});
        let input = ChangeInput { contract, canvas: None, classifications: json!({}), note: None };
        baak.changes_write("p", &meta(), false, |tx| tx.create(&input, false)).await.unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.start("totais", Some(1))).await.unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.archive("totais", Some(1))).await.ok();
        baak
    }

    #[tokio::test]
    async fn simulates_without_writing_and_converts_only_to_a_draft() {
        let baak = fixture().await;
        let before = baak.revision("p").await.unwrap();
        let journal_before = baak.store.journal("p", 1000).await.unwrap().len();
        let sim = baak.what_if("p", "endpoint:catalogo-de-projetos", "alterar", &["nodes".into(), "canvases".into()]).await.unwrap();
        assert_eq!(sim["gravado"], false);
        assert!(sim["consumidores"].as_array().unwrap().iter().any(|e| e["id"] == "module:seletor-web"), "{sim:#}");
        assert!(!sim["lacunas"].as_array().unwrap().is_empty(), "the fields gap is declared");
        assert_eq!(sim["cenarios"][0]["campos"], json!(["nodes", "canvases"]), "the scenario names the changed fields");
        let draft = baak
            .what_if_draft("p", "endpoint:catalogo-de-projetos", "remover", &[], &meta())
            .await
            .unwrap();
        assert_eq!(draft["gravado"], false);
        assert_eq!(draft["rascunho"]["titulo"], "Remover Catálogo de projetos");
        assert_eq!(draft["validacao"]["valido"], true, "{:#}", draft["validacao"]);
        assert_eq!(draft["validacao"]["resultado"]["simulated"], true);
        assert_eq!(draft["rascunho"]["deltas"][0]["requisito"], "contadores");
        // removing: every scenario of a citing requirement is in conflict
        let removing = baak.what_if("p", "endpoint:catalogo-de-projetos", "remover", &[]).await.unwrap();
        assert_eq!(removing["cenarios"][0]["ref"], "catalogo/projetos#contadores#padrao");
        assert_eq!(removing["cenarios"][0]["conflito"], true);
        // discarding is doing nothing: the revision, the journal and the Changes are the same
        assert_eq!(baak.revision("p").await.unwrap(), before);
        assert_eq!(baak.store.journal("p", 1000).await.unwrap().len(), journal_before);
        let ids = baak.changes_read("p", |tx| Ok(tx.change_ids())).await.unwrap();
        assert!(!ids.iter().any(|c| c.starts_with("remover")), "{ids:?}");
        let err = baak.what_if("p", "endpoint:catalogo-de-projetos", "apagar", &[]).await.unwrap_err();
        assert_eq!(err.path.as_deref(), Some("operation"));
    }
}

//! Review after a Change concludes (changes#revisao-apos-conclusao).
//!
//! Archiving consolidates the deltas into the specs but does not say what else the work may have made stale. At
//! conclusion the transaction records, in the Change state (`aRevisar`), the files the Change touched (the scope of its
//! tasks and the sources of its evidence) and what cites them: the nodes whose sources are those files, requirements
//! of other capabilities that cite those nodes, and evidence of other open Changes taken from the same files. The list
//! is informative: it never blocks concluding.
//!
//! Reading it ([`Baak::change_reviews`]) keeps only what is still open and adds the canvases that cite an open node: a
//! node closes once revalidated after the conclusion, a requirement once its nodes are closed, a canvas once updated
//! (or once its nodes are closed), an evidence once its Change records a newer one for the same scenario or ends.

use std::collections::{BTreeMap, BTreeSet};

use baak_core::norms::model::{arr, s, strs};
use baak_core::{SourceKind, Status, time};
use serde_json::{Value, json};

use super::Tx;
use crate::extra::{CANVAS_KIND, cited_nodes};
use crate::{Baak, Result, store_error};

const FINAL: &[&str] = &["concluida", "cancelada"];

/// Files a Change touched, relative to the workspace: the scope of its tasks (entries that look like paths) and the
/// sources of its evidence.
pub(crate) fn touched_files(c: &Value) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut add = |p: &str| {
        let p = p.trim().trim_start_matches("./").trim_end_matches('/');
        if !p.is_empty() && (p.contains('/') || p.contains('.')) && !p.contains(' ') {
            out.insert(p.to_string());
        }
    };
    for t in arr(&c["contrato"], "tarefas") {
        for p in strs(t, "escopo") {
            add(&p);
        }
    }
    for e in arr(&c["estado"], "evidencias") {
        for f in arr(e, "fontes") {
            add(s(f, "caminho"));
        }
    }
    out
}

/// The touched file `file` that a source (`repo` and `path`, a file or a directory) cites, if any.
fn cited<'a>(files: &'a BTreeSet<String>, repo: Option<&str>, path: &str) -> Option<&'a String> {
    let path = path.trim().trim_start_matches("./").trim_end_matches('/');
    if path.is_empty() {
        return None;
    }
    let full = repo.map(|r| format!("{r}/{path}"));
    let forms: Vec<&str> = std::iter::once(path).chain(full.as_deref()).collect();
    files.iter().find(|f| {
        forms.iter().any(|p| {
            f.as_str() == *p || f.starts_with(&format!("{p}/")) || p.starts_with(&format!("{f}/"))
        })
    })
}

impl Tx {
    /// The review list of the Change `c` at its conclusion (`estado.aRevisar`).
    pub(crate) fn review_list(&self, c: &Value) -> Result<Value> {
        let files = touched_files(c);
        let cid = s(&c["contrato"], "id").to_string();
        let mut items: Vec<Value> = Vec::new();
        let mut nodes: BTreeSet<String> = BTreeSet::new();
        if !files.is_empty() {
            for n in &self.graph.nodes {
                if baak_core::tasks::consolidated_into(n).is_some()
                    || n.cycle.status == Status::Obsolete
                {
                    continue;
                }
                let hit = n
                    .sources
                    .iter()
                    .filter(|x| matches!(x.kind, SourceKind::Code | SourceKind::Doc))
                    .find_map(|x| cited(&files, x.repo.as_deref(), x.path.as_deref()?));
                if let Some(file) = hit {
                    nodes.insert(n.id.clone());
                    items.push(json!({"tipo": "no", "id": n.id, "titulo": n.title, "motivo": "fonte", "arquivo": file}));
                }
            }
        }
        // requirements of other capabilities that cite an affected node (the Change's own were just consolidated)
        let own: BTreeSet<String> = arr(&c["contrato"], "deltas")
            .iter()
            .map(|d| format!("{}#{}", s(d, "capacidade"), s(d, "requisito")))
            .collect();
        if !nodes.is_empty() {
            let canon = |id: &str| {
                self.id_map
                    .get(id)
                    .cloned()
                    .unwrap_or_else(|| id.to_string())
            };
            let specs = self.read_specs()?;
            for (cap, spec) in &specs {
                for r in arr(spec, "requisitos") {
                    let rid = format!("{cap}#{}", s(r, "id"));
                    if own.contains(&rid) {
                        continue;
                    }
                    let via: Vec<String> = strs(r, "nos")
                        .iter()
                        .map(|x| canon(x))
                        .filter(|x| nodes.contains(x))
                        .collect();
                    if !via.is_empty() {
                        items.push(json!({"tipo": "requisito", "id": rid, "titulo": r.get("nome").cloned().unwrap_or(json!(rid)),
                            "motivo": "cita", "nos": via}));
                    }
                }
            }
        }
        // evidence of other open Changes taken from a touched file
        if !files.is_empty() {
            for other in self.all_changes()? {
                let oid = s(&other["contrato"], "id");
                if oid == cid || FINAL.contains(&s(&other["estado"], "estado")) {
                    continue;
                }
                for e in arr(&other["estado"], "evidencias") {
                    let file = arr(e, "fontes")
                        .iter()
                        .find_map(|f| cited(&files, None, s(f, "caminho")));
                    if let Some(file) = file {
                        items.push(json!({"tipo": "evidencia", "id": e["id"], "change": oid, "cenario": e["cenario"],
                            "titulo": e["cenario"], "motivo": "fonte", "arquivo": file}));
                    }
                }
            }
        }
        Ok(json!({"em": self.now, "arquivos": files, "itens": items}))
    }
}

impl Baak {
    /// Open review items left by concluded Changes, newest conclusion first: `[{change, title, em, items, closed}]`.
    /// Only Changes with something still open appear.
    pub async fn change_reviews(&self, project: &str) -> Result<Vec<Value>> {
        let (read, canvas_docs) = tokio::try_join!(
            self.changes_read(project, |tx| {
                let all = tx.all_changes()?;
                Ok((tx.graph.clone(), tx.id_map.clone(), all))
            }),
            async {
                self.store
                    .current_documents(project, CANVAS_KIND)
                    .await
                    .map_err(store_error)
            },
        )?;
        let (graph, id_map, changes) = read;
        let canon = |id: &str| id_map.get(id).cloned().unwrap_or_else(|| id.to_string());
        let by_id: BTreeMap<&str, &Value> = changes
            .iter()
            .map(|c| (s(&c["contrato"], "id"), c))
            .collect();
        let canvases: Vec<(String, Value)> = canvas_docs
            .iter()
            .filter_map(|d| {
                let name = d
                    .meta
                    .id
                    .strip_prefix("canvas/")
                    .and_then(|r| r.strip_suffix(".json"))?;
                if name.contains('/') || name.starts_with('.') {
                    return None;
                }
                let v: Value = serde_json::from_str(&d.body).ok()?;
                Some((
                    v.get("id")
                        .and_then(Value::as_str)
                        .unwrap_or(name)
                        .to_string(),
                    v,
                ))
            })
            .collect();
        let mut out: Vec<(String, Value)> = Vec::new();
        for c in &changes {
            let review = &c["estado"]["aRevisar"];
            let listed = arr(review, "itens");
            if s(&c["estado"], "estado") != "concluida" || listed.is_empty() {
                continue;
            }
            let Ok(at) = time::parse(s(review, "em")) else {
                continue;
            };
            let node_open = |id: &str| {
                graph.node(id).is_some_and(|n| {
                    n.cycle.validated_at <= at && n.cycle.status != Status::Obsolete
                })
            };
            let mut open: Vec<Value> = Vec::new();
            let mut open_nodes: BTreeSet<String> = BTreeSet::new();
            for item in listed {
                let keep = match s(item, "tipo") {
                    "no" => node_open(s(item, "id")),
                    "requisito" => strs(item, "nos").iter().any(|n| node_open(n)),
                    "evidencia" => by_id.get(s(item, "change")).is_some_and(|o| {
                        !FINAL.contains(&s(&o["estado"], "estado"))
                            && !arr(&o["estado"], "evidencias").iter().any(|e| {
                                e["cenario"] == item["cenario"]
                                    && time::parse(s(e, "em")).is_ok_and(|t| t > at)
                            })
                    }),
                    _ => false,
                };
                if keep {
                    if s(item, "tipo") == "no" {
                        open_nodes.insert(s(item, "id").to_string());
                    }
                    open.push(item.clone());
                }
            }
            for (cid, cv) in &canvases {
                let updated = cv
                    .get("atualizadoEm")
                    .and_then(Value::as_str)
                    .and_then(|t| time::parse(t).ok());
                if updated.is_some_and(|t| t > at) {
                    continue;
                }
                let via: Vec<String> = cited_nodes(cv)
                    .iter()
                    .map(|n| canon(n))
                    .filter(|n| open_nodes.contains(n))
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect();
                if !via.is_empty() {
                    open.push(json!({"tipo": "canvas", "id": cid, "titulo": cv.get("titulo").cloned().unwrap_or(json!(cid)),
                        "motivo": "cita", "nos": via}));
                }
            }
            if open.is_empty() {
                continue;
            }
            let title = c["contrato"].get("titulo").cloned().unwrap_or(Value::Null);
            let closed = listed
                .len()
                .saturating_sub(open.iter().filter(|i| s(i, "tipo") != "canvas").count());
            let groups = group_by_file(&open);
            out.push((
                s(review, "em").to_string(),
                json!({"change": c["contrato"]["id"], "title": title, "em": review["em"], "items": open, "closed": closed,
                    "groups": groups}),
            ));
        }
        out.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| a.1["change"].as_str().cmp(&b.1["change"].as_str()))
        });
        Ok(out.into_iter().map(|(_, v)| v).collect())
    }
}

/// changes#avisos-agrupados: one warning per touched file, with how many consumers it reaches. A node or evidence
/// belongs to the file it cites; a requirement or canvas, to the file of the first open node it cites; what cites no
/// file stays in a group without file. Groups keep the order of the first item.
fn group_by_file(items: &[Value]) -> Vec<Value> {
    let node_file: BTreeMap<&str, &str> = items
        .iter()
        .filter(|i| s(i, "tipo") == "no" && !s(i, "arquivo").is_empty())
        .map(|i| (s(i, "id"), s(i, "arquivo")))
        .collect();
    let mut order: Vec<Option<String>> = Vec::new();
    let mut members: BTreeMap<Option<String>, Vec<Value>> = BTreeMap::new();
    for item in items {
        let file = match s(item, "arquivo") {
            "" => strs(item, "nos").iter().find_map(|n| node_file.get(n.as_str()).map(|f| f.to_string())),
            f => Some(f.to_string()),
        };
        if !members.contains_key(&file) {
            order.push(file.clone());
        }
        members.entry(file).or_default().push(json!({"tipo": item["tipo"], "id": item["id"], "titulo": item["titulo"]}));
    }
    order
        .into_iter()
        .map(|file| {
            let list = members.remove(&file).unwrap_or_default();
            json!({"arquivo": file, "consumidores": list.len(), "itens": list})
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use crate::changes::ChangeInput;
    use crate::{Baak, WriteMeta};
    use baak_core::ReviewResult;
    use serde_json::{Value, json};

    fn meta() -> WriteMeta {
        WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        }
    }

    fn input(id: &str, cap: &str, nos: &[&str], scope: &[&str]) -> ChangeInput {
        ChangeInput {
            contract: json!({"esquema":1,"id":id,"titulo":format!("Change {id}"),"objetivo":"a","escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"dependencias":[],"deltas":[{"id":"d1","capacidade":cap,"operacao":"adicionar","requisito":"req",
            "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":nos,"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("{cap}#req#c1")],"escopo":scope,"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        }
    }

    async fn conclude(baak: &Baak, id: &str, cap: &str, nos: &[&str], scope: &[&str]) -> Value {
        let input = input(id, cap, nos, scope);
        baak.changes_write("p", &meta(), false, |tx| tx.create(&input, false))
            .await
            .unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.start(id, Some(1)))
            .await
            .unwrap();
        baak.changes_write("p", &meta(), false, |tx| tx.archive(id, Some(1)))
            .await
            .unwrap()
            .unwrap()
    }

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        let batch = json!([{"op":"create_node","ref":"$a","type":"concept","title":"Leitor","summary":"lê o arquivo",
            "sources":[{"kind":"code","repo":"src","path":"lib.rs"}],"isolatedAllowed":"fixture"}]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &meta(), false)
            .await
            .map_err(|e| format!("{e:?}"))
            .unwrap();
        baak.canvas_create("p", &json!({"versao":1,"titulo":"Mapa do leitor","fontes":["conversa:teste"],"nos":["concept:leitor"],
            "blocos":[{"id":"a","tipo":"markdown","texto":"O leitor."}]}), Some("mapa"), &meta(), false).await.unwrap();
        // another capability already cites the node
        conclude(&baak, "antes", "area/outra", &["concept:leitor"], &["x"]).await;
        baak
    }

    fn kinds(items: &Value) -> Vec<(String, String)> {
        items
            .as_array()
            .unwrap()
            .iter()
            .map(|i| {
                (
                    i["tipo"].as_str().unwrap().into(),
                    i["id"].as_str().unwrap().into(),
                )
            })
            .collect()
    }

    /// changes#revisao-apos-conclusao#gerar and #pendencia: the list at conclusion and its pending items.
    #[tokio::test]
    async fn archive_lists_what_to_review_until_revalidated() {
        let baak = fixture().await;
        let done = conclude(
            &baak,
            "mudanca",
            "area/cap",
            &[],
            &["src/lib.rs", "Teste manual"],
        )
        .await;
        let review = &done["review"];
        assert_eq!(review["arquivos"], json!(["src/lib.rs"]));
        assert_eq!(
            kinds(&review["itens"]),
            [
                ("no".into(), "concept:leitor".into()),
                ("requisito".into(), "area/outra#req".into())
            ]
        );
        assert_eq!(review["itens"][0]["motivo"], "fonte");
        assert_eq!(review["itens"][0]["arquivo"], "src/lib.rs");
        // archiving again changes nothing
        let again = baak
            .changes_write("p", &meta(), false, |tx| tx.archive("mudanca", Some(1)))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(again["alreadyArchived"], true);

        let pending = baak.change_reviews("p").await.unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0]["change"], "mudanca");
        assert_eq!(
            kinds(&pending[0]["items"]),
            [
                ("no".into(), "concept:leitor".into()),
                ("requisito".into(), "area/outra#req".into()),
                ("canvas".into(), "mapa".into())
            ]
        );
        assert_eq!(pending[0]["items"][2]["nos"], json!(["concept:leitor"]));

        // revalidated after the conclusion: the node, the requirement and the canvas leave the pending list
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        baak.revalidate("p", "concept:leitor", ReviewResult::Unchanged, &meta())
            .await
            .unwrap();
        assert!(baak.change_reviews("p").await.unwrap().is_empty());
    }

    /// changes#revisao-apos-conclusao#vazio: nothing touched that the graph cites, nothing to review.
    #[tokio::test]
    async fn untouched_sources_leave_the_list_empty() {
        let baak = fixture().await;
        let done = conclude(&baak, "solta", "area/solta", &[], &["src/outro.rs"]).await;
        assert_eq!(done["review"]["itens"], json!([]));
        assert!(baak.change_reviews("p").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn warnings_are_grouped_by_change_and_file_with_the_consumers() {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        // five nodes read the same file
        let batch: Vec<Value> = (1..=5)
            .map(|i| json!({"op":"create_node","ref":format!("$n{i}"),"type":"concept","title":format!("Consumidor {i}"),
                "summary":"lê o catálogo","sources":[{"kind":"code","repo":"src","path":"reads.rs"}],"isolatedAllowed":"fixture"}))
            .collect();
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(json!(batch)).unwrap();
        baak.record("p", ops, &meta(), false).await.map_err(|e| format!("{e:?}")).unwrap();
        conclude(&baak, "catalogo", "area/catalogo", &[], &["src/reads.rs"]).await;

        let reviews = baak.change_reviews("p").await.unwrap();
        assert_eq!(reviews.len(), 1);
        let groups = reviews[0]["groups"].as_array().unwrap();
        assert_eq!(groups.len(), 1, "{groups:#?}");
        assert_eq!(groups[0]["arquivo"], json!("src/reads.rs"));
        assert_eq!(groups[0]["consumidores"], json!(5));
        assert_eq!(groups[0]["itens"].as_array().unwrap().len(), 5);

        // baak_pending: one warning for the file, not one per consumer
        let pending = baak.read_pending("p", &Default::default(), &Default::default()).await.unwrap();
        let list = pending["items"].as_array().or_else(|| pending["result"].as_array()).or_else(|| pending.as_array()).unwrap();
        let review: Vec<&Value> = list.iter().filter(|i| i["nature"] == "review").collect();
        assert_eq!(review.len(), 1, "{review:#?}");
        assert_eq!(review[0]["consumers"], json!(5));
        assert_eq!(review[0]["file"], json!("src/reads.rs"));
        assert_eq!(review[0]["origin"]["change"], json!("catalogo"));
    }
}

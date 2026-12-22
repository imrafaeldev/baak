//! Governance natures of the search (busca/transversal): Work items (project tasks), Changes, requirements and
//! evidence. Opt-in through `natures`: without them the search answers exactly as before. One normative read (the
//! Changes transaction: graph, Changes and specs) builds every item; matching is lexical over the same tokens and
//! radicals as the node search, and an exact identifier comes first.
use std::collections::HashSet;

use baak_core::norms::model::{arr, s};
use baak_core::text;
use serde_json::{Value, json};

use super::{SearchHit, SearchNature, corpus, snippet};
use crate::{Baak, Result};

pub(crate) const NATURES: [SearchNature; 4] = [
    SearchNature::Task,
    SearchNature::Change,
    SearchNature::Requirement,
    SearchNature::Evidence,
];

/// One searchable governance object.
#[derive(Debug, Clone)]
pub(crate) struct Item {
    pub nature: SearchNature,
    pub id: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub state: Option<String>,
    pub link: String,
    /// Work items the object belongs to (the Change's for requirements and evidence).
    pub work: Vec<String>,
    /// Change of a requirement delta or an evidence.
    pub change: Option<String>,
    radicals: HashSet<String>,
}

impl Item {
    #[allow(clippy::too_many_arguments)]
    fn new(
        nature: SearchNature,
        id: String,
        kind: &str,
        title: String,
        summary: String,
        state: Option<String>,
        link: String,
        work: Vec<String>,
        change: Option<String>,
        extra: &str,
    ) -> Self {
        let radicals = corpus::tokens(&format!("{id} {title} {summary} {extra}"))
            .into_iter()
            .map(|t| text::radical(&t))
            .collect();
        Item {
            nature,
            id,
            kind: kind.into(),
            title,
            summary,
            state,
            link,
            work,
            change,
            radicals,
        }
    }
}

fn state_of(c: &Value) -> String {
    s(&c["estado"], "estado").to_string()
}

impl Baak {
    /// Every governance object of the project, from one read of the Changes transaction.
    pub(crate) async fn governance_items(&self, project: &str) -> Result<Vec<Item>> {
        self.changes_read(project, |tx| {
            let mut out = Vec::new();
            let mut changes = Vec::new();
            for cid in tx.change_ids() {
                // an unreadable Change is left out here; baak_references reports it as a gap
                if let Ok(c) = tx.read_change(&cid) {
                    changes.push(c);
                }
            }
            let specs = tx.read_specs()?;
            let work_of = |cid: &str| baak_core::tasks::tasks_linking_change(&tx.graph, cid);
            for (id, t) in &tx.graph.tasks {
                let linked = baak_core::tasks::linked_changes(&tx.graph, id);
                let titles: Vec<String> = linked
                    .iter()
                    .filter_map(|cid| changes.iter().find(|c| s(&c["contrato"], "id") == cid))
                    .map(|c| s(&c["contrato"], "titulo").to_string())
                    .collect();
                let summary = if titles.is_empty() {
                    String::new()
                } else {
                    titles.join(" · ")
                };
                out.push(Item::new(
                    SearchNature::Task,
                    id.clone(),
                    "task",
                    id.clone(),
                    summary,
                    Some(json!(t.state).as_str().unwrap_or_default().to_string()),
                    format!("tarefa.html?t={id}"),
                    vec![id.clone()],
                    None,
                    &linked.join(" "),
                ));
            }
            for c in &changes {
                let k = &c["contrato"];
                let cid = s(k, "id").to_string();
                let work = work_of(&cid);
                out.push(Item::new(
                    SearchNature::Change,
                    cid.clone(),
                    "change",
                    s(k, "titulo").to_string(),
                    s(k, "objetivo").to_string(),
                    Some(state_of(c)),
                    format!("changes.html#m={cid}"),
                    work.clone(),
                    None,
                    s(k, "motivacao"),
                ));
                for d in arr(k, "deltas") {
                    let (cap, req) = (s(d, "capacidade"), s(d, "requisito"));
                    if cap.is_empty() || req.is_empty() || s(d, "operacao") == "remover" {
                        continue;
                    }
                    let rid = format!("{cap}#{req}");
                    let name = d["nome"]
                        .as_str()
                        .or_else(|| d["novoNome"].as_str())
                        .unwrap_or(req)
                        .to_string();
                    out.push(Item::new(
                        SearchNature::Requirement,
                        rid,
                        "requirement",
                        name,
                        s(&d["conteudo"], "enunciado").to_string(),
                        Some(state_of(c)),
                        format!("changes.html#m={cid}&secao=deltas"),
                        work.clone(),
                        Some(cid.clone()),
                        "",
                    ));
                }
                for ev in arr(&c["estado"], "evidencias") {
                    let summary = ev["comando"]
                        .as_str()
                        .or_else(|| ev["justificativa"].as_str())
                        .unwrap_or_default();
                    out.push(Item::new(
                        SearchNature::Evidence,
                        s(ev, "id").to_string(),
                        "evidence",
                        s(ev, "cenario").to_string(),
                        summary.to_string(),
                        ev["resultado"].as_str().map(str::to_string),
                        format!("changes.html#m={cid}&secao=evidencias"),
                        work.clone(),
                        Some(cid.clone()),
                        "",
                    ));
                }
            }
            // consolidated requirements not touched by any Change delta
            for (cap, spec) in &specs {
                for r in arr(spec, "requisitos") {
                    let rid = format!("{cap}#{}", s(r, "id"));
                    if out
                        .iter()
                        .any(|i| i.nature == SearchNature::Requirement && i.id == rid)
                    {
                        continue;
                    }
                    let work: Vec<String> = Vec::new();
                    out.push(Item::new(
                        SearchNature::Requirement,
                        rid,
                        "requirement",
                        s(r, "nome").to_string(),
                        s(r, "enunciado").to_string(),
                        Some("vigente".into()),
                        format!("changes.html#spec={cap}&req={}", s(r, "id")),
                        work,
                        None,
                        "",
                    ));
                }
            }
            Ok(out)
        })
        .await
    }
}

impl Baak {
    /// Highlight of an exact Work item or Change identifier: what belongs to it, grouped and counted (Changes,
    /// requirements, canvases, decisions and evidence). A Work item reads its report; a Change, its references.
    pub(crate) async fn work_featured(
        &self,
        project: &str,
        hit: &SearchHit,
        items: &[Item],
    ) -> Result<Value> {
        let brief = |i: &Item| json!({"nature": i.nature, "id": i.id, "title": i.title, "state": i.state, "link": i.link});
        let (changes, canvases, decisions): (Vec<String>, Vec<Value>, Vec<Value>) =
            if hit.nature == SearchNature::Task {
                let report = self
                    .task_report_multi(&[project.to_string()], &hit.id, None)
                    .await?;
                let d = &report["data"];
                let ids = |k: &str| -> Vec<Value> {
                    d[k].as_array()
                        .into_iter()
                        .flatten()
                        .map(|x| json!({"id": x["id"], "title": x["title"]}))
                        .collect()
                };
                let changes = d["changes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|c| c["id"].as_str().map(str::to_string))
                    .collect();
                (changes, ids("canvases"), ids("decisions"))
            } else {
                let refs = self.references(project, &hit.id, Some("change")).await?;
                let canvases = refs["canvases"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|x| json!({"id": x["id"], "title": x["title"]}))
                    .collect();
                (vec![hit.id.clone()], canvases, vec![])
            };
        let of = |n: SearchNature| -> Vec<Value> {
            items
                .iter()
                .filter(|i| i.nature == n && i.change.as_ref().is_some_and(|c| changes.contains(c)))
                .map(brief)
                .collect()
        };
        let change_items: Vec<Value> = changes
            .iter()
            .filter_map(|c| {
                items
                    .iter()
                    .find(|i| i.nature == SearchNature::Change && &i.id == c)
            })
            .map(brief)
            .collect();
        let requirements = of(SearchNature::Requirement);
        let evidence = of(SearchNature::Evidence);
        let counts = json!({"changes": change_items.len(), "requirements": requirements.len(), "canvases": canvases.len(),
            "decisions": decisions.len(), "evidence": evidence.len()});
        let cap = |v: Vec<Value>| v.into_iter().take(8).collect::<Vec<_>>();
        Ok(
            json!({"nature": hit.nature, "id": hit.id, "title": hit.title, "state": hit.state, "work": hit.work, "counts": counts,
            "groups": {"changes": cap(change_items), "requirements": cap(requirements), "canvases": cap(canvases),
                       "decisions": cap(decisions), "evidence": cap(evidence)}}),
        )
    }
}

/// The query is the identifier itself (case and accents aside).
pub(crate) fn is_exact(item: &Item, query: &str) -> bool {
    let q = text::normalize(query.trim());
    !q.is_empty() && text::normalize(&item.id) == q
}

/// Hits of the wanted natures: every query term (radical) must be in the item, unless `partial`; an exact
/// identifier scores above any partial match. An empty query matches nothing (listing is for the screens).
pub(crate) fn hits(
    items: &[Item],
    query: &str,
    natures: &[SearchNature],
    partial: bool,
) -> Vec<SearchHit> {
    let terms: Vec<String> = super::terms(query)
        .iter()
        .map(|t| text::radical(t))
        .collect();
    if terms.is_empty() {
        return vec![];
    }
    let targets: HashSet<&str> = terms.iter().map(String::as_str).collect();
    let mut out: Vec<SearchHit> = items
        .iter()
        .filter(|i| natures.contains(&i.nature))
        .filter_map(|i| {
            let exact = is_exact(i, query);
            let covered = terms
                .iter()
                .filter(|t| i.radicals.contains(t.as_str()))
                .count();
            if !exact && (covered == 0 || (!partial && covered < terms.len())) {
                return None;
            }
            let in_title = terms
                .iter()
                .filter(|t| {
                    corpus::tokens(&i.title)
                        .iter()
                        .any(|w| text::radical(w) == **t)
                })
                .count();
            let score = if exact {
                1000.0
            } else {
                covered as f64 + 0.5 * in_title as f64
            };
            let (field, value) = if in_title > 0 || i.summary.is_empty() {
                ("title", &i.title)
            } else {
                ("summary", &i.summary)
            };
            Some(SearchHit {
                nature: i.nature,
                id: i.id.clone(),
                kind: i.kind.clone(),
                title: i.title.clone(),
                summary: i.summary.clone(),
                status: None,
                expired: None,
                level: None,
                domain: None,
                score,
                snippet: snippet::build(value, &targets),
                snippet_field: field.into(),
                link: i.link.clone(),
                state: i.state.clone(),
                tags: vec![],
                nodes: vec![],
                sections: vec![],
                coverage: partial.then_some(covered),
                reason: exact.then(|| "identifier".to_string()),
                similarity: None,
                associated_terms: vec![],
                work: i.work.clone(),
                change: i.change.clone(),
            })
        })
        .collect();
    out.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.id.cmp(&b.id)));
    out
}

/// Exact governance hits first, then the node and canvas results, then the other governance hits.
pub(crate) fn merge(core: Vec<SearchHit>, gov: Vec<SearchHit>, limit: usize) -> Vec<SearchHit> {
    let (exact, rest): (Vec<_>, Vec<_>) = gov
        .into_iter()
        .partition(|h| h.reason.as_deref() == Some("identifier"));
    exact
        .into_iter()
        .chain(core)
        .chain(rest)
        .take(limit)
        .collect()
}

/// Governance natures asked for. Node-only filters (types, domains, statuses, repos) leave them out, as they do
/// with canvases.
pub(crate) fn wanted(o: &super::SearchOptions) -> Vec<SearchNature> {
    if !o.types.is_empty() || !o.domains.is_empty() || !o.statuses.is_empty() || !o.repos.is_empty()
    {
        return vec![];
    }
    NATURES
        .iter()
        .copied()
        .filter(|n| o.natures.contains(n))
        .collect()
}

/// Tag filter (`tags`/`task`) applied to governance hits: the hit's Work item must be one of the tasks.
pub(crate) fn task_filter(o: &super::SearchOptions, hits: &mut Vec<SearchHit>) {
    let tasks: Vec<String> = o
        .tags
        .iter()
        .chain(o.task.iter())
        .filter_map(|t| baak_core::tasks::task_id(t).ok().map(|(id, _)| id))
        .collect();
    if !o.tags.is_empty() || o.task.is_some() {
        hits.retain(|h| h.work.iter().any(|w| tasks.contains(w)));
    }
}

#[cfg(test)]
mod tests {
    use crate::changes::ChangeInput;
    use crate::{Baak, SearchNature, SearchOptions, WriteMeta};
    use serde_json::json;

    fn input(id: &str, title: &str, req: &str, goal: &str) -> ChangeInput {
        ChangeInput {
            contract: json!({"esquema":1,"id":id,"titulo":title,"objetivo":goal,"escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"deltas":[{"id":"d1","capacidade":format!("busca/{id}"),"operacao":"adicionar","requisito":req,
            "nome":format!("Requisito {req}"),"conteudo":{"enunciado":"O sistema DEVE indexar faturas.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("busca/{id}#{req}#c1")],"escopo":["x"],"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        }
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
        let work = WriteMeta {
            by: Some("t".into()),
            task: Some("SHOP-708".into()),
            ..Default::default()
        };
        let plain = WriteMeta {
            by: Some("t".into()),
            ..Default::default()
        };
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(json!([{"op":"create_node","type":"concept","title":"Faturamento",
            "summary":"faturas emitidas","sources":[{"kind":"conversation","reference":"teste"}],"isolatedAllowed":"fixture"}])).unwrap();
        baak.record("p", ops, &plain, false).await.unwrap();
        baak.changes_write("p", &work, false, |tx| {
            tx.create(
                &input(
                    "fat-um",
                    "Faturas por lote",
                    "lote",
                    "Emitir faturas em lote",
                ),
                false,
            )
        })
        .await
        .unwrap();
        baak.changes_write("p", &work, false, |tx| tx.start("fat-um", Some(1)))
            .await
            .unwrap();
        baak.changes_write("p", &work, false, |tx| tx.record_evidence("fat-um", Some(1),
            &json!({"cenario":"busca/fat-um#lote#c1","tipo":"teste","comando":"cargo test faturas","ambiente":"local","resultado":"aprovado","commit":"0000000"}), None)).await.unwrap();
        baak.changes_write("p", &work, false, |tx| {
            tx.create(
                &input("fat-dois", "Faturas avulsas", "avulsa", "Emitir uma fatura"),
                false,
            )
        })
        .await
        .unwrap();
        baak.changes_write("p", &plain, false, |tx| {
            tx.create(
                &input("outra", "Relatórios", "rel", "Gerar relatórios"),
                false,
            )
        })
        .await
        .unwrap();
        baak
    }

    fn all() -> Vec<SearchNature> {
        vec![
            SearchNature::Node,
            SearchNature::Canvas,
            SearchNature::Task,
            SearchNature::Change,
            SearchNature::Requirement,
            SearchNature::Evidence,
        ]
    }

    /// busca/transversal#naturezas#compat: without natures (and with node and canvas) the answer is the same as
    /// before: only nodes and canvases, same order, same total.
    #[tokio::test]
    async fn old_calls_are_unchanged() {
        let baak = fixture().await;
        let default = baak
            .search_report("p", "faturas", &SearchOptions::default())
            .await
            .unwrap();
        let explicit = baak
            .search_report(
                "p",
                "faturas",
                &SearchOptions {
                    natures: vec![SearchNature::Node, SearchNature::Canvas],
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let ids = |r: &crate::SearchReport| {
            r.results
                .iter()
                .map(|h| (h.nature, h.id.clone()))
                .collect::<Vec<_>>()
        };
        assert_eq!(ids(&default), ids(&explicit));
        assert_eq!(default.total, explicit.total);
        assert!(
            default
                .results
                .iter()
                .all(|h| matches!(h.nature, SearchNature::Node | SearchNature::Canvas))
        );
        assert_eq!(
            ids(&default),
            [(SearchNature::Node, "concept:faturamento".to_string())]
        );
        let json = serde_json::to_value(&default.results[0]).unwrap();
        assert!(
            json.get("work").is_none() && json.get("change").is_none(),
            "no new fields on old hits"
        );
    }

    /// busca/transversal#naturezas#identificador: the Work item id comes first; the view highlights it with its
    /// Changes, requirements and evidence grouped and counted; every governance nature is searchable.
    #[tokio::test]
    async fn identifier_finds_the_work_and_what_belongs_to_it() {
        let baak = fixture().await;
        let o = SearchOptions {
            natures: all(),
            ..Default::default()
        };
        let r = baak.search_report("p", "SHOP-708", &o).await.unwrap();
        assert_eq!(
            (r.results[0].nature, r.results[0].id.as_str()),
            (SearchNature::Task, "shop-708")
        );
        assert_eq!(r.results[0].reason.as_deref(), Some("identifier"));
        let view = baak.search_view("p", "shop-708", &o).await.unwrap();
        let f = &view["workFeatured"];
        assert_eq!(f["id"], "shop-708");
        assert_eq!(
            f["counts"],
            json!({"changes": 2, "requirements": 2, "canvases": 0, "decisions": 0, "evidence": 1})
        );
        let changes: Vec<_> = f["groups"]["changes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap())
            .collect();
        assert_eq!(changes, ["fat-um", "fat-dois"]);
        assert_eq!(f["groups"]["evidence"][0]["title"], "busca/fat-um#lote#c1");

        // a term finds the Changes, the requirements and the evidence, with the Work item of each
        let r = baak.search_report("p", "faturas", &o).await.unwrap();
        let got: Vec<_> = r
            .results
            .iter()
            .map(|h| (h.nature, h.id.as_str()))
            .collect();
        for want in [
            (SearchNature::Node, "concept:faturamento"),
            (SearchNature::Change, "fat-um"),
            (SearchNature::Change, "fat-dois"),
            (SearchNature::Requirement, "busca/fat-um#lote"),
            (
                SearchNature::Evidence,
                r.results
                    .iter()
                    .find(|h| h.nature == SearchNature::Evidence)
                    .unwrap()
                    .id
                    .as_str(),
            ),
        ] {
            assert!(got.contains(&want), "{want:?} in {got:?}");
        }
        let um = r.results.iter().find(|h| h.id == "fat-um").unwrap();
        assert_eq!(um.work, ["shop-708"]);
        assert!(um.snippet.contains("«"), "{}", um.snippet);
        assert_eq!(r.total, r.results.len());
        // facets: every governance nature counted, and the Work item in tarefa
        let view = baak.search_view("p", "faturas", &o).await.unwrap();
        assert_eq!(view["facets"]["natureza"]["change"], 2);
        assert_eq!(view["facets"]["natureza"]["node"], 1);
        assert!(view["facets"]["tarefa"]["shop-708"].as_u64().unwrap() >= 4);
        // the task filter keeps the Work item's hits only; a node-only filter drops the governance natures
        let only = baak
            .search_report(
                "p",
                "faturas",
                &SearchOptions {
                    natures: vec![SearchNature::Change],
                    task: Some("shop-708".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert!(only.results.iter().all(|h| h.work == ["shop-708"]) && only.results.len() == 2);
        let typed = baak
            .search_report(
                "p",
                "faturas",
                &SearchOptions {
                    natures: all(),
                    types: vec!["concept".into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert!(typed.results.iter().all(|h| h.nature == SearchNature::Node));
        // limit and total stay consistent
        let one = baak
            .search_report(
                "p",
                "faturas",
                &SearchOptions {
                    natures: all(),
                    limit: 1,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(one.results.len(), 1);
        assert_eq!(one.total, r.total);
    }
}

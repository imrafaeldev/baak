//! Saved queries (grafo-conhecimento/consultas#consulta-salva): a named search — terms, natures, filters and an
//! optional starting node — kept as a project document of kind `consulta` (history, sync and permissions come with
//! documents). `Baak::run_query` re-runs it through the same search as `baak_search`, so the HTTP route, the MCP
//! (`baak_search` with `saved`), the CLI (`baak query run`) and the viewer get the same items for the same context, with
//! the revision and the instant of the calculation.

use std::collections::HashSet;

use baak_core::{BaakError, text, time};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{Baak, NeighborOptions, Result, SearchMode, SearchNature, SearchOptions, store_error};

/// Document kind of a saved query.
pub const QUERY_KIND: &str = "consulta";
const MAX_LIMIT: usize = 200;
const DEFAULT_LIMIT: usize = 50;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct QueryFilters {
    pub types: Vec<String>,
    pub domains: Vec<String>,
    pub tags: Vec<String>,
    pub statuses: Vec<String>,
    pub repos: Vec<String>,
    pub authors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub obsolete: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedQuery {
    pub id: String,
    pub titulo: String,
    pub termos: String,
    pub naturezas: Vec<String>,
    pub filtros: QueryFilters,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partida: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profundidade: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limite: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub criada_por: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub criada_em: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub atualizada_em: Option<String>,
}

fn natures(list: &[String]) -> Result<Vec<SearchNature>> {
    list.iter()
        .enumerate()
        .map(|(i, n)| n.parse().map_err(|e: String| BaakError::invalid(e).at(format!("naturezas[{i}]"))))
        .collect()
}

impl SavedQuery {
    fn options(&self) -> Result<SearchOptions> {
        let f = &self.filtros;
        let mode = match f.mode.as_deref() {
            None | Some("") => SearchMode::Auto,
            Some(m) => m.parse().map_err(|e: String| BaakError::invalid(e).at("filtros.mode"))?,
        };
        Ok(SearchOptions {
            limit: self.limite.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT),
            types: f.types.clone(),
            tags: f.tags.clone(),
            domains: f.domains.clone(),
            include_obsolete: f.obsolete,
            mode,
            natures: natures(&self.naturezas)?,
            repos: f.repos.clone(),
            statuses: f.statuses.clone(),
            authors: f.authors.clone(),
            task: f.task.clone(),
            ..Default::default()
        })
    }
}

impl Baak {
    /// Saves (creates or replaces) a query; keeps who created it and when.
    pub async fn save_query(&self, project: &str, input: Value, by: Option<&str>) -> Result<SavedQuery> {
        let mut q: SavedQuery = serde_json::from_value(input).map_err(|e| BaakError::invalid(e.to_string()))?;
        q.titulo = q.titulo.trim().to_string();
        if q.titulo.is_empty() || q.titulo.chars().count() > 120 {
            return Err(BaakError::invalid("a saved query needs a title of up to 120 characters").at("titulo"));
        }
        if q.id.trim().is_empty() {
            q.id = text::slugify(&q.titulo);
        }
        q.id = q.id.trim().to_string();
        if q.id.is_empty() || !q.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            return Err(BaakError::invalid(format!("invalid query id: {:?}", q.id)).at("id").hint("use lowercase letters, digits and '-'"));
        }
        q.termos = q.termos.trim().to_string();
        q.partida = q.partida.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
        if q.termos.is_empty() && q.partida.is_none() {
            return Err(BaakError::invalid("a saved query needs terms or a starting node").at("termos"));
        }
        if let Some(d) = q.profundidade
            && !(1..=3).contains(&d)
        {
            return Err(BaakError::invalid("depth goes from 1 to 3").at("profundidade"));
        }
        if let Some(l) = q.limite
            && !(1..=MAX_LIMIT).contains(&l)
        {
            return Err(BaakError::invalid(format!("limit goes from 1 to {MAX_LIMIT}")).at("limite"));
        }
        q.options()?;
        if let Some(p) = &q.partida {
            let (graph, _) = self.graph(project).await?;
            if graph.node(p).is_none() {
                return Err(BaakError::not_found(format!("node not found: {p:?}")).at("partida"));
            }
        }
        let now = time::format(time::now());
        match self.query(project, &q.id).await {
            Ok(old) => {
                q.criada_por = old.criada_por;
                q.criada_em = old.criada_em;
            }
            Err(e) if e.code == "NOT_FOUND" => {
                q.criada_por = by.map(str::to_string);
                q.criada_em = Some(now.clone());
            }
            Err(e) => return Err(e),
        }
        q.atualizada_em = Some(now);
        let body = serde_json::to_string_pretty(&q).map_err(|e| BaakError::invalid(e.to_string()))?;
        self.store
            .put_document(project, QUERY_KIND, &q.id, "application/json", &body)
            .await
            .map_err(store_error)?;
        Ok(q)
    }

    pub async fn query(&self, project: &str, id: &str) -> Result<SavedQuery> {
        let doc = self
            .store
            .get_document(project, QUERY_KIND, id.trim())
            .await
            .map_err(store_error)?
            .ok_or_else(|| BaakError::not_found(format!("saved query not found: {id:?}")).at("id"))?;
        serde_json::from_str(&doc.body).map_err(|e| BaakError::invalid(format!("saved query {id:?} is unreadable: {e}")))
    }

    /// Saved queries, by title.
    pub async fn queries(&self, project: &str) -> Result<Vec<SavedQuery>> {
        let docs = self.store.current_documents(project, QUERY_KIND).await.map_err(store_error)?;
        let mut out: Vec<SavedQuery> = docs.iter().filter_map(|d| serde_json::from_str(&d.body).ok()).collect();
        out.sort_by(|a, b| a.titulo.cmp(&b.titulo).then_with(|| a.id.cmp(&b.id)));
        Ok(out)
    }

    pub async fn delete_query(&self, project: &str, id: &str) -> Result<bool> {
        self.store.delete_document(project, QUERY_KIND, id.trim()).await.map_err(store_error)
    }

    /// Re-runs a saved query: the items, the graph revision and the instant of the calculation.
    pub async fn run_query(&self, project: &str, id: &str) -> Result<Value> {
        let q = self.query(project, id).await?;
        let options = q.options()?;
        let revision = self.revision(project).await?;
        let now = time::now();
        let near: Option<HashSet<String>> = match &q.partida {
            None => None,
            Some(start) => {
                let hood = self
                    .neighbors_with(project, start, &NeighborOptions { depth: q.profundidade.unwrap_or(1), ..Default::default() })
                    .await?;
                Some(std::iter::once(hood.center.id.clone()).chain(hood.nodes.iter().map(|n| n.id.clone())).collect())
            }
        };
        let mut warnings = Vec::new();
        let mut missing = Vec::new();
        let (items, total): (Vec<Value>, usize) = if q.termos.is_empty() {
            // only the starting node and its neighborhood, by id
            let (graph, _) = self.graph(project).await?;
            let mut ids: Vec<&String> = near.iter().flatten().collect();
            ids.sort();
            let all: Vec<Value> = ids
                .into_iter()
                .filter_map(|id| graph.node(id))
                .map(|n| json!({"id": n.id, "natureza": "node", "tipo": n.kind, "titulo": n.title,
                    "status": baak_core::lifecycle::effective_status(&n.cycle, now)}))
                .collect();
            let total = all.len();
            (all.into_iter().take(options.limit).collect(), total)
        } else {
            let report = self.search_report(project, &q.termos, &options).await?;
            warnings = report.warnings.clone();
            missing = report.missing_terms.clone();
            let hits: Vec<Value> = report
                .results
                .iter()
                .filter(|h| near.as_ref().is_none_or(|ids| h.nature == SearchNature::Node && ids.contains(&h.id)))
                .map(|h| json!({"id": h.id, "natureza": h.nature, "tipo": h.kind, "titulo": h.title, "status": h.status, "link": h.link}))
                .collect();
            let total = if near.is_some() { hits.len() } else { report.total.max(hits.len()) };
            (hits, total)
        };
        Ok(json!({
            "consulta": q,
            "revisao": revision,
            "calculadoEm": time::format(now),
            "cobertura": {"completa": true, "origem": "servidor", "total": total, "limite": options.limit, "truncado": total > items.len()},
            "itens": items,
            "termosAusentes": missing,
            "avisos": warnings,
        }))
    }
}

#[cfg(test)]
mod tests {
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let src = json!([{"kind":"conversation","reference":"t"}]);
        let batch = json!([
            {"op":"create_node","ref":"$api","type":"endpoint","title":"Catálogo de projetos","summary":"devolve contadores de nodes e canvases","sources":src},
            {"op":"create_node","ref":"$ui","type":"module","title":"Seletor web","summary":"lista os projetos e os contadores","sources":src},
            {"op":"create_node","ref":"$far","type":"concept","title":"Contadores do diário","summary":"outros contadores","sources":src,"isolatedAllowed":"t"},
            {"op":"link","from":"$ui","type":"consumes","to":"$api","description":"o seletor lê os contadores"}
        ]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &WriteMeta { by: Some("tester".into()), ..Default::default() }, false).await.ok().unwrap();
        baak
    }

    #[tokio::test]
    async fn saves_reruns_and_scopes_by_the_starting_node() {
        let baak = fixture().await;
        let saved = baak
            .save_query("p", json!({"titulo": "Quem lê os contadores", "termos": "contadores", "naturezas": ["node"]}), Some("tester"))
            .await
            .unwrap();
        assert_eq!(saved.id, "quem-le-os-contadores");
        assert_eq!(saved.criada_por.as_deref(), Some("tester"));
        let run = baak.run_query("p", &saved.id).await.unwrap();
        let ids: Vec<&str> = run["itens"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), 3, "{run:#}");
        assert!(run["revisao"].as_i64().unwrap() > 0 && run["calculadoEm"].is_string());
        // the same answer twice for the same context
        let again = baak.run_query("p", &saved.id).await.unwrap();
        assert_eq!(again["itens"], run["itens"]);

        // with a starting node: only its neighborhood
        let near = baak
            .save_query("p", json!({"id": "perto", "titulo": "Perto do catálogo", "termos": "contadores", "partida": "endpoint:catalogo-de-projetos"}), Some("tester"))
            .await
            .unwrap();
        let run = baak.run_query("p", &near.id).await.unwrap();
        let ids: Vec<&str> = run["itens"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"module:seletor-web") && !ids.contains(&"concept:contadores-do-diario"), "{ids:?}");

        // invalid input is refused by field; replacing keeps who created it
        let err = baak.save_query("p", json!({"titulo": "Vazia"}), None).await.unwrap_err();
        assert_eq!(err.path.as_deref(), Some("termos"));
        let err = baak.save_query("p", json!({"titulo": "x", "termos": "a", "naturezas": ["planeta"]}), None).await.unwrap_err();
        assert_eq!(err.path.as_deref(), Some("naturezas[0]"));
        let replaced = baak.save_query("p", json!({"id": "perto", "titulo": "Perto", "termos": "seletor"}), Some("outro")).await.unwrap();
        assert_eq!(replaced.criada_por.as_deref(), Some("tester"));
        assert_eq!(baak.queries("p").await.unwrap().len(), 2);
        assert!(baak.delete_query("p", "perto").await.unwrap());
        assert_eq!(baak.run_query("p", "perto").await.unwrap_err().code, "NOT_FOUND");
    }
}

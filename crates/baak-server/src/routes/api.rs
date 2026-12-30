//! `/api/...`: the JSON API consumed by the PWA and the desktop app.

use axum::{Extension, Router};
use axum::extract::{Json as ExtractJson, Path, Query, State};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use baak_core::BaakError;
use baak_engine::{Baak, SearchMode, SearchOptions, store_error};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiResult, TimedJson as Json, period_bound};
use crate::auth::ViewerActor;

/// Every `/api` route; the state is the engine.
pub fn router() -> Router<Baak> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/locale", get(locale))
        .merge(crate::auth::router())
        .merge(crate::catalog::router())
        .merge(crate::tours::router())
        .route("/api/projects", get(projects))
        .route("/api/projects/{p}", get(stats))
        .route("/api/projects/{p}/offline", get(offline))
        .route("/api/projects/{p}/version", get(version))
        .route("/api/projects/{p}/schema", get(schema))
        .route("/api/projects/{p}/graph", get(graph))
        .route("/api/projects/{p}/graph/page", get(graph_page))
        .route("/api/projects/{p}/nodes/{id}", get(node))
        .route("/api/projects/{p}/nodes/{id}/neighbors", get(neighbors))
        .route("/api/projects/{p}/items/{id}", get(item))
        .route("/api/projects/{p}/paths", get(paths))
        .route("/api/projects/{p}/handoff", get(handoff))
        .route("/api/projects/{p}/queries", get(queries).post(save_query))
        .route("/api/projects/{p}/queries/{id}", get(query).delete(delete_query))
        .route("/api/projects/{p}/queries/{id}/run", get(run_query))
        .route("/api/projects/{p}/what-if", get(what_if))
        .route("/api/projects/{p}/what-if/draft", get(what_if_draft))
        .route("/api/projects/{p}/usage", get(usage))
        .route("/api/projects/{p}/usage/session", get(usage_session))
        .route("/api/projects/{p}/references", get(references))
        .route("/api/projects/{p}/search", get(search))
        .route("/api/projects/{p}/pending", get(pending))
        .route("/api/projects/{p}/review-summary", get(review_summary))
        .route("/api/projects/{p}/review", post(review))
        .route("/api/projects/{p}/change-reviews", get(pending_changes))
        .route("/api/projects/{p}/journal", get(journal))
        .route("/api/projects/{p}/journal/explore", get(super::journal_explore::explore))
        .route("/api/projects/{p}/documents", get(documents))
        .route("/api/projects/{p}/document", get(document))
        .merge(super::daily_report::router())
        .merge(super::engineering_reviews::router())
        .merge(super::data::router())
        .merge(super::sync::router())
}

async fn locale() -> axum::Json<Value> {
    let setup =
        baak_engine::harness::setup::SetupStore::new(baak_engine::harness::HarnessEnv::from_process());
    let language = setup.read().ok().flatten().and_then(|setup| setup.language);
    axum::Json(json!({ "language": language }))
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    facets: bool,
    q: String,
    limit: Option<usize>,
    /// comma-separated
    types: Option<String>,
    tags: Option<String>,
    domains: Option<String>,
    #[serde(default)]
    obsolete: bool,
    mode: Option<SearchMode>,
    /// comma-separated: `node`, `canvas`
    natures: Option<String>,
    repos: Option<String>,
    /// comma-separated effective statuses
    statuses: Option<String>,
    authors: Option<String>,
    task: Option<String>,
}

fn csv(v: Option<String>) -> Vec<String> {
    v.map(|s| {
        s.split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    })
    .unwrap_or_default()
}

#[derive(Deserialize)]
struct Depth {
    depth: Option<u32>,
}

#[derive(Deserialize)]
struct DocQuery {
    kind: Option<String>,
    id: Option<String>,
}

async fn health(State(baak): State<Baak>) -> Json<serde_json::Value> {
    Json(
        json!({ "ok": true, "app": "baak", "backend": baak.store().backend(), "version": env!("CARGO_PKG_VERSION") }),
    )
}

#[derive(Deserialize)]
struct ProjectsQuery {
    #[serde(default)]
    light: bool,
}

async fn projects(
    State(baak): State<Baak>,
    Query(query): Query<ProjectsQuery>,
) -> ApiResult<Vec<Value>> {
    if query.light {
        return Ok(Json(
            baak.projects().await?.into_iter().map(|p| json!(p)).collect(),
        ));
    }
    Ok(Json(super::data::project_summaries(&baak).await?))
}

#[cfg(test)]
mod project_tests {
    use super::*;
    use baak_store::OpenOptions;

    #[tokio::test]
    async fn light_projects_preserves_existing_summary_contract() {
        let store = baak_store::open("sqlite::memory:", OpenOptions::default())
            .await
            .unwrap();
        store
            .create_project("example", None, &baak_core::Schema::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        let Json(light) = projects(State(baak.clone()), Query(ProjectsQuery { light: true }))
            .await
            .ok()
            .unwrap();
        let Json(full) = projects(State(baak), Query(ProjectsQuery { light: false }))
            .await
            .ok()
            .unwrap();
        assert_eq!(light[0]["name"], "example");
        assert!(light[0].get("nodes").is_none());
        assert_eq!(full[0]["name"], light[0]["name"]);
        assert_eq!(full[0]["nodes"], 0);
        assert_eq!(full[0]["canvases"], 0);
    }

    /// Two people open the same item. The first decision is recorded; the second one, taken over what is no longer
    /// there, answers a conflict with the current item and writes nothing. Reading again allows it.
    #[tokio::test]
    async fn review_needs_the_item_as_it_was_read() {
        let store = baak_store::open("sqlite::memory:", OpenOptions::default()).await.unwrap();
        store.create_project("p", None, &baak_core::Schema::default()).await.unwrap();
        let baak = Baak::new(store);
        let meta = baak_engine::WriteMeta { by: Some("tester".into()), ..Default::default() };
        let batch = json!([
            {"op":"create_node","type":"service","title":"Billing","summary":"bills","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"fixture"},
            {"op":"create_node","type":"event","title":"Invoice issued","summary":"event","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"fixture"},
            {"op":"link","from":"service:billing","type":"publishes","to":"event:invoice-issued","description":"issues it"}
        ]);
        let ops: Vec<baak_engine::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &meta, false).await.ok().unwrap();
        let read = |item: &Value| {
            json!({"title": item["title"], "summary": item["summary"], "details": item["details"], "description": item["description"], "sources": item["sources"],
                "provenance": {"updatedAt": item["provenance"]["updatedAt"]},
                "cycle": {"validatedAt": item["cycle"]["validatedAt"], "reviews": item["cycle"]["reviews"],
                    "divergences": item["cycle"]["divergences"], "suspectBy": item["cycle"]["suspectBy"]}})
        };
        let decide = |id: &str, result: &str, expected: &Value| ReviewRequest {
            id: id.into(), result: result.into(), expected: expected.clone(), note: Some("checked".into()), until: None,
        };
        let node = json!(baak.node("p", "service:billing").await.unwrap());
        let seen = read(&node);
        record_review(&baak, "p", decide("service:billing", "unchanged", &seen), "ana".into()).await.unwrap();
        let after = baak.node("p", "service:billing").await.unwrap();
        assert_eq!(after.cycle.reviews, 1);
        assert_eq!(after.cycle.history.last().unwrap().by.as_deref(), Some("ana"));
        // the second session still has the first reading
        let late = record_review(&baak, "p", decide("service:billing", "invalid", &seen), "bia".into()).await.unwrap_err();
        assert_eq!(late.code, "CONFLICT");
        assert_eq!(late.extra.as_ref().unwrap()["current"]["cycle"]["reviews"], 1);
        assert_eq!(json!(baak.node("p", "service:billing").await.unwrap()), json!(after), "nothing was written");
        // an edit is also a change of what was read
        let seen = read(&json!(after));
        baak.update_node("p", "service:billing", baak_core::ops::NodePatch { summary: Some("bills customers".into()), ..Default::default() }, &meta).await.unwrap();
        assert_eq!(record_review(&baak, "p", decide("service:billing", "unchanged", &seen), "bia".into()).await.unwrap_err().code, "CONFLICT");
        let seen = read(&json!(baak.node("p", "service:billing").await.unwrap()));
        record_review(&baak, "p", decide("service:billing", "changed", &seen), "bia".into()).await.unwrap();
        // relations follow the same rule, and bounding when a statement held needs the date and the reason
        let edge = "service:billing|publishes|event:invoice-issued";
        let (graph, _) = baak.graph("p").await.unwrap();
        let seen = read(&json!(graph.edge(edge)));
        let bound = |note: Option<&str>, until: Option<&str>| ReviewRequest {
            id: edge.into(), result: "bounded".into(), expected: seen.clone(), note: note.map(Into::into), until: until.map(Into::into),
        };
        assert_eq!(record_review(&baak, "p", bound(Some("replaced"), None), "ana".into()).await.unwrap_err().code, "INVALID");
        assert_eq!(record_review(&baak, "p", bound(None, Some("2026-01-01")), "ana".into()).await.unwrap_err().code, "VALIDADE_SEM_NOTA");
        record_review(&baak, "p", bound(Some("replaced"), Some("2026-01-01")), "ana".into()).await.unwrap();
        let (graph, _) = baak.graph("p").await.unwrap();
        assert!(json!(graph.edge(edge)).to_string().contains("2026-01-01"));
        // without what was read there is nothing to compare: refused
        assert_eq!(record_review(&baak, "p", decide("service:billing", "unchanged", &json!({})), "ana".into()).await.unwrap_err().code, "INVALID");
    }

    /// grafo-conhecimento/ontologia: the catalog in /schema, the verbs of baak_neighbors (MCP and CLI read the same
    /// `read_neighbors`) and the verb of an edge in baak_show agree; a link outside the expected types is written
    /// with a warning; an edge outside them stays readable and revalidable.
    #[tokio::test]
    async fn relation_catalog_is_the_same_in_every_read_and_only_warns() {
        let store = baak_store::open("sqlite::memory:", OpenOptions::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &baak_core::Schema::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        let meta = baak_engine::WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        };
        let batch = json!([
            {"op":"create_node","type":"service","title":"Billing","summary":"bills","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"fixture"},
            {"op":"create_node","type":"event","title":"Invoice issued","summary":"event","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"fixture"},
            {"op":"create_node","type":"decision","title":"Bill monthly","summary":"decision","sources":[{"kind":"conversation","reference":"t"}],"isolatedAllowed":"fixture"}
        ]);
        let ops: Vec<baak_engine::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &meta, false).await.ok().unwrap();
        let edge = |from: &str, kind: &str, to: &str| baak_core::ops::NewEdge {
            from: from.into(),
            kind: kind.into(),
            to: to.into(),
            description: "test relation".into(),
            proximity: None,
            sources: vec![],
            note: None,
            validity: None,
        };
        let type_warning = |w: &[String]| w.iter().any(|w| w.contains("persists-to") || w.contains("'consumes'"));
        // dentro: service publishes event
        let inside = baak
            .link("p", edge("service:billing", "publishes", "event:invoice-issued"), &meta)
            .await
            .unwrap();
        assert!(!type_warning(&inside.warnings), "{:?}", inside.warnings);
        // fora: a decision cannot persist to an event, but the edge is written
        let outside = baak
            .link("p", edge("decision:bill-monthly", "persists-to", "event:invoice-issued"), &meta)
            .await
            .unwrap();
        assert!(outside.created);
        assert!(type_warning(&outside.warnings), "{:?}", outside.warnings);

        let Json(schema) = schema(State(baak.clone()), Path("p".into())).await.ok().unwrap();
        let from_route = |kind: &str| {
            schema["relations"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] == kind)
                .cloned()
                .unwrap()
        };
        assert_eq!(from_route("consumes")["inverse"], "consumed-by");
        let hood = baak
            .read_neighbors(
                "p",
                "event:invoice-issued",
                &baak_engine::NeighborOptions { depth: 1, ..Default::default() },
                &Default::default(),
            )
            .await
            .unwrap();
        for kind in ["publishes", "persists-to"] {
            assert_eq!(hood["verbs"][kind], from_route(kind), "{kind}");
        }
        let shown = baak
            .item_details("p", "decision:bill-monthly|persists-to|event:invoice-issued")
            .await
            .unwrap();
        assert_eq!(shown["verb"], from_route("persists-to"));
        // legado: the edge outside the expected types is revalidated without error
        baak.revalidate(
            "p",
            "decision:bill-monthly|persists-to|event:invoice-issued",
            baak_core::ReviewResult::Unchanged,
            &meta,
        )
        .await
        .unwrap();
    }
}

async fn stats(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<baak_engine::Stats> {
    Ok(Json(baak.stats(&p).await?))
}

async fn offline(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    let (database, cursor, version) = tokio::try_join!(
        baak.store().project_cache_identity(&p),
        baak.store().sync_cursor(&p),
        baak.store().read_version(&p)
    )
    .map_err(store_error)?;
    let journal = baak.store().journal(&p, 10000).await.map_err(store_error)?;
    let (contracts, specs) = baak
        .changes_read(&p, |tx| Ok((tx.all_changes()?, tx.read_specs()?)))
        .await?;
    let (project, (graph, revision), schema, ids, canvases, home, queries) = tokio::try_join!(
        baak.project(&p),
        baak.graph(&p),
        baak.schema_view(&p),
        baak.id_map(&p),
        baak.canvases(&p),
        baak.home(&p, 14),
        baak.queries(&p)
    )?;
    let projected = crate::legacy_view::graph(&graph, None, Some(json!(ids)))?;
    let docs = canvases.into_iter().map(|(_, doc)| doc).collect::<Vec<_>>();
    let (index, texts) = crate::legacy_view::canvas_indexes(&docs, &projected, &ids);
    if cursor != baak.store().sync_cursor(&p).await.map_err(store_error)?
        || version != baak.store().read_version(&p).await.map_err(store_error)?
    {
        return Err(BaakError::new("CONFLICT", "project changed during download").into());
    }
    Ok(Json(json!({
        "database":database,"cursor":cursor,"journal":journal,"contracts":contracts,"specs":specs,
        "project": project, "generation": version.1, "schema": schema, "idMap": ids,
        "graph": {"revision":revision, "nodes":graph.nodes, "edges":graph.edges, "tasks":graph.tasks},
        "canvasIndex": index, "canvasTexts": texts, "documents": docs, "home": home, "queries": queries
    })))
}

async fn version(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    let (revision, generation) = baak.store().read_version(&p).await.map_err(store_error)?;
    Ok(Json(
        json!({"revision": revision, "generation": generation}),
    ))
}

async fn schema(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    Ok(Json(baak.schema_view(&p).await?))
}

async fn graph(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<serde_json::Value> {
    let (g, revision) = baak.graph(&p).await?;
    let start = std::time::Instant::now();
    let value =
        json!({ "revision": revision, "nodes": g.nodes, "edges": g.edges, "tasks": g.tasks });
    tracing::debug!(
        graph_value_us = start.elapsed().as_micros() as u64,
        "graph JSON value built"
    );
    Ok(Json(value))
}

#[derive(Deserialize)]
struct GraphPageQuery {
    #[serde(default)]
    offset: u32,
    #[serde(default)]
    preview: bool,
}

async fn graph_page(
    State(baak): State<Baak>,
    Path(project): Path<String>,
    Query(query): Query<GraphPageQuery>,
) -> ApiResult<Value> {
    let mut page = baak
        .store()
        .graph_page(&project, query.offset as usize)
        .await
        .map_err(store_error)?;
    if query.preview && page.next_offset.is_some() {
        for node in &mut page.graph.nodes {
            node.details = None;
            node.cycle.history.clear();
            node.cycle.suspect_by.clear();
            node.cycle.divergences.clear();
            // Preserve repository and source quality filters during the preview.
            for source in &mut node.sources {
                source.path = None;
                source.lines = None;
                source.hash = None;
                source.commit = None;
                source.reference = None;
                source.url = None;
                source.at = None;
            }
            node.extra.clear();
        }
        for edge in &mut page.graph.edges {
            edge.extra.clear();
            edge.description.clear();
            edge.sources.clear();
            edge.cycle.history.clear();
            edge.cycle.suspect_by.clear();
            edge.cycle.divergences.clear();
        }
    }
    Ok(Json(json!({
        "revision": page.revision, "nodes": page.graph.nodes, "edges": page.graph.edges,
        "tasks": page.graph.tasks, "totalNodes": page.total_nodes, "nextOffset": page.next_offset,
    })))
}

async fn node(
    State(baak): State<Baak>,
    Path((p, id)): Path<(String, String)>,
) -> ApiResult<baak_core::Node> {
    Ok(Json(baak.node(&p, &id).await?))
}

/// A node or an edge (`from|type|to`) with what is calculated on read: effective status, how the
/// relation was recorded, the validity reading and the type suggestion (grafo-conhecimento/confianca).
async fn item(
    State(baak): State<Baak>,
    Path((p, id)): Path<(String, String)>,
) -> ApiResult<serde_json::Value> {
    Ok(Json(baak.item_details(&p, &id).await?))
}

#[derive(Deserialize)]
struct PathsQuery {
    from: String,
    to: String,
    max: Option<u32>,
}

/// Recorded paths between two nodes (visualizador/selecao#caminho-entre-dois), the same `Baak::paths` of the MCP and CLI.
async fn paths(State(baak): State<Baak>, Path(p): Path<String>, Query(q): Query<PathsQuery>) -> ApiResult<serde_json::Value> {
    Ok(Json(baak.paths(&p, &q.from, &q.to, q.max).await?))
}

// ------------------------------------------------------------------ grafo-conhecimento/consultas

async fn queries(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    Ok(Json(json!(baak.queries(&p).await?)))
}

async fn query(State(baak): State<Baak>, Path((p, id)): Path<(String, String)>) -> ApiResult<Value> {
    Ok(Json(json!(baak.query(&p, &id).await?)))
}

/// Saving is a write from the viewer: same-origin with `x-baak-sync`, as the sync push.
async fn save_query(
    State(baak): State<Baak>,
    Extension(ViewerActor(actor)): Extension<ViewerActor>,
    Path(p): Path<String>,
    h: axum::http::HeaderMap,
    ExtractJson(body): ExtractJson<Value>,
) -> axum::response::Response {
    if !super::sync::allowed(&h) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    match baak.save_query(&p, body, Some(&actor)).await {
        Ok(q) => Json(json!(q)).into_response(),
        Err(e) => super::ApiError(e).into_response(),
    }
}

async fn delete_query(
    State(baak): State<Baak>,
    Path((p, id)): Path<(String, String)>,
    h: axum::http::HeaderMap,
) -> axum::response::Response {
    if !super::sync::allowed(&h) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    match baak.delete_query(&p, &id).await {
        Ok(removed) => Json(json!({"removed": removed})).into_response(),
        Err(e) => super::ApiError(e).into_response(),
    }
}

async fn run_query(State(baak): State<Baak>, Path((p, id)): Path<(String, String)>) -> ApiResult<Value> {
    Ok(Json(baak.run_query(&p, &id).await?))
}

#[derive(Deserialize)]
struct WhatIfQuery {
    objeto: String,
    operacao: String,
    /// changed fields separated by commas
    campos: Option<String>,
}

impl WhatIfQuery {
    fn fields(&self) -> Vec<String> {
        csv(self.campos.clone())
    }
}

/// A discardable simulation: nothing is written.
async fn what_if(State(baak): State<Baak>, Path(p): Path<String>, Query(q): Query<WhatIfQuery>) -> ApiResult<Value> {
    Ok(Json(baak.what_if(&p, &q.objeto, &q.operacao, &q.fields()).await?))
}

/// The simulation as a draft contract checked by `baak_change_create` simulate; nothing is written.
async fn what_if_draft(
    State(baak): State<Baak>,
    Extension(ViewerActor(actor)): Extension<ViewerActor>,
    Path(p): Path<String>,
    Query(q): Query<WhatIfQuery>,
) -> ApiResult<Value> {
    let meta = baak_engine::WriteMeta { by: Some(actor), ..Default::default() };
    Ok(Json(baak.what_if_draft(&p, &q.objeto, &q.operacao, &q.fields(), &meta).await?))
}

#[derive(Deserialize)]
struct UsageQuery {
    /// window in days (default 30, at most what the telemetry keeps)
    dias: Option<i64>,
}

/// How agents use the graph: uses per item, sessions and searches without an answer (`Baak::usage_trail`).
async fn usage(State(baak): State<Baak>, Path(p): Path<String>, Query(q): Query<UsageQuery>) -> ApiResult<Value> {
    Ok(Json(baak.usage_trail(&p, q.dias.unwrap_or(30)).await?))
}

#[derive(Deserialize)]
struct UsageSessionQuery {
    id: String,
}

/// What one session read and wrote (`Baak::usage_session`).
async fn usage_session(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<UsageSessionQuery>,
) -> ApiResult<Value> {
    Ok(Json(baak.usage_session(&p, &q.id).await?))
}

#[derive(Deserialize)]
struct HandoffQuery {
    /// node ids separated by commas
    sel: String,
    pergunta: Option<String>,
    desde: Option<String>,
}

/// The question package of a selection (agentes/delegacao#pacote-da-selecao), the same as baak_context with `selection`.
async fn handoff(State(baak): State<Baak>, Path(p): Path<String>, Query(q): Query<HandoffQuery>) -> ApiResult<serde_json::Value> {
    let selection: Vec<String> = q.sel.split(',').map(str::to_string).collect();
    let since = match q.desde.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        None => None,
        Some(v) => Some(
            baak_core::time::parse(v).map_err(|_| baak_core::BaakError::invalid(format!("invalid instant: {v:?}")).at("desde"))?,
        ),
    };
    Ok(Json(baak.handoff(&p, &selection, q.pergunta.as_deref(), since).await?))
}

async fn neighbors(
    State(baak): State<Baak>,
    Path((p, id)): Path<(String, String)>,
    Query(d): Query<Depth>,
) -> ApiResult<baak_engine::Neighborhood> {
    Ok(Json(
        baak.neighbors(&p, &id, d.depth.unwrap_or(1).min(3)).await?,
    ))
}

#[derive(serde::Deserialize)]
struct ReferencesQuery {
    id: String,
    kind: Option<String>,
}

/// Who cites a node, canvas, Change, capability or requirement (`Baak::references`, same answer as `baak_references`).
async fn references(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<ReferencesQuery>,
) -> ApiResult<Value> {
    Ok(Json(baak.references(&p, &q.id, q.kind.as_deref()).await?))
}

async fn search(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<Value> {
    let mode = q.mode.unwrap_or_default();
    let o = SearchOptions {
        limit: q.limit.unwrap_or(20).min(200),
        types: csv(q.types),
        tags: csv(q.tags),
        domains: csv(q.domains),
        include_obsolete: q.obsolete,
        mode,
        natures: csv(q.natures)
            .iter()
            .map(|n| {
                n.parse()
                    .map_err(|e: String| BaakError::invalid(e).at("natures"))
            })
            .collect::<Result<_, _>>()?,
        repos: csv(q.repos),
        statuses: csv(q.statuses),
        authors: csv(q.authors),
        task: q.task,
        ..Default::default()
    };
    if q.facets {
        return Ok(Json(baak.search_view(&p, &q.q, &o).await?));
    }
    let report = baak.search_report(&p, &q.q, &o).await?;
    Ok(Json(if mode == SearchMode::Lexical {
        json!(report.results)
    } else {
        json!(report)
    }))
}

async fn pending(
    State(baak): State<Baak>,
    Path(p): Path<String>,
) -> ApiResult<Vec<baak_engine::PendingItem>> {
    Ok(Json(baak.pending(&p).await?))
}

async fn review_summary(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    Ok(Json(baak.review_summary(&p).await?))
}

/// A decision taken in the viewer. `expected` is the item as the person read it: a review that arrives after another
/// one (or after an edit) answers 409 with the current item and writes nothing.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ReviewRequest {
    id: String,
    /// `unchanged`, `changed`, `invalid` or `bounded` (then `until` and `note` are required)
    result: String,
    expected: Value,
    note: Option<String>,
    until: Option<String>,
}

async fn review(
    State(baak): State<Baak>,
    Extension(ViewerActor(actor)): Extension<ViewerActor>,
    Path(p): Path<String>,
    h: axum::http::HeaderMap,
    ExtractJson(body): ExtractJson<ReviewRequest>,
) -> axum::response::Response {
    if !super::sync::allowed(&h) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    match record_review(&baak, &p, body, actor).await {
        Ok(out) => Json(out).into_response(),
        Err(e) => super::ApiError(e).into_response(),
    }
}

async fn record_review(baak: &Baak, p: &str, body: ReviewRequest, by: String) -> baak_core::Result<Value> {
    let decision = if body.result == "bounded" {
        let until = body.until.filter(|v| !v.trim().is_empty());
        baak_engine::ReadDecision::HeldUntil(until.ok_or_else(|| BaakError::invalid("missing date").at("until"))?)
    } else {
        baak_engine::ReadDecision::Result(
            serde_json::from_value(json!(body.result)).map_err(|_| BaakError::invalid("unknown result").at("result"))?,
        )
    };
    let note = body.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let meta = baak_engine::WriteMeta { by: Some(by), note, ..Default::default() };
    let out = baak.review_expected(p, &body.id, &decision, &body.expected, &meta).await?;
    let (graph, _) = baak.graph(p).await?;
    let item = graph.node(&body.id).map(|n| json!(n)).or_else(|| graph.edge(&body.id).map(|e| json!(e)));
    Ok(json!({"id": body.id, "item": item, "propagated": out.propagated, "withdrawn": out.withdrawn, "obsoletedEdges": out.obsoleted_edges, "warnings": out.warnings}))
}

/// What concluded Changes left to review, still open (`Baak::change_reviews`; changes#revisao-apos-conclusao).
async fn pending_changes(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Vec<Value>> {
    Ok(Json(baak.change_reviews(&p).await?))
}

#[derive(Deserialize)]
struct JournalQuery {
    limit: Option<u32>,
    /// start of the window: RFC 3339, `YYYY-MM-DD` or a relative duration (`24h`, `7d`, `2w`)
    since: Option<String>,
    /// end of the window (exclusive), same formats as `since`
    until: Option<String>,
    /// visualizador/diario#seguir-objeto: only the events of a node (and its direct relations), an edge, a Change or
    /// a requirement (`capability#requirement`: its Changes and the nodes it cites)
    objeto: Option<String>,
}

/// Newest first. Without `since`/`until` it returns the latest `limit` writes.
async fn journal(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<JournalQuery>,
) -> ApiResult<Vec<baak_core::JournalEntry>> {
    let limit = q.limit.unwrap_or(50).min(5000) as usize;
    if let Some(object) = q.objeto.as_deref().map(str::trim).filter(|o| !o.is_empty()) {
        let now = baak_core::time::now();
        let since = period_bound(q.since.as_deref(), false, now).map_err(|e| e.at("since"))?;
        let until = period_bound(q.until.as_deref(), true, now).map_err(|e| e.at("until"))?;
        let (_, entries) = baak.object_journal(&p, object, since, until, limit).await.map_err(|e| e.at("objeto"))?;
        return Ok(Json(entries));
    }
    if q.since.is_none() && q.until.is_none() {
        return Ok(Json(baak.journal(&p, limit as u32).await?));
    }
    let now = baak_core::time::now();
    let since = period_bound(q.since.as_deref(), false, now).map_err(|e| e.at("since"))?;
    let until = period_bound(q.until.as_deref(), true, now).map_err(|e| e.at("until"))?;
    baak.project(&p).await?;
    let mut entries = baak
        .store()
        .journal_range(&p, since, until)
        .await
        .map_err(store_error)?;
    entries.reverse();
    entries.truncate(limit);
    Ok(Json(entries))
}

async fn documents(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<DocQuery>,
) -> ApiResult<Vec<baak_store::DocumentMeta>> {
    baak.project(&p).await?;
    Ok(Json(
        baak.store()
            .list_documents(&p, q.kind.as_deref())
            .await
            .map_err(store_error)?,
    ))
}

async fn document(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<DocQuery>,
) -> ApiResult<baak_store::Document> {
    let (Some(kind), Some(id)) = (q.kind, q.id) else {
        return Err(BaakError::invalid("kind and id are required").into());
    };
    let doc = baak
        .store()
        .get_document(&p, &kind, &id)
        .await
        .map_err(store_error)?;
    Ok(Json(doc.ok_or_else(|| {
        BaakError::not_found(format!("document not found: {kind}/{id}"))
    })?))
}

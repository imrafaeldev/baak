//! `/api/...`: the JSON API consumed by the PWA and the desktop app.

use axum::extract::{Json as ExtractJson, Path, Query, State};
use axum::routing::{get, post};
use axum::response::IntoResponse;
use axum::Router;
use baak_core::BaakError;
use baak_engine::{Baak, SearchMode, SearchOptions, store_error};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiResult, TimedJson as Json, period_bound};

/// Every `/api` route; the state is the engine.
pub fn router() -> Router<Baak> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/locale", get(locale))
        .route("/api/auth/session", get(auth_session))
        .route("/api/auth/login", post(auth_login))
        .route("/api/auth/logout", post(auth_logout))
        .route("/api/projects", get(projects))
        .route("/api/projects/{p}", get(stats))
        .route("/api/projects/{p}/offline", get(offline))
        .route("/api/projects/{p}/version", get(version))
        .route("/api/projects/{p}/schema", get(schema))
        .route("/api/projects/{p}/graph", get(graph))
        .route("/api/projects/{p}/graph/page", get(graph_page))
        .route("/api/projects/{p}/nodes/{id}", get(node))
        .route("/api/projects/{p}/nodes/{id}/neighbors", get(neighbors))
        .route("/api/projects/{p}/search", get(search))
        .route("/api/projects/{p}/pending", get(pending))
        .route("/api/projects/{p}/journal", get(journal))
        .route("/api/projects/{p}/documents", get(documents))
        .route("/api/projects/{p}/document", get(document))
        .merge(super::data::router())
        .merge(super::sync::router())
}

async fn locale() -> axum::Json<Value> {
    let setup = baak_engine::harness::setup::SetupStore::new(baak_engine::harness::HarnessEnv::from_process());
    let language = setup.read().ok().flatten().and_then(|setup| setup.language);
    axum::Json(json!({ "language": language }))
}

#[derive(Deserialize)]
struct Login {
    user: String,
    password: String,
}

async fn auth_session(request: axum::extract::Request) -> axum::response::Response {
    let config = crate::auth::Config::from_env();
    let authenticated = config.as_ref().is_none_or(|config| config.valid_cookie(&request));
    let account = config.as_ref().filter(|_| authenticated).map(|c| c.user.as_str());
    axum::Json(json!({ "authenticated": authenticated, "account": account })).into_response()
}

async fn auth_login(ExtractJson(login): ExtractJson<Login>) -> axum::response::Response {
    let Some(config) = crate::auth::Config::from_env() else {
        return (
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            axum::Json(json!({"error": {"code": "AUTH_NOT_CONFIGURED", "message": "autenticação não configurada"}})),
        ).into_response();
    };
    if config.valid_credentials(&login.user, &login.password) {
        crate::auth::login(&config)
    } else {
        (
            axum::http::StatusCode::UNAUTHORIZED,
            axum::Json(json!({"error": {"code": "AUTH_INVALID", "message": "usuário ou senha inválidos"}})),
        ).into_response()
    }
}

async fn auth_logout() -> axum::response::Response {
    crate::auth::logout()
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
        json!({ "ok": true, "backend": baak.store().backend(), "version": env!("CARGO_PKG_VERSION") }),
    )
}

#[derive(Deserialize)]
struct ProjectsQuery {
    #[serde(default)]
    light: bool,
}

async fn projects(State(baak): State<Baak>, Query(query): Query<ProjectsQuery>) -> ApiResult<Vec<Value>> {
    if query.light {
        return Ok(Json(baak.projects().await?.into_iter().map(|p| json!(p)).collect()));
    }
    Ok(Json(super::data::project_summaries(&baak).await?))
}

#[cfg(test)]
mod project_tests {
    use super::*;
    use baak_store::OpenOptions;

    #[tokio::test]
    async fn light_projects_preserves_existing_summary_contract() {
        let store = baak_store::open("sqlite::memory:", OpenOptions::default()).await.unwrap();
        store.create_project("example", None, &baak_core::Schema::default()).await.unwrap();
        let baak = Baak::new(store);
        let Json(light) = projects(State(baak.clone()), Query(ProjectsQuery { light: true })).await.ok().unwrap();
        let Json(full) = projects(State(baak), Query(ProjectsQuery { light: false })).await.ok().unwrap();
        assert_eq!(light[0]["name"], "example");
        assert!(light[0].get("nodes").is_none());
        assert_eq!(full[0]["name"], light[0]["name"]);
        assert_eq!(full[0]["nodes"], 0);
        assert_eq!(full[0]["canvases"], 0);
    }
}

async fn stats(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<baak_engine::Stats> {
    Ok(Json(baak.stats(&p).await?))
}

async fn offline(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    let (database,cursor,version)=tokio::try_join!(baak.store().cache_identity(),baak.store().sync_cursor(&p),baak.store().read_version(&p)).map_err(store_error)?;
    let journal=baak.store().journal(&p,10000).await.map_err(store_error)?;
    let (contracts, specs)=baak.changes_read(&p,|tx|Ok((tx.all_changes()?,tx.read_specs()?))).await?;
    let (project, (graph, revision), schema, ids, canvases, home) = tokio::try_join!(
        baak.project(&p), baak.graph(&p), baak.schema(&p), baak.id_map(&p), baak.canvases(&p), baak.home(&p, 14)
    )?;
    let projected = crate::legacy_view::graph(&graph, None, Some(json!(ids)))?;
    let docs = canvases.into_iter().map(|(_, doc)| doc).collect::<Vec<_>>();
    let (index, texts) = crate::legacy_view::canvas_indexes(&docs, &projected);
    if cursor!=baak.store().sync_cursor(&p).await.map_err(store_error)? || version != baak.store().read_version(&p).await.map_err(store_error)? {
        return Err(BaakError::new("CONFLICT", "project changed during download").into());
    }
    Ok(Json(json!({
        "database":database,"cursor":cursor,"journal":journal,"contracts":contracts,"specs":specs,
        "project": project, "generation": version.1, "schema": schema, "idMap": ids,
        "graph": {"revision":revision, "nodes":graph.nodes, "edges":graph.edges, "tasks":graph.tasks},
        "canvasIndex": index, "canvasTexts": texts, "documents": docs, "home": home
    })))
}

async fn version(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    let (revision, generation) = baak.store().read_version(&p).await.map_err(store_error)?;
    Ok(Json(json!({"revision": revision, "generation": generation})))
}

async fn schema(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<baak_core::Schema> {
    Ok(Json(baak.schema(&p).await?))
}

async fn graph(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<serde_json::Value> {
    let (g, revision) = baak.graph(&p).await?;
    let start = std::time::Instant::now();
    let value = json!({ "revision": revision, "nodes": g.nodes, "edges": g.edges, "tasks": g.tasks });
    tracing::debug!(graph_value_us = start.elapsed().as_micros() as u64, "graph JSON value built");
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
    let mut page = baak.store().graph_page(&project, query.offset as usize).await.map_err(store_error)?;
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

async fn neighbors(
    State(baak): State<Baak>,
    Path((p, id)): Path<(String, String)>,
    Query(d): Query<Depth>,
) -> ApiResult<baak_engine::Neighborhood> {
    Ok(Json(
        baak.neighbors(&p, &id, d.depth.unwrap_or(1).min(3)).await?,
    ))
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

#[derive(Deserialize)]
struct JournalQuery {
    limit: Option<u32>,
    /// start of the window: RFC 3339, `YYYY-MM-DD` or a relative duration (`24h`, `7d`, `2w`)
    since: Option<String>,
    /// end of the window (exclusive), same formats as `since`
    until: Option<String>,
}

/// Newest first. Without `since`/`until` it returns the latest `limit` writes.
async fn journal(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<JournalQuery>,
) -> ApiResult<Vec<baak_core::JournalEntry>> {
    let limit = q.limit.unwrap_or(50).min(5000) as usize;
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

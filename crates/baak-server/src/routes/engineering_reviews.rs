//! Viewer API for saved engineering reviews and explicit decisions.

use axum::Router;
use axum::extract::{Json, Path, Query, Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use baak_engine::Baak;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{ApiResult, TimedJson, sync};

pub(crate) fn router() -> Router<Baak> {
    Router::new()
        .route("/api/projects/{p}/engineering-reviews", get(list))
        .route("/api/projects/{p}/engineering-reviews/{id}", get(detail))
        .route(
            "/api/projects/{p}/engineering-reviews/{id}/context",
            get(context),
        )
        .route(
            "/api/projects/{p}/engineering-reviews/{id}/propose",
            post(propose),
        )
        .route(
            "/api/projects/{p}/engineering-reviews/{id}/validate",
            post(validate),
        )
        .route_layer(middleware::from_fn(policy))
}

async fn policy(request: Request, next: Next) -> Response {
    let mut response = if request.method() == Method::POST && !sync::allowed(request.headers()) {
        StatusCode::FORBIDDEN.into_response()
    } else {
        next.run(request).await
    };
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(Deserialize)]
struct Filters {
    change: Option<String>,
    spec: Option<String>,
    node: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
}

async fn list(
    State(baak): State<Baak>,
    Path(project): Path<String>,
    Query(q): Query<Filters>,
) -> ApiResult<Value> {
    call(
        &baak,
        &project,
        "list",
        json!({
            "change": q.change, "spec": q.spec, "node": q.node, "offset": q.offset, "limit": q.limit
        }),
    )
    .await
}

async fn detail(
    State(baak): State<Baak>,
    Path((project, id)): Path<(String, String)>,
) -> ApiResult<Value> {
    call(&baak, &project, "get", json!({"id": id})).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    run_id: Option<String>,
    repo: Option<String>,
    path: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    check_stale: Option<bool>,
}

async fn context(
    State(baak): State<Baak>,
    Path((project, id)): Path<(String, String)>,
    Query(q): Query<Context>,
) -> ApiResult<Value> {
    call(
        &baak,
        &project,
        "context",
        json!({
            "id": id,
            "runId": q.run_id,
            "repo": q.repo,
            "path": q.path,
            "offset": q.offset,
            "limit": q.limit,
            "checkStale": q.check_stale.unwrap_or(false),
        }),
    )
    .await
}

async fn propose(
    State(baak): State<Baak>,
    Path((project, id)): Path<(String, String)>,
    Json(mut input): Json<Map<String, Value>>,
) -> ApiResult<Value> {
    input.insert("id".into(), json!(id));
    call(&baak, &project, "propose", Value::Object(input)).await
}

async fn validate(
    State(baak): State<Baak>,
    Path((project, id)): Path<(String, String)>,
    Json(mut input): Json<Map<String, Value>>,
) -> ApiResult<Value> {
    input.insert("id".into(), json!(id));
    call(&baak, &project, "validate", Value::Object(input)).await
}

async fn call(baak: &Baak, project: &str, action: &str, input: Value) -> ApiResult<Value> {
    Ok(TimedJson(
        baak.engineering_review(project, action, &input).await?,
    ))
}

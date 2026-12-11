//! HTTP routes, one module per area:
//!
//! - [`api`]: the JSON API under `/api` (`Router<Baak>`).
//! - [`live`]: `/live/{project}/{*asset}` and `/snapshot/{project}/{*asset}`, the original viewer's
//!   data. The wildcard dispatches to one handler per asset area ([`canvas`], [`graph`],
//!   [`journal`]) and falls through to [`viewer`] (its static files). A new asset (`inicio.json`,
//!   `roadmap.json`, `changes/...`, `tarefa/...`) is a new module plus one line in `live.rs`.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use baak_core::BaakError;
use baak_engine::{Baak, store_error};
use serde_json::json;

pub mod api;
mod canvas;
pub(crate) mod data;
mod graph;
mod journal;
pub mod live;
mod viewer;

pub struct ApiError(pub(crate) BaakError);

impl From<BaakError> for ApiError {
    fn from(e: BaakError) -> Self {
        ApiError(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self.0.code.as_str() {
            "NOT_FOUND" | "TASK_UNKNOWN" | "TASK_DESCONHECIDA" => StatusCode::NOT_FOUND,
            "CONFLICT" => StatusCode::CONFLICT,
            "INVALID" => StatusCode::BAD_REQUEST,
            "SOURCE_FORBIDDEN" => StatusCode::FORBIDDEN,
            code if code.ends_with("_INEXISTENTE")
                || code.ends_with("_NAO_ENCONTRADA")
                || code.ends_with("_NAO_ENCONTRADO") =>
            {
                StatusCode::NOT_FOUND
            }
            code if code.ends_with("_INVALIDO") || code.ends_with("_INVALIDA") => {
                StatusCode::BAD_REQUEST
            }
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({ "error": self.0 }))).into_response()
    }
}

pub(crate) type ApiResult<T> = Result<Json<T>, ApiError>;

pub(crate) fn period_bound(
    value: Option<&str>,
    end: bool,
    now: baak_core::time::Timestamp,
) -> Result<Option<baak_core::time::Timestamp>, BaakError> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) => baak_core::time::period_bound(v, end, now).map(Some),
    }
}

/// `Cache-Control: no-store` plus a JSON body: how the live viewer data is answered.
pub(crate) fn no_store_json(body: serde_json::Value) -> Response {
    (
        [(axum::http::header::CACHE_CONTROL, "no-store")],
        Json(body),
    )
        .into_response()
}

/// The imported graph as the legacy viewer sees it, rebuilt from the current database.
pub(crate) async fn projected_graph(baak: &Baak, project: &str) -> Result<serde_json::Value, ApiError> {
    let (graph, _) = baak.graph(project).await?;
    let mut originals = Vec::new();
    for name in ["graph.json", "id-map"] {
        let doc = baak
            .store()
            .get_document(project, "legacy", name)
            .await
            .map_err(store_error)?;
        originals.push(match doc {
            Some(doc) => Some(
                serde_json::from_str(&doc.body)
                    .map_err(|_| BaakError::new("STORAGE", "invalid legacy import document"))?,
            ),
            None => None,
        });
    }
    Ok(crate::legacy_view::graph(
        &graph,
        originals.remove(0),
        originals.remove(0),
    )?)
}

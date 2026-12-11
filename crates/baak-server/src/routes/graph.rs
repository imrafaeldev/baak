//! The graph and schema of the viewer: rebuilt from the database in `/live/`, as imported in
//! `/snapshot/`.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use baak_engine::store_error;

use super::canvas::json_document;
use super::live::Asset;
use super::{ApiError, no_store_json, projected_graph};
use crate::legacy_view;

pub(crate) async fn handle(req: &Asset<'_>) -> Option<Response> {
    let (baak, project) = (req.baak, req.project);
    match req.path {
        "graph.json" | "schema.json" if req.live => Some(if req.path == "graph.json" {
            match projected_graph(baak, project).await {
                Ok(graph) => no_store_json(graph),
                Err(e) => e.into_response(),
            }
        } else {
            match baak.schema(project).await {
                Ok(schema) => no_store_json(legacy_view::schema(&schema)),
                Err(e) => ApiError(e).into_response(),
            }
        }),
        "graph.json" | "schema.json" => Some(
            match baak.store().get_document(project, "legacy", req.path).await {
                Ok(Some(doc)) => json_document(doc.body),
                Ok(None) => StatusCode::NOT_FOUND.into_response(),
                Err(e) => ApiError(store_error(e)).into_response(),
            },
        ),
        _ => None,
    }
}

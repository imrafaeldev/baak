use std::io;
use std::path::Path;

use axum::extract::{Extension, Path as RoutePath};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use baak_engine::Baak;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::auth::{Auth, ViewerActor};

#[derive(Clone)]
pub(crate) struct ExampleProject(pub Option<String>);

pub(crate) fn router() -> Router<Baak> {
    Router::new()
        .route("/api/viewer/tours", get(metadata))
        .route("/api/viewer/tours/{screen}/claim", post(claim))
}

fn no_store(body: Value) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

async fn metadata(
    Extension(auth): Extension<Auth>,
    example: Option<Extension<ExampleProject>>,
) -> Response {
    no_store(json!({
        "exampleProject": example.and_then(|Extension(example)| example.0),
        "scope": if auth.preference_dir().is_some() { "account" } else { "browser" },
    }))
}

async fn claim(
    Extension(auth): Extension<Auth>,
    Extension(ViewerActor(account)): Extension<ViewerActor>,
    RoutePath(screen): RoutePath<String>,
    headers: HeaderMap,
) -> Response {
    if !crate::routes::sync::allowed(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !matches!(
        screen.as_str(),
        "home"
            | "search"
            | "graph"
            | "canvas"
            | "tasks"
            | "changes"
            | "reviews"
            | "roadmap"
            | "specs"
            | "pending"
            | "journal"
    ) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(dir) = auth.preference_dir().map(Path::to_path_buf) else {
        return StatusCode::CONFLICT.into_response();
    };
    match tokio::task::spawn_blocking(move || claim_once(&dir, &account, &screen)).await {
        Ok(Ok(show)) => no_store(json!({ "show": show })),
        _ => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

fn claim_once(config: &Path, account: &str, screen: &str) -> io::Result<bool> {
    // Account names are data, and never become path components directly.
    let key = format!("{:x}", Sha256::digest(account.as_bytes()));
    let dir = config.join("viewer-tours").join(key);
    std::fs::create_dir_all(&dir)?;
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join(screen))
    {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_window_can_claim_an_account_screen() {
        let dir = tempfile::tempdir().unwrap();
        let claims = std::thread::scope(|scope| {
            let first = scope.spawn(|| claim_once(dir.path(), "shop-reader", "graph").unwrap());
            let second = scope.spawn(|| claim_once(dir.path(), "shop-reader", "graph").unwrap());
            (first.join().unwrap(), second.join().unwrap())
        });
        assert_ne!(claims.0, claims.1);
        assert!(!claim_once(dir.path(), "shop-reader", "graph").unwrap());
        assert!(claim_once(dir.path(), "shop-reader", "home").unwrap());
        assert!(claim_once(dir.path(), "other-reader", "graph").unwrap());
    }
}

//! The original viewer's own files: its HTML pages redirect to the web app, the static assets next to
//! them are still served.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use tower::ServiceExt;
use tower_http::services::ServeDir;

use super::live::Asset;

/// Pages of the original viewer that the web app opens at `/<project>/<page>` (see `redirectLegacyPage`).
const APP_PAGES: &[&str] = &[
    "index.html",
    "inicio.html",
    "canvas.html",
    "tarefa.html",
    "roadmap.html",
    "busca.html",
    "changes.html",
];

/// Where a legacy HTML page lives in the web app: the same address without the data prefix, so old links,
/// bookmarks and exported Markdown keep working and every served page follows the interface locale.
fn app_address(uri_path: &str, asset: &str, query: &str) -> String {
    let project = uri_path.split('/').nth(2).unwrap_or_default();
    if APP_PAGES.contains(&asset) {
        let query = if query.is_empty() {
            String::new()
        } else {
            format!("?{query}")
        };
        format!("/{project}/{asset}{query}")
    } else {
        format!("/#/p/{project}/home")
    }
}

/// Last resort of the wildcard: everything not claimed by a data area. HTML pages move to the web app;
/// the static assets stay for clients that still read them.
pub(crate) async fn serve(req: &Asset<'_>) -> Response {
    let (asset, viewer) = (req.path, req.viewer);
    if asset.ends_with(".html") && !asset.contains('/') {
        return Redirect::to(&app_address(req.uri_path, asset, req.query)).into_response();
    }
    // ServeDir rejects traversal in the requested path.
    let Some(path) = req.uri_path.splitn(4, '/').nth(3) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(req) = Request::builder()
        .uri(format!("/{path}"))
        .body(Body::empty())
    else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    match ServeDir::new(viewer).oneshot(req).await {
        Ok(response) => response.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::app_address;

    #[test]
    fn legacy_pages_open_in_the_web_app() {
        assert_eq!(
            app_address("/live/meu%20proj/canvas.html", "canvas.html", "id=a&rev=2"),
            "/meu%20proj/canvas.html?id=a&rev=2"
        );
        assert_eq!(
            app_address("/snapshot/baak/index.html", "index.html", ""),
            "/baak/index.html"
        );
        assert_eq!(
            app_address("/live/baak/home.html", "home.html", ""),
            "/#/p/baak/home"
        );
    }
}

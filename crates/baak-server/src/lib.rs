//! HTTP API consumed by the PWA and the desktop app. Read-only: agents write through MCP.
//!
//! | Route                                          | Returns                         |
//! |------------------------------------------------|---------------------------------|
//! | `GET /api/health`                              | backend name                    |
//! | `GET /api/projects`                            | projects                        |
//! | `GET /api/projects/{p}`                        | stats                           |
//! | `GET /api/projects/{p}/schema`                 | schema                          |
//! | `GET /api/projects/{p}/graph`                  | whole graph                     |
//! | `GET /api/projects/{p}/graph/page?offset=`     | graph seed and batches of 60    |
//! | `GET /api/projects/{p}/nodes/{id}`             | node                            |
//! | `GET /api/projects/{p}/nodes/{id}/neighbors`   | neighbourhood (`?depth=`)       |
//! | `GET /api/projects/{p}/search?q=`              | hits (`limit`, `types`, `tags`) |
//! | `GET /api/projects/{p}/pending`                | expired and suspect items       |
//! | `GET /api/projects/{p}/journal`                | writes, newest first (`limit`, `since`, `until`) |
//! | `GET /api/projects/{p}/daily-report`           | latest Daily Report and schedule |
//! | `PUT /api/projects/{p}/daily-report`           | update the per-project schedule |
//! | `GET /api/projects/{p}/documents`              | document list (`?kind=`)        |
//! | `GET /api/projects/{p}/document?kind=&id=`     | one document                    |
//!
//! Browser-facing safety (CORS limited to local origins, `Host` check against DNS rebinding,
//! `BAAK_ALLOWED_HOSTS` for tunnels) is described in [`Policy`].

use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::Request;
use axum::middleware::{Next, from_fn};
use axum::response::Response;
use axum::{Extension, Router};
use baak_engine::Baak;
use tower_http::services::{ServeDir, ServeFile};
use tracing::Instrument;

pub mod accounts;
mod auth;
mod catalog;
pub mod config_panel;
mod legacy_view;
mod read_cache;
mod routes;
mod security;
mod tours;

pub use security::Policy;

pub use routes::ApiError;

async fn trace_response(request: Request, next: Next) -> Response {
    let start = std::time::Instant::now();
    let method = request.method().clone();
    let path = request.uri().path().to_string();
    let span = tracing::debug_span!("http_request", %method, %path);
    let response = next.run(request).instrument(span).await;
    tracing::debug!(%method, %path, status = response.status().as_u16(),
        response_ms = start.elapsed().as_millis() as u64, "http response built");
    response
}

/// `canvas/indice.json` and `canvas/textos.json` of the legacy format, rebuilt from the current
/// canvases of `project`: what the search corpus reads.
pub async fn canvas_indexes(
    baak: &Baak,
    project: &str,
) -> Result<(Vec<serde_json::Value>, Vec<serde_json::Value>), baak_core::BaakError> {
    let graph = routes::projected_graph(baak, project)
        .await
        .map_err(|e| e.0)?;
    let docs: Vec<serde_json::Value> = baak
        .canvases(project)
        .await?
        .into_iter()
        .map(|(_, doc)| doc)
        .collect();
    let ids = baak.id_map(project).await?;
    Ok(legacy_view::canvas_indexes(&docs, &graph, &ids))
}

/// The API router, optionally serving a built PWA (`apps/web/dist`) as fallback (SPA routing).
///
/// Loopback only: see [`security`] and [`router_with`] to allow other `Host` names.
pub fn router(baak: Baak, static_dir: Option<PathBuf>, snapshot_dir: Option<PathBuf>) -> Router {
    router_with(baak, static_dir, snapshot_dir, Policy::default())
}

/// [`router`] with the extra `Host` names the server answers to (a tunnel's, for instance).
/// Every route sits behind the `Host` check; cross-origin reads are limited to local origins
/// and `GET`/`HEAD` (decision D6).
/// An embedded router needs the setup code because the listener address is unknown here.
pub fn router_with(
    baak: Baak,
    static_dir: Option<PathBuf>,
    snapshot_dir: Option<PathBuf>,
    policy: Policy,
) -> Router {
    let auth = match auth::Auth::from_process(true) {
        Ok(auth) => auth,
        Err(error) => {
            tracing::error!(%error, "could not initialize viewer authentication");
            return Router::new().fallback(|| async { axum::http::StatusCode::SERVICE_UNAVAILABLE });
        }
    };
    router_with_source_access(
        baak,
        static_dir,
        snapshot_dir,
        policy,
        std::env::var("BAAK_FONTES_REMOTAS").as_deref() == Ok("1"),
        auth,
    )
}

fn router_with_source_access(
    baak: Baak,
    static_dir: Option<PathBuf>,
    snapshot_dir: Option<PathBuf>,
    policy: Policy,
    source_access: bool,
    auth: auth::Auth,
) -> Router {
    let cache = read_cache::ReadCache::new(baak.clone());
    let app = routes::api::router()
        .layer(axum::middleware::from_fn_with_state(
            cache,
            read_cache::serve,
        ))
        .layer(tower_http::compression::CompressionLayer::new());
    let app = match snapshot_dir {
        Some(dir) => app.merge(routes::live::router()).layer(Extension(dir)),
        None => app,
    }
    .with_state(baak);
    let app = match static_dir.filter(|d| d.join("index.html").is_file()) {
        Some(dir) => app
            .fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(dir.join("index.html")))),
        None => app,
    };
    app.layer(Extension(source_access))
        .layer(Extension(auth.clone()))
        .layer(from_fn(request_locale))
        .layer(from_fn(trace_response))
        .layer(security::cors())
        .layer(from_fn(move |request, next| {
            auth::guard(auth.clone(), request, next)
        }))
        .layer(from_fn(move |request, next| {
            security::check_host(policy.clone(), request, next)
        }))
}

/// Serves the request in the locale it asks for (`X-Baak-Locale`, else `?lang=`): generated presentation text follows it.
async fn request_locale(request: axum::extract::Request, next: Next) -> axum::response::Response {
    let header = request
        .headers()
        .get("x-baak-locale")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let query = request.uri().query().and_then(|q| {
        q.split('&')
            .filter_map(|pair| pair.split_once('='))
            .find(|(k, _)| *k == "lang")
            .map(|(_, v)| v.to_owned())
    });
    let mut response = match header.or(query) {
        Some(asked) => {
            let locale = baak_core::locale::Locale::resolve(Some(&asked), None, None);
            baak_engine::harness::setup::with_request_locale(locale, next.run(request)).await
        }
        None => next.run(request).await,
    };
    response.headers_mut().append(
        axum::http::header::VARY,
        axum::http::HeaderValue::from_static("x-baak-locale"),
    );
    response
}

/// Binds and serves until the process ends; returns the bound address through `on_bound`.
pub async fn serve(
    baak: Baak,
    addr: SocketAddr,
    static_dir: Option<PathBuf>,
    snapshot_dir: Option<PathBuf>,
    on_bound: impl FnOnce(SocketAddr),
) -> std::io::Result<()> {
    serve_with_example(baak, addr, static_dir, snapshot_dir, None, on_bound).await
}

pub async fn serve_with_example(
    baak: Baak,
    addr: SocketAddr,
    static_dir: Option<PathBuf>,
    snapshot_dir: Option<PathBuf>,
    example_project: Option<String>,
    on_bound: impl FnOnce(SocketAddr),
) -> std::io::Result<()> {
    dotenvy::dotenv().ok();
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let bound = listener.local_addr()?;
    let policy = Policy::from_env();
    let exposed = !bound.ip().is_loopback() || !policy.allowed_hosts.is_empty();
    let auth = auth::Auth::from_process(exposed)?;
    tracing::info!(%bound, "baak http server listening");
    on_bound(bound);
    let _daily_scheduler = routes::daily_report::start(baak.clone());
    axum::serve(
        listener,
        router_with_source_access(
            baak,
            static_dir,
            snapshot_dir,
            policy,
            routes::data::source_access_allowed(bound),
            auth,
        )
        .layer(Extension(catalog::LocalAccess(!exposed)))
        .layer(Extension(tours::ExampleProject(example_project)))
        .into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
}

#[cfg(test)]
mod code_place_tests {
    use super::*;
    use axum::body::{Body, to_bytes};
    use axum::http::Request;
    use tower::ServiceExt;

    /// The text of the code follows the source preview rule; where it is and the graph's knowledge do not.
    #[tokio::test]
    async fn code_text_needs_source_access() {
        let root = std::env::temp_dir().join(format!("baak-code-route-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("a.rs"), "fn some_function() {}\n// some_function is RN-05: the total never drops\n").unwrap();
        for args in [&["init", "-q"][..], &["add", "a.rs"]] {
            assert!(std::process::Command::new("git").arg("-C").arg(&root).args(args).status().unwrap().success());
        }
        let baak = Baak::new(baak_store::open("sqlite::memory:", Default::default()).await.unwrap());
        baak.create_project("p", Some(&root.display().to_string()), None).await.unwrap();
        for access in [false, true] {
            let app = router_with_source_access(baak.clone(), None, None, Policy::default(), access, auth::Auth::default());
            let get = |uri: &str| app.clone().oneshot(Request::builder().uri(uri).header("host", "127.0.0.1").body(Body::empty()).unwrap());
            let refs = get("/api/projects/p/code?names=some_function").await.unwrap();
            assert_eq!(refs.status(), 200);
            let body = String::from_utf8(to_bytes(refs.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap();
            assert!(body.contains("a.rs") && !body.contains("fn some_function"), "{body}");
            let place = get("/api/projects/p/code/place?repo=&path=a.rs&line=1").await.unwrap();
            assert_eq!(place.status(), 200);
            let body = String::from_utf8(to_bytes(place.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap();
            assert_eq!(body.contains("fn some_function"), access, "{body}");
            assert_eq!(body.contains("\"editor\""), access, "{body}");
            let missing = get("/api/projects/p/code/place?repo=&path=../secret").await.unwrap();
            assert_eq!(missing.status(), 404);
            // the line that explains a rule is code too
            let rule = get("/api/projects/p/refs?keys=id:RN-05%0Aterm:NADA").await.unwrap();
            assert_eq!(rule.status(), 200);
            let body = String::from_utf8(to_bytes(rule.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap();
            assert!(body.contains("\"rule\"") && body.contains("a.rs") && !body.contains("NADA"), "{body}");
            assert_eq!(body.contains("the total never drops"), access, "{body}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}

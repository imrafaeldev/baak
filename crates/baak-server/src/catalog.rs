//! Local viewer administration. The regular viewer authentication and Host policy
//! apply before this router checks direct loopback and same-origin requests.
use std::{collections::BTreeMap, net::SocketAddr, path::Path};

use axum::extract::{ConnectInfo, DefaultBodyLimit, Multipart, Request, State};
use axum::http::{Method, StatusCode, header};
use axum::middleware::{Next, from_fn};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use baak_core::BaakError;
use baak_engine::{Baak, store_error};
use baak_store::catalog::{Catalog, Credentials, DEFAULT, checkout_root, valid_slug};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::routes::{ApiError, ApiResult, TimedJson};

const MAX_IMPORT: usize = 128 * 1024 * 1024;

#[derive(Clone, Copy)]
pub(crate) struct LocalAccess(pub bool);

pub(crate) fn router() -> Router<Baak> {
    Router::new()
        .route("/api/catalog", get(index))
        .route("/api/catalog/projects", post(projects))
        .route("/api/catalog/connections", post(add_connection))
        .route("/api/catalog/attach", post(attach))
        .route("/api/catalog/create", post(create))
        .route(
            "/api/catalog/import",
            post(import).layer(DefaultBodyLimit::max(MAX_IMPORT)),
        )
        .route_layer(from_fn(direct_local))
}

async fn direct_local(request: Request, next: Next) -> Response {
    let local = request
        .extensions()
        .get::<LocalAccess>()
        .is_some_and(|access| access.0)
        && request
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .is_some_and(|peer| peer.0.ip().is_loopback());
    let headers = request.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok());
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|origin| origin.to_str().ok());
    let same_origin = host
        .zip(origin)
        .is_some_and(|(host, origin)| origin == format!("http://{host}"));
    let direct = ![
        "forwarded",
        "x-forwarded-for",
        "x-forwarded-host",
        "x-forwarded-proto",
    ]
    .iter()
    .any(|name| headers.contains_key(*name));
    let cross_site = headers
        .get("sec-fetch-site")
        .is_some_and(|site| site == "cross-site");
    let host_local = host.is_some_and(|host| crate::security::Policy::default().allows_host(host));
    if !local
        || !host_local
        || !direct
        || cross_site
        || ((!matches!(*request.method(), Method::GET) || origin.is_some()) && !same_origin)
    {
        return (StatusCode::FORBIDDEN, Json(json!({
            "error": {"code": "LOCAL_CATALOG_REQUIRED", "message": "Open the Baak local viewer to manage connections."}
        }))).into_response();
    }
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}

fn registry(baak: &Baak) -> Result<&Catalog, ApiError> {
    baak.store().catalog().ok_or_else(|| {
        BaakError::not_found("local catalog is disabled for an explicit database override").into()
    })
}

async fn index(State(baak): State<Baak>) -> ApiResult<Value> {
    let catalog = registry(&baak)?;
    Ok(TimedJson(json!({
        "connections": catalog.connections().await.map_err(store_error)?,
        "unavailable": baak.store().unavailable_projects().await.map_err(store_error)?,
    })))
}

#[derive(Deserialize)]
struct Select {
    connection: String,
}
async fn projects(State(baak): State<Baak>, Json(input): Json<Select>) -> ApiResult<Value> {
    let projects = registry(&baak)?
        .available_at(&input.connection)
        .await
        .map_err(store_error)?;
    Ok(TimedJson(
        json!({"projects": projects.into_iter().map(|p| p.name).collect::<Vec<_>>()}),
    ))
}

#[derive(Deserialize)]
struct NewConnection {
    id: String,
    #[serde(flatten)]
    credentials: Credentials,
}
async fn add_connection(
    State(baak): State<Baak>,
    Json(input): Json<NewConnection>,
) -> ApiResult<Value> {
    registry(&baak)?
        .add_connection(input.id.trim(), input.credentials)
        .await
        .map_err(store_error)?;
    Ok(TimedJson(json!({"connection": input.id.trim()})))
}

#[derive(Deserialize)]
struct Target {
    connection: String,
    name: String,
    root: Option<String>,
}
impl Target {
    fn validate(&mut self) -> Result<(), ApiError> {
        if !valid_slug(&self.name) {
            return Err(BaakError::invalid(baak_core::locale::l(
                "Use um nome com letras minúsculas, números e hífens.",
                "Use a name with lowercase letters, numbers and hyphens.",
            ))
            .at("name")
            .into());
        }
        self.root = checkout_root(self.root.as_deref()).map_err(store_error)?;
        Ok(())
    }
}

async fn attach(State(baak): State<Baak>, Json(mut target): Json<Target>) -> ApiResult<Value> {
    target.validate()?;
    let project = registry(&baak)?
        .bind(&target.connection, &target.name, target.root.as_deref())
        .await
        .map_err(store_error)?;
    Ok(TimedJson(json!({"project": project})))
}

async fn create(State(baak): State<Baak>, Json(mut target): Json<Target>) -> ApiResult<Value> {
    target.validate()?;
    let catalog = registry(&baak)?;
    let store = catalog
        .origin(&target.connection)
        .await
        .map_err(store_error)?;
    store
        .create_project(&target.name, None, &Default::default())
        .await
        .map_err(store_error)?;
    let project = finish(catalog, &target).await?;
    Ok(TimedJson(json!({"project": project})))
}

async fn finish(catalog: &Catalog, target: &Target) -> Result<String, ApiError> {
    if target.connection == DEFAULT && target.root.is_none() {
        return Ok(target.name.clone());
    }
    catalog
        .bind(&target.connection, &target.name, target.root.as_deref())
        .await
        .map_err(|_| {
            BaakError::new(
                "PROJECT_BINDING_FAILED",
                baak_core::locale::l(
                    "O projeto foi gravado. Use Conectar a um banco para concluir o vínculo.",
                    "The project was saved. Use Connect to a database to finish linking it.",
                ),
            )
            .into()
        })
}

#[derive(Deserialize)]
struct Import {
    #[serde(flatten)]
    target: Target,
    preview: bool,
}

fn invalid_import() -> ApiError {
    BaakError::invalid(baak_core::locale::l(
        "Selecione um graph.json ou uma pasta de exportação do Baak válida.",
        "Select a valid graph.json or Baak export folder.",
    ))
    .into()
}

fn safe_path(relative: &str) -> bool {
    !relative.is_empty()
        && !relative.contains(['\\', ':', '\0'])
        && relative
            .split('/')
            .all(|part| !matches!(part, "" | "." | ".."))
}

async fn import(State(baak): State<Baak>, mut upload: Multipart) -> ApiResult<Value> {
    let catalog = registry(&baak)?;
    let staged = tempfile::tempdir().map_err(|_| invalid_import())?;
    let mut options = None;
    let mut files = BTreeMap::new();
    while let Some(field) = upload.next_field().await.map_err(|_| invalid_import())? {
        let field_name = field.name().unwrap_or_default().to_owned();
        if field_name == "options" && options.is_none() {
            let text = field.text().await.map_err(|_| invalid_import())?;
            options = Some(serde_json::from_str::<Import>(&text).map_err(|_| invalid_import())?);
            continue;
        }
        let path = field_name
            .strip_prefix("file:")
            .filter(|path| safe_path(path))
            .ok_or_else(invalid_import)?;
        let actual = staged.path().join(path);
        if files.insert(path.to_owned(), ()).is_some() {
            return Err(invalid_import());
        }
        if let Some(parent) = actual.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|_| invalid_import())?;
        }
        let bytes = field.bytes().await.map_err(|_| invalid_import())?;
        tokio::fs::write(actual, bytes)
            .await
            .map_err(|_| invalid_import())?;
    }
    let mut options = options.ok_or_else(invalid_import)?;
    options.target.validate()?;
    let target = &options.target;
    let origin = catalog
        .origin(&target.connection)
        .await
        .map_err(store_error)?;
    if origin
        .get_project(&target.name)
        .await
        .map_err(store_error)?
        .is_some()
    {
        return Err(store_error(baak_store::StoreError::ProjectExists(target.name.clone())).into());
    }
    let mut translated = tokio::task::spawn_blocking(move || translate(staged.path()))
        .await
        .map_err(|_| invalid_import())??;
    // Roots from another machine must not become active automatically.
    translated.root = None;
    let report = json!({
        "name": target.name, "connection": target.connection, "nodes": translated.graph.nodes.len(),
        "edges": translated.graph.edges.len(), "tasks": translated.graph.tasks.len(),
        "journal": translated.journal.len(), "sessions": translated.sessions.len(),
        "documents": translated.documents.len(), "warnings": translated.warnings,
    });
    if options.preview {
        return Ok(TimedJson(report));
    }
    baak_legacy::import_new(origin.as_ref(), &target.name, translated)
        .await
        .map_err(|error| {
            if let baak_legacy::ImportError::Store(baak_store::StoreError::ProjectExists(_)) = error
            {
                store_error(baak_store::StoreError::ProjectExists(target.name.clone())).into()
            } else {
                ApiError(BaakError::new(
                    "IMPORT_FAILED",
                    baak_core::locale::l(
                        "O banco recusou a importação.",
                        "The database rejected the import.",
                    ),
                ))
            }
        })?;
    let project = finish(catalog, target).await?;
    Ok(TimedJson(json!({"project": project, "report": report})))
}

fn translate(path: &Path) -> Result<baak_legacy::Translated, ApiError> {
    let graph = std::fs::read(path.join("graph.json")).map_err(|_| invalid_import())?;
    let graph: Value = serde_json::from_slice(&graph).map_err(|_| invalid_import())?;
    let Some(object) = graph.as_object() else {
        return Err(invalid_import());
    };
    if !object.get("nos").is_some_and(Value::is_array)
        || object.get("arestas").is_some_and(|edges| !edges.is_array())
        || object
            .get("tarefas")
            .is_some_and(|tasks| !tasks.is_object())
    {
        return Err(invalid_import());
    }
    baak_legacy::translate_dir(path).map_err(|_| invalid_import())
}

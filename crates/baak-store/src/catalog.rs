//! Local connection and checkout registry. Project data stays in its source store.
use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use libsql::params;
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, OnceCell};

use super::*;

pub const DEFAULT: &str = "default";
pub const FIRST_STEPS: &str = "primeiros-passos";
pub const BUILTIN_PROJECT_KIND: &str = "built-in-project";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Clone, Serialize, Deserialize)]
pub struct Credentials {
    pub url: String,
    pub token: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Binding {
    pub connection: String,
    pub name: String,
    pub root: Option<String>,
}

impl Binding {
    pub fn id(&self) -> String {
        if self.connection == DEFAULT {
            self.name.clone()
        } else {
            format!("{}--{}", self.connection, self.name)
        }
    }
}

pub struct Catalog {
    db: libsql::Connection,
    secrets: PathBuf,
    default: OnceCell<Arc<dyn Store>>,
    default_options: (String, OpenOptions),
    pools: Mutex<HashMap<String, Arc<OnceCell<Arc<dyn Store>>>>>,
    identities: Mutex<HashMap<String, Arc<OnceCell<String>>>>,
}

fn registry_error(_: impl std::fmt::Display) -> StoreError {
    StoreError::Backend("local project catalog is unavailable".into())
}

pub fn valid_slug(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && baak_core::text::slugify(id) == id
}

pub fn checkout_root(root: Option<&str>) -> Result<Option<String>> {
    root.map(|root| {
        let path = Path::new(root);
        if !path.is_absolute() || !path.is_dir() {
            return Err(StoreError::Connection(
                "checkout must be an existing absolute directory",
            ));
        }
        let path = path.canonicalize().map_err(registry_error)?;
        baak_core::platform::plain_path(&path)
            .into_os_string()
            .into_string()
            .map_err(|_| StoreError::Connection("checkout path must be UTF-8"))
    })
    .transpose()
}

fn existing_url(url: &str) -> Result<()> {
    if [
        "postgres://",
        "postgresql://",
        "libsql://",
        "turso://",
        "https://",
    ]
    .iter()
    .any(|prefix| url.starts_with(prefix))
    {
        return Ok(());
    }
    let path = url
        .strip_prefix("sqlite://")
        .or_else(|| url.strip_prefix("sqlite:"))
        .or_else(|| url.strip_prefix("file:"))
        .unwrap_or(url);
    if Path::new(path).is_absolute() && Path::new(path).is_file() {
        return Ok(());
    }
    Err(StoreError::Connection(
        "provide an existing absolute SQLite file or a supported database URL",
    ))
}

async fn open_origin(
    id: &str,
    url: &str,
    options: OpenOptions,
    migrate: bool,
) -> Result<Arc<dyn Store>> {
    let open = async {
        if migrate {
            super::open(url, options).await
        } else {
            existing_url(url)?;
            let store = super::connect(url, options).await?;
            store.list_projects().await?;
            Ok(store)
        }
    };
    tokio::time::timeout(CONNECT_TIMEOUT, open)
        .await
        .map_err(|_| StoreError::Unavailable(id.into()))?
        .map_err(|_| StoreError::Unavailable(id.into()))
}

fn sqlite_file(url: &str) -> Option<PathBuf> {
    let path = url.strip_prefix("sqlite://")
        .or_else(|| url.strip_prefix("sqlite:"))
        .or_else(|| url.strip_prefix("file:"))
        .unwrap_or(url);
    Path::new(path).canonicalize().ok().filter(|p| p.is_file())
}

pub fn first_steps_name(name: &str) -> bool {
    name == FIRST_STEPS
        || name.strip_prefix(FIRST_STEPS).and_then(|suffix| suffix.strip_prefix('-'))
            .is_some_and(|suffix| suffix.parse::<u32>().is_ok())
}

impl Catalog {
    pub async fn wrap(
        directory: &Path,
        url: String,
        options: OpenOptions,
        opened: Option<Arc<dyn Store>>,
    ) -> Result<Arc<dyn Store>> {
        let secrets = directory.join("connections");
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&secrets).map_err(registry_error)?;
        let database = libsql::Builder::new_local(directory.join("catalog.db"))
            .build()
            .await
            .map_err(registry_error)?;
        let db = database.connect().map_err(registry_error)?;
        db.execute_batch(
            "PRAGMA busy_timeout = 5000;
             CREATE TABLE IF NOT EXISTS connections (
                 id TEXT PRIMARY KEY, secret_ref TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS bindings (
                 id TEXT PRIMARY KEY, connection TEXT NOT NULL, project TEXT NOT NULL, root TEXT
             );
             CREATE UNIQUE INDEX IF NOT EXISTS binding_root
                 ON bindings(root) WHERE root IS NOT NULL;",
        )
        .await
        .map_err(registry_error)?;
        Ok(Arc::new(Self {
            db,
            secrets,
            default: OnceCell::new_with(opened),
            default_options: (url, options),
            pools: Mutex::new(HashMap::new()),
            identities: Mutex::new(HashMap::new()),
        }))
    }

    pub async fn connections(&self) -> Result<Vec<String>> {
        let mut rows = self
            .db
            .query("SELECT id FROM connections ORDER BY id", ())
            .await
            .map_err(registry_error)?;
        let mut ids = vec![DEFAULT.into()];
        while let Some(row) = rows.next().await.map_err(registry_error)? {
            ids.push(row.get(0).map_err(registry_error)?);
        }
        Ok(ids)
    }

    pub async fn bindings(&self) -> Result<Vec<Binding>> {
        let mut rows = self
            .db
            .query(
                "SELECT connection, project, root FROM bindings ORDER BY id",
                (),
            )
            .await
            .map_err(registry_error)?;
        let mut bindings = Vec::new();
        while let Some(row) = rows.next().await.map_err(registry_error)? {
            bindings.push(Binding {
                connection: row.get(0).map_err(registry_error)?,
                name: row.get(1).map_err(registry_error)?,
                root: row.get(2).map_err(registry_error)?,
            });
        }
        Ok(bindings)
    }

    async fn credentials(&self, id: &str) -> Result<Credentials> {
        let mut rows = self
            .db
            .query(
                "SELECT secret_ref FROM connections WHERE id = ?",
                params![id],
            )
            .await
            .map_err(registry_error)?;
        let row = rows
            .next()
            .await
            .map_err(registry_error)?
            .ok_or_else(|| StoreError::Unavailable(id.into()))?;
        let reference: String = row.get(0).map_err(registry_error)?;
        let reference = uuid::Uuid::parse_str(&reference).map_err(registry_error)?;
        let data =
            std::fs::read(self.secrets.join(reference.to_string())).map_err(registry_error)?;
        serde_json::from_slice(&data).map_err(registry_error)
    }

    pub async fn preview_connection(credentials: &Credentials) -> Result<Vec<Project>> {
        existing_url(&credentials.url)?;
        let options = OpenOptions {
            auth_token: credentials.token.clone(),
            replica_path: None,
        };
        let store = open_origin("preview", &credentials.url, options, false).await?;
        store
            .list_projects()
            .await
            .map_err(|_| StoreError::Unavailable("preview".into()))
    }

    pub async fn add_connection(&self, id: &str, credentials: Credentials) -> Result<()> {
        if !valid_slug(id) || id == DEFAULT {
            return Err(StoreError::Connection(
                "connection name must be a unique lowercase slug",
            ));
        }
        Self::preview_connection(&credentials).await?;
        let reference = uuid::Uuid::new_v4().to_string();
        let path = self.secrets.join(&reference);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let save = || -> Result<()> {
            let bytes = serde_json::to_vec(&credentials).map_err(registry_error)?;
            let mut file = options.open(&path).map_err(registry_error)?;
            file.write_all(&bytes).map_err(registry_error)?;
            file.sync_all().map_err(registry_error)
        };
        if let Err(error) = save() {
            let _ = std::fs::remove_file(&path);
            return Err(error);
        }
        match self
            .db
            .execute(
                "INSERT INTO connections (id, secret_ref) VALUES (?, ?)
             ON CONFLICT (id) DO NOTHING",
                params![id, reference],
            )
            .await
        {
            Ok(1) => Ok(()),
            result => {
                let _ = std::fs::remove_file(path);
                result.map_err(registry_error)?;
                Err(StoreError::Connection("connection name already exists"))
            }
        }
    }

    pub async fn origin(&self, id: &str) -> Result<Arc<dyn Store>> {
        if id == DEFAULT {
            let (url, options) = &self.default_options;
            return self
                .default
                .get_or_try_init(|| open_origin(DEFAULT, url, options.clone(), true))
                .await
                .cloned();
        }
        let pool = self
            .pools
            .lock()
            .await
            .entry(id.into())
            .or_default()
            .clone();
        pool.get_or_try_init(|| async {
            let credentials = self.credentials(id).await?;
            let options = OpenOptions {
                auth_token: credentials.token,
                replica_path: None,
            };
            open_origin(id, &credentials.url, options, false).await
        })
        .await
        .cloned()
    }

    pub async fn available_at(&self, id: &str) -> Result<Vec<Project>> {
        let store = self.origin(id).await?;
        tokio::time::timeout(CONNECT_TIMEOUT, store.list_projects())
            .await
            .map_err(|_| StoreError::Unavailable(id.into()))?
            .map_err(|_| StoreError::Unavailable(id.into()))
    }

    /// Exposes a built-in local project through the existing connection and binding registry.
    pub async fn register_local_project(&self, url: &str, name: &str) -> Result<String> {
        let path = sqlite_file(url).ok_or(StoreError::Connection("missing local database file"))?;
        let same_file = |candidate: &str| sqlite_file(candidate).as_ref() == Some(&path);
        if same_file(&self.default_options.0) {
            return Ok(name.into());
        }
        let entries = self.connections().await?;
        let mut local_connections = Vec::new();
        for id in entries.into_iter().filter(|id| id != DEFAULT) {
            if self.credentials(&id).await.is_ok_and(|value| same_file(&value.url)) {
                local_connections.push(id);
            }
        }
        let bindings = self.bindings().await?;
        if let Some(binding) = bindings.iter().find(|binding| {
            binding.name == name && local_connections.contains(&binding.connection)
        }) {
            return Ok(binding.id());
        }
        if let Some(id) = local_connections.first() {
            return self.bind(id, name, None).await;
        }
        for number in 1.. {
            let id = if number == 1 { "local-examples".into() } else { format!("local-examples-{number}") };
            if let Ok(credentials) = self.credentials(&id).await {
                if same_file(&credentials.url) {
                    return self.bind(&id, name, None).await;
                }
                continue;
            }
            match self.add_connection(&id, Credentials { url: url.into(), token: None }).await {
                Ok(()) => return self.bind(&id, name, None).await,
                Err(error) => match self.credentials(&id).await {
                    Ok(credentials) if same_file(&credentials.url) => return self.bind(&id, name, None).await,
                    Ok(_) => continue,
                    Err(_) => return Err(error),
                },
            }
        }
        unreachable!("connection names are unbounded")
    }

    pub async fn bind(&self, connection: &str, name: &str, root: Option<&str>) -> Result<String> {
        if !valid_slug(name) {
            return Err(StoreError::Connection(
                "project name must be a lowercase slug",
            ));
        }
        let root = checkout_root(root)?;
        let store = self.origin(connection).await?;
        store
            .get_project(name)
            .await
            .map_err(|_| StoreError::Unavailable(connection.into()))?
            .ok_or_else(|| StoreError::ProjectNotFound(name.into()))?;
        let binding = Binding {
            connection: connection.into(),
            name: name.into(),
            root,
        };
        self.save_binding(&binding).await?;
        Ok(binding.id())
    }

    async fn save_binding(&self, binding: &Binding) -> Result<()> {
        self.db
            .execute(
                "INSERT INTO bindings(id, connection, project, root) VALUES (?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET root = COALESCE(excluded.root, bindings.root)",
                params![
                    binding.id(),
                    binding.connection.as_str(),
                    binding.name.as_str(),
                    binding.root.clone()
                ],
            )
            .await
            .map_err(|_| {
                StoreError::Connection("checkout is already linked or the catalog is unavailable")
            })?;
        Ok(())
    }

    async fn binding(&self, id: &str) -> Result<Option<Binding>> {
        let mut rows = self
            .db
            .query(
                "SELECT connection, project, root FROM bindings WHERE id = ?",
                params![id],
            )
            .await
            .map_err(registry_error)?;
        rows.next()
            .await
            .map_err(registry_error)?
            .map(|row| {
                Ok(Binding {
                    connection: row.get(0).map_err(registry_error)?,
                    name: row.get(1).map_err(registry_error)?,
                    root: row.get(2).map_err(registry_error)?,
                })
            })
            .transpose()
    }

    async fn route(&self, project: &str) -> Result<Routed> {
        if let Some(binding) = self.binding(project).await? {
            let store = self.origin(&binding.connection).await?;
            return Ok(Routed {
                store,
                name: binding.name,
                connection: binding.connection,
                qualified: project.to_owned(),
            });
        }
        if project.contains("--") {
            return Err(StoreError::ProjectNotFound(project.into()));
        }
        Ok(Routed {
            store: self.origin(DEFAULT).await?,
            name: project.into(),
            connection: DEFAULT.into(),
            qualified: project.into(),
        })
    }

    async fn project_index(&self) -> Result<(Vec<Project>, Vec<String>)> {
        let bindings = self.bindings().await?;
        let mut projects = BTreeMap::new();
        let mut unavailable = Vec::new();
        let mut origins = BTreeMap::new();
        let default = self.available_at(DEFAULT).await;
        if let Ok(default) = &default {
            projects.extend(default.iter().cloned().map(|p| (p.name.clone(), p)));
        }
        origins.insert(DEFAULT.to_owned(), default);
        for binding in bindings {
            if binding.root.is_none() && binding.connection != DEFAULT
                && first_steps_name(&binding.name) && projects.contains_key(&binding.name)
                && let Some(default_path) = sqlite_file(&self.default_options.0)
                && self.credentials(&binding.connection).await
                    .is_ok_and(|extra| sqlite_file(&extra.url).as_ref() == Some(&default_path))
                && let Ok(default) = self.origin(DEFAULT).await
                && default.get_document(&binding.name, BUILTIN_PROJECT_KIND, FIRST_STEPS)
                    .await.is_ok_and(|marker| marker.is_some())
            {
                // An earlier remote-primary setup may have registered this same project.
                // Keep its qualified route usable for links while showing a single project.
                continue;
            }
            if !origins.contains_key(&binding.connection) {
                let result = self.available_at(&binding.connection).await;
                origins.insert(binding.connection.clone(), result);
            }
            let id = binding.id();
            match &origins[&binding.connection] {
                Ok(stored) => {
                    if let Some(mut project) =
                        stored.iter().find(|p| p.name == binding.name).cloned()
                    {
                        project.name = id.clone();
                        if binding.root.is_some() || binding.connection != DEFAULT {
                            project.root = binding.root;
                        }
                        projects.insert(id, project);
                    }
                }
                Err(_) => unavailable.push(id),
            }
        }
        Ok((projects.into_values().collect(), unavailable))
    }
}

struct Routed {
    store: Arc<dyn Store>,
    name: String,
    connection: String,
    qualified: String,
}

impl Routed {
    fn error(&self, error: StoreError) -> StoreError {
        match error {
            StoreError::ProjectNotFound(_) => StoreError::ProjectNotFound(self.qualified.clone()),
            StoreError::ProjectExists(_) => StoreError::ProjectExists(self.qualified.clone()),
            StoreError::Conflict { expected, .. } => StoreError::Conflict {
                project: self.qualified.clone(),
                expected,
            },
            StoreError::Backend(_) => {
                StoreError::Unavailable(self.connection.clone())
            }
            error => error,
        }
    }

    fn lease(&self, lease: &ReviewLease) -> ReviewLease {
        ReviewLease {
            project: self.name.clone(),
            ..lease.clone()
        }
    }
}

#[async_trait]
impl Store for Catalog {
    fn backend(&self) -> &'static str {
        self.default
            .get()
            .map_or("catalog", |store| store.backend())
    }

    fn catalog(&self) -> Option<&Catalog> {
        Some(self)
    }

    async fn migrate(&self) -> Result<()> {
        self.origin(DEFAULT).await?.migrate().await
    }

    async fn cache_identity(&self) -> Result<String> {
        self.origin(DEFAULT).await?.cache_identity().await
    }

    async fn project_cache_identity(&self, project: &str) -> Result<String> {
        let route = self.route(project).await?;
        let identity = self
            .identities
            .lock()
            .await
            .entry(route.connection.clone())
            .or_default()
            .clone();
        identity
            .get_or_try_init(|| async {
                route
                    .store
                    .cache_identity()
                    .await
                    .map_err(|e| route.error(e))
            })
            .await
            .cloned()
    }

    async fn unavailable_projects(&self) -> Result<Vec<String>> {
        let (.., unavailable) = self.project_index().await?;
        Ok(unavailable)
    }

    async fn list_projects(&self) -> Result<Vec<Project>> {
        let (projects, _) = self.project_index().await?;
        Ok(projects)
    }

    async fn get_project(&self, name: &str) -> Result<Option<Project>> {
        let route = match self.route(name).await {
            Err(StoreError::ProjectNotFound(_)) => return Ok(None),
            route => route?,
        };
        let mut project = route
            .store
            .get_project(&route.name)
            .await
            .map_err(|e| route.error(e))?;
        if let Some(project) = &mut project {
            project.name = name.into();
            if let Some(binding) = self.binding(name).await?
                && (binding.root.is_some() || binding.connection != DEFAULT)
            {
                project.root = binding.root;
            }
        }
        Ok(project)
    }

    async fn create_project(
        &self,
        name: &str,
        root: Option<&str>,
        schema: &Schema,
    ) -> Result<Project> {
        if name.contains("--") {
            return Err(StoreError::Connection(
                "select a connection before creating a project",
            ));
        }
        self.origin(DEFAULT)
            .await?
            .create_project(name, root, schema)
            .await
    }

    async fn create_imported_project(
        &self,
        name: &str,
        import: &NewProjectImport,
    ) -> Result<Project> {
        if name.contains("--") {
            return Err(StoreError::Connection(
                "select a connection before importing a project",
            ));
        }
        self.origin(DEFAULT)
            .await?
            .create_imported_project(name, import)
            .await
    }

    async fn set_root(&self, name: &str, root: Option<&str>) -> Result<()> {
        if let Some(binding) = self.binding(name).await? {
            let root = checkout_root(root)?;
            self.db
                .execute(
                    "UPDATE bindings SET root = ? WHERE id = ?",
                    params![root, binding.id()],
                )
                .await
                .map_err(registry_error)?;
            return Ok(());
        }
        self.origin(DEFAULT).await?.set_root(name, root).await
    }

    async fn daily_report_projects(&self) -> Result<Vec<(String, Option<String>)>> {
        let mut all = BTreeMap::new();
        if let Ok(store) = self.origin(DEFAULT).await
            && let Ok(reports) = store.daily_report_projects().await
        {
            all.extend(reports);
        }
        let mut by_connection = BTreeMap::new();
        for binding in self
            .bindings()
            .await?
            .into_iter()
            .filter(|b| b.connection != DEFAULT)
        {
            if !by_connection.contains_key(&binding.connection) {
                let reports = match self.origin(&binding.connection).await {
                    Ok(store) => store.daily_report_projects().await.unwrap_or_default(),
                    Err(_) => Vec::new(),
                };
                by_connection.insert(binding.connection.clone(), reports);
            }
            if let Some((_, state)) = by_connection[&binding.connection]
                .iter()
                .find(|(name, _)| *name == binding.name)
            {
                all.insert(binding.id(), state.clone());
            }
        }
        Ok(all.into_iter().collect())
    }

    async fn acquire_review(
        &self,
        project: &str,
        item: &str,
        revision: i64,
        session: &str,
        duration_ms: i64,
    ) -> Result<Option<ReviewLease>> {
        let route = self.route(project).await?;
        let mut lease = route
            .store
            .acquire_review(&route.name, item, revision, session, duration_ms)
            .await
            .map_err(|e| route.error(e))?;
        if let Some(lease) = &mut lease {
            lease.project = project.into();
        }
        Ok(lease)
    }

    async fn renew_review(&self, lease: &ReviewLease, duration_ms: i64) -> Result<Option<i64>> {
        let route = self.route(&lease.project).await?;
        route
            .store
            .renew_review(&route.lease(lease), duration_ms)
            .await
            .map_err(|e| route.error(e))
    }

    async fn release_review(&self, lease: &ReviewLease) -> Result<bool> {
        let route = self.route(&lease.project).await?;
        route
            .store
            .release_review(&route.lease(lease))
            .await
            .map_err(|e| route.error(e))
    }

    async fn commit_review(
        &self,
        lease: &ReviewLease,
        changes: &ChangeSet,
        journal: &[JournalEntry],
    ) -> Result<i64> {
        let route = self.route(&lease.project).await?;
        route
            .store
            .commit_review(&route.lease(lease), changes, journal)
            .await
            .map_err(|e| route.error(e))
    }

    async fn commit_review_batch(
        &self,
        leases: &[ReviewLease],
        fingerprint: &str,
        receipt: &serde_json::Value,
        changes: &ChangeSet,
        journal: &[JournalEntry],
    ) -> Result<serde_json::Value> {
        let first = leases.first().ok_or(StoreError::InvalidReviewBatch)?;
        if leases.iter().any(|lease| lease.project != first.project) {
            return Err(StoreError::InvalidReviewBatch);
        }
        let route = self.route(&first.project).await?;
        let leases: Vec<_> = leases.iter().map(|lease| route.lease(lease)).collect();
        route
            .store
            .commit_review_batch(&leases, fingerprint, receipt, changes, journal)
            .await
            .map_err(|e| route.error(e))
    }

    async fn get_schema(&self, project: &str) -> Result<Schema> {
        let route = self.route(project).await?;
        route
            .store
            .get_schema(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn put_schema(&self, project: &str, schema: &Schema) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .put_schema(&route.name, schema)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_cursor(&self, project: &str) -> Result<i64> {
        let route = self.route(project).await?;
        route
            .store
            .sync_cursor(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_pull(&self, project: &str, cursor: i64) -> Result<Vec<serde_json::Value>> {
        let route = self.route(project).await?;
        route
            .store
            .sync_pull(&route.name, cursor)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_ack(&self, project: &str, device: &str, cursor: i64) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .sync_ack(&route.name, device, cursor)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_noop(&self, project: &str, op: &SyncWrite) -> Result<bool> {
        let route = self.route(project).await?;
        route
            .store
            .sync_noop(&route.name, op)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_receipt(&self, project: &str, id: &str) -> Result<Option<(String, i64)>> {
        let route = self.route(project).await?;
        route
            .store
            .sync_receipt(&route.name, id)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sync_schema(
        &self,
        project: &str,
        schema: &Schema,
        expected: (i64, i64),
    ) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .sync_schema(&route.name, schema, expected)
            .await
            .map_err(|e| route.error(e))
    }

    async fn read_version(&self, project: &str) -> Result<(i64, i64)> {
        let route = self.route(project).await?;
        route
            .store
            .read_version(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn review_rotation(&self, project: &str) -> Result<(i64, Vec<String>)> {
        let route = self.route(project).await?;
        route
            .store
            .review_rotation(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn advance_review_rotation(
        &self,
        project: &str,
        generation: i64,
        revision: i64,
        remaining: &[String],
    ) -> Result<bool> {
        let route = self.route(project).await?;
        route
            .store
            .advance_review_rotation(&route.name, generation, revision, remaining)
            .await
            .map_err(|e| route.error(e))
    }

    async fn review_batch_receipt(
        &self,
        project: &str,
        fingerprint: &str,
    ) -> Result<Option<serde_json::Value>> {
        let route = self.route(project).await?;
        route
            .store
            .review_batch_receipt(&route.name, fingerprint)
            .await
            .map_err(|e| route.error(e))
    }

    async fn record_review_rejection(&self, project: &str, entry: &JournalEntry) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .record_review_rejection(&route.name, entry)
            .await
            .map_err(|e| route.error(e))
    }

    async fn home_graph(&self, project: &str) -> Result<HomeGraph> {
        let route = self.route(project).await?;
        route
            .store
            .home_graph(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn load_graph(&self, project: &str) -> Result<(Graph, i64)> {
        let route = self.route(project).await?;
        route
            .store
            .load_graph(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn graph_page(&self, project: &str, offset: usize) -> Result<GraphPage> {
        let route = self.route(project).await?;
        route
            .store
            .graph_page(&route.name, offset)
            .await
            .map_err(|e| route.error(e))
    }

    async fn get_node(&self, project: &str, id: &str) -> Result<Option<baak_core::Node>> {
        let route = self.route(project).await?;
        route
            .store
            .get_node(&route.name, id)
            .await
            .map_err(|e| route.error(e))
    }

    async fn get_edge(&self, project: &str, id: &str) -> Result<Option<baak_core::Edge>> {
        let route = self.route(project).await?;
        route
            .store
            .get_edge(&route.name, id)
            .await
            .map_err(|e| route.error(e))
    }

    async fn edges_between(
        &self,
        project: &str,
        from: &str,
        to: &str,
    ) -> Result<Vec<baak_core::Edge>> {
        let route = self.route(project).await?;
        route
            .store
            .edges_between(&route.name, from, to)
            .await
            .map_err(|e| route.error(e))
    }

    async fn commit(
        &self,
        project: &str,
        expected_revision: i64,
        changes: &ChangeSet,
        journal: &[JournalEntry],
    ) -> Result<i64> {
        let route = self.route(project).await?;
        route
            .store
            .commit(&route.name, expected_revision, changes, journal)
            .await
            .map_err(|e| route.error(e))
    }

    async fn commit_import(
        &self,
        project: &str,
        expected_revision: i64,
        changes: &ChangeSet,
        journal: &[JournalEntry],
    ) -> Result<i64> {
        let route = self.route(project).await?;
        route
            .store
            .commit_import(&route.name, expected_revision, changes, journal)
            .await
            .map_err(|e| route.error(e))
    }

    async fn journal_headers(
        &self,
        project: &str,
        since: &str,
        until: &str,
        item: Option<&str>,
    ) -> Result<Vec<JournalHeader>> {
        let route = self.route(project).await?;
        route
            .store
            .journal_headers(&route.name, since, until, item)
            .await
            .map_err(|e| route.error(e))
    }

    async fn journal_payloads(
        &self,
        project: &str,
        ids: &[i64],
    ) -> Result<Vec<(i64, JournalEntry)>> {
        let route = self.route(project).await?;
        route
            .store
            .journal_payloads(&route.name, ids)
            .await
            .map_err(|e| route.error(e))
    }

    async fn daily_report(&self, project: &str) -> Result<Option<(i64, String)>> {
        let route = self.route(project).await?;
        route
            .store
            .daily_report(&route.name)
            .await
            .map_err(|e| route.error(e))
    }

    async fn write_daily_report(
        &self,
        project: &str,
        expected: Option<i64>,
        body: &str,
    ) -> Result<bool> {
        let route = self.route(project).await?;
        route
            .store
            .write_daily_report(&route.name, expected, body)
            .await
            .map_err(|e| route.error(e))
    }

    async fn journal(&self, project: &str, limit: u32) -> Result<Vec<JournalEntry>> {
        let route = self.route(project).await?;
        route
            .store
            .journal(&route.name, limit)
            .await
            .map_err(|e| route.error(e))
    }

    async fn journal_range(
        &self,
        project: &str,
        since: Option<baak_core::time::Timestamp>,
        until: Option<baak_core::time::Timestamp>,
    ) -> Result<Vec<JournalEntry>> {
        let route = self.route(project).await?;
        route
            .store
            .journal_range(&route.name, since, until)
            .await
            .map_err(|e| route.error(e))
    }

    async fn append_session(&self, project: &str, record: &SessionRecord) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .append_session(&route.name, record)
            .await
            .map_err(|e| route.error(e))
    }

    async fn sessions(&self, project: &str, limit: u32) -> Result<Vec<SessionRecord>> {
        let route = self.route(project).await?;
        route
            .store
            .sessions(&route.name, limit)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_add(
        &self,
        project: &str,
        day: &str,
        entries: &[UsageEntry],
        keep_from_day: &str,
    ) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .usage_add(&route.name, day, entries, keep_from_day)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_totals(&self, project: &str, from_day: &str) -> Result<Vec<UsageTotal>> {
        let route = self.route(project).await?;
        route
            .store
            .usage_totals(&route.name, from_day)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_reads_add(
        &self,
        project: &str,
        session: &str,
        day: &str,
        ids: &[String],
        keep_from_day: &str,
    ) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .usage_reads_add(&route.name, session, day, ids, keep_from_day)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_reads(&self, project: &str, session: &str) -> Result<Vec<String>> {
        let route = self.route(project).await?;
        route
            .store
            .usage_reads(&route.name, session)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_sessions(
        &self,
        project: &str,
        from_day: &str,
        limit: u32,
    ) -> Result<Vec<UsageSession>> {
        let route = self.route(project).await?;
        route
            .store
            .usage_sessions(&route.name, from_day, limit)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_rating_add(
        &self,
        project: &str,
        at: baak_core::time::Timestamp,
        item_id: &str,
        body: &serde_json::Value,
    ) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .usage_rating_add(&route.name, at, item_id, body)
            .await
            .map_err(|e| route.error(e))
    }

    async fn usage_ratings(
        &self,
        project: &str,
        item_id: Option<&str>,
        limit: u32,
    ) -> Result<Vec<serde_json::Value>> {
        let route = self.route(project).await?;
        route
            .store
            .usage_ratings(&route.name, item_id, limit)
            .await
            .map_err(|e| route.error(e))
    }

    async fn items_citing(
        &self,
        project: &str,
        repo: Option<&str>,
        path: &str,
    ) -> Result<Vec<SourceRef>> {
        let route = self.route(project).await?;
        route
            .store
            .items_citing(&route.name, repo, path)
            .await
            .map_err(|e| route.error(e))
    }

    async fn put_document(
        &self,
        project: &str,
        kind: &str,
        id: &str,
        content_type: &str,
        body: &str,
    ) -> Result<()> {
        let route = self.route(project).await?;
        route
            .store
            .put_document(&route.name, kind, id, content_type, body)
            .await
            .map_err(|e| route.error(e))
    }

    async fn get_document_primary(
        &self,
        project: &str,
        kind: &str,
        id: &str,
    ) -> Result<Option<Document>> {
        let route = self.route(project).await?;
        route
            .store
            .get_document_primary(&route.name, kind, id)
            .await
            .map_err(|e| route.error(e))
    }

    async fn compare_document(
        &self,
        project: &str,
        document: &baak_core::DocumentWrite,
        expected_body: Option<&str>,
        attachments: &[baak_core::DocumentWrite],
    ) -> Result<bool> {
        let route = self.route(project).await?;
        route
            .store
            .compare_document(&route.name, document, expected_body, attachments)
            .await
            .map_err(|e| route.error(e))
    }

    async fn get_document(&self, project: &str, kind: &str, id: &str) -> Result<Option<Document>> {
        let route = self.route(project).await?;
        route
            .store
            .get_document(&route.name, kind, id)
            .await
            .map_err(|e| route.error(e))
    }

    async fn list_documents(&self, project: &str, kind: Option<&str>) -> Result<Vec<DocumentMeta>> {
        let route = self.route(project).await?;
        route
            .store
            .list_documents(&route.name, kind)
            .await
            .map_err(|e| route.error(e))
    }

    async fn current_documents(&self, project: &str, kind: &str) -> Result<Vec<Document>> {
        let route = self.route(project).await?;
        route
            .store
            .current_documents(&route.name, kind)
            .await
            .map_err(|e| route.error(e))
    }

    async fn delete_document(&self, project: &str, kind: &str, id: &str) -> Result<bool> {
        let route = self.route(project).await?;
        route
            .store
            .delete_document(&route.name, kind, id)
            .await
            .map_err(|e| route.error(e))
    }
}

#[cfg(all(test, feature = "turso"))]
mod tests {
    use super::*;
    use crate::sql::Backend;

    #[tokio::test]
    async fn failed_new_import_rolls_back_the_project_and_its_documents() {
        let dir = std::env::temp_dir().join(format!("baak-atomic-{}", uuid::Uuid::new_v4()));
        let url = format!("sqlite:{}", dir.join("origin.db").display());
        let store = super::super::open(&url, OpenOptions::default())
            .await
            .unwrap();
        let injection = crate::libsql_backend::LibsqlBackend::open(&url, &OpenOptions::default())
            .await
            .unwrap();
        injection
            .execute_script(
                "CREATE TRIGGER reject_document BEFORE INSERT ON documents
                WHEN new.id = 'reject.json' BEGIN SELECT RAISE(ABORT, 'test rollback'); END;",
            )
            .await
            .unwrap();
        let doc = |id: &str| baak_core::DocumentWrite {
            kind: "legacy".into(),
            id: id.into(),
            content_type: "application/json".into(),
            body: "{}".into(),
        };
        let mut import = NewProjectImport {
            schema: Schema::default(),
            root: None,
            journal: vec![],
            sessions: vec![],
            changes: ChangeSet {
                put_documents: vec![doc("first.json"), doc("reject.json")],
                ..Default::default()
            },
        };
        assert!(
            store
                .create_imported_project("shop", &import)
                .await
                .is_err()
        );
        assert!(store.get_project("shop").await.unwrap().is_none());
        assert!(store.list_documents("shop", None).await.unwrap().is_empty());
        import.changes.put_documents.pop();
        assert!(store.create_imported_project("shop", &import).await.is_ok());
        assert!(matches!(
            store.create_imported_project("shop", &import).await,
            Err(StoreError::ProjectExists(_))
        ));
        drop(injection);
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

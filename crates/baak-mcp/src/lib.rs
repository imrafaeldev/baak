//! MCP server for agents. Tool names and payloads are English; every tool except `baak_projects`
//! takes an optional `project` (default: `BAAK_PROJECT`, else the project whose root contains the
//! working directory). An unresolved checkout requires the person's choice.

use std::path::PathBuf;

use baak_core::BaakError;
use baak_engine::{Baak, WriteMeta};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

mod compat;
mod prompts;
mod resources;
mod tools;

pub const PROTOCOL_VERSION: &str = "2025-06-18";
/// Protocol versions the server answers with; an unknown request gets the first one.
pub const PROTOCOL_VERSIONS: [&str; 3] = [PROTOCOL_VERSION, "2025-03-26", "2024-11-05"];

const INSTRUCTIONS: &str = "baak é o grafo de conhecimento deste workspace. Antes de explorar código, use baak_context \
(e baak_search/baak_neighbors para aprofundar). O que vier em 'attention' (vencido ou suspeito) e tiver relação \
com o pedido é seu para resolver antes de responder, sem pedir confirmação à pessoa: reserve com \
baak_review_acquire, confronte a afirmação com as fontes (código, testes, documentos, histórico do Git) e grave o \
desfecho em baak_revalidate 'decisions' (unchanged, changed ou invalid com evidência; blocked com as tentativas e \
quando retomar, se não der para decidir). baak_update_node e baak_record não encerram um alerta. \
Ao terminar, registre o que aprendeu com baak_record (um lote atômico) ou com baak_add_node e baak_link; se a sessão \
não deixou nada que valha registro, chame baak_nothing_to_record. Para explicar algo visualmente, crie um canvas \
com canvas_create (DSL JSON, nunca HTML) ligado aos nós do grafo em 'nodes'; corrija os erros pelo 'code', \
'path' e 'hint' que a resposta traz. Atualize com canvas_update enviando a revisão atual ('revision'). \
canvas_open devolve a URL do canvas no visualizador local. Há vários projetos (baak_projects lista): sem \
'project', vale o do diretório da sessão; passe 'project' em qualquer ferramenta para ler ou gravar em outro. \
Quando receber PROJECT_SELECTION_REQUIRED, apresente a pergunta e as opções à pessoa antes de continuar. \
Passe o identificador escolhido em project. Se precisar cadastrar, use a tela Projetos para vincular, importar ou criar. Nunca peça credenciais no chat.";

const INSTRUCTIONS_EN: &str = "Baak is this workspace's knowledge graph. Before exploring code, call baak_context \
(and baak_search or baak_neighbors for details). Expired or suspect 'attention' items related to the request are \
yours to settle before answering, without asking the person to confirm: reserve each with baak_review_acquire, \
compare the claim with its sources (code, tests, documents, Git history) and record the outcome in baak_revalidate \
'decisions' (unchanged, changed or invalid with evidence; blocked with your attempts and when to resume if you \
cannot decide). baak_update_node and baak_record do not settle an alert. \
At the end, record what you learned with baak_record, or baak_add_node and baak_link. If nothing merits recording, \
call baak_nothing_to_record. For visual explanations create a canvas linked to graph nodes using canvas_create \
with the JSON DSL, not HTML. Correct errors using code, path, and hint. Update a canvas with its current revision \
using canvas_update; canvas_open returns its local viewer URL. baak_projects lists projects. By default, tools use \
the session's project; pass project explicitly to read or write another project. \
On PROJECT_SELECTION_REQUIRED, present the question and choices to the person before continuing. \
Pass the chosen identifier as project. When registration is needed, use the Projects screen to link, import or create. Never ask for credentials in chat.";

/// The environment a server honors, read once ([`Env::from_process`]) so that nothing below
/// depends on process-wide state and tests can run with any environment.
#[derive(Clone, Debug, Default)]
pub struct Env {
    /// `BAAK_AGENT`: who writes when the call does not say.
    pub agent: Option<String>,
    /// `BAAK_SESSION`: the agent session id when the call does not say.
    pub session: Option<String>,
    /// `BAAK_PROJECT`: the project served when the call does not name one.
    pub project: Option<String>,
    /// `BAAK_APP_URL`: where the baak app is served (default the local server).
    pub app_url: Option<String>,
    /// `BAAK_LANG`: preferred presentation language for this MCP process.
    pub language: Option<String>,
}

impl Env {
    pub fn from_process() -> Self {
        Self {
            agent: env("BAAK_AGENT"),
            session: env("BAAK_SESSION"),
            project: env("BAAK_PROJECT"),
            app_url: env("BAAK_APP_URL"),
            language: env("BAAK_LANG").or_else(|| {
                baak_engine::harness::setup::SetupStore::new(
                    baak_engine::harness::HarnessEnv::from_process(),
                )
                .read()
                .ok()
                .flatten()
                .and_then(|setup| setup.language)
            }),
        }
    }
}

pub struct Server {
    baak: Baak,
    cwd: PathBuf,
    env: Env,
    hub: std::sync::Arc<resources::Hub>,
    reviews: std::sync::Mutex<Reviews>,
}

/// Alerts this server process (one per agent session) delivered or saw acquired, by project.
/// It is what closes the review loop in hosts without hooks.
struct Reviews {
    since: baak_core::time::Timestamp,
    projects: std::collections::BTreeMap<String, Delivered>,
}

#[derive(Default, Clone)]
struct Delivered {
    ids: std::collections::BTreeSet<String>,
    leases: std::collections::BTreeMap<String, baak_store::ReviewLease>,
}

pub(crate) fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    let mut props = properties.as_object().cloned().unwrap_or_default();
    if name != "baak_projects" {
        props.insert("project".into(), json!({"type": "string"}));
    }
    json!({
        "name": name,
        "description": description,
        "inputSchema": {"type": "object", "properties": props, "required": required, "additionalProperties": false}
    })
}

pub(crate) fn write_props(mut extra: Value) -> Value {
    let o = extra.as_object_mut().expect("object");
    o.insert(
        "by".into(),
        json!({"type": "string", "description": "who writes (default: $BAAK_AGENT)"}),
    );
    o.insert(
        "session".into(),
        json!({"type": "string", "description": "agent session id (default: $BAAK_SESSION)"}),
    );
    o.insert("task".into(), json!({"type": "string", "description": "task the knowledge belongs to (tags items task-<id>)"}));
    o.insert("secretConfirmed".into(), json!({"type": "boolean", "description": "only after the client explicitly confirms this specific secret for this write"}));
    extra
}

/// The shaping options of an economical read.
pub(crate) fn economy_props() -> Value {
    json!({
        "fields": {"type": "array", "items": {"type": "string"}, "description": "só esses campos de topo, mais id e etag (os inexistentes voltam em ignoredFields)"},
        "format": {"type": "string", "enum": ["full", "compact"], "description": "compact omite history e impressions; cycle vira {status, level, validatedAt}"},
        "maxChars": {"type": "integer", "description": "corta details e textos de blocos acima de N caracteres (com truncated e originalSize)"}
    })
}

/// Conditional read: `ifNoneMatch` with the etag already read.
pub(crate) fn conditional_props() -> Value {
    json!({"ifNoneMatch": {"type": "string", "description": "etag já lido: se nada mudou, devolve só {unchanged: true, etag}"}})
}

/// Pages: `limit` and the `cursor` of the previous page.
pub(crate) fn page_props() -> Value {
    json!({
        "limit": {"type": "integer", "description": "tamanho da página (a resposta traz nextCursor quando há mais)"},
        "cursor": {"type": "string", "description": "nextCursor da página anterior; recusado se o projeto foi escrito depois (CURSOR_STALE)"}
    })
}

/// Merges `extra` (an object) into `base` (an object).
pub(crate) fn merge(mut base: Value, extra: Value) -> Value {
    if let (Some(b), Value::Object(e)) = (base.as_object_mut(), extra) {
        b.extend(e);
    }
    base
}

/// Every tool the server lists, gathered from the areas in `tools/`.
pub fn tools() -> Vec<Value> {
    let env = Env::from_process();
    tools_for(baak_core::locale::Locale::resolve(
        env.language.as_deref(),
        None,
        None,
    ))
}

/// Descriptions of the tools and their parameters in both languages, keyed by the text in the tool definition
/// (`descriptions.tsv`: source, Portuguese, English). Names, schemas and enums never change.
static DESCRIPTIONS: std::sync::LazyLock<std::collections::HashMap<&'static str, (&'static str, &'static str)>> =
    std::sync::LazyLock::new(|| {
        include_str!("descriptions.tsv")
            .lines()
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .filter_map(|line| {
                let mut parts = line.splitn(3, '\t');
                Some((parts.next()?, (parts.next()?, parts.next()?)))
            })
            .collect()
    });

fn localize_descriptions(value: &mut Value, locale: baak_core::locale::Locale) {
    match value {
        Value::Object(map) => {
            if let Some(Value::String(text)) = map.get_mut("description")
                && let Some((pt, en)) = DESCRIPTIONS.get(text.as_str())
            {
                *text = if locale == baak_core::locale::Locale::English { en } else { pt }.to_string();
            }
            for (key, child) in map.iter_mut() {
                if key != "description" {
                    localize_descriptions(child, locale);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|child| localize_descriptions(child, locale)),
        _ => {}
    }
}

fn tools_for(locale: baak_core::locale::Locale) -> Vec<Value> {
    let mut listed = tools::all();
    for item in &mut listed {
        localize_descriptions(item, locale);
    }
    listed
}

#[cfg(test)]
mod description_tests {
    use super::*;

    fn descriptions(value: &Value, out: &mut Vec<String>) {
        match value {
            Value::Object(map) => {
                if let Some(Value::String(text)) = map.get("description") {
                    out.push(text.clone());
                }
                map.iter().filter(|(k, _)| *k != "description").for_each(|(_, v)| descriptions(v, out));
            }
            Value::Array(items) => items.iter().for_each(|v| descriptions(v, out)),
            _ => {}
        }
    }

    #[test]
    fn every_description_has_both_languages() {
        let mut texts = Vec::new();
        tools::all().iter().for_each(|tool| descriptions(tool, &mut texts));
        let missing: Vec<&String> = texts.iter().filter(|t| !DESCRIPTIONS.contains_key(t.as_str())).collect();
        assert!(missing.is_empty(), "descriptions without a translation in descriptions.tsv: {missing:?}");
    }

    #[test]
    fn only_descriptions_change_with_the_language() {
        use baak_core::locale::Locale;
        let strip = |mut tools: Vec<Value>| {
            fn drop(value: &mut Value) {
                match value {
                    Value::Object(map) => {
                        map.remove("description");
                        map.values_mut().for_each(drop);
                    }
                    Value::Array(items) => items.iter_mut().for_each(drop),
                    _ => {}
                }
            }
            tools.iter_mut().for_each(drop);
            tools
        };
        let (pt, en) = (tools_for(Locale::Portuguese), tools_for(Locale::English));
        assert_eq!(strip(pt.clone()), strip(en.clone()));
        let find = |tools: &[Value], name: &str| {
            tools.iter().find(|t| t["name"] == name).unwrap()["description"].as_str().unwrap().to_string()
        };
        assert!(find(&pt, "baak_record").starts_with("Lote atômico"));
        assert!(find(&en, "baak_record").starts_with("Atomic batch"));
        assert!(find(&en, "canvas_create").starts_with("Creates a canvas"));
        assert!(find(&pt, "baak_extract").starts_with("Roda a extração"));
        assert!(find(&en, "baak_extract").starts_with("Runs the structural extraction"));
    }
}

pub(crate) fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<Option<T>, BaakError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => serde_json::from_value(v.clone())
            .map(Some)
            .map_err(|e| BaakError::invalid(format!("{key}: {e}")).at(key)),
    }
}

pub(crate) fn required<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T, BaakError> {
    arg(args, key)?.ok_or_else(|| BaakError::invalid(format!("'{key}' is required")).at(key))
}

/// A list of texts given as one text or as an array (absent: empty).
pub(crate) fn strings(args: &Value, key: &str) -> Result<Vec<String>, BaakError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::String(v)) => Ok(vec![v.clone()]),
        Some(Value::Array(values)) => values
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_string)
                    .ok_or_else(|| BaakError::invalid("expected a list of texts").at(key))
            })
            .collect(),
        _ => Err(BaakError::invalid("expected a text or a list of texts").at(key)),
    }
}

/// The args object minus the transport keys, deserialized as `T`.
pub(crate) fn body<T: DeserializeOwned>(args: &Value) -> Result<T, BaakError> {
    let mut o = args.as_object().cloned().unwrap_or_default();
    for k in ["project", "by", "session", "task"] {
        o.remove(k);
    }
    serde_json::from_value(Value::Object(o)).map_err(|e| BaakError::invalid(e.to_string()))
}

fn env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|s| !s.is_empty())
}

impl Server {
    /// A server honoring the process environment (`BAAK_AGENT`, `BAAK_SESSION`, `BAAK_PROJECT`, `BAAK_APP_URL`).
    pub fn new(baak: Baak, cwd: PathBuf) -> Self {
        Self::with_env(baak, cwd, Env::from_process())
    }

    pub fn with_env(baak: Baak, cwd: PathBuf, env: Env) -> Self {
        Self {
            baak,
            cwd,
            env,
            hub: resources::Hub::new(),
            reviews: std::sync::Mutex::new(Reviews {
                since: baak_core::time::now(),
                projects: Default::default(),
            }),
        }
    }

    /// How often subscriptions look for changes made by other processes (default 1 s).
    pub fn with_poll_interval(self, every: std::time::Duration) -> Self {
        self.hub.set_poll(every);
        self
    }

    /// The queue of server-initiated notifications (`resources/updated`, `list_changed`). Each
    /// call replaces the previous receiver; `run_stdio` uses the same queue as its replies.
    pub fn notifications(&self) -> mpsc::UnboundedReceiver<Value> {
        let (tx, rx) = mpsc::unbounded_channel();
        self.hub.set_sink(Some(tx));
        rx
    }

    /// Where the baak app is served (`BAAK_APP_URL`, else the local server).
    pub(crate) fn app_base(&self) -> String {
        self.env
            .app_url
            .as_deref()
            .unwrap_or(baak_engine::viewer::DEFAULT_BASE)
            .trim_end_matches('/')
            .to_string()
    }

    /// Where the baak app shows a canvas.
    pub(crate) fn canvas_url(&self, project: &str, id: &str) -> String {
        baak_engine::viewer::canvas_url(&self.app_base(), project, id, None, false)
    }

    async fn project(&self, args: &Value) -> Result<String, BaakError> {
        if let Some(p) = arg::<String>(args, "project")? {
            self.baak.project(&p).await?;
            return Ok(p);
        }
        if let Some(p) = &self.env.project {
            return Ok(p.clone());
        }
        let (matches, _) = self.baak.registered_checkout(&self.cwd).await?;
        if let [project] = matches.as_slice() {
            self.baak.project(project).await?;
            return Ok(project.clone());
        }
        Err(BaakError::new("PROJECT_SELECTION_REQUIRED", "choose a project for this checkout").at("project"))
    }

    async fn project_selection(&self) -> Result<Value, BaakError> {
        let (matches, suggestion) = self.baak.registered_checkout(&self.cwd).await?;
        let store = self.baak.store();
        let catalog = store.catalog();
        let mut candidates = Vec::new();
        for project in &matches {
            let connection = project.split_once("--").map_or("default", |(connection, _)| connection);
            candidates.push(json!({"project": project, "connection": connection, "registered": true, "linked": true}));
        }
        if matches.is_empty() && !suggestion.is_empty() {
            let projects = self.baak.projects().await?;
            for project in &projects {
                let (connection, name) = project.name.split_once("--").unwrap_or(("default", &project.name));
                if name == suggestion {
                    candidates.push(json!({"project": project.name, "connection": connection, "registered": true}));
                }
            }
            if let Some(catalog) = catalog {
                for connection in catalog.connections().await.map_err(baak_engine::store_error)? {
                    if connection == "default" {
                        continue;
                    }
                    let id = format!("{connection}--{suggestion}");
                    if projects.iter().any(|p| p.name == id) {
                        continue;
                    }
                    if catalog.available_at(&connection).await.is_ok_and(|projects| projects.iter().any(|p| p.name == suggestion)) {
                        candidates.push(json!({"project": id, "connection": connection, "registered": false}));
                    }
                }
            }
        }
        let english = baak_core::locale::Locale::resolve(self.env.language.as_deref(), None, None)
            == baak_core::locale::Locale::English;
        let question = if english {
            "Which Baak project should this checkout use?"
        } else {
            "Qual projeto do Baak este checkout deve usar?"
        };
        Ok(json!({
            "question": question, "suggestedName": suggestion, "directory": self.cwd,
            "candidates": candidates,
            "actions": if catalog.is_some() { vec!["select", "connect", "import", "create"] } else { vec!["select"] },
            "projectsUrl": format!("{}/#/", self.app_base()),
        }))
    }

    pub(crate) fn meta(&self, args: &Value) -> Result<WriteMeta, BaakError> {
        let by = arg::<String>(args, "by")?.or_else(|| self.env.agent.clone());
        if by.is_none() {
            return Err(BaakError::new("AUTHOR_MISSING", "who writes is unknown")
                .at("by")
                .hint("pass 'by' or set BAAK_AGENT on the server"));
        }
        Ok(WriteMeta {
            by,
            session: arg::<String>(args, "session")?.or_else(|| self.env.session.clone()),
            task: arg(args, "task")?,
            note: arg(args, "note")?,
            secret_confirmed: arg(args, "secretConfirmed")?.unwrap_or(false),
        })
    }

    /// Runs one tool; `Ok` is the JSON result, `Err` a JSON error payload.
    pub async fn call(&self, name: &str, args: &Value) -> Result<Value, Value> {
        // nomes e argumentos em português (do servidor em Python) valem como apelidos
        let name = &*compat::tool_name(name);
        let args = &compat::translate_args(name, args);
        let to_value = |r: Result<Value, BaakError>| r.map_err(|e| json!({"error": e}));
        // `baak_projects` is the only tool without a project
        let project = if name == "baak_projects" {
            String::new()
        } else {
            match self.project(args).await {
                Ok(p) => p,
                Err(e) if e.code == "PROJECT_SELECTION_REQUIRED" => {
                    let selection = self.project_selection().await.map_err(|error| json!({"error": error}))?;
                    return Err(json!({"error": e, "projectSelection": selection}));
                }
                Err(e) => return Err(json!({"error": e})),
            }
        };
        let r = match tools::dispatch(self, &project, name, args).await {
            Some(r) => r,
            None => Err(BaakError::not_found(format!("unknown tool: {name}"))),
        };
        match r {
            Ok(v) if v.get("errors").is_some() => Err(v),
            Ok(mut v) => {
                self.follow_reviews(&project, name, &mut v).await;
                Ok(v)
            }
            other => to_value(other),
        }
    }

    /// Notes the alerts a read delivered and the leases acquired; when the agent records or
    /// declares nothing to record, adds to the reply what is still undecided. The reply to
    /// `baak_nothing_to_record` ends the session, so it also releases its unfinished leases.
    async fn follow_reviews(&self, project: &str, name: &str, reply: &mut Value) {
        match name {
            "baak_context" | "baak_review_acquire" => {
                let ids = reply["attention"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|alert| alert["id"].as_str());
                let lease: Option<baak_store::ReviewLease> =
                    serde_json::from_value(reply["lease"].clone()).ok();
                let mut reviews = self.reviews.lock().expect("reviews");
                let seen = reviews.projects.entry(project.into()).or_default();
                seen.ids.extend(ids.map(str::to_owned));
                if let Some(lease) = lease {
                    seen.ids.insert(lease.item.clone());
                    seen.leases.insert(lease.item.clone(), lease);
                }
            }
            "baak_record" | "baak_nothing_to_record" => {
                let (since, seen) = {
                    let reviews = self.reviews.lock().expect("reviews");
                    let seen = reviews.projects.get(project).cloned();
                    (reviews.since, seen.unwrap_or_default())
                };
                if seen.ids.is_empty() || !reply.is_object() {
                    return;
                }
                let ids: Vec<String> = seen.ids.into_iter().collect();
                let Ok(pending) = self.baak.undecided_reviews(project, &ids, since).await else {
                    return;
                };
                if pending.is_empty() {
                    return;
                }
                if name == "baak_nothing_to_record" {
                    for lease in pending.iter().filter_map(|id| seen.leases.get(id)) {
                        // best effort: an unreleased lease expires on its own
                        let _ = self.baak.store().release_review(lease).await;
                    }
                }
                reply["pendingReviews"] = json!({
                    "total": pending.len(),
                    "ids": pending.iter().take(10).collect::<Vec<_>>(),
                    "nextAction": "Before finishing, settle these without asking the person: baak_review_acquire, compare with the sources, then baak_revalidate 'decisions' ('blocked' if you cannot decide).",
                });
            }
            _ => {}
        }
    }

    /// `baak_projects`: every project with its counts, and the default of this session (what
    /// applies when a tool gets no `project`).
    pub(crate) async fn projects_overview(&self, linked_only: bool) -> Result<Value, BaakError> {
        let (registered, suggested) = self.baak.registered_checkout(&self.cwd).await?;
        let selection = if self.env.project.is_none() && registered.len() != 1 && !linked_only {
            Some(self.project_selection().await?)
        } else {
            None
        };
        let default = self.env.project.clone().or_else(|| {
            (registered.len() == 1).then(|| registered[0].clone())
        });
        let store = self.baak.store();
        let mut projects = Vec::new();
        let mut default_exists = false;
        for p in self.baak.projects().await? {
            default_exists |= default.as_deref() == Some(&p.name);
            if linked_only {
                if default.as_ref().is_some_and(|default| p.name == *default || self.baak.context_linked(default, &p.name)) {
                    projects.push(json!({"name":p.name, "revision":p.revision}));
                }
                continue;
            }
            let (graph, _) = self.baak.graph(&p.name).await?;
            let count = |docs: &[baak_store::DocumentMeta], f: &dyn Fn(&str) -> bool| {
                docs.iter().filter(|d| f(&d.id)).count()
            };
            let docs = |kind: &'static str| {
                let name = p.name.clone();
                async move {
                    store
                        .list_documents(&name, Some(kind))
                        .await
                        .map_err(baak_engine::store_error)
                }
            };
            let canvases = docs(baak_engine::extra::CANVAS_KIND).await?;
            let changes = docs(baak_engine::extra::CHANGE_KIND).await?;
            let specs = docs(baak_engine::extra::SPEC_KIND).await?;
            let mut entry = json!(p);
            entry["nodes"] = json!(graph.nodes.len());
            entry["edges"] = json!(graph.edges.len());
            entry["canvases"] = json!(count(&canvases, &|id| id
                .strip_prefix("canvas/")
                .and_then(|r| r.strip_suffix(".json"))
                .is_some_and(|n| !n.contains('/') && !n.starts_with('.'))));
            entry["changes"] = json!(count(&changes, &|id| id
                .strip_prefix("changes/")
                .and_then(|r| r.strip_suffix("/change.toon"))
                .is_some_and(|n| !n.contains('/'))));
            entry["specs"] = json!(count(&specs, &|id| id
                .strip_prefix("specs/")
                .and_then(|r| r.strip_suffix(".toon"))
                .is_some_and(|n| !n.starts_with('.'))));
            projects.push(entry);
        }
        let unavailable = store.unavailable_projects().await.map_err(baak_engine::store_error)?;
        Ok(json!({
            "default": default.unwrap_or(suggested), "defaultExists": default_exists,
            "projects": projects, "projectSelection": selection, "unavailableProjects": unavailable,
        }))
    }

    /// The project of a request that carries none: the session's default.
    async fn default_project(&self) -> Result<String, BaakError> {
        self.project(&json!({})).await
    }

    /// resources/* and prompts/*: `Err` is `(code, message, data)` of a JSON-RPC error.
    async fn resources_and_prompts(
        &self,
        method: &str,
        params: &Value,
    ) -> Result<Value, (i64, String, Option<Value>)> {
        let fail = |e: BaakError| (-32602, e.message.clone(), serde_json::to_value(&e).ok());
        let text = |key: &str| params.get(key).and_then(Value::as_str);
        // a URI names its project; one that does not exist falls back to the default so that the
        // error says what the default is
        let uri_project = async |uri: Option<&str>| -> Result<String, BaakError> {
            if let Some(p) = uri.and_then(resources::project_of)
                && self.baak.project(p).await.is_ok()
            {
                return Ok(p.to_string());
            }
            self.default_project().await
        };
        match method {
            "resources/list" => {
                let project = self.default_project().await.map_err(fail)?;
                resources::list(&self.baak, &project, text("cursor"))
                    .await
                    .map_err(fail)
            }
            "resources/templates/list" => Ok(resources::templates(
                &self.default_project().await.map_err(fail)?,
            )),
            "resources/read" | "resources/subscribe" => {
                let uri = text("uri").ok_or_else(|| {
                    fail(
                        BaakError::invalid("give the 'uri' of the resource (see resources/list)")
                            .at("uri"),
                    )
                })?;
                let default = uri_project(Some(uri)).await.map_err(fail)?;
                let parsed = resources::parse(uri).map_err(fail)?;
                if parsed.project != default {
                    return Err(fail(BaakError::not_found(format!(
                        "project of the URI does not exist: {uri:?} (the default is {default:?}; see baak_projects)"
                    )).at("uri")));
                }
                if method == "resources/read" {
                    let (mime, body) = resources::read(&self.baak, &parsed).await.map_err(fail)?;
                    Ok(json!({"contents": [{"uri": uri, "mimeType": mime, "text": body}]}))
                } else {
                    self.hub.subscribe(&self.baak, uri).await.map_err(fail)?;
                    Ok(json!({}))
                }
            }
            "resources/unsubscribe" => {
                if let Some(uri) = text("uri") {
                    self.hub.unsubscribe(uri);
                }
                Ok(json!({}))
            }
            "prompts/list" => Ok(prompts::list()),
            "prompts/get" => {
                let project = self.default_project().await.map_err(fail)?;
                let name = text("name").unwrap_or_default();
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                prompts::get(&self.baak, &project, name, &args)
                    .await
                    .map_err(fail)
            }
            m => Err((-32601, format!("method not found: {m}"), None)),
        }
    }

    /// Handles one JSON-RPC message; `None` for notifications (a message without `id`).
    pub async fn handle(&self, msg: Value) -> Option<Value> {
        let reply_error = |id: Value, code: i64, message: String, data: Option<Value>| {
            let mut error = json!({"code": code, "message": message});
            if let Some(d) = data {
                error["data"] = d;
            }
            json!({"jsonrpc": "2.0", "id": id, "error": error})
        };
        let valid = msg.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
            && msg.get("method").is_some();
        if !valid {
            let id = msg.get("id").cloned().unwrap_or(Value::Null);
            return Some(reply_error(id, -32600, "invalid request".into(), None));
        }
        // notifications (initialized, cancelled, ...) have no reply and no effect
        let id = msg.get("id").filter(|i| !i.is_null()).cloned()?;
        let method = msg
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let params = msg.get("params").cloned().unwrap_or(json!({}));
        let result: Result<Value, (i64, String, Option<Value>)> = match method {
            "initialize" => {
                let asked = params.get("protocolVersion").and_then(Value::as_str);
                Ok(json!({
                    "protocolVersion": asked.filter(|v| PROTOCOL_VERSIONS.contains(v)).unwrap_or(PROTOCOL_VERSION),
                    "capabilities": {
                        "tools": {"listChanged": false},
                        "resources": {"subscribe": true, "listChanged": true},
                        "prompts": {"listChanged": false},
                    },
                    "serverInfo": {"name": "baak", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": if baak_core::locale::Locale::resolve(self.env.language.as_deref(), None, None) == baak_core::locale::Locale::English { INSTRUCTIONS_EN } else { INSTRUCTIONS },
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({
                "tools": tools_for(baak_core::locale::Locale::resolve(self.env.language.as_deref(), None, None))
            })),
            "tools/call" => {
                let name = params
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                let (payload, is_error) = match self.call(&name, &args).await {
                    Ok(v) => (v, false),
                    Err(mut v) => {
                        baak_core::messages::localize(&mut v);
                        (v, true)
                    }
                };
                Ok(json!({
                    "content": [{"type": "text", "text": serde_json::to_string(&payload).unwrap_or_default()}],
                    "structuredContent": if payload.is_object() { payload.clone() } else { json!({"result": payload}) },
                    "isError": is_error,
                }))
            }
            m if m.starts_with("resources/") || m.starts_with("prompts/") => {
                self.resources_and_prompts(m, &params).await
            }
            m => Err((-32601, format!("method not found: {m}"), None)),
        };
        Some(match result {
            Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
            Err((code, message, data)) => reply_error(id, code, message, data),
        })
    }

    /// Answers one line of input (a message or a batch); `None` when nothing is due.
    async fn answer_line(&self, line: &str) -> Option<Value> {
        match serde_json::from_str::<Value>(line) {
            Ok(Value::Array(batch)) => {
                let mut replies = Vec::new();
                for m in batch {
                    replies.extend(self.handle(m).await);
                }
                (!replies.is_empty()).then(|| Value::Array(replies))
            }
            Ok(msg) => self.handle(msg).await,
            Err(e) => Some(
                json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": format!("invalid JSON: {e}")}}),
            ),
        }
    }

    /// Serves newline-delimited JSON-RPC on stdin/stdout until EOF. Replies and notifications go
    /// through ONE queue drained by ONE writer, so two messages never interleave on stdout.
    pub async fn run_stdio(self) -> std::io::Result<()> {
        let mut lines = BufReader::new(tokio::io::stdin()).lines();
        let (tx, mut queue) = mpsc::unbounded_channel::<Value>();
        self.hub.set_sink(Some(tx.clone()));
        let writer = tokio::spawn(async move {
            let mut out = tokio::io::stdout();
            while let Some(message) = queue.recv().await {
                let mut line = serde_json::to_string(&message).unwrap_or_default();
                line.push('\n');
                if out.write_all(line.as_bytes()).await.is_err() || out.flush().await.is_err() {
                    break;
                }
            }
        });
        while let Some(line) = lines.next_line().await? {
            if line.trim().is_empty() {
                continue;
            }
            if let Some(reply) = self.answer_line(&line).await {
                let _ = tx.send(reply);
            }
        }
        // EOF: stop the observer, let the writer drain what is queued, then end
        self.hub.stop();
        self.hub.set_sink(None);
        drop(tx);
        let _ = writer.await;
        Ok(())
    }
}

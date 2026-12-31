//! Use cases over a [`Store`]: every write loads the project graph, applies domain operations
//! from `baak_core::ops`, diffs and commits with optimistic concurrency (retrying on conflict).

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::sync::atomic::{AtomicU64, Ordering};

use baak_core::lifecycle::effective_status;
use baak_core::ops::{self, Ctx, NewEdge, NewNode, NodePatch};
use baak_core::time::{self, Timestamp};
use baak_core::{
    Actor, ChangeSet, Edge, Graph, JournalEntry, BaakError, Nature, Node, Project, ReviewResult,
    Schema, SessionRecord, Status, text,
};
use baak_store::{SourceRef, Store, StoreError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

mod about;
mod attempts;
mod briefing;
mod code_refs;
mod text_refs;
mod context_delivery;
mod discovery;
mod corrective;
mod engineering;
mod insights;
pub use briefing::ContextOptions;
pub use journal_scope::{JournalScope, ObjectKind};
pub mod canvas;
pub mod canvas_generators;
pub mod changes;
pub mod extra;
mod extract;
pub mod extraction;
pub mod harness;
mod home;
pub mod hooks;
pub mod measurements;
pub mod orchestration;
pub mod reads;
pub mod references;
pub mod response;
pub mod search;
pub mod seed;
mod suggest;
pub mod semantic;
mod source_preview;
pub mod task_report;
mod handoff;
mod paths;
mod journal_scope;
mod queries;
mod what_if;
mod timeline;
#[cfg(test)]
mod usage_tests;
#[cfg(test)]
mod validity_tests;
#[cfg(test)]
mod folder_tests;
#[cfg(test)]
mod domain_verbs_tests;
#[cfg(test)]
mod intersections_tests;
pub mod ui_cycle;
pub mod usage;
pub mod viewer;

pub use search::{
    CanvasText, SearchHit, SearchMode, SearchNature, SearchOptions, SearchReport, SectionHit,
};

pub type Result<T, E = BaakError> = std::result::Result<T, E>;

const MAX_ATTEMPTS: usize = 3;
static REVIEW_REJECTIONS: AtomicU64 = AtomicU64::new(0);
/// Operations one batch accepts (`baak_record`).
pub const MAX_OPERATIONS: usize = 100;

fn duplicate_warning(candidates: &[baak_core::similarity::Candidate]) -> String {
    let summary = candidates
        .iter()
        .map(|candidate| format!("{} ({:.3})", candidate.id, candidate.similarity))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "possible duplicate: {summary} — inspect with baak_show; if it is the same fact, merge it with baak_merge; otherwise record it with baak_update_node/distinctFrom"
    )
}

pub fn store_error(e: StoreError) -> BaakError {
    match e {
        StoreError::ProjectNotFound(p) => {
            BaakError::not_found(format!("project not found: {p}")).at("project")
        }
        StoreError::Unavailable(connection) => BaakError::new("CONNECTION_UNAVAILABLE", format!("connection unavailable: {connection}")),
        StoreError::ProjectExists(p) => {
            BaakError::conflict(format!("project already exists: {p}")).at("project")
        }
        StoreError::Conflict { .. } => {
            BaakError::conflict(e.to_string()).hint("retry: the graph changed meanwhile")
        }
        other => BaakError::new("STORAGE", other.to_string()),
    }
}

/// What a person decided when reading an item under review.
#[derive(Debug, Clone)]
pub enum ReadDecision {
    Result(ReviewResult),
    /// The statement held until this date; it needs a note.
    HeldUntil(String),
}

/// Whether every field of the item as it was read still has the same value (an absent field equals null or empty).
fn read_matches(expected: &Value, current: &Value) -> bool {
    let empty = |v: &Value| v.is_null() || v.as_array().is_some_and(Vec::is_empty);
    match expected {
        Value::Object(fields) => fields.iter().all(|(k, v)| read_matches(v, current.get(k).unwrap_or(&Value::Null))),
        _ => expected == current || (empty(expected) && empty(current)),
    }
}

/// Who writes and for which task.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteMeta {
    pub by: Option<String>,
    pub session: Option<String>,
    pub task: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub secret_confirmed: bool,
}

impl WriteMeta {
    fn actor(&self) -> Actor {
        Actor {
            by: self.by.clone(),
            session: self.session.clone(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewSubmission {
    lease: baak_store::ReviewLease,
    justification: String,
    #[serde(flatten)]
    decision: ReviewDecision,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "result", rename_all = "snake_case", deny_unknown_fields)]
enum ReviewDecision {
    Unchanged {
        evidence: Vec<ops::ReviewEvidence>,
    },
    Changed {
        evidence: Vec<ops::ReviewEvidence>,
        correction: Option<ops::ReviewCorrection>,
    },
    Invalid {
        evidence: Vec<ops::ReviewEvidence>,
        impact: Option<String>,
    },
    Blocked {
        attempts: Vec<String>,
        #[serde(rename = "retryWhen")]
        retry_when: String,
    },
}

fn review_fingerprint(value: &Value) -> String {
    format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
}

fn assess_review(
    graph: &mut Graph,
    review: &ReviewSubmission,
    items: &BTreeSet<&str>,
    ctx: &Ctx,
    preview: bool,
) -> Result<Value> {
    let lease = &review.lease;
    let id = lease.item.as_str();
    let cycle = graph
        .node(id)
        .map(|n| &n.cycle)
        .or_else(|| graph.edge(id).map(|e| &e.cycle));
    if cycle.is_none_or(|cycle| cycle.status == Status::Obsolete) {
        return Err(BaakError::conflict("review item is no longer eligible").at("lease"));
    }
    let justification = review.justification.trim();
    if justification.is_empty() {
        return Err(BaakError::invalid("explain the review decision").at("justification"));
    }
    let (result, evidence, correction, impact) = match &review.decision {
        ReviewDecision::Unchanged { evidence } => (ReviewResult::Unchanged, evidence, None, None),
        ReviewDecision::Changed {
            evidence,
            correction,
        } => (ReviewResult::Changed, evidence, correction.as_ref(), None),
        ReviewDecision::Invalid { evidence, impact } => {
            (ReviewResult::Invalid, evidence, None, impact.as_deref())
        }
        ReviewDecision::Blocked {
            attempts,
            retry_when,
        } => {
            if attempts.is_empty()
                || attempts.iter().any(|s| s.trim().is_empty())
                || retry_when.trim().is_empty()
            {
                return Err(BaakError::invalid(
                    "record what was attempted and when to resume the review",
                ));
            }
            let outcome = json!({"result": "blocked", "justification": justification, "attempts": attempts, "retryWhen": retry_when});
            baak_core::secrets::require_confirmation(&outcome, false, "blocked review")?;
            return Ok(outcome);
        }
    };
    if evidence.is_empty() {
        return Err(BaakError::invalid(
            "the decision needs versioned evidence and a semantic comparison",
        )
        .at("evidence"));
    }
    let checked = evidence
        .iter()
        .enumerate()
        .map(|(i, proof)| {
            ops::review_evidence(proof, ctx).map_err(|err| err.within(&format!("evidence[{i}]")))
        })
        .collect::<Result<Vec<_>>>()?;
    let sources = checked
        .iter()
        .map(|proof| proof.source.clone())
        .collect::<Vec<_>>();
    let outcome = ops::apply_review(graph, id, result, justification, &sources, correction, ctx)?;
    let mut record = json!({"result": result, "justification": justification, "evidence": checked,
        "correction": correction, "outcome": outcome});
    if result == ReviewResult::Invalid {
        if graph
            .edges
            .iter()
            .any(|edge| (edge.from == id || edge.to == id) && items.contains(edge.id.as_str()))
        {
            return Err(BaakError::invalid(
                "an incident relation has its own decision in this batch",
            )
            .at("lease"));
        }
        let mut affected = outcome.propagated.clone();
        let mut obsolete = outcome.obsoleted_edges.clone();
        affected.sort();
        obsolete.sort();
        let token = review_fingerprint(
            &json!({"lease": lease, "affected": affected, "obsolete": obsolete}),
        );
        let impact_preview = json!({"token": token, "suspect": affected, "obsolete": obsolete});
        if !preview && impact != Some(token.as_str()) {
            return Err(BaakError::new(
                "REVIEW_IMPACT_REQUIRED",
                "preview the invalidation and submit the displayed impact token",
            )
            .at("impact"));
        }
        record["impact"] = impact_preview;
    }
    Ok(record)
}

/// One operation of an atomic batch (`baak_record`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Operation {
    CreateNode {
        /// `$name` other operations of the batch can use in place of the id.
        #[serde(rename = "ref")]
        reference: Option<String>,
        #[serde(flatten)]
        node: NewNode,
    },
    UpdateNode {
        id: String,
        #[serde(flatten)]
        patch: NodePatch,
    },
    Link {
        #[serde(flatten)]
        edge: NewEdge,
    },
    Revalidate {
        id: String,
        result: ReviewResult,
        note: Option<String>,
    },
}

/// An operation of a batch and what applies to it alone.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchOperation {
    #[serde(flatten)]
    pub operation: Operation,
    /// Task of this operation's node (default: the batch's).
    #[serde(default)]
    pub task: Option<String>,
    /// Confirms a secret in this operation only: confirming one never covers the others.
    #[serde(default)]
    pub secret_confirmed: bool,
    /// Why a created node may end the batch without any relation.
    #[serde(default)]
    pub isolated_allowed: Option<String>,
}

impl From<Operation> for BatchOperation {
    fn from(operation: Operation) -> Self {
        Self {
            operation,
            task: None,
            secret_confirmed: false,
            isolated_allowed: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordOutcome {
    pub created: Vec<String>,
    pub refs: BTreeMap<String, String>,
    pub changed: Vec<String>,
    pub revalidated: Vec<String>,
    pub warnings: Vec<String>,
    pub simulated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchErrors {
    pub errors: Vec<BaakError>,
}

fn none_yet(count: &u32) -> bool {
    *count == 0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingItem {
    pub id: String,
    pub nature: Nature,
    /// Node type or edge relation.
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub status: Status,
    pub level: u32,
    /// Days past the review date (negative: still due in the future).
    pub overdue_days: f64,
    /// Times the item was returned, read or used in the last 30 days.
    #[serde(rename = "uses30d")]
    pub uses_30d: i64,
    pub next_review_at: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub divergences: Vec<String>,
    /// The last `blocked` decision, while nothing else was decided since: who, when, why and
    /// when to resume.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked: Option<Value>,
    /// Reviews decided in the last 90 days: the item came back after each of them.
    #[serde(skip_serializing_if = "none_yet")]
    pub recurrences: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub project: String,
    pub revision: i64,
    pub nodes: usize,
    pub edges: usize,
    pub open_tasks: usize,
    pub by_type: BTreeMap<String, usize>,
    pub by_status: BTreeMap<String, usize>,
    pub by_domain: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Neighborhood {
    pub center: Node,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

/// Narrows [`Baak::pending_with`]; every list matches when any of its entries does.
#[derive(Debug, Clone, Default)]
pub struct PendingOptions {
    /// Also list active items whose review falls within this many days.
    pub window_days: u32,
    /// Node types or edge relations.
    pub types: Vec<String>,
    /// Tags of the node (edges have none).
    pub tags: Vec<String>,
    /// A task: its `task-<id>` tag joins `tags`.
    pub task: Option<String>,
    /// Repositories of the sources (an edge also counts its ends').
    pub repos: Vec<String>,
    /// Domains of the node (an edge counts its ends').
    pub domains: Vec<String>,
    /// Agents that wrote the item (creator, last updater, history).
    pub by: Vec<String>,
}

/// Context soft-prioritizes a project-wide review queue. It never filters out its backlog.
#[derive(Debug, Clone, Default)]
pub struct ReviewQueueContext {
    pub task: Option<String>,
    pub repo: Option<String>,
    /// Directory of the session within the project, when narrower than the root.
    pub directory: Option<std::path::PathBuf>,
    pub window_days: u32,
}

/// Filters of [`Baak::neighbors_with`].
#[derive(Debug, Clone)]
pub struct NeighborOptions {
    /// Hops from the node, 1 to 3.
    pub depth: u32,
    /// Only edges of these types (empty: every type).
    pub relations: Vec<String>,
    /// Only edges at least this close (0 to 1).
    pub min_proximity: f64,
    /// Keep obsolete edges and nodes.
    pub include_obsolete: bool,
}

impl Default for NeighborOptions {
    fn default() -> Self {
        Self {
            depth: 1,
            relations: Vec::new(),
            min_proximity: 0.0,
            include_obsolete: false,
        }
    }
}

#[derive(Clone)]
pub struct Baak {
    deltas: Arc<context_delivery::DeltaCache>,
    context_links: Vec<(String, String)>,
    store: Arc<dyn Store>,
    /// Directory sources resolve against, overriding the project's root (`BAAK_ROOT`).
    root_override: Option<PathBuf>,
    /// Folder of the repositories of each project, as its schema was last read.
    repos_dirs: Arc<RwLock<HashMap<String, Option<String>>>>,
}

/// How an edge came to be recorded (grafo-conhecimento/confianca#natureza-da-relacao): maintained by the structural
/// extraction or declared by someone. Suggestions are never edges (see `edge_details`).
pub fn recorded_as(edge: &Edge) -> &'static str {
    if edge.extracted { "extracted" } else { "declared" }
}

fn journal_for(
    before: &Graph,
    cs: &ChangeSet,
    meta: &WriteMeta,
    now: Timestamp,
) -> Vec<JournalEntry> {
    let entry = |operation: &str, id: &str, nature: &str| JournalEntry {
        at: now,
        operation: operation.into(),
        id: id.into(),
        nature: nature.into(),
        by: meta.by.clone(),
        session: meta.session.clone(),
        task: meta.task.clone(),
        extra: Default::default(),
    };
    let mut out = Vec::new();
    for n in &cs.upsert_nodes {
        out.push(entry(
            if before.node(&n.id).is_some() {
                "update"
            } else {
                "create"
            },
            &n.id,
            "node",
        ));
    }
    for e in &cs.upsert_edges {
        out.push(entry(
            if before.edge(&e.id).is_some() {
                "update"
            } else {
                "link"
            },
            &e.id,
            "edge",
        ));
    }
    out.extend(cs.delete_nodes.iter().map(|id| entry("delete", id, "node")));
    out.extend(cs.delete_edges.iter().map(|id| entry("delete", id, "edge")));
    out
}

/// Refs of a batch: `$name` → id of the node created, and the names whose creation failed.
#[derive(Default)]
struct Refs {
    ids: BTreeMap<String, String>,
    failed: HashSet<String>,
}

impl Refs {
    /// The bare name of a `ref` being declared (`$name` or `name`).
    fn declare<'a>(&self, reference: &'a str) -> Result<&'a str> {
        let name = reference.strip_prefix('$').unwrap_or(reference);
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(BaakError::new(
                "LOTE_REFERENCIA_INVALIDA",
                format!("invalid ref {reference:?} (use $ followed by letters, digits or hyphens)"),
            )
            .at("ref"));
        }
        if self.ids.contains_key(name) || self.failed.contains(name) {
            return Err(BaakError::new(
                "LOTE_REFERENCIA_INVALIDA",
                format!("ref {reference:?} declared twice"),
            )
            .at("ref"));
        }
        Ok(name)
    }

    /// The id behind `id`; errors point at `field`.
    fn resolve(&self, id: &str, field: &str) -> Result<String> {
        let Some(name) = id.strip_prefix('$') else {
            return Ok(id.to_string());
        };
        if let Some(found) = self.ids.get(name) {
            return Ok(found.clone());
        }
        let error = if self.failed.contains(name) {
            BaakError::new(
                "LOTE_REFERENCIA_INVALIDA",
                format!("the creation behind {id:?} failed; fix it first"),
            )
            .hint("derived error: it goes away once the operation that failed is fixed")
            .with("consequence", true)
        } else {
            BaakError::new(
                "LOTE_REFERENCIA_INVALIDA",
                format!(
                    "ref {id:?} is not declared before its use (declare it in create_node.ref)"
                ),
            )
        };
        Err(error.at(field))
    }
}

/// A batch being applied to the in-memory graph.
struct Batch<'a> {
    meta: &'a WriteMeta,
    out: RecordOutcome,
    refs: Refs,
    /// `(operation, id)` of the nodes created.
    created: Vec<(usize, String)>,
}

impl Batch<'_> {
    fn warn(&mut self, warnings: Vec<String>) {
        for w in warnings {
            if !self.out.warnings.contains(&w) {
                self.out.warnings.push(w);
            }
        }
    }

    fn apply(&mut self, i: usize, op: &BatchOperation, g: &mut Graph, ctx: &Ctx) -> Result<()> {
        let ctx = &Ctx {
            schema: ctx.schema,
            root: ctx.root,
            now: ctx.now,
            actor: ctx.actor.clone(),
            secret_confirmed: op.secret_confirmed,
        };
        let task = op.task.as_deref().or(self.meta.task.as_deref());
        let task_tag = task.and_then(text::task_tag);
        let note = |own: &Option<String>| own.clone().or_else(|| self.meta.note.clone());
        match &op.operation {
            Operation::CreateNode { reference, node } => {
                let name = match reference.as_deref() {
                    Some(r) => Some(self.refs.declare(r)?.to_string()),
                    None => None,
                };
                let mut n = node.clone();
                n.note = note(&n.note);
                n.tags.extend(task_tag);
                let created = match ops::add_node_with_report(g, n, ctx) {
                    Ok(created) => created,
                    Err(e) => {
                        self.refs.failed.extend(name);
                        return Err(e);
                    }
                };
                let id = created.node.id.clone();
                if let Some(name) = name {
                    self.refs.ids.insert(name, id.clone());
                }
                self.out.created.push(id.clone());
                self.created.push((i, id));
                self.warn(baak_core::tasks::register_write(g, &created.node.tags, ctx));
                if !created.possible_duplicates.is_empty() {
                    self.warn(vec![duplicate_warning(&created.possible_duplicates)]);
                }
                self.warn(created.warnings);
            }
            Operation::UpdateNode { id, patch } => {
                let id = self.refs.resolve(id, "id")?;
                let mut patch = patch.clone();
                patch.note = note(&patch.note);
                tag_with_task(g, &id, &mut patch, task)?;
                let mut tags = patch.tags.clone();
                tags.extend(task_tag);
                let r = ops::update_node(g, &id, patch, ctx)?;
                self.warn(baak_core::tasks::register_write(g, &tags, ctx));
                self.warn(baak_core::sources::source_warnings(
                    &r.node.sources,
                    Some(ctx.root),
                ));
                if r.changed {
                    self.out.changed.push(id);
                }
            }
            Operation::Link { edge } => {
                let mut e = edge.clone();
                e.note = note(&e.note);
                e.from = self.refs.resolve(&e.from, "from")?;
                e.to = self.refs.resolve(&e.to, "to")?;
                let r = ops::link(g, e, ctx)?;
                if r.created {
                    self.out.created.push(r.edge.id);
                } else if r.changed {
                    self.out.changed.push(r.edge.id);
                }
            }
            Operation::Revalidate {
                id,
                result,
                note: own,
            } => {
                let id = self.refs.resolve(id, "id")?;
                let r = ops::revalidate(g, &id, *result, note(own).as_deref(), ctx)?;
                self.warn(r.warnings);
                self.out.revalidated.push(id);
            }
        }
        Ok(())
    }

    /// Errors for the nodes created that no live relation touches. An allowed one records the
    /// reason in its history instead.
    fn isolated(&self, operations: &[BatchOperation], g: &mut Graph, ctx: &Ctx) -> Vec<BaakError> {
        let mut errors = Vec::new();
        for (i, id) in &self.created {
            let linked = g
                .edges
                .iter()
                .any(|e| e.cycle.status != Status::Obsolete && (e.from == *id || e.to == *id));
            if linked {
                continue;
            }
            let allowed = operations[*i]
                .isolated_allowed
                .as_deref()
                .map(str::trim)
                .filter(|reason| !reason.is_empty());
            match (allowed, g.node_mut(id)) {
                (Some(reason), Some(node)) => baak_core::lifecycle::record_history(
                    &mut node.cycle,
                    ctx.schema,
                    ctx.now,
                    baak_core::HistoryKind::Created,
                    &ctx.actor,
                    Some(&format!("isolated allowed: {reason}")),
                ),
                _ => errors.push(
                    BaakError::new(
                        "NO_ILHADO",
                        format!("node {id} would end the batch without any relation"),
                    )
                    .at(format!("operations[{i}]"))
                    .hint("link it in this batch (from/to) or declare isolatedAllowed with the reason"),
                ),
            }
        }
        errors
    }
}

/// The patch plus the task's tag, unless the node already belongs to the task.
fn tag_with_task(graph: &Graph, id: &str, patch: &mut NodePatch, task: Option<&str>) -> Result<()> {
    let Some(task) = task.filter(|t| !t.trim().is_empty()) else {
        return Ok(());
    };
    let (task, tag) = baak_core::tasks::task_id(task)?;
    let member = graph
        .node(id)
        .is_some_and(|n| baak_core::tasks::has_task_tag(&n.tags, &task));
    if !member {
        patch.tags.push(tag);
    }
    Ok(())
}

impl Baak {
    /// An engine that depends on nothing but its store (the process environment is not read).
    pub fn new(store: Arc<dyn Store>) -> Self {
        Self {
            store,
            root_override: None,
            repos_dirs: Default::default(),
            deltas: Default::default(),
            context_links: Vec::new(),
        }
    }

    /// Applies the process environment the entry points honor: `BAAK_ROOT` overrides the directory
    /// sources resolve against.
    pub fn with_env(mut self) -> Self {
        self.context_links = std::env::var("BAAK_CONTEXT_LINKS")
            .unwrap_or_default()
            .split(',')
            .filter_map(|s| s.split_once('='))
            .map(|(a, b)| (a.trim().to_owned(), b.trim().to_owned()))
            .filter(|(a, b)| !a.is_empty() && !b.is_empty())
            .collect();
        let root = std::env::var_os("BAAK_ROOT")
            .filter(|r| !r.is_empty())
            .map(PathBuf::from);
        self.with_root_override(root)
    }

    /// Directory sources resolve against, whatever the project's root says.
    pub fn with_root_override(mut self, root: Option<PathBuf>) -> Self {
        self.root_override = root;
        self
    }

    pub fn store(&self) -> &Arc<dyn Store> {
        &self.store
    }

    pub async fn projects(&self) -> Result<Vec<Project>> {
        self.store.list_projects().await.map_err(store_error)
    }

    pub async fn project(&self, name: &str) -> Result<Project> {
        self.store
            .get_project(name)
            .await
            .map_err(store_error)?
            .ok_or_else(|| BaakError::not_found(format!("project not found: {name}")).at("project"))
    }

    pub async fn create_project(
        &self,
        name: &str,
        root: Option<&str>,
        schema: Option<Schema>,
    ) -> Result<Project> {
        if text::slugify(name) != name || name.is_empty() {
            return Err(BaakError::invalid(format!(
                "invalid project name: {name:?} (lowercase kebab-case)"
            ))
            .at("name"));
        }
        let schema = schema.unwrap_or_default();
        schema.validate()?;
        self.store
            .create_project(name, root, &schema)
            .await
            .map_err(store_error)
    }

    /// Registers a directory as a project named after it. A directory already registered returns its project; a name
    /// taken by another directory gets a number.
    pub async fn add_folder(&self, folder: &Path) -> Result<Project> {
        let folder = folder
            .canonicalize()
            .ok()
            .filter(|p| p.is_dir())
            .ok_or_else(|| {
                BaakError::not_found(format!("folder not found: {}", folder.display())).at("folder")
            })?;
        let projects = self.projects().await?;
        if let Some(known) = projects.iter().find(|p| {
            p.root
                .as_deref()
                .is_some_and(|r| Path::new(r).canonicalize().is_ok_and(|r| r == folder))
        }) {
            return Ok(known.clone());
        }
        let slug = text::slugify(&folder.file_name().unwrap_or_default().to_string_lossy());
        let base = if slug.is_empty() { "project" } else { &slug };
        let name = std::iter::once(base.to_string())
            .chain((2..).map(|n| format!("{base}-{n}")))
            .find(|name| projects.iter().all(|p| p.name != *name))
            .expect("an endless sequence has a free name");
        let root = baak_core::platform::plain_path(&folder);
        self.create_project(&name, Some(&root.to_string_lossy()), None)
            .await
    }

    pub async fn schema(&self, project: &str) -> Result<Schema> {
        let schema = self.store.get_schema(project).await.map_err(store_error)?;
        self.repos_dirs
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(project.to_string(), schema.layout().repos_dir);
        Ok(schema)
    }

    /// Changes the `layout` of the project schema: where its repositories and documentation live.
    pub async fn set_layout(&self, project: &str, layout: &baak_core::schema::Layout) -> Result<Schema> {
        let mut schema = self.schema(project).await?;
        schema.set_layout(layout);
        schema.validate()?;
        self.store
            .put_schema(project, &schema)
            .await
            .map_err(store_error)?;
        self.schema(project).await
    }

    pub async fn graph(&self, project: &str) -> Result<(Graph, i64)> {
        self.store.load_graph(project).await.map_err(store_error)
    }

    /// Directory sources resolve against: the override (`BAAK_ROOT` via [`Baak::with_env`]), else the project's root, else the cwd.
    /// It also tells the sources where the repositories of that directory live.
    pub async fn root(&self, project: &str) -> Result<PathBuf> {
        let root = self.root_dir(project).await?;
        let known = self
            .repos_dirs
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(project)
            .cloned();
        let dir = match known {
            Some(dir) => dir,
            // an override also answers for a project that was never registered
            None => self
                .schema(project)
                .await
                .ok()
                .and_then(|schema| schema.layout().repos_dir),
        };
        baak_core::sources::set_repos_dir(&root, dir.as_deref());
        Ok(root)
    }

    async fn root_dir(&self, project: &str) -> Result<PathBuf> {
        if let Some(r) = &self.root_override {
            return Ok(r.clone());
        }
        let p = self.project(project).await?;
        Ok(p.root
            .map(PathBuf::from)
            .map(discovery::local_root)
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))))
    }

    /// Load → `f` → diff → commit, retried on revision conflicts. With `dry_run`, nothing is written.
    pub async fn write<T, F>(
        &self,
        project: &str,
        meta: &WriteMeta,
        dry_run: bool,
        mut f: F,
    ) -> Result<T>
    where
        F: FnMut(&mut Graph, &Ctx) -> Result<T>,
    {
        let schema = self.schema(project).await?;
        let root = self.root(project).await?;
        for attempt in 1..=MAX_ATTEMPTS {
            let (before, revision) = self.graph(project).await?;
            let mut graph = before.clone();
            let ctx = Ctx {
                schema: &schema,
                root: &root,
                now: time::now(),
                actor: meta.actor(),
                secret_confirmed: meta.secret_confirmed,
            };
            if let Some(task) = meta.task.as_deref().filter(|t| !t.is_empty()) {
                ops::open_task(&mut graph, task, &ctx)?;
            }
            let out = f(&mut graph, &ctx)?;
            let cs = ChangeSet::between(&before, &graph);
            if dry_run || cs.is_empty() {
                return Ok(out);
            }
            let journal = journal_for(&before, &cs, meta, ctx.now);
            match self.store.commit(project, revision, &cs, &journal).await {
                Ok(_) => return Ok(out),
                Err(StoreError::Conflict { .. }) if attempt < MAX_ATTEMPTS => {
                    tracing::debug!(project, attempt, "revision conflict, retrying");
                }
                Err(e) => return Err(store_error(e)),
            }
        }
        unreachable!("the last attempt returns")
    }

    pub async fn add_node(&self, project: &str, node: NewNode, meta: &WriteMeta) -> Result<Node> {
        Ok(self.add_node_with_report(project, node, meta).await?.node)
    }

    pub async fn add_node_with_report(
        &self,
        project: &str,
        node: NewNode,
        meta: &WriteMeta,
    ) -> Result<ops::AddNodeOutcome> {
        let task_tag = meta.task.as_deref().and_then(text::task_tag);
        self.write(project, meta, false, |g, ctx| {
            let mut n = node.clone();
            n.tags.extend(task_tag.clone());
            let mut out = ops::add_node_with_report(g, n, ctx)?;
            out.warnings
                .extend(baak_core::tasks::register_write(g, &out.node.tags, ctx));
            Ok(out)
        })
        .await
    }

    pub async fn update_node(
        &self,
        project: &str,
        id: &str,
        patch: NodePatch,
        meta: &WriteMeta,
    ) -> Result<ops::UpdateOutcome> {
        self.write(project, meta, false, |g, ctx| {
            let mut patch = patch.clone();
            // as in a batch: the write's note explains the patch when the patch has none (validity needs one)
            patch.note = patch.note.or_else(|| meta.note.clone());
            tag_with_task(g, id, &mut patch, meta.task.as_deref())?;
            let mut tags = patch.tags.clone();
            tags.extend(meta.task.as_deref().and_then(text::task_tag));
            let mut out = ops::update_node(g, id, patch, ctx)?;
            out.warnings
                .extend(baak_core::tasks::register_write(g, &tags, ctx));
            Ok(out)
        })
        .await
    }

    pub async fn link(
        &self,
        project: &str,
        edge: NewEdge,
        meta: &WriteMeta,
    ) -> Result<ops::LinkOutcome> {
        self.write(project, meta, false, |g, ctx| {
            let mut edge = edge.clone();
            edge.note = edge.note.or_else(|| meta.note.clone());
            ops::link(g, edge, ctx)
        })
        .await
    }

    pub async fn revalidate(
        &self,
        project: &str,
        id: &str,
        result: ReviewResult,
        meta: &WriteMeta,
    ) -> Result<ops::RevalidateOutcome> {
        self.write(project, meta, false, |g, ctx| {
            ops::revalidate(g, id, result, meta.note.as_deref(), ctx)
        })
        .await
    }

    /// One decision taken by a person reading the item. `expected` is the item as they read it: it is compared inside
    /// the write, so an item reviewed or edited meanwhile is never overwritten. The conflict brings the current item.
    pub async fn review_expected(
        &self,
        project: &str,
        id: &str,
        decision: &ReadDecision,
        expected: &Value,
        meta: &WriteMeta,
    ) -> Result<ops::RevalidateOutcome> {
        for field in ["validatedAt", "reviews"] {
            if expected["cycle"].get(field).is_none() {
                return Err(BaakError::invalid("the review needs the item as it was read").at(format!("expected.cycle.{field}")));
            }
        }
        self.write(project, meta, false, |g, ctx| {
            let missing = || BaakError::not_found(format!("item not found: {id:?}")).at("id");
            let current = match g.nature_of(id).ok_or_else(missing)? {
                Nature::Node => json!(g.node(id)),
                Nature::Edge => json!(g.edge(id)),
            };
            if !read_matches(expected, &current) {
                return Err(BaakError::conflict("the item changed since it was read").at("expected").with("current", current));
            }
            let note = meta.note.as_deref();
            match decision {
                ReadDecision::Result(result) => ops::revalidate(g, id, *result, note, ctx),
                ReadDecision::HeldUntil(until) => {
                    let validity = Some(baak_core::validity::ValidityInput { until: Some(until.clone()), ..Default::default() });
                    let note = meta.note.clone();
                    if let Some(edge) = g.edge(id).cloned() {
                        ops::link(g, NewEdge { from: edge.from, kind: edge.kind, to: edge.to, description: edge.description, validity, note, ..Default::default() }, ctx)?;
                    } else {
                        ops::update_node(g, id, NodePatch { validity, note, ..Default::default() }, ctx)?;
                    }
                    Ok(ops::RevalidateOutcome { nature: g.nature_of(id), ..Default::default() })
                }
            }
        })
        .await
    }

    /// Resolves reserved investigations against one snapshot. A preview only stages changes
    /// in memory. Rejected submissions are audited separately from the graph transaction.
    pub async fn submit_reviews(
        &self,
        project: &str,
        decisions: &Value,
        preview: bool,
        meta: &WriteMeta,
    ) -> Result<Value> {
        let identity = json!({"decisions": decisions, "by": meta.by, "session": meta.session, "task": meta.task});
        let fingerprint = review_fingerprint(&identity);
        if !preview {
            if let Some(receipt) = self
                .store
                .review_batch_receipt(project, &fingerprint)
                .await
                .map_err(store_error)?
            {
                return Ok(receipt);
            }
        }
        let result = self
            .stage_reviews(project, decisions, &identity, &fingerprint, preview, meta)
            .await;
        if let Err(err) = &result {
            if !preview {
                if let Some(receipt) = self
                    .store
                    .review_batch_receipt(project, &fingerprint)
                    .await
                    .map_err(store_error)?
                {
                    return Ok(receipt);
                }
                // Do not persist rejected input, including a digest of any secret it carried.
                let now = time::now();
                let attempt = review_fingerprint(&json!([
                    time::format(now),
                    std::process::id(),
                    REVIEW_REJECTIONS.fetch_add(1, Ordering::Relaxed)
                ]));
                let entry = JournalEntry {
                    at: now,
                    operation: "review_rejected".into(),
                    id: attempt.clone(),
                    nature: "review_batch".into(),
                    by: None,
                    session: None,
                    task: None,
                    extra: BTreeMap::from([("code".into(), json!(err.code))]),
                };
                self.store
                    .record_review_rejection(project, &entry)
                    .await
                    .map_err(store_error)?;
                return Err(err.clone().with("attempt", attempt));
            }
        }
        result
    }

    async fn stage_reviews(
        &self,
        project: &str,
        decisions: &Value,
        identity: &Value,
        fingerprint: &str,
        preview: bool,
        meta: &WriteMeta,
    ) -> Result<Value> {
        let raw = decisions
            .as_array()
            .filter(|v| (1..=MAX_OPERATIONS).contains(&v.len()))
            .ok_or_else(|| BaakError::invalid("pass between 1 and 100 decisions").at("decisions"))?;
        let session = meta
            .session
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                BaakError::invalid("a review requires the reservation session").at("session")
            })?;
        let by = meta
            .by
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| BaakError::invalid("a review requires an author").at("by"))?;
        baak_core::secrets::require_confirmation(identity, meta.secret_confirmed, "review batch")?;
        let reviews = raw
            .iter()
            .enumerate()
            .map(|(i, raw)| {
                serde_json::from_value::<ReviewSubmission>(raw.clone()).map_err(|_| {
                    BaakError::invalid("invalid review decision fields").at(format!("decisions[{i}]"))
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let expected = reviews[0].lease.revision;
        let mut items = BTreeSet::new();
        for review in &reviews {
            let lease = &review.lease;
            if lease.project != project
                || lease.session != session
                || lease.revision != expected
                || !items.insert(lease.item.as_str())
            {
                return Err(BaakError::invalid(
                    "review requires distinct reservations from this project, session and revision",
                )
                .at("decisions"));
            }
        }
        let (before, revision) = self.graph(project).await?;
        if revision != expected {
            return Err(BaakError::conflict(
                "read the current graph before acquiring a new review reservation",
            ));
        }
        let schema = self.schema(project).await?;
        let root = self.root(project).await?;
        let mut graph = before.clone();
        let ctx = Ctx {
            schema: &schema,
            root: &root,
            now: time::now(),
            actor: meta.actor(),
            secret_confirmed: meta.secret_confirmed,
        };
        let mut outcomes = Vec::with_capacity(reviews.len());
        for (i, review) in reviews.iter().enumerate() {
            let id = &review.lease.item;
            let out = assess_review(&mut graph, review, &items, &ctx, preview)
                .map_err(|err| err.within(&format!("decisions[{i}]")))?;
            outcomes
                .push(json!({"id": id, "generation": review.lease.generation, "decision": out}));
        }
        let changes = ChangeSet::between(&before, &graph);
        let receipt = json!({"batch": fingerprint, "by": by, "session": session, "reviewedRevision": revision,
            "revision": revision + i64::from(!changes.is_empty() && !preview), "at": time::format(ctx.now),
            "preview": preview, "decisions": outcomes});
        if preview {
            return Ok(receipt);
        }
        let mut journal = journal_for(&before, &changes, meta, ctx.now);
        journal.extend(reviews.iter().zip(outcomes).map(|(review, outcome)| {
            JournalEntry {
                at: ctx.now,
                operation: if matches!(review.decision, ReviewDecision::Blocked { .. }) {
                    "review_blocked"
                } else {
                    "revalidate"
                }
                .into(),
                id: review.lease.item.clone(),
                nature: if before.node(&review.lease.item).is_some() {
                    "node"
                } else {
                    "edge"
                }
                .into(),
                by: meta.by.clone(),
                session: meta.session.clone(),
                task: meta.task.clone(),
                extra: BTreeMap::from([
                    ("batch".into(), json!(fingerprint)),
                    ("reviewedRevision".into(), json!(revision)),
                    ("review".into(), outcome),
                ]),
            }
        }));
        let leases = reviews
            .into_iter()
            .map(|review| review.lease)
            .collect::<Vec<_>>();
        self.store
            .commit_review_batch(&leases, fingerprint, &receipt, &changes, &journal)
            .await
            .map_err(|err| match err {
                StoreError::ReviewLeaseLost { .. } => BaakError::conflict(
                    "the graph or a reservation changed before the review could commit",
                ),
                other => store_error(other),
            })
    }

    /// Atomic batch: validates every operation and writes all or nothing. On failure the error
    /// lists every problem with its path (`operations[3].sources[0]`). A node created here may not
    /// end the batch without a relation unless its operation says why (`isolatedAllowed`).
    pub async fn record<O: Into<BatchOperation>>(
        &self,
        project: &str,
        operations: Vec<O>,
        meta: &WriteMeta,
        dry_run: bool,
    ) -> Result<RecordOutcome, BatchErrors> {
        let operations: Vec<BatchOperation> = operations.into_iter().map(Into::into).collect();
        let reject = |error: BaakError| BatchErrors {
            errors: vec![error.at("operations")],
        };
        if operations.is_empty() {
            return Err(reject(BaakError::invalid(
                "'operations' must be a non-empty list",
            )));
        }
        if operations.len() > MAX_OPERATIONS {
            return Err(reject(
                BaakError::invalid(format!(
                    "batch with {} operations; the limit is {MAX_OPERATIONS}",
                    operations.len()
                ))
                .hint("split it into smaller batches"),
            ));
        }
        let mut collected: Vec<BaakError> = Vec::new();
        let result = self
            .write(project, meta, dry_run, |g, ctx| {
                collected.clear();
                let mut batch = Batch {
                    meta,
                    out: RecordOutcome {
                        simulated: dry_run,
                        ..Default::default()
                    },
                    refs: Refs::default(),
                    created: Vec::new(),
                };
                for (i, op) in operations.iter().enumerate() {
                    if let Err(e) = batch.apply(i, op, g, ctx) {
                        collected.push(e.within(&format!("operations[{i}]")));
                    }
                }
                collected.extend(batch.isolated(&operations, g, ctx));
                if collected.is_empty() {
                    batch.out.refs = batch.refs.ids;
                    Ok(batch.out)
                } else {
                    Err(BaakError::invalid("batch rejected"))
                }
            })
            .await;
        match result {
            Ok(out) => Ok(out),
            Err(_) if !collected.is_empty() => Err(BatchErrors { errors: collected }),
            Err(e) => Err(BatchErrors { errors: vec![e] }),
        }
    }

    pub async fn node(&self, project: &str, id: &str) -> Result<Node> {
        let (g, _) = self.graph(project).await?;
        g.node(id)
            .cloned()
            .ok_or_else(|| BaakError::not_found(format!("node not found: {id:?}")).at("id"))
    }

    /// Read-only node context calculated by the core and never persisted.
    pub async fn node_details(&self, project: &str, id: &str) -> Result<Value> {
        let (graph, _) = self.evidence_graph(project).await?;
        let node = graph
            .node(id)
            .cloned()
            .ok_or_else(|| BaakError::not_found(format!("node not found: {id:?}")).at("id"))?;
        let schema = self.schema(project).await?;
        let mut details =
            serde_json::to_value(&node).map_err(|e| BaakError::invalid(e.to_string()))?;
        if let Some(object) = details.as_object_mut() {
            let now = time::now();
            object.insert(
                "effectiveStatus".into(),
                json!(effective_status(&node.cycle, now)),
            );
            // grafo-conhecimento/confianca#validade: ended, bounded or unknown period
            object.insert(
                "validityReading".into(),
                json!(baak_core::validity::reading(&node.extra, now)),
            );
            let relations: Vec<_> = graph
                .edges
                .iter()
                .filter(|edge| edge.from == node.id || edge.to == node.id)
                .collect();
            let annotations = baak_core::relations::annotate_many(
                &graph,
                relations.iter().copied(),
                &schema.relation_types,
            );
            object.insert(
                "relations".into(),
                json!(
                    relations
                        .into_iter()
                        .zip(annotations)
                        .map(|(edge, annotation)| {
                            let mut relation = json!({
                                "id": edge.id,
                                "type": edge.kind,
                                "direction": if edge.from == node.id { "out" } else { "in" },
                                "other": if edge.from == node.id { &edge.to } else { &edge.from },
                                "description": edge.description,
                                "proximity": edge.proximity,
                                "status": effective_status(&edge.cycle, now),
                            });
                            if let Some(annotation) = annotation {
                                relation["suggestedType"] = json!(annotation.suggested_type);
                                relation["confidenceSuggestion"] =
                                    json!(annotation.confidence_suggestion);
                                if annotation.inverse_suggestion {
                                    relation["inverseSuggestion"] = json!(true);
                                }
                            }
                            relation
                        })
                        .collect::<Vec<_>>()
                ),
            );
            let aliases = baak_core::aliases::suggested(&node.title, &node.aliases, &schema.synonyms);
            if !aliases.is_empty() {
                object.insert("aliasesSuggested".into(), json!(aliases));
            }
            let domains = baak_core::domains::suggest(&graph, &node, &schema);
            if !domains.is_empty() {
                object.insert("domainSuggested".into(), json!(domains));
            }
            if node.cycle.status != Status::Obsolete {
                let duplicates = baak_core::similarity::candidates(
                    &graph,
                    &node,
                    baak_core::similarity::READ_THRESHOLD,
                    &[],
                );
                if !duplicates.is_empty() {
                    object.insert("possibleDuplicates".into(), json!(duplicates));
                }
            }
        }
        Ok(details)
    }

    /// Read-only edge context calculated on read and never persisted: the edge, its effective
    /// status, the ends (id and title) and the type suggestion, when there is one.
    pub async fn edge_details(&self, project: &str, id: &str) -> Result<Value> {
        let (graph, _) = self.evidence_graph(project).await?;
        let edge = graph
            .edges
            .iter()
            .find(|e| e.id == id)
            .cloned()
            .ok_or_else(|| BaakError::not_found(format!("edge not found: {id:?}")).at("id"))?;
        let schema = self.schema(project).await?;
        let mut details =
            serde_json::to_value(&edge).map_err(|e| BaakError::invalid(e.to_string()))?;
        let end = |node_id: &str| json!({"id": node_id, "title": graph.node(node_id).map(|n| n.title.as_str())});
        details["nature"] = json!("edge");
        details["effectiveStatus"] = json!(effective_status(&edge.cycle, time::now()));
        // grafo-conhecimento/confianca#natureza-da-relacao and #validade
        details["recordedAs"] = json!(recorded_as(&edge));
        details["validityReading"] = json!(baak_core::validity::reading(&edge.extra, time::now()));
        details["fromNode"] = end(&edge.from);
        details["toNode"] = end(&edge.to);
        // grafo-conhecimento/ontologia#catalogo-de-verbos: the contract of the edge's verb, as in /schema
        details["verb"] = json!(baak_core::ontology::spec_for(&schema, &edge.kind));
        if let Some(Some(annotation)) = baak_core::relations::annotate_many(
            &graph,
            std::iter::once(&edge),
            &schema.relation_types,
        )
        .into_iter()
        .next()
        {
            details["suggestedType"] = json!(annotation.suggested_type);
            details["confidenceSuggestion"] = json!(annotation.confidence_suggestion);
            if annotation.inverse_suggestion {
                details["inverseSuggestion"] = json!(true);
            }
            // a suggestion is only read: it never becomes an edge, an impact path or a count by itself
            details["suggestion"] = json!({
                "type": annotation.suggested_type,
                "confidence": annotation.confidence_suggestion,
                "inverse": annotation.inverse_suggestion,
                "recordedAs": "suggested",
            });
        }
        Ok(details)
    }

    /// The relation catalog of a project (grafo-conhecimento/ontologia#catalogo-de-verbos).
    pub async fn relation_catalog(&self, project: &str) -> Result<Vec<baak_core::ontology::RelationSpec>> {
        Ok(baak_core::ontology::catalog(&self.schema(project).await?))
    }

    /// The schema as the HTTP API returns it: the stored schema plus the resolved relation catalog (`relations`).
    pub async fn schema_view(&self, project: &str) -> Result<Value> {
        let schema = self.schema(project).await?;
        let mut out = serde_json::to_value(&schema).map_err(|e| BaakError::invalid(e.to_string()))?;
        out["relations"] = json!(baak_core::ontology::catalog(&schema));
        Ok(out)
    }

    /// A node (see [`Baak::node_details`]) or an edge (see [`Baak::edge_details`]) by id; an edge id is
    /// `from|type|to`.
    pub async fn item_details(&self, project: &str, id: &str) -> Result<Value> {
        // Node identifiers cannot contain the edge separator.
        if id.contains('|') {
            return self.edge_details(project, id).await;
        }
        self.node_details(project, id).await
    }

    /// Nodes and edges within `depth` hops of a node.
    pub async fn neighbors(&self, project: &str, id: &str, depth: u32) -> Result<Neighborhood> {
        let options = NeighborOptions {
            depth,
            ..Default::default()
        };
        self.neighbors_with(project, id, &options).await
    }

    /// [`Baak::neighbors`] with filters: only edges of the `relations` types (all when empty) and
    /// at least `min_proximity` close. Only active paths are expanded unless
    /// `include_obsolete`. Nodes come nearest first, then by proximity of the edge that led to
    /// them, then by id.
    pub async fn neighbors_with(
        &self,
        project: &str,
        id: &str,
        options: &NeighborOptions,
    ) -> Result<Neighborhood> {
        let (g, _) = self.evidence_graph(project).await?;
        let schema = self.schema(project).await?;
        let center = g
            .node(id)
            .cloned()
            .ok_or_else(|| BaakError::not_found(format!("node not found: {id:?}")).at("id"))?;
        if !(1..=3).contains(&options.depth) {
            return Err(BaakError::invalid("depth must be between 1 and 3").at("depth"));
        }
        let now = time::now();
        let out_of_the_way = |n: &Node| {
            effective_status(&n.cycle, now) != Status::Active
                || baak_core::tasks::consolidated_into(n).is_some()
        };
        let allowed = |e: &Edge| {
            (options.include_obsolete
                || (effective_status(&center.cycle, now) == Status::Active
                    && effective_status(&e.cycle, now) == Status::Active))
                && (options.relations.is_empty() || options.relations.contains(&e.kind))
                && e.proximity >= options.min_proximity
        };
        let mut seen: HashSet<&str> = HashSet::from([center.id.as_str()]);
        let mut frontier = vec![center.id.as_str()];
        // node id → (depth, proximity of the edge that reached it)
        let mut reached: HashMap<&str, (u32, f64)> = HashMap::new();
        let mut edges: Vec<Edge> = Vec::new();
        let mut edge_ids = HashSet::new();
        for hop in 1..=options.depth {
            let mut next = Vec::new();
            for nid in frontier {
                for e in g.edges_of(nid).filter(|e| allowed(e)) {
                    let other = if e.from == nid {
                        e.to.as_str()
                    } else {
                        e.from.as_str()
                    };
                    let Some(node) = g.node(other) else { continue };
                    if seen.contains(other) {
                        if edge_ids.insert(e.id.as_str()) {
                            edges.push(e.clone());
                        }
                        continue;
                    }
                    if !options.include_obsolete && out_of_the_way(node) {
                        continue;
                    }
                    if edge_ids.insert(e.id.as_str()) {
                        edges.push(e.clone());
                    }
                    seen.insert(other);
                    reached.insert(other, (hop, e.proximity));
                    next.push(other);
                }
            }
            frontier = next;
        }
        let annotations =
            baak_core::relations::annotate_many(&g, edges.iter(), &schema.relation_types);
        for (edge, annotation) in edges.iter_mut().zip(annotations) {
            if let Some(annotation) = annotation {
                edge.extra
                    .insert("suggestedType".into(), json!(annotation.suggested_type));
                edge.extra.insert(
                    "confidenceSuggestion".into(),
                    json!(annotation.confidence_suggestion),
                );
                if annotation.inverse_suggestion {
                    edge.extra.insert("inverseSuggestion".into(), json!(true));
                }
            }
        }
        let mut nodes: Vec<Node> = g
            .nodes
            .iter()
            .filter(|n| n.id != center.id && seen.contains(n.id.as_str()))
            .cloned()
            .collect();
        nodes.sort_by(|a, b| {
            let (da, pa) = reached
                .get(a.id.as_str())
                .copied()
                .unwrap_or((u32::MAX, 0.0));
            let (db, pb) = reached
                .get(b.id.as_str())
                .copied()
                .unwrap_or((u32::MAX, 0.0));
            da.cmp(&db)
                .then(pb.total_cmp(&pa))
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(Neighborhood {
            center,
            nodes,
            edges,
        })
    }

    /// Items due for review (expired) or suspect.
    pub async fn pending(&self, project: &str) -> Result<Vec<PendingItem>> {
        self.pending_with(project, &PendingOptions::default()).await
    }

    /// [`Baak::pending`] narrowed by [`PendingOptions`]. Suspect first, then the most overdue, then
    /// the lowest consolidation level, then the id.
    pub async fn pending_with(
        &self,
        project: &str,
        options: &PendingOptions,
    ) -> Result<Vec<PendingItem>> {
        let (g, _) = self.evidence_graph(project).await?;
        let now = time::now();
        let mut out = Self::pending_items(&g, options, now);
        self.populate_pending_usage(project, &mut out).await;
        self.populate_pending_decisions(project, &mut out, now).await?;
        // suspect first, then the most overdue, the lowest level, the most used, the id
        out.sort_by(|(a, oa), (b, ob)| {
            (a.status != Status::Suspect)
                .cmp(&(b.status != Status::Suspect))
                .then(ob.cmp(oa))
                .then(a.level.cmp(&b.level))
                .then(b.uses_30d.cmp(&a.uses_30d))
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(out.into_iter().map(|(item, _)| item).collect())
    }

    async fn populate_pending_decisions(
        &self,
        project: &str,
        out: &mut [(PendingItem, i64)],
        now: Timestamp,
    ) -> Result<()> {
        let entries = self
            .store
            .journal_range(project, Some(now - chrono::Duration::days(90)), None)
            .await
            .map_err(store_error)?;
        // chronological: a later decision replaces an earlier block
        let mut decisions: HashMap<&str, (Option<Value>, u32)> = HashMap::new();
        for entry in &entries {
            let Some(review) = entry.extra.get("review").map(|r| &r["decision"]) else {
                continue;
            };
            let seen = decisions.entry(entry.id.as_str()).or_default();
            if entry.operation == "review_blocked" {
                let mut blocked = review.clone();
                blocked["by"] = json!(entry.by);
                blocked["at"] = json!(time::format(entry.at));
                seen.0 = Some(blocked);
            } else {
                *seen = (None, seen.1 + 1);
            }
        }
        for (item, _) in out {
            if let Some((blocked, recurrences)) = decisions.get(item.id.as_str()) {
                item.blocked = blocked.clone();
                item.recurrences = *recurrences;
            }
        }
        Ok(())
    }

    async fn populate_pending_usage(&self, project: &str, out: &mut [(PendingItem, i64)]) {
        let uses = self.usage_counts(project, 30).await.unwrap_or_default();
        for (item, _) in out {
            item.uses_30d = uses.get(&item.id).copied().unwrap_or(0);
        }
    }

    fn pending_items(
        g: &baak_core::Graph,
        options: &PendingOptions,
        now: Timestamp,
    ) -> Vec<(PendingItem, i64)> {
        let horizon = now + chrono::Duration::days(i64::from(options.window_days));
        let nodes: HashMap<&str, &Node> = g.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let tags: Vec<String> = options
            .tags
            .iter()
            .cloned()
            .chain(options.task.as_deref().and_then(text::task_tag))
            .collect();
        let mut out: Vec<(PendingItem, i64)> = Vec::new();
        let mut push = |id: &str,
                        nature,
                        kind: &str,
                        title: String,
                        c: &baak_core::Cycle,
                        node_tags: &[String],
                        repos: BTreeSet<String>,
                        domains: Vec<&str>,
                        authors: HashSet<&str>| {
            let status = effective_status(c, now);
            let due = matches!(status, Status::Expired | Status::Suspect)
                || (status == Status::Active && c.next_review_at <= horizon);
            if !due
                || (!options.types.is_empty() && !options.types.iter().any(|t| t == kind))
                || (!tags.is_empty() && !tags.iter().any(|t| node_tags.contains(t)))
                || (!options.repos.is_empty() && !options.repos.iter().any(|r| repos.contains(r)))
                || (!options.domains.is_empty()
                    && !options
                        .domains
                        .iter()
                        .any(|d| domains.contains(&d.as_str())))
                || (!options.by.is_empty()
                    && !options.by.iter().any(|a| authors.contains(a.as_str())))
            {
                return;
            }
            let overdue = (now - c.next_review_at).num_seconds();
            out.push((
                PendingItem {
                    id: id.into(),
                    nature,
                    kind: kind.into(),
                    title,
                    status,
                    level: c.level,
                    overdue_days: (overdue as f64 / 8640.0).round() / 10.0,
                    uses_30d: 0,
                    next_review_at: time::format(c.next_review_at),
                    blocked: None,
                    recurrences: 0,
                    divergences: c.divergences.clone(),
                },
                overdue,
            ));
        };
        for n in &g.nodes {
            if baak_core::tasks::consolidated_into(n).is_some() {
                continue;
            }
            push(
                &n.id,
                Nature::Node,
                &n.kind,
                n.title.clone(),
                &n.cycle,
                &n.tags,
                baak_core::sources::repos(&n.sources),
                n.domain.as_deref().into_iter().collect(),
                search::authors_of(n),
            );
        }
        for e in &g.edges {
            let ends: Vec<&Node> = [e.from.as_str(), e.to.as_str()]
                .iter()
                .filter_map(|id| nodes.get(id).copied())
                .collect();
            let title = format!(
                "{} —{}→ {}",
                nodes
                    .get(e.from.as_str())
                    .map_or(e.from.as_str(), |n| n.title.as_str()),
                e.kind,
                nodes
                    .get(e.to.as_str())
                    .map_or(e.to.as_str(), |n| n.title.as_str())
            );
            let mut repos = baak_core::sources::repos(&e.sources);
            for n in &ends {
                repos.extend(baak_core::sources::repos(&n.sources));
            }
            let mut authors: HashSet<&str> = HashSet::new();
            authors.insert(e.provenance.created_by.as_str());
            authors.extend(e.provenance.updated_by.as_deref());
            authors.extend(e.cycle.history.iter().filter_map(|h| h.by.as_deref()));
            push(
                &e.id,
                Nature::Edge,
                &e.kind,
                title,
                &e.cycle,
                &[],
                repos,
                ends.iter().filter_map(|n| n.domain.as_deref()).collect(),
                authors,
            );
        }
        out
    }

    pub async fn stats(&self, project: &str) -> Result<Stats> {
        let (g, revision) = self.evidence_graph(project).await?;
        let now = time::now();
        let mut s = Stats {
            project: project.into(),
            revision,
            nodes: g.nodes.len(),
            edges: g.edges.len(),
            open_tasks: g
                .tasks
                .values()
                .filter(|t| t.state == baak_core::TaskState::Open)
                .count(),
            by_type: BTreeMap::new(),
            by_status: BTreeMap::new(),
            by_domain: BTreeMap::new(),
        };
        for n in &g.nodes {
            *s.by_type.entry(n.kind.clone()).or_default() += 1;
            *s.by_status
                .entry(effective_status(&n.cycle, now).as_str().into())
                .or_default() += 1;
            *s.by_domain
                .entry(n.domain.clone().unwrap_or_else(|| "no-domain".into()))
                .or_default() += 1;
        }
        Ok(s)
    }

    pub async fn search_report(
        &self,
        project: &str,
        query: &str,
        options: &SearchOptions,
    ) -> Result<SearchReport> {
        self.run_search(project, query, options).await
    }

    pub async fn search(
        &self,
        project: &str,
        query: &str,
        options: &SearchOptions,
    ) -> Result<Vec<SearchHit>> {
        let report = self.search_report(project, query, options).await?;
        for warning in &report.warnings {
            tracing::warn!(project, %warning, "semantic search degraded");
        }
        Ok(report.results)
    }

    pub async fn semantic_status(&self, project: &str) -> Result<semantic::SemanticStatus> {
        self.project(project).await?;
        Ok(semantic::status(project))
    }

    pub async fn warm_semantics(&self, project: &str) -> Result<Value> {
        self.warm_vectors(project).await
    }

    /// Acquires an investigation for the exact project snapshot shown to the agent.
    pub async fn acquire_review(
        &self,
        project: &str,
        id: &str,
        revision: i64,
        session: &str,
    ) -> Result<Option<baak_store::ReviewLease>> {
        if session.trim().is_empty() {
            return Err(
                BaakError::invalid("a session is required to acquire a review").at("session"),
            );
        }
        let (graph, current) = self.graph(project).await?;
        if revision != current {
            return Err(
                BaakError::conflict("the project changed since this investigation was read")
                    .hint("read the current context or review queue"),
            );
        }
        let eligible = graph
            .node(id)
            .is_some_and(|n| n.cycle.status != Status::Obsolete)
            || graph
                .edges
                .iter()
                .any(|e| e.id == id && e.cycle.status != Status::Obsolete);
        if !eligible {
            return Err(BaakError::not_found(format!("no reviewable item: {id}")).at("id"));
        }
        self.store
            .acquire_review(project, id, revision, session, 15 * 60 * 1000)
            .await
            .map_err(store_error)
    }

    /// Briefing to start a task: relevant nodes, their relations and what needs attention.
    pub async fn context(
        &self,
        project: &str,
        query: &str,
        files: &[String],
        budget_tokens: usize,
    ) -> Result<Value> {
        self.context_for(project, query, files, None, budget_tokens)
            .await
    }

    /// [`Baak::context`] for a task: the nodes tagged `task-<id>` join the briefing after the ones
    /// the query and the files found. At least one of `query`, `files` and `task` is required.
    pub async fn context_for(
        &self,
        project: &str,
        query: &str,
        files: &[String],
        task: Option<&str>,
        budget_tokens: usize,
    ) -> Result<Value> {
        self.investigation_context(
            project,
            query,
            files,
            task,
            budget_tokens,
            &ContextOptions::default(),
        )
        .await
    }

    pub async fn about_file(
        &self,
        project: &str,
        repo: Option<&str>,
        path: &str,
    ) -> Result<Vec<SourceRef>> {
        self.store
            .items_citing(project, repo, path)
            .await
            .map_err(store_error)
    }

    pub async fn journal(&self, project: &str, limit: u32) -> Result<Vec<JournalEntry>> {
        self.store
            .journal(project, limit)
            .await
            .map_err(store_error)
    }

    /// Declares that a session ended without new knowledge.
    pub async fn nothing_to_record(
        &self,
        project: &str,
        reason: &str,
        author: Option<String>,
        host: Option<String>,
        session: Option<String>,
    ) -> Result<SessionRecord> {
        let reason = reason.trim();
        if reason.is_empty() || reason.chars().count() > 280 {
            return Err(BaakError::invalid("reason is required (up to 280 characters)").at("reason"));
        }
        let rec = SessionRecord {
            at: time::now(),
            author,
            host,
            session,
            reason: Some(reason.into()),
            extra: Default::default(),
        };
        self.project(project).await?;
        self.store
            .append_session(project, &rec)
            .await
            .map_err(store_error)?;
        Ok(rec)
    }
}

use baak_core::BaakError;
use sha2::{Digest, Sha256};

use crate::Result;

mod impact;
mod report;
mod snapshot;

fn invalid(path: &str, message: &str) -> BaakError {
    BaakError::invalid(message).at(path)
}

fn digest(bytes: &[u8]) -> String {
    format!("sha256:{:x}", Sha256::digest(bytes))
}

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use baak_core::{DocumentWrite, time};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{Baak, store_error};

mod findings;
#[cfg(test)]
mod tests;

use findings::{Decision, Finding, FindingInput, ValidateInput};
use impact::Context;
use snapshot::{Snapshot, Target, sanitize_text};

const REVIEW: &str = "engineering-review";
const CAPTURE: &str = "engineering-review-capture";
const MAX_RETRIES: usize = 5;
static NEXT_ID: AtomicU64 = AtomicU64::new(0);

fn now() -> String {
    time::format(time::now())
}

fn identifier(prefix: &str) -> String {
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let sequence = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let identity = digest(format!("{}:{timestamp}:{sequence}", std::process::id()).as_bytes());
    format!("{prefix}-{}", &identity[7..31])
}

fn required_text(path: &str, value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.chars().count() > max {
        return Err(invalid(path, &format!("give text up to {max} characters")));
    }
    if sanitize_text(value) != value {
        return Err(invalid(
            path,
            "remove possible credentials or unsafe control characters",
        ));
    }
    Ok(())
}

fn optional_text(path: &str, value: Option<&str>, max: usize) -> Result<()> {
    value.map_or(Ok(()), |value| required_text(path, value, max))
}

fn read<T: DeserializeOwned>(input: &Value) -> Result<T> {
    serde_json::from_value(input.clone()).map_err(|error| {
        invalid("input", "invalid review input")
            .with("detail", json!(sanitize_text(&error.to_string())))
    })
}

fn stored<T: DeserializeOwned>(body: &str) -> Result<T> {
    serde_json::from_str(body)
        .map_err(|_| BaakError::new("STORAGE", "stored engineering review could not be read"))
}

fn checked_request(input: &Value) -> Result<()> {
    if !input.is_object() {
        return Err(invalid("input", "supply a JSON object"));
    }
    if serde_json::to_vec(input).is_ok_and(|bytes| bytes.len() > 512 * 1024) {
        return Err(invalid("input", "review input exceeds 512 KiB"));
    }
    Ok(())
}

fn document<T: Serialize>(kind: &str, id: &str, data: &T) -> Result<DocumentWrite> {
    Ok(DocumentWrite {
        kind: kind.into(),
        id: id.into(),
        content_type: "application/json".into(),
        body: serde_json::to_string(data)
            .map_err(|_| BaakError::new("STORAGE", "review could not be encoded"))?,
    })
}

fn id_from(input: &Value) -> Result<&str> {
    let id = input["id"]
        .as_str()
        .ok_or_else(|| invalid("id", "review id is required"))?;
    required_text("id", id, 80)?;
    Ok(id)
}

fn actor(input: Option<String>) -> Result<String> {
    let actor = input
        .or_else(|| std::env::var("BAAK_AGENT").ok())
        .ok_or_else(|| invalid("actor", "name the researcher or reviewing person"))?;
    required_text("actor", &actor, 200)?;
    Ok(actor.trim().into())
}

fn window(
    offset: Option<usize>,
    limit: Option<usize>,
    default: usize,
    max: usize,
) -> (usize, usize) {
    (offset.unwrap_or(0), limit.unwrap_or(default).clamp(1, max))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateInput {
    target: Target,
    title: Option<String>,
    mode: Option<String>,
    modes: Option<Vec<String>>,
    profile: Option<String>,
    change_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    run_id: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    repo: Option<String>,
    path: Option<String>,
    change: Option<String>,
    spec: Option<String>,
    node: Option<String>,
    #[serde(default = "yes")]
    check_stale: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubmitInput {
    run_id: String,
    actor: Option<String>,
    #[serde(default)]
    findings: Vec<FindingInput>,
    failure: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProposeInput {
    run_id: Option<String>,
    findings: Vec<String>,
    #[serde(default)]
    simulate: bool,
}

#[derive(Deserialize)]
struct ImpactInput {
    target: Target,
    profile: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Review {
    id: String,
    title: String,
    target: Target,
    profile: String,
    modes: Vec<String>,
    change_id: Option<String>,
    status: ReviewStatus,
    revision: u64,
    created_at: String,
    updated_at: String,
    runs: Vec<Run>,
    summary: Option<String>,
    events: Vec<Value>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ReviewStatus {
    Open,
    Finished,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    id: String,
    status: RunStatus,
    author: Option<String>,
    created_at: String,
    completed_at: Option<String>,
    failure: Option<String>,
    snapshot: Option<Value>,
    context: Option<Value>,
    comparison: Comparison,
    findings: Vec<Finding>,
    submission_hash: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum RunStatus {
    Pending,
    Submitted,
    Failed,
}

#[derive(Debug, Serialize, Deserialize)]
struct Capture {
    snapshot: Snapshot,
    context: Context,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Comparison {
    previous_run_id: Option<String>,
    previous_findings_run_id: Option<String>,
    added: Vec<Value>,
    changed: Vec<Value>,
    removed: Vec<Value>,
    added_findings: Vec<String>,
    persisted_findings: Vec<String>,
    missing_findings: Vec<String>,
    reopened_findings: Vec<String>,
    pending_resolution: Vec<String>,
}

impl Comparison {
    fn with_snapshot(previous: Option<(&Run, &Capture)>, next: &Capture) -> Self {
        let Some((run, previous)) = previous else {
            return Self::default();
        };
        let old = previous
            .snapshot
            .files
            .iter()
            .map(|file| ((&file.repo, &file.path), file))
            .collect::<BTreeMap<_, _>>();
        let new = next
            .snapshot
            .files
            .iter()
            .map(|file| ((&file.repo, &file.path), file))
            .collect::<BTreeMap<_, _>>();
        Self {
            previous_run_id: Some(run.id.clone()),
            added: new
                .iter()
                .filter(|(key, _)| !old.contains_key(key))
                .map(|(_, file)| file.metadata())
                .collect(),
            changed: new
                .iter()
                .filter_map(|(key, file)| {
                    old.get(key)
                        .filter(|previous| previous.hash != file.hash)
                        .map(|previous| {
                            let mut item = file.metadata();
                            item["previousHash"] = json!(previous.hash);
                            item
                        })
                })
                .collect(),
            removed: old
                .iter()
                .filter(|(key, _)| !new.contains_key(key))
                .map(|(_, file)| file.metadata())
                .collect(),
            ..Self::default()
        }
    }

    fn add_findings(&mut self, previous: Option<(&str, &[Finding])>, current: &[Finding]) {
        let old = previous.map_or(&[][..], |(id, previous)| {
            self.previous_findings_run_id = Some(id.into());
            previous
        });
        let old_ids = old
            .iter()
            .map(|item| item.id.as_str())
            .collect::<BTreeSet<_>>();
        let new_ids = current
            .iter()
            .map(|item| item.id.as_str())
            .collect::<BTreeSet<_>>();
        self.added_findings = new_ids
            .difference(&old_ids)
            .map(|id| (*id).into())
            .collect();
        self.persisted_findings = new_ids
            .intersection(&old_ids)
            .map(|id| (*id).into())
            .collect();
        self.missing_findings = old_ids
            .difference(&new_ids)
            .map(|id| (*id).into())
            .collect();
    }
}

fn spec_matches(reference: &str, wanted: &str) -> bool {
    reference == wanted
        || reference
            .strip_prefix(wanted)
            .is_some_and(|suffix| suffix.starts_with('#'))
}

impl Review {
    fn latest(&self) -> &Run {
        self.runs.last().expect("each review has a run")
    }

    fn latest_mut(&mut self) -> &mut Run {
        self.runs.last_mut().expect("each review has a run")
    }

    fn run(&self, id: Option<&str>) -> Result<&Run> {
        match id {
            None => Ok(self.latest()),
            Some(id) => self
                .runs
                .iter()
                .find(|run| run.id == id)
                .ok_or_else(|| BaakError::not_found("review run was not found").at("runId")),
        }
    }

    fn event(&mut self, kind: &str, data: Value) {
        let at = now();
        self.updated_at = at.clone();
        self.revision += 1;
        self.events
            .push(json!({"kind": kind, "at": at, "revision": self.revision, "data": data}));
    }

    fn matches(&self, page: &Page) -> bool {
        let context_has = |key: &str, wanted: &str| {
            self.runs.iter().any(|run| {
                run.context
                    .as_ref()
                    .and_then(|context| context[key].as_array())
                    .is_some_and(|values| {
                        values.iter().filter_map(Value::as_str).any(|value| {
                            if key == "specs" {
                                spec_matches(value, wanted)
                            } else {
                                value == wanted
                            }
                        })
                    })
            })
        };
        page.change.as_deref().is_none_or(|value| {
            self.change_id.as_deref() == Some(value)
                || context_has("changes", value)
                || self
                    .events
                    .iter()
                    .any(|event| event["kind"] == "proposed" && event["data"]["changeId"] == value)
        }) && page.spec.as_deref().is_none_or(|value| {
            context_has("specs", value)
                || self
                    .runs
                    .iter()
                    .flat_map(|run| &run.findings)
                    .any(|finding| {
                        finding
                            .input
                            .specs
                            .iter()
                            .any(|reference| spec_matches(reference, value))
                    })
        }) && page.node.as_deref().is_none_or(|value| {
            context_has("nodes", value)
                || self
                    .runs
                    .iter()
                    .flat_map(|run| &run.findings)
                    .any(|finding| finding.input.nodes.iter().any(|id| id == value))
        })
    }

    fn view(&self, stale: Option<bool>, detailed: bool) -> Value {
        let last = self.latest();
        let mut report = json!({
            "id": self.id, "title": self.title, "target": self.target,
            "mode": (self.modes.len() == 1).then(|| self.modes.first()).flatten(),
            "modes": self.modes, "profile": self.profile, "changeId": self.change_id,
            "status": self.status, "revision": self.revision, "createdAt": self.created_at,
            "updatedAt": self.updated_at, "stale": stale, "summary": self.summary,
            "runCount": self.runs.len(), "latestRunId": last.id, "latestRunStatus": last.status,
            "findingCount": last.findings.len(),
            "confirmedCount": last.findings.iter().filter(|finding| finding.status == Decision::Confirmed).count(),
        });
        if detailed {
            report["runs"] = json!(self.runs.iter().map(Run::view).collect::<Vec<_>>());
            report["findings"] = last.finding_views();
            report["events"] = json!(self.events);
            report["proposals"] = json!(
                self.events
                    .iter()
                    .filter(|event| event["kind"] == "proposed")
                    .map(|event| &event["data"])
                    .collect::<Vec<_>>()
            );
        } else {
            report["runs"] = json!([last.list_view()]);
            report["findings"] = json!([]);
        }
        report
    }
}

impl Run {
    fn captured(id: String, capture: &Capture, previous: Option<(&Self, &Capture)>) -> Self {
        Self {
            id,
            status: RunStatus::Pending,
            author: None,
            created_at: now(),
            completed_at: None,
            failure: None,
            snapshot: Some(capture.snapshot.summary(0, 20)),
            context: Some(capture.context.summary()),
            comparison: Comparison::with_snapshot(previous, capture),
            findings: Vec::new(),
            submission_hash: None,
        }
    }

    fn failed(id: String, failure: &str) -> Self {
        Self {
            id,
            status: RunStatus::Failed,
            author: None,
            created_at: now(),
            completed_at: Some(now()),
            failure: Some(failure.into()),
            snapshot: None,
            context: None,
            comparison: Comparison::default(),
            findings: Vec::new(),
            submission_hash: None,
        }
    }

    fn finding_views(&self) -> Value {
        json!(
            self.findings
                .iter()
                .map(|finding| finding.view(None))
                .collect::<Vec<_>>()
        )
    }

    fn list_view(&self) -> Value {
        json!({
            "id": self.id, "status": self.status, "author": self.author, "createdAt": self.created_at,
            "completedAt": self.completed_at, "failure": self.failure, "snapshot": self.snapshot,
            "context": self.context,
        })
    }

    fn view(&self) -> Value {
        let mut report = self.list_view();
        report["comparison"] = json!(self.comparison);
        report["findings"] = self.finding_views();
        report
    }
}

impl Baak {
    /// Works on versioned local engineering reviews, independently of graph revalidation.
    pub async fn engineering_review(
        &self,
        project: &str,
        action: &str,
        input: &Value,
    ) -> Result<Value> {
        checked_request(input)?;
        match action {
            "create" => self.create_engineering_review(project, read(input)?).await,
            "impact" => self.engineering_impact(project, read(input)?).await,
            "list" => self.list_engineering_reviews(project, read(input)?).await,
            "get" | "context" => {
                let id = id_from(input)?;
                let (review, _) = self.load_engineering_review(project, id).await?;
                let options: Page = read(input)?;
                let run = review.run(options.run_id.as_deref())?;
                let capture = self.engineering_capture(project, id, run).await?;
                let stale = if options.check_stale {
                    self.engineering_stale(project, &review, capture.as_ref())
                        .await
                } else {
                    None
                };
                if action == "get" {
                    Ok(review.view(stale, true))
                } else {
                    Ok(engineering_context(
                        &review,
                        run,
                        capture.as_ref(),
                        stale,
                        &options,
                    ))
                }
            }
            "submit" | "validate" | "finish" => {
                self.update_engineering_review(project, action, id_from(input)?, input)
                    .await
            }
            "rerun" => {
                self.rerun_engineering_review(project, id_from(input)?)
                    .await
            }
            "propose" => {
                self.propose_engineering_review(project, id_from(input)?, read(input)?)
                    .await
            }
            _ => Err(invalid("action", "unknown engineering review action")),
        }
    }

    /// What the diff of `target` touches in the graph and the Specs, ready for a pull request. Nothing is saved.
    async fn engineering_impact(&self, project: &str, input: ImpactInput) -> Result<Value> {
        let mut target = input.target;
        target.validate()?;
        let profile = input.profile.unwrap_or_else(|| "standard".into());
        let snapshot = capture_git(self.root(project).await?, target, profile.clone()).await?;
        let context = self
            .changes_read(project, |tx| impact::build(tx, &snapshot, &profile, None))
            .await?;
        Ok(report::build(&snapshot, &context))
    }

    async fn list_engineering_reviews(&self, project: &str, page: Page) -> Result<Value> {
        self.project(project).await?;
        let documents = self
            .store()
            .current_documents(project, REVIEW)
            .await
            .map_err(store_error)?;
        let mut reviews = documents
            .iter()
            .map(|doc| stored::<Review>(&doc.body))
            .collect::<Result<Vec<_>>>()?;
        for (field, value) in [
            ("change", &page.change),
            ("spec", &page.spec),
            ("node", &page.node),
        ] {
            optional_text(field, value.as_deref(), 250)?;
        }
        reviews.retain(|review| review.matches(&page));
        reviews.sort_by(|a, b| (&b.updated_at, &b.id).cmp(&(&a.updated_at, &a.id)));
        let (offset, limit) = window(page.offset, page.limit, 25, 100);
        Ok(json!({
            "reviews": reviews.iter().skip(offset).take(limit).map(|review| review.view(None, false)).collect::<Vec<_>>(),
            "total": reviews.len(),
            "nextOffset": (offset.saturating_add(limit) < reviews.len()).then(|| offset + limit),
        }))
    }

    async fn load_engineering_review(&self, project: &str, id: &str) -> Result<(Review, String)> {
        let document = self
            .store()
            .get_document_primary(project, REVIEW, id)
            .await
            .map_err(store_error)?
            .ok_or_else(|| BaakError::not_found("engineering review was not found").at("id"))?;
        Ok((stored(&document.body)?, document.body))
    }

    async fn engineering_capture(
        &self,
        project: &str,
        id: &str,
        run: &Run,
    ) -> Result<Option<Capture>> {
        if run.snapshot.is_none() {
            return Ok(None);
        }
        let doc = self
            .store()
            .get_document_primary(project, CAPTURE, &format!("{id}/{}", run.id))
            .await
            .map_err(store_error)?
            .ok_or_else(|| BaakError::new("STORAGE", "review capture is missing"))?;
        stored(&doc.body).map(Some)
    }

    async fn new_capture(&self, project: &str, review: &Review) -> Result<Capture> {
        let root = self.root(project).await?;
        let snapshot = capture_git(root, review.target.clone(), review.profile.clone()).await?;
        let profile = &review.profile;
        let context = self
            .changes_read(project, |tx| {
                impact::build(tx, &snapshot, profile, review.change_id.as_deref())
            })
            .await?;
        Ok(Capture { snapshot, context })
    }

    async fn engineering_stale(
        &self,
        project: &str,
        review: &Review,
        captured: Option<&Capture>,
    ) -> Option<bool> {
        let captured = captured?;
        let root = self.root(project).await.ok()?;
        let live = capture_git(root, review.target.clone(), review.profile.clone())
            .await
            .ok()?;
        if live.hash != captured.snapshot.hash {
            return Some(true);
        }
        self.changes_read(project, |tx| {
            impact::version(
                tx,
                &captured.snapshot,
                &review.profile,
                review.change_id.as_deref(),
            )
        })
        .await
        .ok()
        .map(|version| version != captured.context.normative_hash)
    }

    async fn create_engineering_review(
        &self,
        project: &str,
        mut input: CreateInput,
    ) -> Result<Value> {
        input.target.validate()?;
        optional_text("title", input.title.as_deref(), 200)?;
        optional_text("changeId", input.change_id.as_deref(), 150)?;
        let profile = input.profile.unwrap_or_else(|| "standard".into());
        if !matches!(profile.as_str(), "quick" | "standard" | "deep") {
            return Err(invalid("profile", "choose quick, standard, or deep"));
        }
        if input.mode.is_some() && input.modes.is_some() {
            return Err(invalid("modes", "specify either mode or modes"));
        }
        let mut modes = input
            .modes
            .or_else(|| input.mode.map(|mode| vec![mode]))
            .unwrap_or_else(|| ["code", "architecture", "spec"].map(str::to_owned).to_vec());
        if modes.is_empty()
            || modes
                .iter()
                .any(|mode| !matches!(mode.as_str(), "code" | "architecture" | "spec"))
        {
            return Err(invalid("modes", "choose code, architecture, or spec"));
        }
        let mut seen = BTreeSet::new();
        modes.retain(|mode| seen.insert(mode.clone()));
        self.project(project).await?;
        if let Some(linked) = &input.change_id {
            self.changes_read(project, |tx| tx.read_change(linked))
                .await?;
        }
        let at = now();
        let mut review = Review {
            id: identifier("review"),
            title: input.title.unwrap_or_else(|| {
                baak_core::locale::l("Revisão de engenharia", "Engineering review").into()
            }),
            target: input.target,
            profile,
            modes,
            change_id: input.change_id,
            status: ReviewStatus::Open,
            revision: 0,
            created_at: at.clone(),
            updated_at: at,
            runs: Vec::new(),
            summary: None,
            events: Vec::new(),
        };
        let id = identifier("run");
        let capture = self.new_capture(project, &review).await;
        let run = make_run(id, &capture, None);
        let status = run.status;
        review.event("created", json!({"runId": run.id, "status": status}));
        review.runs.push(run);
        let attachment = capture
            .ok()
            .map(|capture| {
                document(
                    CAPTURE,
                    &format!("{}/{}", review.id, review.latest().id),
                    &capture,
                )
            })
            .transpose()?
            .into_iter()
            .collect::<Vec<_>>();
        let review_doc = document(REVIEW, &review.id, &review)?;
        if !self
            .store()
            .compare_document(project, &review_doc, None, &attachment)
            .await
            .map_err(store_error)?
        {
            return Err(BaakError::conflict(
                "review could not be created concurrently",
            ));
        }
        Ok(review.view((status == RunStatus::Pending).then_some(false), true))
    }

    async fn rerun_engineering_review(&self, project: &str, id: &str) -> Result<Value> {
        let (original, _) = self.load_engineering_review(project, id).await?;
        let prior_id = &original.latest().id;
        let mut previous = None;
        if let Some(run) = original
            .runs
            .iter()
            .rev()
            .find(|run| run.snapshot.is_some())
        {
            previous = self
                .engineering_capture(project, id, run)
                .await?
                .map(|capture| (run, capture));
        }
        let capture = self.new_capture(project, &original).await;
        let new_run = make_run(
            identifier("run"),
            &capture,
            previous.as_ref().map(|(run, capture)| (*run, capture)),
        );
        let attachment = capture
            .ok()
            .map(|capture| document(CAPTURE, &format!("{}/{}", id, new_run.id), &capture))
            .transpose()?
            .into_iter()
            .collect::<Vec<_>>();
        for _ in 0..MAX_RETRIES {
            let (mut review, expected) = self.load_engineering_review(project, id).await?;
            if &review.latest().id != prior_id {
                return Err(
                    BaakError::conflict("another run was captured concurrently").at("runId")
                );
            }
            if review.latest().status == RunStatus::Pending {
                let interrupted = review.latest_mut();
                interrupted.status = RunStatus::Failed;
                interrupted.failure = Some("superseded before analysis was submitted".into());
                interrupted.completed_at = Some(now());
            }
            review.status = ReviewStatus::Open;
            review.summary = None;
            review.event(
                "rerun",
                json!({"runId": new_run.id, "status": new_run.status}),
            );
            review.runs.push(new_run.clone());
            if self
                .store()
                .compare_document(
                    project,
                    &document(REVIEW, id, &review)?,
                    Some(&expected),
                    &attachment,
                )
                .await
                .map_err(store_error)?
            {
                return Ok(review.view(
                    (new_run.status == RunStatus::Pending).then_some(false),
                    true,
                ));
            }
        }
        Err(BaakError::conflict("review changed while capturing a new run").at("id"))
    }

    async fn update_engineering_review(
        &self,
        project: &str,
        action: &str,
        id: &str,
        input: &Value,
    ) -> Result<Value> {
        let request_hash = digest(&serde_json::to_vec(input).unwrap_or_default());
        for _ in 0..MAX_RETRIES {
            let (mut review, expected) = self.load_engineering_review(project, id).await?;
            let changed = match action {
                "submit" => {
                    let data: SubmitInput = read(input)?;
                    let run = review.run(Some(&data.run_id))?;
                    let capture = self.engineering_capture(project, id, run).await?;
                    apply_submission(&mut review, capture.as_ref(), data, request_hash.clone())?
                }
                "validate" => {
                    let data: ValidateInput = read(input)?;
                    let run = review.run(Some(&data.run_id))?;
                    let capture = self.engineering_capture(project, id, run).await?;
                    apply_validation(&mut review, capture.as_ref(), data, request_hash.clone())?
                }
                "finish" => finish_review(&mut review, input)?,
                _ => unreachable!("update engineering review action"),
            };
            if !changed
                || self
                    .store()
                    .compare_document(
                        project,
                        &document(REVIEW, id, &review)?,
                        Some(&expected),
                        &[],
                    )
                    .await
                    .map_err(store_error)?
            {
                return Ok(review.view(None, true));
            }
        }
        Err(BaakError::conflict("review changed concurrently").at("id"))
    }

    async fn propose_engineering_review(
        &self,
        project: &str,
        id: &str,
        input: ProposeInput,
    ) -> Result<Value> {
        if input.findings.is_empty() || input.findings.len() > 100 {
            return Err(invalid("findings", "select 1 to 100 confirmed findings"));
        }
        let (review, _) = self.load_engineering_review(project, id).await?;
        let run = review.latest();
        if input.run_id.as_ref().is_some_and(|id| *id != run.id) {
            return Err(
                BaakError::conflict("the selected proposal run was superseded").at("runId"),
            );
        }
        let capture = self
            .engineering_capture(project, id, run)
            .await?
            .ok_or_else(|| invalid("runId", "the proposal needs a captured run"))?;
        let ids: BTreeSet<_> = input.findings.into_iter().collect();
        let selected = ids
            .iter()
            .map(|finding_id| {
                let finding = run
                    .findings
                    .iter()
                    .find(|item| &item.id == finding_id)
                    .ok_or_else(|| {
                        invalid(
                            "findings",
                            "one selected finding is absent from the latest run",
                        )
                    })?;
                if finding.status != Decision::Confirmed || finding.input.solution.is_none() {
                    return Err(invalid(
                        "findings",
                        "only confirmed findings with a solution can form a proposal",
                    ));
                }
                Ok(finding.view(Some(&capture.snapshot)))
            })
            .collect::<Result<Vec<_>>>()?;
        let identity = json!(ids);
        let documented = review.events.iter().any(|event| {
            event["kind"] == "proposed"
                && event["data"]["runId"] == run.id
                && event["data"]["findings"] == identity
        });
        if !documented
            && self
                .engineering_stale(project, &review, Some(&capture))
                .await
                != Some(false)
        {
            return Err(BaakError::conflict(
                "the captured Git or knowledge context changed or is unavailable; rerun before proposing",
            )
            .at("runId"));
        }
        let mut payload = review.view(None, false);
        payload["specBaselines"] = json!(capture.context.spec_baselines);
        payload["changeBaseline"] = json!(capture.context.change_baseline);
        let mut proposal = self
            .create_corrective(project, &payload, &selected, input.simulate)
            .await?;
        if !input.simulate && !documented {
            let change_id = proposal["id"]
                .as_str()
                .ok_or_else(|| BaakError::new("STORAGE", "corrective Change has no id"))?;
            let recorded = self
                .link_engineering_proposal(project, id, &run.id, identity, change_id)
                .await?;
            proposal["linkedToReview"] = json!(recorded);
        }
        Ok(proposal)
    }

    async fn link_engineering_proposal(
        &self,
        project: &str,
        id: &str,
        run_id: &str,
        findings: Value,
        change_id: &str,
    ) -> Result<bool> {
        for _ in 0..MAX_RETRIES {
            let (mut review, expected) = self.load_engineering_review(project, id).await?;
            if review
                .events
                .iter()
                .any(|event| event["kind"] == "proposed" && event["data"]["changeId"] == change_id)
            {
                return Ok(true);
            }
            review.event(
                "proposed",
                json!({"runId":run_id,"findings":findings,"changeId":change_id}),
            );
            if self
                .store()
                .compare_document(
                    project,
                    &document(REVIEW, id, &review)?,
                    Some(&expected),
                    &[],
                )
                .await
                .map_err(store_error)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

async fn capture_git(root: PathBuf, target: Target, profile: String) -> Result<Snapshot> {
    tokio::task::spawn_blocking(move || snapshot::capture(&root, &target, &profile))
        .await
        .map_err(|_| BaakError::new("GIT_CAPTURE", "capture did not complete"))?
}

fn make_run(id: String, capture: &Result<Capture>, previous: Option<(&Run, &Capture)>) -> Run {
    match capture {
        Ok(capture) => Run::captured(id, capture, previous),
        Err(error) => Run::failed(id, &sanitize_text(&error.message)),
    }
}

fn ensure_latest(review: &Review, id: &str) -> Result<()> {
    if review.latest().id != id {
        return Err(BaakError::conflict("the selected run was superseded").at("runId"));
    }
    Ok(())
}

fn apply_submission(
    review: &mut Review,
    capture: Option<&Capture>,
    data: SubmitInput,
    request_hash: String,
) -> Result<bool> {
    if review.run(Some(&data.run_id))?.submission_hash.as_ref() == Some(&request_hash) {
        return Ok(false);
    }
    ensure_latest(review, &data.run_id)?;
    if review.status == ReviewStatus::Finished {
        return Err(
            BaakError::conflict("review is finished; rerun it to open a new analysis").at("id"),
        );
    }
    if review.latest().status != RunStatus::Pending {
        return Err(BaakError::conflict(
            "analysis was already submitted or failed; start a new run",
        )
        .at("runId"));
    }
    let actor = actor(data.actor)?;
    optional_text("failure", data.failure.as_deref(), 4000)?;
    if data.failure.is_some() && !data.findings.is_empty() {
        return Err(invalid(
            "failure",
            "a run cannot submit findings and report failure together",
        ));
    }
    let previous = review
        .runs
        .iter()
        .rev()
        .skip(1)
        .find(|run| run.status == RunStatus::Submitted)
        .map(|run| (run.id.clone(), run.findings.clone()));
    let mut findings = if data.failure.is_none() {
        let capture = capture.ok_or_else(|| invalid("runId", "snapshot capture failed"))?;
        capture.context.check_references(&data.findings)?;
        findings::submit(
            &capture.snapshot,
            &data.run_id,
            &actor,
            data.findings,
            previous.as_ref().map_or(&[], |(_, findings)| findings),
        )?
    } else {
        Vec::new()
    };
    let run = review.latest_mut();
    run.status = if data.failure.is_some() {
        RunStatus::Failed
    } else {
        RunStatus::Submitted
    };
    run.failure = data.failure;
    run.author = Some(actor);
    run.completed_at = Some(now());
    run.submission_hash = Some(request_hash);
    if run.status == RunStatus::Submitted {
        run.comparison.add_findings(
            previous
                .as_ref()
                .map(|(id, findings)| (id.as_str(), findings.as_slice())),
            &findings,
        );
        if let Some((_, previous)) = previous {
            for old in previous {
                if run.comparison.missing_findings.contains(&old.id)
                    && matches!(
                        old.status,
                        Decision::Confirmed | Decision::PendingResolution
                    )
                {
                    let mut pending = old.clone();
                    pending.run_id = run.id.clone();
                    pending.status = Decision::PendingResolution;
                    pending.updated_at = now();
                    run.comparison.pending_resolution.push(pending.id.clone());
                    findings.push(pending);
                } else if run.comparison.persisted_findings.contains(&old.id)
                    && matches!(
                        old.status,
                        Decision::Resolved | Decision::Dismissed | Decision::PendingResolution
                    )
                {
                    run.comparison.reopened_findings.push(old.id);
                } else if run.comparison.missing_findings.contains(&old.id)
                    && old.status == Decision::Resolved
                {
                    // Keep the resolved disposition available for comparison if a later run finds it again.
                    findings.push(old);
                }
            }
        }
    }
    run.findings = findings;
    let status = run.status;
    review.event("submitted", json!({"runId": data.run_id, "status": status}));
    Ok(true)
}

fn apply_validation(
    review: &mut Review,
    capture: Option<&Capture>,
    data: ValidateInput,
    request_hash: String,
) -> Result<bool> {
    let old = review
        .run(Some(&data.run_id))?
        .findings
        .iter()
        .find(|finding| finding.id == data.finding_id);
    if old.is_some_and(|finding| {
        finding
            .validations
            .last()
            .is_some_and(|validation| validation.request_hash == request_hash)
    }) {
        return Ok(false);
    }
    // Finishing seals the analysis. Reviewers can still assess its findings until a rerun.
    ensure_latest(review, &data.run_id)?;
    let capture = capture.ok_or_else(|| invalid("runId", "snapshot capture failed"))?;
    let actor = actor(data.actor.clone())?;
    let finding = review
        .latest_mut()
        .findings
        .iter_mut()
        .find(|finding| finding.id == data.finding_id)
        .ok_or_else(|| {
            BaakError::not_found("finding was not found in the selected run").at("findingId")
        })?;
    let event = json!({"runId": data.run_id, "findingId": data.finding_id, "decision": data.decision, "actor": actor});
    let changed = findings::validate(&capture.snapshot, finding, data, &actor, request_hash)?;
    if changed {
        review.event("validated", event);
    }
    Ok(changed)
}

fn finish_review(review: &mut Review, input: &Value) -> Result<bool> {
    let summary = match &input["summary"] {
        Value::Null => None,
        Value::String(summary) => Some(summary.as_str()),
        _ => return Err(invalid("summary", "give a text summary")),
    };
    optional_text("summary", summary, 4000)?;
    if review.status == ReviewStatus::Finished {
        if summary.is_none() || review.summary.as_deref() == summary {
            return Ok(false);
        }
        return Err(BaakError::conflict("review already has a closing decision").at("id"));
    }
    review.status = ReviewStatus::Finished;
    review.summary = summary.map(str::to_owned);
    review.event("finished", json!({"summary": summary}));
    Ok(true)
}

fn engineering_context(
    review: &Review,
    run: &Run,
    capture: Option<&Capture>,
    stale: Option<bool>,
    page: &Page,
) -> Value {
    let (offset, limit) = window(page.offset, page.limit, 10, 25);
    let Some(capture) = capture else {
        return json!({"review": review.view(stale, false), "run": run.view(), "stale": stale,
            "files": [], "totalFiles": 0, "nextOffset": null});
    };
    let requested = capture
        .snapshot
        .files
        .iter()
        .enumerate()
        .filter(|(_, file)| {
            page.repo.as_ref().is_none_or(|repo| repo == &file.repo)
                && page
                    .path
                    .as_ref()
                    .is_none_or(|path| path == &file.path || file.old_path.as_ref() == Some(path))
        })
        .collect::<Vec<_>>();
    let total = requested.len();
    let by_path = page.path.is_some() && total == 1;
    let (file_offset, file_limit) = if by_path { (0, 1) } else { (offset, limit) };
    let mut byte_budget = 128 * 1024;
    let mut files = Vec::new();
    for (index, file) in requested.iter().copied().skip(file_offset).take(file_limit) {
        let mut result = file.metadata();
        let hunk_offset = if by_path { offset } else { 0 };
        let hunk_limit = if by_path { limit } else { 4 };
        let hunks = file
            .hunks
            .iter()
            .chain(&file.staged_hunks)
            .enumerate()
            .skip(hunk_offset)
            .take(hunk_limit);
        let mut main = Vec::new();
        let mut staged = Vec::new();
        let mut emitted = 0;
        for (position, hunk) in hunks {
            let hunk_bytes = hunk
                .lines
                .iter()
                .map(|line| line.text.len() + 100)
                .sum::<usize>();
            if hunk_bytes > byte_budget && (!by_path || emitted > 0) {
                break;
            }
            byte_budget = byte_budget.saturating_sub(hunk_bytes);
            if position < file.hunks.len() {
                main.push(hunk);
            } else {
                staged.push(hunk);
            }
            emitted += 1;
        }
        result["hunks"] = json!(main);
        result["stagedHunks"] = json!(staged);
        result["nextHunkOffset"] = json!(
            (hunk_offset.saturating_add(emitted) < file.hunks.len() + file.staged_hunks.len())
                .then(|| hunk_offset + emitted)
        );
        result["impact"] = capture.context.files[index].clone();
        files.push(result);
    }
    let mut view = run.view();
    view["snapshot"] = capture.snapshot.summary(0, 0);
    json!({
        "review": review.view(stale, false), "run": view, "stale": stale, "files": files, "totalFiles": total,
        "nextOffset": (file_offset.saturating_add(file_limit) < total).then(|| file_offset + file_limit)
    })
}

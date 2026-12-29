use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::snapshot::{File, Hunk, Snapshot};
use super::{Result, digest, invalid, now, optional_text, required_text};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Location {
    pub repo: String,
    pub path: String,
    pub line: u32,
    pub end_line: Option<u32>,
    #[serde(default)]
    pub side: Side,
    #[serde(default)]
    pub layer: Layer,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Side {
    Old,
    #[default]
    New,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Layer {
    #[default]
    Target,
    Staged,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Evidence {
    pub kind: EvidenceKind,
    pub description: String,
    pub repo: Option<String>,
    pub path: Option<String>,
    pub line: Option<u32>,
    pub end_line: Option<u32>,
    #[serde(default)]
    pub side: Side,
    #[serde(default)]
    pub layer: Layer,
    pub actor: Option<String>,
    pub command: Option<String>,
    pub outcome: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum EvidenceKind {
    Snapshot,
    Test,
    Human,
    Independent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FindingInput {
    pub title: String,
    pub description: String,
    #[serde(flatten)]
    pub location: Location,
    pub severity: Option<String>,
    pub category: Option<String>,
    pub confidence: Option<f64>,
    pub confidence_rationale: Option<String>,
    pub impact: Option<String>,
    pub expected: Option<String>,
    pub observed: Option<String>,
    #[serde(default)]
    pub evidence: Vec<Evidence>,
    #[serde(default)]
    pub counter_evidence: Vec<Evidence>,
    pub solution: Option<String>,
    #[serde(default)]
    pub specs: Vec<String>,
    #[serde(default)]
    pub nodes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Decision {
    Hypothesis,
    Confirmed,
    Refuted,
    NeedsReview,
    Dismissed,
    PendingResolution,
    Resolved,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Finding {
    pub id: String,
    pub run_id: String,
    pub author: String,
    pub origin_run_id: String,
    pub status: Decision,
    pub fingerprint: String,
    pub anchor: String,
    #[serde(flatten)]
    pub input: FindingInput,
    pub validations: Vec<Validation>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Validation {
    pub run_id: String,
    pub actor: String,
    pub decision: Decision,
    pub evidence: Vec<Value>,
    pub refutation: String,
    pub solution: Option<String>,
    pub at: String,
    pub request_hash: String,
}

fn file_at<'a>(snapshot: &'a Snapshot, location: &Location) -> Result<&'a File> {
    required_text("location.repo", &location.repo, 250)?;
    required_text("location.path", &location.path, 1000)?;
    snapshot
        .files
        .iter()
        .find(|file| {
            file.repo == location.repo
                && (file.path == location.path
                    || (location.side == Side::Old
                        && file.old_path.as_deref() == Some(&location.path)))
        })
        .ok_or_else(|| invalid("location", "the file was not in the captured target"))
}

fn snapshot_proof(snapshot: &Snapshot, location: &Location) -> Result<Value> {
    let file = file_at(snapshot, location)?;
    let end = location.end_line.unwrap_or(location.line);
    if location.line == 0 || end < location.line || end - location.line >= 50 {
        return Err(invalid(
            "location",
            "cite up to 50 consecutive captured lines",
        ));
    }
    let hunks: &[Hunk] = match location.layer {
        Layer::Target => &file.hunks,
        Layer::Staged => &file.staged_hunks,
    };
    let mut excerpt = BTreeMap::new();
    for hunk in hunks {
        for line in &hunk.lines {
            let index = match location.side {
                Side::Old => line.old_line,
                Side::New => line.new_line,
            };
            if let Some(index) = index
                && (location.line..=end).contains(&index)
            {
                if line.redacted {
                    return Err(invalid(
                        "location",
                        "the cited range contains a redacted line",
                    ));
                }
                excerpt.insert(index, line.text.clone());
            }
        }
    }
    if excerpt.len() != (end - location.line + 1) as usize {
        return Err(invalid(
            "location",
            "the line range is unavailable in the selected snapshot side",
        ));
    }
    Ok(json!({
        "snapshotHash": snapshot.hash, "fileHash": file.hash, "excerpt": excerpt.into_values().collect::<Vec<_>>(),
    }))
}

pub(super) fn unexecuted_test(outcome: &str) -> bool {
    let normalized = outcome.trim().to_ascii_lowercase().replace(['-', '_'], " ");
    let words: Vec<_> = normalized.split_whitespace().collect();
    normalized.is_empty()
        || matches!(normalized.as_str(), "0" | "skipped" | "pending" | "ignored")
        || [
            "not run",
            "not executed",
            "nao executado",
            "não executado",
            "no tests",
            "zero tests",
            "nenhum teste",
        ]
        .iter()
        .any(|marker| normalized.contains(marker))
        || words.windows(2).any(|words| {
            words[0] == "0"
                && matches!(
                    words[1].trim_end_matches([',', '.', ':']),
                    "test" | "teste" | "tests" | "testes"
                )
        })
}

fn evidence(
    snapshot: &Snapshot,
    input: &Evidence,
    fallback: &Location,
    actor: &str,
    author: &str,
    validation: bool,
) -> Result<Value> {
    required_text("evidence.description", &input.description, 4000)?;
    optional_text("evidence.actor", input.actor.as_deref(), 200)?;
    optional_text("evidence.command", input.command.as_deref(), 1500)?;
    optional_text("evidence.outcome", input.outcome.as_deref(), 2000)?;
    if input.kind == EvidenceKind::Test
        && (input.command.is_none() || input.outcome.as_deref().is_none_or(unexecuted_test))
    {
        return Err(invalid(
            "evidence",
            "test evidence needs the actual command and observed outcome",
        ));
    }
    if input.kind == EvidenceKind::Independent
        && validation
        && (actor.eq_ignore_ascii_case(author)
            || input.actor.as_deref().is_some_and(|name| name != actor))
    {
        return Err(invalid(
            "evidence.actor",
            "independent analysis needs a reviewer other than the finding author",
        ));
    }
    if input.kind == EvidenceKind::Human
        && validation
        && input.actor.as_deref().is_some_and(|name| name != actor)
    {
        return Err(invalid(
            "evidence.actor",
            "a human decision must be attributed to its actor",
        ));
    }
    let explicit = input.repo.is_some()
        || input.path.is_some()
        || input.line.is_some()
        || input.end_line.is_some();
    let location = if explicit {
        Location {
            repo: input.repo.clone().unwrap_or_else(|| fallback.repo.clone()),
            path: input.path.clone().unwrap_or_else(|| fallback.path.clone()),
            line: input.line.unwrap_or(fallback.line),
            end_line: input.end_line,
            side: input.side,
            layer: input.layer,
        }
    } else {
        fallback.clone()
    };
    let mut data = json!(input);
    data["actor"] = json!(input.actor.as_deref().unwrap_or(actor));
    data["snapshotHash"] = json!(snapshot.hash);
    if input.kind == EvidenceKind::Snapshot || explicit {
        let checked = snapshot_proof(snapshot, &location)?;
        data["repo"] = json!(location.repo);
        data["path"] = json!(location.path);
        data["line"] = json!(location.line);
        data["endLine"] = json!(location.end_line);
        data["side"] = json!(location.side);
        data["layer"] = json!(location.layer);
        data["fileHash"] = checked["fileHash"].clone();
        data["excerpt"] = checked["excerpt"].clone();
    }
    Ok(data)
}

pub(super) fn submit(
    snapshot: &Snapshot,
    run_id: &str,
    actor: &str,
    inputs: Vec<FindingInput>,
    previous: &[Finding],
) -> Result<Vec<Finding>> {
    if inputs.len() > 100 {
        return Err(invalid("findings", "submit at most 100 findings per run"));
    }
    let mut dedup = BTreeSet::new();
    let mut reused = BTreeSet::new();
    let mut results = Vec::new();
    for mut input in inputs {
        required_text("title", &input.title, 200)?;
        required_text("description", &input.description, 4000)?;
        for (field, value) in [
            ("category", &input.category),
            ("severity", &input.severity),
            ("confidenceRationale", &input.confidence_rationale),
            ("impact", &input.impact),
            ("expected", &input.expected),
            ("observed", &input.observed),
            ("solution", &input.solution),
        ] {
            optional_text(
                field,
                value.as_deref(),
                if matches!(field, "category" | "severity") {
                    60
                } else {
                    4000
                },
            )?;
        }
        if input
            .confidence
            .is_some_and(|confidence| !(0.0..=1.0).contains(&confidence))
        {
            return Err(invalid(
                "confidence",
                "confidence is a number between 0 and 1",
            ));
        }
        if input.confidence.is_some() && input.confidence_rationale.is_none() {
            return Err(invalid(
                "confidenceRationale",
                "explain the confidence score",
            ));
        }
        if input.evidence.len() > 20
            || input.counter_evidence.len() > 20
            || input.specs.len() > 20
            || input.nodes.len() > 20
        {
            return Err(invalid("findings", "cite at most 20 items of each kind"));
        }
        for reference in &input.specs {
            required_text("specs", reference, 250)?;
            let parts: Vec<_> = reference.split('#').collect();
            if !(2..=3).contains(&parts.len())
                || parts
                    .iter()
                    .any(|part| part.is_empty() || part.chars().any(char::is_whitespace))
            {
                return Err(invalid(
                    "specs",
                    "give a requirement as capability#requirement or capability#requirement#scenario",
                ));
            }
        }
        for node in &input.nodes {
            required_text("nodes", node, 250)?;
        }
        let anchor = snapshot_proof(snapshot, &input.location)?;
        for item in input.evidence.iter().chain(&input.counter_evidence) {
            evidence(snapshot, item, &input.location, actor, actor, false)?;
        }
        let file = file_at(snapshot, &input.location)?;
        input.title = input.title.trim().to_string();
        let fingerprint = digest(
            &serde_json::to_vec(&(
                &input.location.repo,
                &file.path,
                input.title.to_lowercase(),
                &input.category,
            ))
            .unwrap_or_default(),
        );
        let anchor = digest(&serde_json::to_vec(&anchor["excerpt"]).unwrap_or_default());
        let location_key = digest(&serde_json::to_vec(&input.location).unwrap_or_default());
        if !dedup.insert((fingerprint.clone(), location_key.clone())) {
            continue;
        }
        let mut matching = previous.iter().filter(|old| {
            old.fingerprint == fingerprint && old.anchor == anchor && !reused.contains(&old.id)
        });
        let exact = matching.next();
        let mut same = previous
            .iter()
            .filter(|old| old.fingerprint == fingerprint && !reused.contains(&old.id));
        let counterpart = match exact {
            Some(first) if matching.next().is_none() => Some(first),
            _ => same.next().filter(|_| same.next().is_none()),
        };
        let id = if let Some(old) = counterpart {
            reused.insert(old.id.clone());
            old.id.clone()
        } else {
            format!(
                "finding-{}",
                &digest(format!("{run_id}:{fingerprint}:{location_key}").as_bytes())[7..31]
            )
        };
        let now = now();
        results.push(Finding {
            id,
            run_id: run_id.to_string(),
            author: actor.to_string(),
            origin_run_id: counterpart
                .map_or(run_id, |old| old.origin_run_id.as_str())
                .to_owned(),
            status: Decision::Hypothesis,
            fingerprint,
            anchor,
            input,
            validations: vec![],
            created_at: now.clone(),
            updated_at: now,
        });
    }
    Ok(results)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ValidateInput {
    pub finding_id: String,
    pub run_id: String,
    pub actor: Option<String>,
    pub decision: Decision,
    pub evidence: Vec<Evidence>,
    pub refutation: String,
    pub solution: Option<String>,
}

pub(super) fn validate(
    snapshot: &Snapshot,
    finding: &mut Finding,
    input: ValidateInput,
    actor: &str,
    request_hash: String,
) -> Result<bool> {
    if finding
        .validations
        .last()
        .is_some_and(|entry| entry.request_hash == request_hash)
    {
        return Ok(false);
    }
    required_text("refutation", &input.refutation, 4000)?;
    optional_text("solution", input.solution.as_deref(), 4000)?;
    if matches!(
        input.decision,
        Decision::Hypothesis | Decision::PendingResolution
    ) {
        return Err(invalid(
            "decision",
            "validation needs a decision on the hypothesis",
        ));
    }
    if finding.status == Decision::Resolved {
        return Err(invalid(
            "decision",
            "resolved findings are retained as history",
        ));
    }
    if input.evidence.is_empty() || input.evidence.len() > 20 {
        return Err(invalid(
            "evidence",
            "record 1 to 20 pieces of evidence for the decision",
        ));
    }
    let checked = input
        .evidence
        .iter()
        .map(|item| {
            evidence(
                snapshot,
                item,
                &finding.input.location,
                actor,
                &finding.author,
                true,
            )
        })
        .collect::<Result<Vec<_>>>()?;
    let anchored = input
        .evidence
        .iter()
        .any(|item| item.kind == EvidenceKind::Snapshot);
    let human = input
        .evidence
        .iter()
        .any(|item| item.kind == EvidenceKind::Human);
    let passed = input.evidence.iter().any(|item| {
        item.kind == EvidenceKind::Test
            && item.outcome.as_deref().is_some_and(|outcome| {
                matches!(
                    outcome.trim().to_ascii_lowercase().as_str(),
                    "pass" | "passed" | "ok" | "success" | "aprovado" | "passou"
                )
            })
    });
    let assessed = input
        .evidence
        .iter()
        .any(|item| matches!(item.kind, EvidenceKind::Independent | EvidenceKind::Test));
    match input.decision {
        Decision::Confirmed | Decision::Refuted if !anchored || !(human || assessed) => {
            return Err(invalid(
                "evidence",
                "confirmation and refutation need a captured citation and a test, independent, or human assessment",
            ));
        }
        Decision::Dismissed | Decision::Resolved if !human => {
            return Err(invalid("evidence", "triage needs a human decision"));
        }
        Decision::Resolved
            if finding.status != Decision::PendingResolution || !(anchored || passed) =>
        {
            return Err(invalid(
                "decision",
                "resolve an absent finding with a passing test (outcome: passed) or a snapshot citation from the newer run",
            ));
        }
        _ => {}
    }
    if let Some(solution) = &input.solution {
        finding.input.solution = Some(solution.clone());
    }
    let at = now();
    finding.status = input.decision.clone();
    finding.updated_at = at.clone();
    finding.validations.push(Validation {
        run_id: input.run_id,
        actor: actor.into(),
        decision: input.decision,
        evidence: checked,
        refutation: input.refutation,
        solution: input.solution,
        at,
        request_hash,
    });
    Ok(true)
}

impl Finding {
    pub fn view(&self, snapshot: Option<&Snapshot>) -> Value {
        let mut view = json!(self);
        view.as_object_mut()
            .expect("finding object")
            .remove("anchor");
        view.as_object_mut()
            .expect("finding object")
            .remove("fingerprint");
        let mut proof = snapshot
            .map(|snapshot| {
                let verified = |item: &Evidence| {
                    evidence(
                        snapshot,
                        item,
                        &self.input.location,
                        &self.author,
                        &self.author,
                        false,
                    )
                    .ok()
                };
                view["counterEvidence"] = json!(
                    self.input
                        .counter_evidence
                        .iter()
                        .filter_map(verified)
                        .collect::<Vec<_>>()
                );
                self.input
                    .evidence
                    .iter()
                    .filter_map(verified)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_else(|| {
                self.input
                    .evidence
                    .iter()
                    .map(|item| json!(item))
                    .collect::<Vec<_>>()
            });
        for validation in &self.validations {
            proof.extend(validation.evidence.iter().cloned());
        }
        view["evidence"] = json!(proof);
        view
    }
}

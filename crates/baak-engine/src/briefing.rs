//! Read-only task context. Selection, quarantine and byte accounting share one graph snapshot.
use std::collections::{HashMap, HashSet};
use std::path::Path;

use baak_core::{
    Actor, Cycle, Graph, BaakError, Node, Schema, Source, Status, SuspicionCause,
    lifecycle::{self, effective_status},
    sources::{self, SourceState},
    time::{self, Timestamp},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{Baak, Result, SearchOptions, search};

#[derive(Default)]
pub struct ContextOptions {
    pub group: Option<String>,
    pub also: Vec<String>,
    pub delta: bool,
    pub adaptive: bool,
    pub if_none_match: Option<String>,
}

/// Best matches of the query whose neighbourhood is searched for failed attempts.
const TOUCHED_HITS: usize = 3;

fn member(n: &Node, group: Option<&str>) -> bool {
    let Some(group) = group else { return true };
    // Domain IDs and tags are kebab-case. A path intersects facets without
    // synthesizing parent nodes or forcing a single classification.
    let mut parts = group.split('/');
    let first = parts.next().unwrap_or_default();
    (n.domain.as_deref() == Some(first) || n.tags.iter().any(|t| t == first))
        && parts.all(|part| n.tags.iter().any(|t| t == part))
}

fn matches_file(source: &Source, file: &str, root: &Path) -> bool {
    let Some(path) = source.path.as_deref().filter(|_| source.is_local()) else {
        return false;
    };
    let file = Path::new(file);
    if file.is_absolute() {
        return sources::resolve(root, source) == file;
    }
    file == Path::new(path)
        || source
            .repo
            .as_deref()
            .is_some_and(|r| file.strip_prefix(r).is_ok_and(|p| p == Path::new(path)))
}

// Only inspect explicitly requested local evidence. Do not update reviews, hashes or history.
fn inspect(
    g: &mut Graph,
    schema: &Schema,
    root: &Path,
    files: &[String],
    now: Timestamp,
) -> Vec<Vec<String>> {
    let mut hits = vec![Vec::new(); files.len()];
    if files.is_empty() {
        return hits;
    }
    let canonical = root.canonicalize().ok();
    let mut changed = Vec::new();
    let mut cache = HashMap::new();
    let mut check =
        |id: &str, cycle: &mut Cycle, sources: &mut [Source], endpoints: Option<(&str, &str)>| {
            if cycle.status == Status::Obsolete {
                return;
            }
            let mut reasons = Vec::new();
            for source in sources {
                let mut cited = false;
                for (file, ids) in files.iter().zip(&mut hits) {
                    if matches_file(source, file, root) {
                        cited = true;
                        if let Some((a, b)) = endpoints {
                            ids.extend([a.to_owned(), b.to_owned()])
                        } else {
                            ids.push(id.to_owned())
                        }
                    }
                }
                if !cited {
                    continue;
                }
                let path = sources::resolve(root, source);
                let state = cache
                    .entry((path.clone(), source.lines, source.hash.clone()))
                    .or_insert_with(|| match path.canonicalize() {
                        Ok(real)
                            if canonical.as_ref().is_some_and(|c| real.starts_with(c))
                                && source.hash.is_some()
                                && source.lines.is_none_or(|[a, b]| a > 0 && a <= b) =>
                        {
                            sources::verify(root, source)
                        }
                        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                            sources::verify(root, source)
                        }
                        _ => SourceState::Unavailable,
                    });
                let reason = match state {
                    SourceState::Ok | SourceState::NotLocal => continue,
                    SourceState::Moved(lines) => {
                        source.lines = Some(*lines);
                        continue;
                    }
                    SourceState::Changed => "changed",
                    SourceState::Removed => "removed",
                    SourceState::Unavailable => "unverifiable",
                };
                reasons.push(format!("source {reason}: {}", source.label()));
            }
            if !reasons.is_empty() {
                if endpoints.is_none() {
                    changed.push(id.to_owned())
                }
                for reason in reasons {
                    if !cycle.divergences.contains(&reason) {
                        cycle.divergences.push(reason)
                    }
                }
                cycle.status = Status::Suspect;
            }
        };
    for n in &mut g.nodes {
        check(&n.id, &mut n.cycle, &mut n.sources, None)
    }
    for e in &mut g.edges {
        check(&e.id, &mut e.cycle, &mut e.sources, Some((&e.from, &e.to)))
    }
    for origin in changed {
        lifecycle::propagate_suspicion(
            g,
            &origin,
            schema,
            now,
            &Actor::default(),
            SuspicionCause::SourceChanged,
            true,
        );
    }
    hits
}

// Reserve fixed-width upper bounds for counters, then charge each encoded element and comma.
struct Budget {
    left: usize,
}
impl Budget {
    fn push(&mut self, list: &mut Value, value: Value, reserve: usize) -> bool {
        let list = list.as_array_mut().expect("briefing array");
        let cost = value.to_string().len() + usize::from(!list.is_empty());
        if cost > self.left.saturating_sub(reserve) {
            return false;
        }
        self.left -= cost;
        list.push(value);
        true
    }
}

fn alert(
    id: &str,
    cycle: &Cycle,
    evidence: &[Source],
    endpoints: Option<(&str, &str)>,
    now: Timestamp,
    revision: Option<i64>,
) -> Value {
    let status = effective_status(cycle, now);
    let Some(revision) = revision else {
        // Linked projects authorize the briefing, without sharing their source references.
        return json!({"id":id,"status":status,"divergences":[]});
    };
    let mut dependencies = lifecycle::suspicion_origins(cycle);
    dependencies.extend(
        cycle
            .divergences
            .iter()
            .filter_map(|d| d.strip_prefix(lifecycle::DEPENDENCY_PREFIX)),
    );
    dependencies.extend(endpoints.into_iter().flat_map(|(from, to)| [from, to]));
    dependencies.sort_unstable();
    dependencies.dedup();
    let cause = match status {
        Status::Suspect if !lifecycle::own_divergences(cycle).is_empty() => "divergence",
        Status::Suspect if !dependencies.is_empty() => "dependency",
        Status::Suspect => "suspicion",
        Status::Expired => "review-overdue",
        _ => "review-due-soon",
    };
    json!({
        "id": id, "status": status, "divergences": cycle.divergences,
        "cause": cause, "dependencies": dependencies, "evidence": evidence,
        "revision": revision, "nextReviewAt": time::format(cycle.next_review_at),
        "nextAction": "Run baak_review_acquire, check the sources, then record the outcome in baak_revalidate 'decisions'."
    })
}

/// The same alert without its detail, for budgets the full one does not fit.
fn short_alert(full: &Value) -> Value {
    let mut short = json!({"id": full["id"], "status": full["status"]});
    if full.get("cause").is_some() {
        short["cause"] = full["cause"].clone();
        short["revision"] = full["revision"].clone();
        short["nextAction"] = json!("baak_review_acquire");
    }
    short
}

fn group_nodes(graph: &mut Graph, group: Option<&str>, now: Timestamp, investigation: bool) {
    if let Some(path) = group.filter(|s| s.starts_with('@')) {
        if investigation
            && let Some((kind, anchor)) = path[1..].split_once('/')
            && matches!(
                kind,
                "depends-on" | "implements" | "consumes" | "part-of" | "calls"
            )
        {
            // Existing cluster identifiers still locate their assertions when a member
            // or relation becomes quarantined. Rendering still checks status separately.
            let mut members: HashSet<_> = graph
                .edges
                .iter()
                .filter(|e| {
                    e.kind == kind
                        && e.to == anchor
                        && e.from != e.to
                        && e.cycle.status != Status::Obsolete
                })
                .map(|e| e.from.as_str())
                .collect();
            if !members.is_empty() {
                members.insert(anchor);
            }
            graph
                .nodes
                .retain(|node| members.contains(node.id.as_str()));
        } else {
            crate::insights::select_cluster(graph, path, now);
        }
    } else if group.is_some() {
        graph.nodes.retain(|n| member(n, group));
    }
}

fn candidate_ids(
    graph: &Graph,
    schema: &Schema,
    query: &str,
    citations: &[Vec<String>],
    task_tag: Option<&str>,
    group: Option<&str>,
    now: Timestamp,
) -> (Vec<String>, Vec<search::SearchHit>) {
    let ids = citations
        .iter()
        .flatten()
        .cloned()
        .chain(
            graph
                .nodes
                .iter()
                .filter(|n| {
                    task_tag.is_some_and(|tag| n.tags.iter().any(|t| t == tag))
                        || (task_tag.is_none()
                            && group.is_some()
                            && citations.is_empty()
                            && query.trim().is_empty())
                })
                .map(|n| n.id.clone()),
        )
        .collect();
    let hits = if query.trim().is_empty() {
        Vec::new()
    } else {
        search::search(
            graph,
            schema,
            query,
            &SearchOptions {
                limit: 12,
                without_cutoff: true,
                ..Default::default()
            },
            now,
        )
    };
    (ids, hits)
}

impl Baak {
    /// A project-scoped view of the review rotation. Previewing any page leaves the round
    /// and existing reservations untouched.
    pub async fn read_review_queue(
        &self,
        project: &str,
        queue: &crate::ReviewQueueContext,
        query: &str,
        files: &[String],
        group: Option<&str>,
        read: &crate::response::ReadOptions,
    ) -> Result<Value> {
        let (mut graph, revision) = self.graph(project).await?;
        let schema = self.schema(project).await?;
        let root = self.root(project).await?;
        let now = time::now();
        let files: Vec<_> = files.iter().map(|path| path.replace('\\', "/")).collect();
        crate::insights::quarantine(&mut graph, now, &schema);
        let citations = inspect(&mut graph, &schema, &root, &files, now);
        let (generation, remaining) = self
            .store
            .review_rotation(project)
            .await
            .map_err(crate::store_error)?;
        let rotation: HashMap<_, _> = remaining
            .iter()
            .enumerate()
            .map(|(i, id)| (id.as_str(), i))
            .collect();
        let mut selection = graph.clone();
        group_nodes(&mut selection, group, now, true);
        let task = queue.task.as_deref().and_then(baak_core::text::task_tag);
        let (selected, hits) = candidate_ids(
            &selection,
            &schema,
            query,
            &citations,
            task.as_deref(),
            group,
            now,
        );
        let selected: HashSet<_> = selected
            .into_iter()
            .chain(hits.into_iter().map(|h| h.id))
            .collect();
        let nodes: HashMap<_, _> = graph.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let edges: HashMap<_, _> = graph.edges.iter().map(|e| (e.id.as_str(), e)).collect();
        let matches_files = |sources: &[Source]| {
            sources
                .iter()
                .any(|s| files.iter().any(|f| matches_file(s, f, &root)))
        };
        let mut pending = Self::pending_items(
            &graph,
            &crate::PendingOptions {
                window_days: queue.window_days,
                ..Default::default()
            },
            now,
        );
        pending.sort_by_cached_key(|(item, _)| {
            let relevant = if let Some(n) = nodes.get(item.id.as_str()) {
                selected.contains(&n.id)
            } else {
                let e = edges[item.id.as_str()];
                selected.contains(&e.from) || selected.contains(&e.to) || matches_files(&e.sources)
            };
            (
                !relevant,
                rotation
                    .get(item.id.as_str())
                    .copied()
                    .unwrap_or(usize::MAX),
                item.status != Status::Suspect,
                item.next_review_at.clone(),
                item.id.clone(),
            )
        });
        // The position is valid only against the same project, round and ordered items.
        // A clock transition or changed file can affect a page without a graph write.
        let digest = Sha256::digest(
            serde_json::to_vec(&(
                project,
                revision,
                generation,
                pending.iter().map(|(item, _)| &item.id).collect::<Vec<_>>(),
            ))
            .unwrap(),
        );
        let page_revision = i64::from_be_bytes(digest[..8].try_into().unwrap());
        let read = crate::response::ReadOptions {
            limit: Some(read.limit.unwrap_or(10).clamp(1, 50)),
            ..read.clone()
        };
        let offset = crate::response::cursor_position(&read, page_revision)?;
        let limit = read.limit.unwrap_or_default();
        let total = pending.len();
        let items = pending
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|(item, _)| {
                let id = item.id.as_str();
                if let Some(n) = nodes.get(id) {
                    alert(id, &n.cycle, &n.sources, None, now, Some(revision))
                } else {
                    let e = edges[id];
                    alert(
                        id,
                        &e.cycle,
                        &e.sources,
                        Some((&e.from, &e.to)),
                        now,
                        Some(revision),
                    )
                }
            })
            .collect::<Vec<_>>();
        let mut out = crate::response::page(Vec::new(), &read, page_revision, offset, Some(total))
            .into_value();
        out["items"] = json!(crate::response::apply_items(&items, &read));
        Ok(out)
    }

    pub(crate) async fn briefing_for(
        &self,
        project: &str,
        query: &str,
        files: &[String],
        task: Option<&str>,
        budget_tokens: usize,
        options: &ContextOptions,
    ) -> Result<Value> {
        self.briefing_projection(project, query, files, task, budget_tokens, options, false)
            .await
    }

    pub(crate) async fn investigation_context(
        &self,
        project: &str,
        query: &str,
        files: &[String],
        task: Option<&str>,
        budget_tokens: usize,
        options: &ContextOptions,
    ) -> Result<Value> {
        self.briefing_projection(project, query, files, task, budget_tokens, options, true)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn briefing_projection(
        &self,
        project: &str,
        query: &str,
        files: &[String],
        task: Option<&str>,
        budget_tokens: usize,
        options: &ContextOptions,
        investigation: bool,
    ) -> Result<Value> {
        let task = task.map(str::trim).filter(|t| !t.is_empty());
        let task_tag = task.and_then(baak_core::text::task_tag);
        let group = options
            .group
            .as_deref()
            .map(str::trim)
            .filter(|g| !g.is_empty());
        if query.trim().is_empty() && files.is_empty() && task_tag.is_none() && group.is_none() {
            return Err(
                BaakError::new("CONTEXT_INPUT_EMPTY", "give query, files, task or group").at("query"),
            );
        }
        let limit = budget_tokens.clamp(500, 20000) * 4;
        let mut out = json!({
            "query": query, "files": files, "task": task, "nodes": [], "relations": [],
            "attention": [], "gaps": {"terms": [], "files": []}, "omitted": [],
            "estimatedTokens": 20000, "etag": "0000000000000000",
            "truncated": {"nodes": usize::MAX, "relations": usize::MAX,
                          "attention": usize::MAX, "gaps": usize::MAX, "work": usize::MAX}
        });
        if let Some(group) = group {
            out["group"] = json!(group)
        }
        if investigation {
            out["reviewQueue"] = json!("baak_review_queue");
        }
        let mut budget = Budget {
            left: limit.checked_sub(out.to_string().len()).ok_or_else(|| {
                BaakError::invalid("shorten context inputs or raise budget").at("budget")
            })?,
        };
        let (mut g, revision) = self.graph(project).await?;
        let revision = investigation.then_some(revision);
        let schema = self.schema(project).await?;
        let now = time::now();
        // the Work item comes before the nodes: what to do next matters more than what is known
        let mut work_cut = 0;
        if let Some(id) = task
            .and_then(|t| baak_core::tasks::task_id(t).ok())
            .map(|(id, _)| id)
            && let Some(mut work) = self.work_section(project, &g, &id, now).await?
        {
            if work.to_string().len() + 10 > budget.left * 2 / 5 {
                work_cut += summarize_work(&mut work, false);
            }
            if work.to_string().len() + 10 > budget.left / 2 {
                work_cut += summarize_work(&mut work, true);
            }
            if let Some(left) = budget.left.checked_sub(work.to_string().len() + 9) {
                budget.left = left;
                out["work"] = work;
            } else {
                work_cut += 1;
            }
        }
        let files_normalized: Vec<_> = files.iter().map(|f| f.replace('\\', "/")).collect();
        let root = if files.is_empty() {
            Default::default()
        } else {
            self.root(project).await?
        };
        crate::insights::quarantine(&mut g, now, &schema);
        let citations = inspect(&mut g, &schema, &root, &files_normalized, now);
        group_nodes(&mut g, group, now, investigation);
        let index: HashMap<_, _> = g.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let (mut ids, mut hits) = candidate_ids(
            &g,
            &schema,
            query,
            &citations,
            task_tag.as_deref(),
            group,
            now,
        );
        if options.adaptive {
            self.rank_by_feedback(project, &mut hits, &index, now).await;
        }
        let task_and_group = ids.split_off(citations.iter().map(Vec::len).sum());
        // What the request is about: the cited files, the best matches and the task itself.
        let touched: HashSet<String> = ids
            .iter()
            .cloned()
            .chain(hits.iter().take(TOUCHED_HITS).map(|h| h.id.clone()))
            .chain(task_and_group.iter().filter(|_| task_tag.is_some()).cloned())
            .collect();
        ids.extend(hits.into_iter().map(|h| h.id));
        ids.extend(task_and_group);
        // An attempt found by any means belongs to the warning, not among the facts to rely on.
        let near: HashSet<&str> = ids
            .iter()
            .map(String::as_str)
            .filter(|id| {
                touched.contains(*id)
                    || index
                        .get(id)
                        .is_some_and(|n| n.kind == baak_core::schema::FAILED_ATTEMPT)
            })
            .collect();
        let mut attempted = HashSet::new();
        let attempts = crate::attempts::touching(&g, &near, now);
        if !attempts.is_empty() && budget.left > 200 {
            budget.left -= r#""failedAttempts":[],"#.len();
            out["failedAttempts"] = json!([]);
            let reserve = budget.left / 2;
            for n in attempts.into_iter().take(crate::attempts::MAX_SHOWN) {
                let shown = crate::attempts::summary(n, now);
                if budget.push(&mut out["failedAttempts"], shown, reserve) {
                    attempted.insert(n.id.as_str());
                }
            }
        }
        let mut seen = HashSet::new();
        let mut active = Vec::new();
        let mut warnings = Vec::new();
        for id in &ids {
            if !seen.insert(id.as_str()) {
                continue;
            }
            let Some(&n) = index.get(id.as_str()) else {
                continue;
            };
            match effective_status(&n.cycle, now) {
                Status::Active if attempted.contains(id.as_str()) => (),
                Status::Active => active.push(n),
                Status::Obsolete => (),
                _ => warnings.push(alert(id, &n.cycle, &n.sources, None, now, revision)),
            }
        }
        for e in &g.edges {
            if !matches!(
                effective_status(&e.cycle, now),
                Status::Suspect | Status::Expired
            ) {
                continue;
            }
            let cited = investigation
                && e.sources
                    .iter()
                    .any(|s| files_normalized.iter().any(|f| matches_file(s, f, &root)));
            let related = index.contains_key(e.from.as_str())
                && index.contains_key(e.to.as_str())
                && (seen.contains(e.from.as_str()) || seen.contains(e.to.as_str()));
            if cited || related {
                warnings.push(alert(
                    &e.id,
                    &e.cycle,
                    &e.sources,
                    Some((&e.from, &e.to)),
                    now,
                    revision,
                ));
            }
        }

        let mut hidden = 0;
        let reserve = if active.is_empty() {
            0
        } else {
            budget.left * 3 / 4
        };
        for w in warnings {
            let short = short_alert(&w);
            if budget.push(&mut out["attention"], w, reserve) {
                continue;
            }
            // Knowing that an item needs review matters more than its detail, and the first
            // one may use the space reserved for nodes: no budget silences every alert.
            let none_yet = out["attention"].as_array().is_some_and(Vec::is_empty);
            if !budget.push(
                &mut out["attention"],
                short,
                if none_yet { 0 } else { reserve },
            ) {
                hidden += 1
            }
        }
        let mut included = attempted;
        let first_node = included.len();
        let mut omitted = Vec::new();
        let reserve = if g.edges.is_empty() {
            0
        } else {
            budget.left / 5
        };
        for n in active {
            let source = investigation
                .then(|| {
                    n.sources
                        .iter()
                        .find(|s| files_normalized.iter().any(|f| matches_file(s, f, &root)))
                        .or_else(|| n.sources.first())
                        .map(|s| {
                            if s.is_local() {
                                s.label()
                            } else {
                                json!(s.kind).as_str().unwrap_or_default().to_owned()
                            }
                        })
                })
                .flatten();
            let compact = json!({
                "id": n.id, "type": n.kind, "title": n.title, "summary": n.summary,
                "status": "active", "domain": n.domain, "source": source
            });
            if budget.push(
                &mut out["nodes"],
                compact,
                if included.len() == first_node { 0 } else { reserve },
            ) {
                included.insert(n.id.as_str());
            } else {
                omitted.push(&n.id)
            }
        }
        let trusted = |id: &str| {
            index
                .get(id)
                .is_some_and(|n| effective_status(&n.cycle, now) == Status::Active)
        };
        let mut skipped = 0;
        let mut sent = 0;
        for e in &g.edges {
            if !(included.contains(e.from.as_str()) || included.contains(e.to.as_str()))
                || e.cycle.status == Status::Obsolete
            {
                continue;
            }
            if !index.contains_key(e.from.as_str()) || !index.contains_key(e.to.as_str()) {
                continue;
            }
            if effective_status(&e.cycle, now) != Status::Active
                || !trusted(&e.from)
                || !trusted(&e.to)
            {
                continue;
            }
            let edge = json!({
                "id": e.id, "from": e.from, "type": e.kind,
                "to": e.to, "description": e.description
            });
            if sent < 40 && budget.push(&mut out["relations"], edge, 0) {
                sent += 1;
            } else {
                skipped += 1;
            }
        }
        let mut gaps = 0;
        for (file, hits) in files.iter().zip(citations) {
            if !hits.iter().any(|id| trusted(id))
                && !budget.push(&mut out["gaps"]["files"], json!(file), 0)
            {
                gaps += 1
            }
        }
        let mut missing = search::terms(query);
        for n in &g.nodes {
            if missing.is_empty() {
                break;
            }
            if effective_status(&n.cycle, now) == Status::Active {
                let text = search::haystack(n);
                missing.retain(|t| !text.contains(t.as_str()));
            }
        }
        for term in missing {
            if !budget.push(&mut out["gaps"]["terms"], json!(term), 0) {
                gaps += 1
            }
        }
        out["truncated"] = json!({"nodes":omitted.len(),"relations":skipped,"attention":hidden,"gaps":gaps,"work":work_cut});
        for id in omitted {
            if !budget.push(&mut out["omitted"], json!(id), 0) {
                break;
            }
        }
        // Hash the complete visible projection, including effective expiry and relations.
        let tag = context_tag(project, &out);
        if options.if_none_match.as_ref() == Some(&tag) {
            return Ok(json!({"unchanged":true,"etag":tag}));
        }
        out["etag"] = json!(tag);
        estimate(&mut out, "estimatedTokens");
        if options.delta {
            return Ok(self
                .deltas
                .deliver(project, out, options.if_none_match.as_deref()));
        }
        Ok(out)
    }
}

/// Most recent sessions of the journal that wrote with this task (up to `SESSIONS`).
const SESSIONS: usize = 3;
const WORK_CHANGES: usize = 3;

/// Shortens the work section in place and returns how many items left it. First pass: drops the goals, keeps three
/// Changes and one session, blockers without messages. `minimal`: only the featured Change and its next step.
fn summarize_work(work: &mut Value, minimal: bool) -> usize {
    let mut cut = 0;
    let mut trim = |key: &str, keep: usize, work: &mut Value| {
        if let Some(list) = work[key].as_array_mut()
            && list.len() > keep
        {
            cut += list.len() - keep;
            list.truncate(keep);
        }
    };
    if minimal {
        trim("changes", 0, work);
        trim("sessions", 0, work);
        trim("missing", 0, work);
    } else {
        trim("changes", WORK_CHANGES, work);
        trim("sessions", 1, work);
    }
    for c in work["changes"].as_array_mut().into_iter().flatten() {
        if let Some(o) = c.as_object_mut()
            && o.remove("goal").is_some()
        {
            cut += 1;
        }
    }
    for key in ["blockers", "notes"] {
        for b in work["featured"]["next"][key]
            .as_array_mut()
            .into_iter()
            .flatten()
        {
            if let Some(o) = b.as_object_mut() {
                o.remove("message");
            }
        }
    }
    work["summarized"] = json!(true);
    cut
}

impl Baak {
    /// `work` of `baak_context task=<id>`: the Work item state (`work_state`: Changes, featured next step) plus the
    /// knowledge to review (suspect or expired items with the task tag) and the latest journal sessions of the task.
    async fn work_section(
        &self,
        project: &str,
        g: &Graph,
        id: &str,
        now: Timestamp,
    ) -> Result<Option<Value>> {
        let Some(mut work) = self.work_state(project, g, id).await? else {
            return Ok(None);
        };
        let review: Vec<Value> = g
            .nodes
            .iter()
            .filter(|n| baak_core::tasks::has_task_tag(&n.tags, id))
            .filter(|n| {
                matches!(
                    effective_status(&n.cycle, now),
                    Status::Suspect | Status::Expired
                )
            })
            .map(|n| json!(n.id))
            .collect();
        work["pending"] =
            json!({"review": review.len(), "ids": review.into_iter().take(5).collect::<Vec<_>>()});
        let mut sessions: Vec<Value> = Vec::new();
        for e in self.journal(project, 2000).await? {
            let Some(t) = &e.task else { continue };
            if baak_core::tasks::task_id(t).ok().map(|(t, _)| t).as_deref() != Some(id) {
                continue;
            }
            let key = e.session.clone().unwrap_or_default();
            if let Some(s) = sessions.iter_mut().find(|s| s["session"] == key.as_str()) {
                s["writes"] = json!(s["writes"].as_u64().unwrap_or(0) + 1);
                s["from"] = json!(time::format(e.at));
                continue;
            }
            if sessions.len() == SESSIONS {
                continue;
            }
            sessions.push(json!({"session": key, "by": e.by, "from": time::format(e.at), "to": time::format(e.at), "writes": 1}));
        }
        work["sessions"] = json!(sessions);
        Ok(Some(work))
    }
}

pub(crate) fn context_tag(project: &str, body: &Value) -> String {
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(project, body)).unwrap())
    )[..16]
        .to_owned()
}

pub(crate) fn estimate(out: &mut Value, field: &str) {
    let base = out.to_string().len() - 5;
    let mut estimate = base.div_ceil(4);
    loop {
        let next = (base + estimate.to_string().len()).div_ceil(4);
        if next == estimate {
            break;
        }
        estimate = next;
    }
    out[field] = json!(estimate);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{NeighborOptions, WriteMeta, response::ReadOptions};
    use baak_core::ops::{NewEdge, NewNode};

    #[tokio::test]
    async fn review_alert_survives_a_tight_budget() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        baak.create_project("p", None, None).await.unwrap();
        let meta = WriteMeta {
            by: Some("fixture".into()),
            ..Default::default()
        };
        for i in 0..12 {
            baak.add_node(
                "p",
                NewNode {
                    kind: "module".into(),
                    title: format!("Router {i}"),
                    summary: format!("Router {i} validates every request before forwarding it."),
                    sources: vec![sources::parse_short("conversation:fixture").unwrap()],
                    ..Default::default()
                },
                &meta,
            )
            .await
            .unwrap();
        }
        baak.write("p", &meta, false, |graph, _| {
            let node = graph.node_mut("module:router-3").unwrap();
            node.cycle.status = Status::Suspect;
            node.cycle
                .divergences
                .push(format!("source changed: {}", "very/long/path/".repeat(40)));
            Ok(())
        })
        .await
        .unwrap();

        let out = baak
            .read_context("p", "Router", &[], None, 500)
            .await
            .unwrap();

        assert_eq!(out["attention"][0]["id"], "module:router-3");
        assert_eq!(out["attention"][0]["nextAction"], "baak_review_acquire");
        assert_eq!(out["truncated"]["attention"], 0);
        assert!(!out["nodes"].as_array().unwrap().is_empty());
        assert!(out.to_string().len() <= 2000);
    }

    #[tokio::test]
    async fn review_cache_linked_context_keeps_sources_local() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        let mut baak = Baak::new(store);
        baak.context_links.push(("p".into(), "linked".into()));
        for name in ["p", "linked", "other"] {
            baak.create_project(name, None, None).await.unwrap();
        }
        let meta = WriteMeta {
            by: Some("fixture".into()),
            ..Default::default()
        };
        for title in ["Gateway", "Router"] {
            baak.add_node(
                "linked",
                NewNode {
                    kind: "module".into(),
                    title: title.into(),
                    summary: "A component in the network".into(),
                    sources: vec![sources::parse_short("conversation:fixture").unwrap()],
                    tags: vec!["network".into()],
                    ..Default::default()
                },
                &meta,
            )
            .await
            .unwrap();
        }
        baak.write("linked", &meta, false, |graph, _| {
            for node in &mut graph.nodes {
                node.sources =
                    vec![sources::parse_short("code:workspace:private/linked.rs").unwrap()];
            }
            let router = graph.node_mut("module:router").unwrap();
            router.cycle.status = Status::Suspect;
            router
                .cycle
                .divergences
                .push("source changed: private/linked.rs".into());
            Ok(())
        })
        .await
        .unwrap();
        let local = baak
            .read_context_with(
                "linked",
                "",
                &[],
                None,
                3000,
                &ContextOptions {
                    group: Some("network".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(
            local["attention"][0]["evidence"][0]["path"],
            "private/linked.rs"
        );

        let mut options = ContextOptions {
            group: Some("network".into()),
            also: vec!["linked".into()],
            ..Default::default()
        };
        let linked = baak
            .read_context_with("p", "", &[], None, 3000, &options)
            .await
            .unwrap();
        assert_eq!(
            linked["projects"]["linked"]["nodes"][0]["id"],
            "module:gateway"
        );
        assert_eq!(
            linked["projects"]["linked"]["attention"][0]["id"],
            "module:router"
        );
        assert!(!linked.to_string().contains("private/linked.rs"));
        options.if_none_match = linked["etag"].as_str().map(str::to_owned);
        assert_eq!(
            baak.read_context_with("p", "", &[], None, 3000, &options)
                .await
                .unwrap(),
            json!({"unchanged": true, "etag": linked["etag"]})
        );
        options.also = vec!["other".into()];
        assert!(
            baak.read_context_with("p", "", &[], None, 3000, &options)
                .await
                .is_err()
        );

        // The linked read neither takes a lease nor changes the review rotation.
        let revision = local["attention"][0]["revision"].as_i64().unwrap();
        assert_eq!(
            baak.store().review_rotation("linked").await.unwrap(),
            (0, vec![])
        );
        assert!(
            baak.acquire_review("linked", "module:router", revision, "fixture-session")
                .await
                .unwrap()
                .is_some()
        );
    }

    #[tokio::test]
    async fn expiry_invalidates_context_and_projection_cannot_hide_quarantine() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        baak.create_project("p", None, None).await.unwrap();
        let meta = WriteMeta {
            by: Some("fixture".into()),
            ..Default::default()
        };
        for title in ["Router", "Gateway"] {
            baak.add_node(
                "p",
                NewNode {
                    kind: "module".into(),
                    title: title.into(),
                    summary: format!("private {title} assertion"),
                    sources: vec![sources::parse_short("conversation:test").unwrap()],
                    tags: vec!["architecture".into()],
                    ..Default::default()
                },
                &meta,
            )
            .await
            .unwrap();
        }
        let router = "module:router";
        let gateway = "module:gateway";
        baak.link(
            "p",
            NewEdge {
                from: gateway.into(),
                kind: "calls".into(),
                to: router.into(),
                description: "private edge assertion".into(),
                sources: vec![],
                proximity: None,
                note: None,
                validity: None,
            },
            &meta,
        )
        .await
        .unwrap();
        let mut options = ContextOptions {
            group: Some("architecture".into()),
            ..Default::default()
        };
        let initial = baak
            .investigation_context("p", "", &[], None, 500, &options)
            .await
            .unwrap();
        assert_eq!(initial["relations"].as_array().unwrap().len(), 1);
        options.if_none_match = initial["etag"].as_str().map(String::from);
        assert_eq!(
            baak.investigation_context("p", "", &[], None, 500, &options)
                .await
                .unwrap()["unchanged"],
            true
        );
        baak.write("p", &meta, false, |g, ctx| {
            g.edges[0].cycle.next_review_at = ctx.now;
            Ok(())
        })
        .await
        .unwrap();
        let stale = baak
            .investigation_context("p", "", &[], None, 500, &options)
            .await
            .unwrap();
        assert_eq!(stale["relations"], json!([]));
        assert_eq!(stale["attention"][0]["status"], "expired");
        assert!(!stale.to_string().contains("private edge"));
        baak.write("p", &meta, false, |g, ctx| {
            g.node_mut(router).unwrap().cycle.next_review_at = ctx.now;
            g.edges[0].cycle = lifecycle::new_cycle(ctx.schema, ctx.now);
            Ok(())
        })
        .await
        .unwrap();
        let result = baak
            .investigation_context("p", "", &[], None, 500, &options)
            .await
            .unwrap();
        assert_eq!(result["nodes"].as_array().unwrap().len(), 1);
        assert_eq!(result["relations"], json!([]));
        assert!(!result.to_string().contains("private Router"));
        assert!(
            baak.neighbors_with(
                "p",
                gateway,
                &NeighborOptions {
                    depth: 1,
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .edges
            .is_empty()
        );
        let read = ReadOptions {
            fields: vec!["summary".into()],
            ..Default::default()
        };
        let hit = baak
            .read_search("p", "router", SearchOptions::default(), &read)
            .await
            .unwrap();
        assert_eq!(hit["results"][0]["status"], "expired");
        assert!(hit["results"][0].get("summary").is_none());
        let view = baak
            .search_view("p", "router", &SearchOptions::default())
            .await
            .unwrap();
        assert!(view.get("featuredNode").is_none());
        let view = baak
            .search_view("p", "gateway", &SearchOptions::default())
            .await
            .unwrap();
        assert_eq!(view["neighbors"], json!([]));
        let item = baak.read_item("p", router, &read, None).await.unwrap();
        assert_eq!(item["effectiveStatus"], "expired");
        assert!(item["summary"].is_string());
        let unicode = baak.context("p", &"á\n".repeat(100), &[], 500).await.unwrap();
        assert_eq!(
            unicode["estimatedTokens"],
            unicode.to_string().len().div_ceil(4)
        );
        assert!(unicode.to_string().len() <= 2000);
        assert!(baak.context("p", &"🧭".repeat(500), &[], 500).await.is_err());
    }

    fn work_input(id: &str, goal: &str) -> crate::changes::ChangeInput {
        crate::changes::ChangeInput {
            contract: json!({"esquema":1,"id":id,"titulo":format!("Change {id}"),"objetivo":goal,"escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"deltas":[{"id":"d1","capacidade":format!("teste/{id}"),"operacao":"adicionar","requisito":"req",
            "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("teste/{id}#req#c1")],"escopo":["x"],"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        }
    }

    fn work_meta(session: &str) -> WriteMeta {
        WriteMeta {
            by: Some("agente".into()),
            task: Some("trab".into()),
            session: Some(session.into()),
            ..Default::default()
        }
    }

    /// agentes/retomada#estado-do-trabalho#retomar: one baak_context task=<id> call brings the Changes with their goal,
    /// the next step and blockers of the featured one, the knowledge to review and the latest sessions.
    #[tokio::test]
    async fn task_context_brings_the_work_state() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        baak.changes_write("p", &work_meta("s1"), false, |tx| {
            tx.create(&work_input("um", "Objetivo da primeira"), false)
        })
        .await
        .unwrap();
        baak.changes_write("p", &work_meta("s2"), false, |tx| {
            tx.create(&work_input("dois", "Objetivo da segunda"), false)
        })
        .await
        .unwrap();
        baak.changes_write("p", &work_meta("s2"), false, |tx| tx.start("dois", Some(1)))
            .await
            .unwrap();
        // without task, no work section; a task with nothing, neither
        let plain = baak.read_context("p", "algo", &[], None, 3000).await.unwrap();
        assert!(plain.get("work").is_none());
        let none = baak
            .read_context("p", "", &[], Some("vazio"), 3000)
            .await
            .unwrap();
        assert!(none.get("work").is_none());

        let out = baak
            .read_context("p", "", &[], Some("trab"), 3000)
            .await
            .unwrap();
        let w = &out["work"];
        assert_eq!(w["id"], "trab");
        assert_eq!(w["url"], "#/p/p/tasks/trab?w=trab");
        let ids: Vec<_> = w["changes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["dois", "um"], "in implementation first");
        assert_eq!(w["changes"][0]["goal"], "Objetivo da segunda");
        assert_eq!(
            w["changes"][0]["tasks"],
            json!({"total": 1, "completed": 0})
        );
        assert_eq!(w["featured"]["id"], "dois");
        assert_eq!(w["featured"]["next"]["action"], "archive");
        let notes: Vec<_> = w["featured"]["next"]["notes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["code"].as_str().unwrap())
            .collect();
        assert!(notes.contains(&"TAREFA_PENDENTE"), "{notes:?}");
        assert!(w["featured"]["next"]["blockers"].is_array());
        assert_eq!(w["pending"]["review"], 0);
        let sessions: Vec<_> = w["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["session"].as_str().unwrap())
            .collect();
        assert_eq!(sessions, ["s2", "s1"], "latest session first");
        assert_eq!(w["sessions"][0]["by"], "agente");
        assert_eq!(out["truncated"]["work"], 0);
        assert!(w.get("summarized").is_none());
    }

    /// agentes/retomada#estado-do-trabalho#orcamento: with 1000 tokens the work section is summarized, the cut is
    /// counted in truncated.work and the whole answer stays inside the budget.
    #[tokio::test]
    async fn short_budget_summarizes_the_work() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        let long =
            "Objetivo longo da Change, com bastante texto para ocupar o orçamento do briefing. "
                .repeat(4);
        for n in 1..=6 {
            let id = format!("c{n}");
            baak.changes_write("p", &work_meta(&format!("s{n}")), false, |tx| {
                tx.create(&work_input(&id, &long), false)
            })
            .await
            .unwrap();
        }
        let full = baak
            .read_context("p", "", &[], Some("trab"), 20000)
            .await
            .unwrap();
        assert_eq!(full["work"]["changes"].as_array().unwrap().len(), 6);
        assert_eq!(full["truncated"]["work"], 0);

        let short = baak
            .read_context("p", "", &[], Some("trab"), 1000)
            .await
            .unwrap();
        let w = &short["work"];
        assert_eq!(w["summarized"], true);
        assert!(short["truncated"]["work"].as_u64().unwrap() > 0);
        assert!(w["changes"].as_array().unwrap().len() <= 3);
        assert!(
            w["changes"]
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c.get("goal").is_none())
        );
        assert!(
            w["featured"]["next"]["action"].is_string(),
            "the next step survives the cut"
        );
        assert!(
            short.to_string().len() <= 4000,
            "inside the budget: {}",
            short.to_string().len()
        );
        assert!(short["estimatedTokens"].as_u64().unwrap() <= 1000);
    }
}

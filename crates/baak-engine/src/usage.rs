//! Local telemetry of how the graph is used: what searches return, what is read, what an agent
//! then relies on, the terms nobody answered, and ratings. It lives apart from the graph, so
//! recording never changes the revision of a project and a failure to record never fails a read.

use std::collections::{BTreeMap, HashMap, HashSet};

use baak_core::lifecycle::effective_status;
use baak_core::time::{self, Timestamp};
use baak_core::{BaakError, Status};
use baak_store::UsageEntry;
use serde_json::{Value, json};

use crate::{Baak, Result, WriteMeta, store_error};

/// Days of usage kept.
const KEEP_DAYS: i64 = 180;
/// Window of the most-used list and of the use counts that order the review queue.
const RECENT_DAYS: i64 = 30;
/// Window of the "unread" and "gap" lists.
const LONG_DAYS: i64 = 90;
/// Sessions listed in the trail.
const TRAIL_SESSIONS: usize = 50;
/// The ratings an item can get.
pub const RATINGS: [&str; 3] = ["useful", "useless", "misleading"];

/// What happened to an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UsageEvent {
    /// Came back in a search, a briefing or a neighborhood.
    Returned,
    /// Was read whole.
    Read,
    /// An agent wrote something that cites it, after reading it in the same session.
    Used,
}

impl UsageEvent {
    fn as_str(self) -> &'static str {
        match self {
            UsageEvent::Returned => "returned",
            UsageEvent::Read => "read",
            UsageEvent::Used => "used",
        }
    }
}

/// `BAAK_TELEMETRY=0` (or `BAAK_TELEMETRIA=0`) turns recording off.
pub fn telemetry_on() -> bool {
    !["BAAK_TELEMETRY", "BAAK_TELEMETRIA"]
        .iter()
        .any(|k| std::env::var(k).is_ok_and(|v| v == "0"))
}

fn day(at: Timestamp) -> String {
    time::format(at)[..10].to_string()
}

fn day_before(now: Timestamp, days: i64) -> String {
    day(now - chrono::Duration::days(days - 1))
}

/// Every `id` in a JSON answer (the item itself and what it carries).
pub fn ids_in(value: &Value) -> HashSet<String> {
    let mut out = HashSet::new();
    fn walk(v: &Value, out: &mut HashSet<String>) {
        match v {
            Value::Object(o) => {
                if let Some(Value::String(id)) = o.get("id") {
                    out.insert(id.clone());
                }
                for (k, v) in o {
                    if k != "id" {
                        walk(v, out);
                    }
                }
            }
            Value::Array(a) => a.iter().for_each(|v| walk(v, out)),
            _ => {}
        }
    }
    walk(value, &mut out);
    out
}

impl Baak {
    /// Counts `event` for each of `ids`. A read also remembers, for `session`, that it was read.
    /// Best effort: a failure is logged and ignored.
    pub async fn record_usage(
        &self,
        project: &str,
        event: UsageEvent,
        ids: &[String],
        session: Option<&str>,
    ) {
        if !telemetry_on() || ids.is_empty() {
            return;
        }
        let now = time::now();
        let entries: Vec<UsageEntry> = ids
            .iter()
            .map(|id| UsageEntry { kind: "item".into(), subject: id.clone(), event: event.as_str().into() })
            .collect();
        let keep = day_before(now, KEEP_DAYS);
        let result = async {
            self.store.usage_add(project, &day(now), &entries, &keep).await?;
            if event == UsageEvent::Read
                && let Some(session) = session.filter(|s| !s.is_empty())
            {
                self.store.usage_reads_add(project, session, &day(now), ids, &keep).await?;
            }
            Ok::<(), baak_store::StoreError>(())
        }
        .await;
        if let Err(e) = result {
            tracing::debug!(project, error = %e, "usage not recorded");
        }
    }

    /// Counts as `used` the ids `session` had read before. Best effort.
    pub async fn record_used(&self, project: &str, ids: &[String], session: Option<&str>) {
        let Some(session) = session.filter(|s| !s.is_empty()) else {
            return;
        };
        if !telemetry_on() || ids.is_empty() {
            return;
        }
        let read = match self.store.usage_reads(project, session).await {
            Ok(read) => read,
            Err(e) => {
                tracing::debug!(project, error = %e, "usage not recorded");
                return;
            }
        };
        let used: Vec<String> = ids.iter().filter(|id| read.contains(id)).cloned().collect();
        self.record_usage(project, UsageEvent::Used, &used, None).await;
    }

    /// Records what a search returned and what it could not answer: the terms no result covers or,
    /// with no result at all, every term. Best effort.
    pub async fn record_search(&self, project: &str, query: &str, report: &crate::SearchReport) {
        let returned: Vec<String> = report.results.iter().map(|h| h.id.clone()).collect();
        self.record_usage(project, UsageEvent::Returned, &returned, None).await;
        let gaps: Vec<String> = if !report.missing_terms.is_empty() {
            report.missing_terms.clone()
        } else if report.total == 0 {
            baak_core::text::normalize(query).split_whitespace().map(str::to_string).collect()
        } else {
            Vec::new()
        };
        self.record_gaps(project, &gaps).await;
    }

    /// Counts the terms a search could not answer. Best effort.
    pub async fn record_gaps(&self, project: &str, terms: &[String]) {
        if !telemetry_on() || terms.is_empty() {
            return;
        }
        let now = time::now();
        let unique: HashSet<&String> = terms.iter().filter(|t| !t.is_empty()).collect();
        let entries: Vec<UsageEntry> = unique
            .into_iter()
            .map(|t| UsageEntry { kind: "gap".into(), subject: t.clone(), event: "search".into() })
            .collect();
        if let Err(e) = self.store.usage_add(project, &day(now), &entries, &day_before(now, KEEP_DAYS)).await {
            tracing::debug!(project, error = %e, "usage not recorded");
        }
    }

    /// Rates an item (node, edge or canvas) as `useful`, `useless` or `misleading`, with the
    /// reason (up to 280 characters). A misleading item is not changed: the answer says to check
    /// the source and revalidate it.
    pub async fn rate_item(
        &self,
        project: &str,
        id: &str,
        rating: &str,
        reason: &str,
        meta: &WriteMeta,
    ) -> Result<Value> {
        if !RATINGS.contains(&rating) {
            return Err(BaakError::invalid(format!("unknown rating: {rating:?} ({})", RATINGS.join(", "))).at("rating"));
        }
        let id = id.trim();
        if id.is_empty() {
            return Err(BaakError::invalid("'id' is required").at("id"));
        }
        let reason = reason.trim();
        if reason.is_empty() || reason.chars().count() > 280 {
            return Err(BaakError::invalid("give the reason, up to 280 characters").at("reason"));
        }
        let (graph, _) = self.evidence_graph(project).await?;
        let known = graph.node(id).is_some()
            || graph.edges.iter().any(|e| e.id == id)
            || self.canvas(project, id).await.is_ok();
        if !known {
            return Err(BaakError::not_found(format!("item not found: {id:?}")).at("id"));
        }
        if !telemetry_on() {
            return Ok(json!({"id": id, "recorded": false, "telemetryOff": true}));
        }
        let now = time::now();
        let version = graph.node(id).filter(|n| effective_status(&n.cycle, now) == Status::Active).map(rating_version);
        let body = json!({"id": id, "version": version, "rating": rating, "reason": reason, "on": day(now),
                          "by": meta.by, "session": meta.session});
        self.store
            .usage_rating_add(project, now, id, &body)
            .await
            .map_err(store_error)?;
        let mut out = json!({"id": id, "rating": rating, "reason": reason});
        if rating == "misleading" {
            out["guidance"] = json!(baak_core::lf!(
                "Confira a fonte e revalide com baak_revalidate (id {}, result changed)",
                "Check the source and revalidate with baak_revalidate (id {}, result changed)",
                id
            ));
        }
        Ok(out)
    }

    /// Ratings of an item, newest first.
    pub async fn item_ratings(&self, project: &str, id: &str, limit: u32) -> Result<Vec<Value>> {
        self.store.usage_ratings(project, Some(id), limit).await.map_err(store_error)
    }

    /// Uses (returned, read, used) of each item over the last `days` days.
    pub async fn usage_counts(&self, project: &str, days: i64) -> Result<HashMap<String, i64>> {
        let totals = self
            .store
            .usage_totals(project, &day_before(time::now(), days))
            .await
            .map_err(store_error)?;
        let mut out: HashMap<String, i64> = HashMap::new();
        for t in totals.into_iter().filter(|t| t.kind == "item") {
            *out.entry(t.subject).or_default() += t.count;
        }
        Ok(out)
    }

    /// The trail agents leave on the graph over the last `days` days: per item, how often it came back in a search, was
    /// read and was relied on; the sessions that read or wrote, the latest first; and the terms searches missed. The
    /// counts say how the graph is used, never whether a fact is right.
    pub async fn usage_trail(&self, project: &str, days: i64) -> Result<Value> {
        self.project(project).await?;
        let days = days.clamp(1, KEEP_DAYS);
        let now = time::now();
        let from = day_before(now, days);
        let totals = self.store.usage_totals(project, &from).await.map_err(store_error)?;
        let mut items: BTreeMap<String, BTreeMap<String, i64>> = BTreeMap::new();
        let mut gaps: Vec<(String, i64)> = Vec::new();
        let mut missed: BTreeMap<String, i64> = BTreeMap::new();
        for t in totals {
            if t.kind == "item" {
                *items.entry(t.subject).or_default().entry(t.event).or_default() += t.count;
            } else if t.kind == "gap" {
                *missed.entry(t.subject).or_default() += t.count;
            }
        }
        gaps.extend(missed);
        gaps.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));

        #[derive(Default)]
        struct Trail {
            day: String,
            read: i64,
            wrote: HashSet<String>,
            by: Option<String>,
            task: Option<String>,
        }
        let mut sessions: BTreeMap<String, Trail> = BTreeMap::new();
        for s in self.store.usage_sessions(project, &from, TRAIL_SESSIONS as u32).await.map_err(store_error)? {
            sessions.insert(s.session, Trail { day: s.day, read: s.items, ..Default::default() });
        }
        let since = now - chrono::Duration::days(days);
        for e in self.store.journal_range(project, Some(since), None).await.map_err(store_error)? {
            let Some(session) = e.session.filter(|s| !s.is_empty()) else { continue };
            let trail = sessions.entry(session).or_default();
            trail.day = trail.day.clone().max(day(e.at));
            trail.wrote.insert(e.id);
            trail.by = e.by.or(trail.by.take());
            trail.task = e.task.or(trail.task.take());
        }
        let mut sessions: Vec<(String, Trail)> = sessions.into_iter().collect();
        sessions.sort_by(|a, b| {
            b.1.day.cmp(&a.1.day).then((b.1.read + b.1.wrote.len() as i64).cmp(&(a.1.read + a.1.wrote.len() as i64))).then(a.0.cmp(&b.0))
        });
        sessions.truncate(TRAIL_SESSIONS);
        Ok(json!({
            "days": days,
            "telemetry": telemetry_on(),
            "items": items,
            "sessions": sessions.iter().map(|(id, t)| json!({
                "session": id, "day": t.day, "read": t.read, "wrote": t.wrote.len(), "by": t.by, "task": t.task,
            })).collect::<Vec<_>>(),
            "gaps": gaps.iter().take(20).map(|(t, n)| json!({"term": t, "searches": n})).collect::<Vec<_>>(),
        }))
    }

    /// What one session read and wrote, by item id. Reads have no order: the store keeps the day of each one, not the
    /// instant.
    pub async fn usage_session(&self, project: &str, session: &str) -> Result<Value> {
        self.project(project).await?;
        let session = session.trim();
        if session.is_empty() {
            return Err(BaakError::invalid("'session' is required").at("session"));
        }
        let read = self.store.usage_reads(project, session).await.map_err(store_error)?;
        let since = time::now() - chrono::Duration::days(KEEP_DAYS);
        let wrote: Vec<Value> = self
            .store
            .journal_range(project, Some(since), None)
            .await
            .map_err(store_error)?
            .iter()
            .filter(|e| e.session.as_deref() == Some(session))
            .map(|e| json!({"id": e.id, "nature": e.nature, "operation": e.operation, "at": time::format(e.at), "by": e.by}))
            .collect();
        if read.is_empty() && wrote.is_empty() {
            return Err(BaakError::not_found(format!("session not found: {session:?}")).at("session"));
        }
        Ok(json!({"session": session, "read": read, "wrote": wrote}))
    }

    /// The usage part of the health report: the ten most used items (30 days), the live nodes
    /// nobody read in 90 days and the terms searches missed most often (90 days).
    pub async fn usage_report(&self, project: &str) -> Result<Value> {
        let (graph, _) = self.evidence_graph(project).await?;
        self.usage_report_for(project, &graph).await
    }

    pub(crate) async fn usage_report_for(&self, project: &str, graph: &baak_core::Graph) -> Result<Value> {
        let now = time::now();
        let totals = self
            .store
            .usage_totals(project, &day_before(now, LONG_DAYS))
            .await
            .map_err(store_error)?;
        let recent = self.usage_counts(project, RECENT_DAYS).await?;
        let mut most_used: Vec<(&String, &i64)> = recent.iter().collect();
        most_used.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
        let read: HashSet<&str> = totals
            .iter()
            .filter(|t| t.kind == "item" && t.event == "read")
            .map(|t| t.subject.as_str())
            .collect();
        let mut unread: Vec<&str> = graph
            .nodes
            .iter()
            .filter(|n| effective_status(&n.cycle, now) != Status::Obsolete && !read.contains(n.id.as_str()))
            .map(|n| n.id.as_str())
            .collect();
        unread.sort_unstable();
        let mut gaps: BTreeMap<&str, i64> = BTreeMap::new();
        for t in totals.iter().filter(|t| t.kind == "gap") {
            *gaps.entry(t.subject.as_str()).or_default() += t.count;
        }
        let mut gaps: Vec<(&str, i64)> = gaps.into_iter().collect();
        gaps.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        Ok(json!({
            "mostUsed": most_used.iter().take(10).map(|(id, n)| json!({"id": id, "uses30d": n})).collect::<Vec<_>>(),
            "unreadIn90Days": unread,
            "frequentGaps": gaps.iter().take(10).map(|(t, n)| json!({"term": t, "searches": n})).collect::<Vec<_>>(),
        }))
    }
}

/// Bind feedback to the actual assertion and evidence. A new version starts neutral.
fn rating_version(node: &baak_core::Node) -> String {
    use sha2::{Digest, Sha256};
    let content = (&node.title, &node.summary, &node.details, &node.sources);
    format!("{:x}", Sha256::digest(serde_json::to_vec(&content).unwrap()))
}

impl Baak {
    /// One bounded read per opt-in query. Ranking never confers trust and never
    /// promotes a weaker lexical match. Repeated votes by one author count once.
    pub(crate) async fn rank_by_feedback(
        &self,
        project: &str,
        hits: &mut [crate::SearchHit],
        index: &HashMap<&str, &baak_core::Node>,
        now: Timestamp,
    ) {
        if hits.len() < 2 || !telemetry_on() {
            return;
        }
        let Ok(ratings) = self.store.usage_ratings(project, None, 512).await else {
            return;
        };
        let versions: HashMap<_, _> = hits.iter()
            .filter(|h| h.status == Some(Status::Active))
            .filter_map(|h| index.get(h.id.as_str()).map(|n| (n.id.as_str(), rating_version(n))))
            .collect();
        let mut seen = HashSet::new();
        let mut votes: HashMap<&str, (i32, usize)> = HashMap::new();
        let since = day_before(now, RECENT_DAYS);
        let today = day(now);
        for row in &ratings {
            let (Some(id), Some(by), Some(on), Some(version)) = (
                row["id"].as_str(), row["by"].as_str(), row["on"].as_str(), row["version"].as_str()
            ) else { continue };
            if on < since.as_str() || on > today.as_str()
                || by.trim().is_empty()
                || versions.get(id).map(String::as_str) != Some(version)
                || !seen.insert((id, by.trim())) {
                continue;
            }
            let score = match row["rating"].as_str() {
                Some("useful") => 1,
                Some("useless" | "misleading") => -1,
                _ => continue,
            };
            let tally = votes.entry(id).or_default();
            tally.0 += score;
            tally.1 += 1;
        }
        let preference = |h: &crate::SearchHit| {
            let (score,count) = votes.get(h.id.as_str()).copied().unwrap_or_default();
            if count >= 2 { score.signum() } else { 0 }
        };
        // Stable sort only within equal scoring runs, preserving the engine's original order.
        for tied in hits.chunk_by_mut(|a,b| a.coverage == b.coverage && a.score == b.score && a.level == b.level) {
            tied.sort_by_key(|h| std::cmp::Reverse(preference(h)));
        }
    }
}

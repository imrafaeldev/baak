//! Read model for the activity timeline. The legacy journal routes keep their original contracts.
use std::collections::{BTreeMap, BTreeSet};

use axum::extract::{Path, Query, State};
use baak_core::{BaakError, JournalEntry, time};
use baak_engine::{Baak, store_error};
use baak_store::JournalHeader;
use chrono::{Duration, Timelike};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use super::{ApiResult, TimedJson, period_bound};

const PAGE_SIZE: usize = 100;

#[derive(Deserialize)]
pub(super) struct ExploreQuery {
    since: Option<String>,
    until: Option<String>,
    zone: Option<String>,
    objeto: Option<String>,
    q: Option<String>,
    operation: Option<String>,
    nature: Option<String>,
    agent: Option<String>,
    task: Option<String>,
    focus: Option<String>,
    bucket: Option<String>,
    item: Option<String>,
    item_nature: Option<String>,
    cursor: Option<String>,
    event: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Explore {
    events: Vec<Event>,
    selected: Option<Event>,
    next: Option<String>,
    start: Option<String>,
    end: String,
    granularity: &'static str,
    total: usize,
    objects: Vec<ObjectCount>,
    agents: Vec<Count>,
    distinct_objects: usize,
    distinct_agents: usize,
    distinct_tasks: usize,
    scope_total: usize,
    facets: Facets,
    buckets: Vec<Bucket>,
    days: BTreeMap<String, usize>,
    operations: BTreeMap<String, usize>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    key: String,
    data: JournalEntry,
    title: Option<String>,
    relation: Option<[String; 3]>,
    day: String,
    available: bool,
    batch_size: usize,
}

#[derive(Serialize)]
struct Count {
    value: String,
    count: usize,
}

#[derive(Serialize)]
struct ObjectCount {
    id: String,
    nature: String,
    title: Option<String>,
    count: usize,
}

#[derive(Default, Serialize)]
struct Facets {
    operations: BTreeMap<String, usize>,
    natures: BTreeMap<String, usize>,
    agents: BTreeMap<String, usize>,
    tasks: BTreeMap<String, usize>,
}

#[derive(Default, Serialize)]
struct Bucket {
    key: String,
    count: usize,
    operations: BTreeMap<String, usize>,
}

#[derive(Default)]
pub(super) struct Titles {
    graph: baak_store::HomeGraph,
    canvases: BTreeMap<String, String>,
    changes: BTreeMap<String, String>,
}

fn nature(raw: &str) -> &str {
    match raw {
        "no" => "node",
        "aresta" => "edge",
        "tarefa" => "task",
        other => other,
    }
}

fn operation(raw: &str) -> &str {
    match raw {
        "criar" => "create",
        "atualizar" => "update",
        "ligar" => "link",
        "remover" | "delete" | "unlink" | "desligar" | "remove" => "remove",
        "revalidar" => "revalidate",
        "obsoletar" => "obsolete",
        "manutencao" => "maintenance",
        other => other,
    }
}

impl Titles {
    pub(super) async fn load(baak: &Baak, project: &str, rows: &[JournalHeader]) -> Result<Self, BaakError> {
        let kinds: BTreeSet<_> = rows.iter().map(|row| nature(&row.nature)).collect();
        let (graph, canvases, changes) = tokio::try_join!(
            async {
                if kinds.contains("node") || kinds.contains("edge") {
                    baak.store().home_graph(project).await.map_err(store_error)
                } else {
                    Ok(Default::default())
                }
            },
            async {
                if kinds.contains("canvas") {
                    Ok(baak
                        .canvases(project)
                        .await?
                        .into_iter()
                        .map(|(c, _)| (c.id, c.title))
                        .collect())
                } else {
                    Ok(Default::default())
                }
            },
            async {
                if kinds.contains("change") {
                    Ok(baak
                        .changes_listing(project)
                        .await?
                        .into_iter()
                        .filter_map(|c| {
                            Some((
                                c["id"].as_str()?.to_owned(),
                                c["titulo"].as_str()?.to_owned(),
                            ))
                        })
                        .collect())
                } else {
                    Ok(Default::default())
                }
            }
        )?;
        Ok(Self {
            graph,
            canvases,
            changes,
        })
    }

    fn node(&self, id: &str) -> Option<&str> {
        self.graph.nodes.get(id).map(|n| n.title.as_str())
    }

    fn relation(&self, id: &str) -> Option<[String; 3]> {
        let [from, verb, to]: [&str; 3] = id.split('|').collect::<Vec<_>>().try_into().ok()?;
        Some([
            self.node(from).unwrap_or(from).to_owned(),
            verb.to_owned(),
            self.node(to).unwrap_or(to).to_owned(),
        ])
    }

    pub(super) fn title(&self, kind: &str, id: &str) -> Option<String> {
        match nature(kind) {
            "node" => self.node(id).map(str::to_owned),
            "canvas" => self.canvases.get(id).cloned(),
            "change" => self.changes.get(id).cloned(),
            "edge" => self.relation(id).map(|parts| parts.join(" → ")),
            _ => None,
        }
    }

    fn available(&self, entry: &JournalEntry) -> bool {
        if operation(&entry.operation) == "remove" {
            return false;
        }
        match nature(&entry.nature) {
            "node" => self.graph.nodes.contains_key(&entry.id),
            "edge" => self.graph.edges.contains(&entry.id),
            "canvas" => self.canvases.contains_key(&entry.id),
            "change" => self.changes.contains_key(&entry.id),
            "task" | "spec" => true,
            _ => false,
        }
    }
}

fn matches_filter(actual: Option<&str>, filter: Option<&str>) -> bool {
    filter.is_none_or(|value| actual == Some(value))
}

fn bump(counts: &mut BTreeMap<String, usize>, value: Option<&str>) {
    if let Some(value) = value.filter(|value| !value.is_empty()) {
        *counts.entry(value.to_owned()).or_default() += 1;
    }
}

struct Cursor {
    anchor: time::Timestamp,
    latest_seq: i64,
    before_at: String,
    before_seq: i64,
}

impl Cursor {
    fn parse(raw: &str) -> Result<Self, BaakError> {
        let invalid = || BaakError::invalid("invalid journal cursor").at("cursor");
        let [anchor, latest, at, seq]: [&str; 4] = raw
            .split('/')
            .collect::<Vec<_>>()
            .try_into()
            .map_err(|_| invalid())?;
        Ok(Self {
            anchor: time::parse(anchor).map_err(|_| invalid())?,
            latest_seq: latest.parse().map_err(|_| invalid())?,
            before_at: time::format(time::parse(at).map_err(|_| invalid())?),
            before_seq: seq.parse().map_err(|_| invalid())?,
        })
    }
}

pub(super) async fn explore(
    State(baak): State<Baak>,
    Path(project): Path<String>,
    Query(query): Query<ExploreQuery>,
) -> ApiResult<Explore> {
    baak.project(&project).await?;
    let zone: Tz = query
        .zone
        .as_deref()
        .unwrap_or("UTC")
        .parse()
        .map_err(|_| BaakError::invalid("invalid time zone").at("zone"))?;
    let cursor = query.cursor.as_deref().map(Cursor::parse).transpose()?;
    let anchor = cursor.as_ref().map_or_else(time::now, |c| c.anchor);
    let since = period_bound(query.since.as_deref(), false, anchor).map_err(|e| e.at("since"))?;
    let until = period_bound(query.until.as_deref(), true, anchor)
        .map_err(|e| e.at("until"))?
        .unwrap_or(anchor + Duration::seconds(1));
    if since.is_some_and(|since| since >= until) {
        return Err(BaakError::invalid("start must be before end")
            .at("since")
            .into());
    }
    let start = since.map(time::format);
    let end = time::format(until);
    let scope = match query.objeto.as_deref().filter(|id| !id.is_empty()) {
        Some(id) => Some(
            baak.journal_scope(&project, id)
                .await
                .map_err(|e| e.at("objeto"))?,
        ),
        None => None,
    };
    let mut rows = baak
        .store()
        .journal_headers(
            &project,
            start.as_deref().unwrap_or(""),
            &end,
            query.item.as_deref(),
        )
        .await
        .map_err(store_error)?;
    let latest_seq = cursor.as_ref().map_or_else(
        || rows.iter().map(|row| row.seq).max().unwrap_or(0),
        |c| c.latest_seq,
    );
    rows.retain(|row| {
        row.seq <= latest_seq
            && scope.as_ref().is_none_or(|scope| scope.matches(&row.item))
            && matches_filter(Some(&row.item), query.item.as_deref())
            && matches_filter(Some(nature(&row.nature)), query.item_nature.as_deref())
    });
    let titles = Titles::load(&baak, &project, &rows).await?;
    let span = since
        .or_else(|| rows.last().and_then(|row| time::parse(&row.at).ok()))
        .map_or(Duration::zero(), |since| until - since);
    let granularity = if span <= Duration::hours(25) {
        "hour"
    } else if span <= Duration::days(45) {
        "day"
    } else if span <= Duration::days(730) {
        "month"
    } else {
        "year"
    };
    let terms: Vec<_> = query
        .q
        .as_deref()
        .unwrap_or("")
        .split_whitespace()
        .map(str::to_lowercase)
        .collect();
    let mut facets = Facets::default();
    let mut objects = BTreeMap::new();
    let mut agents = BTreeMap::new();
    let mut tasks = BTreeSet::new();
    let mut buckets = BTreeMap::<String, Bucket>::new();
    let mut operations = BTreeMap::new();
    let mut days = BTreeMap::new();
    let mut batch_counts = BTreeMap::new();
    let mut page = Vec::new();
    let mut total = 0;
    let mut scope_total = 0;

    let mut prev_time = "";
    let mut prev_day = String::new();
    let mut prev_bucket = String::new();

    for row in &rows {
        let op = operation(&row.operation);
        let kind = nature(&row.nature);
        if !terms.is_empty() {
            let title = titles.title(kind, &row.item);
            let fields = [
                Some(row.item.as_str()),
                title.as_deref(),
                row.agent.as_deref(),
                row.task.as_deref(),
                row.session.as_deref(),
            ];
            let searchable = fields
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            if !terms.iter().all(|s| searchable.contains(s)) {
                continue;
            }
        }
        bump(&mut facets.operations, Some(op));
        bump(&mut facets.natures, Some(kind));
        bump(&mut facets.agents, row.agent.as_deref());
        bump(&mut facets.tasks, row.task.as_deref());
        if !matches_filter(Some(op), query.operation.as_deref().map(operation))
            || !matches_filter(Some(kind), query.nature.as_deref().map(nature))
            || !matches_filter(row.agent.as_deref(), query.agent.as_deref())
            || !matches_filter(row.task.as_deref(), query.task.as_deref())
        {
            continue;
        }
        if row.at != prev_time {
            let at = time::parse(&row.at)?.with_timezone(&zone);
            prev_time = &row.at;
            prev_day = at.format("%Y-%m-%d").to_string();
            prev_bucket = match granularity {
                "hour" => {
                    // Subtract elapsed minutes to keep both instances of a repeated DST hour.
                    (at - Duration::minutes(i64::from(at.minute()))
                        - Duration::seconds(i64::from(at.second())))
                    .to_rfc3339()
                }
                "month" => at.format("%Y-%m").to_string(),
                "year" => at.format("%Y").to_string(),
                _ => prev_day.clone(),
            };
        }
        let day = &prev_day;
        let key = &prev_bucket;
        let in_bucket = query.bucket.as_ref().is_none_or(|bucket| bucket == key);
        if in_bucket {
            scope_total += 1;
        }
        if !matches_filter(row.task.as_deref(), query.focus.as_deref()) {
            continue;
        }
        let bucket = buckets.entry(key.clone()).or_insert_with(|| Bucket {
            key: key.clone(),
            ..Bucket::default()
        });
        bucket.count += 1;
        bump(&mut bucket.operations, Some(op));
        if !in_bucket {
            continue;
        }
        total += 1;
        bump(&mut days, Some(day));
        bump(&mut operations, Some(op));
        *objects.entry((kind, row.item.as_str())).or_insert(0) += 1;
        bump(&mut agents, row.agent.as_deref());
        if let Some(task) = row.task.as_deref().filter(|s| !s.is_empty()) {
            tasks.insert(task);
        }
        if let Some(batch) = &row.batch {
            *batch_counts.entry((batch, day.clone())).or_insert(0) += 1;
        }
        if page.len() <= PAGE_SIZE
            && cursor
                .as_ref()
                .is_none_or(|c| (row.at.as_str(), row.seq) < (c.before_at.as_str(), c.before_seq))
        {
            page.push((row, day.clone()));
        }
    }

    let has_next = page.len() > PAGE_SIZE;
    page.truncate(PAGE_SIZE);
    let next = page.last().filter(|_| has_next).map(|(row, _)| {
        format!(
            "{}/{latest_seq}/{}/{}",
            time::format(anchor),
            row.at,
            row.seq
        )
    });
    let selected = query
        .event
        .and_then(|id| rows.iter().find(|row| row.seq == id));
    let mut ids: Vec<_> = page.iter().map(|(row, _)| row.seq).collect();
    if let Some(row) = selected.filter(|row| !ids.contains(&row.seq)) {
        ids.push(row.seq);
    }
    let payloads: BTreeMap<_, _> = baak
        .store()
        .journal_payloads(&project, &ids)
        .await
        .map_err(store_error)?
        .into_iter()
        .collect();
    let event = |row: &JournalHeader, day: String| {
        let data = payloads.get(&row.seq)?.clone();
        Some(Event {
            key: row.seq.to_string(),
            title: titles.title(&row.nature, &row.item),
            relation: (nature(&row.nature) == "edge")
                .then(|| titles.relation(&row.item))
                .flatten(),
            available: titles.available(&data),
            batch_size: row
                .batch
                .as_ref()
                .and_then(|batch| batch_counts.get(&(batch, day.clone())).copied())
                .unwrap_or(1),
            data,
            day,
        })
    };
    let selected = selected.and_then(|row| {
        let day = time::parse(&row.at)
            .ok()?
            .with_timezone(&zone)
            .format("%Y-%m-%d")
            .to_string();
        event(row, day)
    });
    let events = page
        .into_iter()
        .filter_map(|(row, day)| event(row, day))
        .collect();
    let mut buckets: Vec<_> = buckets.into_values().collect();
    if granularity == "hour" {
        buckets.sort_by_key(|bucket| time::parse(&bucket.key).ok());
    }

    let distinct_objects = objects.len();
    let distinct_agents = agents.len();
    let mut objects: Vec<_> = objects.into_iter().collect();
    objects.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let mut agents: Vec<_> = agents.into_iter().collect();
    agents.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(TimedJson(Explore {
        events,
        selected,
        next,
        start,
        end,
        granularity,
        total,
        scope_total,
        facets,
        buckets,
        days,
        operations,
        distinct_objects,
        distinct_agents,
        distinct_tasks: tasks.len(),
        objects: objects
            .into_iter()
            .take(5)
            .map(|((nature, id), count)| ObjectCount {
                id: id.into(),
                nature: nature.into(),
                title: titles.title(nature, id),
                count,
            })
            .collect(),
        agents: agents
            .into_iter()
            .take(5)
            .map(|(value, count)| Count { value, count })
            .collect(),
    }))
}

//! MCP resources: stable URIs to attach baak content to the host's conversation, and the
//! subscriptions that tell the host when a subscribed item changes, even when ANOTHER process
//! wrote it (the observer polls the project revision, which every committed write bumps).
//!
//! URIs: `baak://<project>/node/<id>`, `/edge/<id>`, `/canvas/<id>`, `/canvas/<id>/section/<section>`
//! and `/health`. The legacy words (`no`, `aresta`, `secao`, `saude`) are accepted on input.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use baak_core::lifecycle::effective_status;
use baak_core::{Edge, BaakError, Node, time};
use baak_engine::{Baak, response};
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedSender;
use tokio::task::JoinHandle;

/// Resources one `resources/list` page carries.
pub(crate) const PAGE: usize = 200;
/// Subscriptions one server accepts at the same time.
pub(crate) const MAX_SUBSCRIPTIONS: usize = 100;
/// How often the observer looks at the project revisions.
pub(crate) const DEFAULT_POLL: Duration = Duration::from_millis(1000);

const FORMATS: &str = "baak://<project>/node/<id> | baak://<project>/edge/<id> | baak://<project>/canvas/<id> | baak://<project>/canvas/<id>/section/<section> | baak://<project>/health";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Target {
    Node(String),
    Edge(String),
    Canvas { id: String, section: Option<String> },
    Health,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Uri {
    pub project: String,
    pub target: Target,
}

fn bad_uri(uri: &str) -> BaakError {
    BaakError::invalid(format!(
        "invalid resource URI: {uri:?}. Accepted formats: {FORMATS}"
    ))
    .at("uri")
}

/// The project named by a `baak://<project>/...` URI, when it has that shape.
pub(crate) fn project_of(uri: &str) -> Option<&str> {
    let rest = uri.strip_prefix("baak://")?;
    let (project, _) = rest.split_once('/')?;
    (!project.is_empty()).then_some(project)
}

pub(crate) fn parse(uri: &str) -> Result<Uri, BaakError> {
    let rest = uri.strip_prefix("baak://").ok_or_else(|| bad_uri(uri))?;
    let (project, rest) = rest.split_once('/').ok_or_else(|| bad_uri(uri))?;
    if project.is_empty() {
        return Err(bad_uri(uri));
    }
    let (kind, tail) = match rest.split_once('/') {
        Some((k, t)) => (k, Some(t)),
        None => (rest, None),
    };
    let target = match (kind, tail) {
        ("health" | "saude", None) => Target::Health,
        ("node" | "no", Some(id)) if !id.is_empty() && !id.contains('/') => Target::Node(id.into()),
        ("edge" | "aresta", Some(id)) if !id.is_empty() && !id.contains('/') => {
            Target::Edge(id.into())
        }
        ("canvas", Some(tail)) => {
            let parts: Vec<&str> = tail.split('/').collect();
            match parts.as_slice() {
                [id] if !id.is_empty() => Target::Canvas {
                    id: (*id).into(),
                    section: None,
                },
                [id, "section" | "secao", section] if !id.is_empty() && !section.is_empty() => {
                    Target::Canvas {
                        id: (*id).into(),
                        section: Some((*section).into()),
                    }
                }
                _ => return Err(bad_uri(uri)),
            }
        }
        _ => return Err(bad_uri(uri)),
    };
    Ok(Uri {
        project: project.into(),
        target,
    })
}

fn source_line(source: &baak_core::Source) -> String {
    let v = serde_json::to_value(source).unwrap_or(Value::Null);
    let kind = v["kind"].as_str().unwrap_or("source");
    let rest = ["repo", "path", "url", "reference"]
        .iter()
        .filter_map(|k| v[*k].as_str())
        .collect::<Vec<_>>()
        .join(":");
    let lines = match source.lines {
        Some([a, b]) => format!(":{a}-{b}"),
        None => String::new(),
    };
    format!("- {kind}:{rest}{lines}")
}

fn status_of(cycle: &baak_core::Cycle) -> String {
    json!(effective_status(cycle, time::now()))
        .as_str()
        .unwrap_or_default()
        .to_string()
}

fn node_markdown(node: &Node, relations: &[String]) -> String {
    let mut lines = vec![
        format!("# {}", node.title),
        String::new(),
        format!(
            "type: **{}** · effective status: **{}** · level: {}",
            node.kind,
            status_of(&node.cycle),
            node.cycle.level
        ),
        format!("next review: {}", time::format(node.cycle.next_review_at)),
    ];
    if !node.summary.is_empty() {
        lines.extend([String::new(), node.summary.clone()]);
    }
    if let Some(details) = node.details.as_deref().filter(|d| !d.is_empty()) {
        lines.extend([
            String::new(),
            "## Details".into(),
            String::new(),
            details.into(),
        ]);
    }
    if !node.sources.is_empty() {
        lines.extend([String::new(), "## Sources".into()]);
        lines.extend(node.sources.iter().map(source_line));
    }
    if !relations.is_empty() {
        lines.extend([String::new(), "## Relations".into()]);
        lines.extend(relations.iter().map(|r| format!("- {r}")));
    }
    lines.join("\n") + "\n"
}

fn edge_markdown(edge: &Edge, nodes: &HashMap<&str, &Node>) -> String {
    let mut lines = vec![
        format!("# {} → {} → {}", edge.from, edge.kind, edge.to),
        String::new(),
        format!(
            "effective status: **{}** · proximity: {}",
            status_of(&edge.cycle),
            edge.proximity
        ),
        edge.description.clone(),
    ];
    for (role, id) in [("Source", &edge.from), ("Target", &edge.to)] {
        let title = nodes.get(id.as_str()).map_or("?", |n| n.title.as_str());
        lines.extend([
            String::new(),
            format!("## {role}"),
            format!("- {id}: {title}"),
        ]);
    }
    if !edge.sources.is_empty() {
        lines.extend([String::new(), "## Sources".into()]);
        lines.extend(edge.sources.iter().map(source_line));
    }
    lines.join("\n") + "\n"
}

/// `(mimeType, text)` of a resource. Errors are the ones of the read (not found, bad section).
pub(crate) async fn read(baak: &Baak, uri: &Uri) -> Result<(&'static str, String), BaakError> {
    let project = uri.project.as_str();
    match &uri.target {
        Target::Node(id) => {
            let (graph, _) = baak.graph(project).await?;
            let node = graph
                .node(id)
                .ok_or_else(|| BaakError::not_found(format!("node not found: {id}")).at("id"))?;
            let relations: Vec<String> = graph
                .edges
                .iter()
                .filter(|e| e.from == node.id || e.to == node.id)
                .map(|e| {
                    let (arrow, other) = if e.from == node.id {
                        ("→", &e.to)
                    } else {
                        ("←", &e.from)
                    };
                    format!(
                        "{arrow} **{}** {other} ({}): {}",
                        e.kind, e.proximity, e.description
                    )
                })
                .collect();
            Ok(("text/markdown", node_markdown(node, &relations)))
        }
        Target::Edge(id) => {
            let (graph, _) = baak.graph(project).await?;
            let edge = graph
                .edges
                .iter()
                .find(|e| &e.id == id)
                .ok_or_else(|| BaakError::not_found(format!("edge not found: {id}")).at("id"))?;
            let nodes: HashMap<&str, &Node> =
                graph.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
            Ok(("text/markdown", edge_markdown(edge, &nodes)))
        }
        Target::Health => Ok((
            "application/json",
            serde_json::to_string_pretty(&baak.health(project).await?).unwrap_or_default(),
        )),
        Target::Canvas { id, section } => {
            let doc = baak.canvas(project, id).await?;
            let doc = match section {
                Some(s) => response::select_sections(&doc, std::slice::from_ref(s))?,
                None => doc,
            };
            Ok((
                "application/json",
                serde_json::to_string_pretty(&doc).unwrap_or_default(),
            ))
        }
    }
}

/// Canvases and non-obsolete nodes (name and a short description), sorted by URI and paged by
/// `nextCursor` (an offset).
pub(crate) async fn list(baak: &Baak, project: &str, cursor: Option<&str>) -> Result<Value, BaakError> {
    let offset: usize = match cursor {
        None | Some("") => 0,
        Some(c) => c
            .parse()
            .map_err(|_| BaakError::invalid(format!("invalid cursor: {c:?}")).at("cursor"))?,
    };
    let mut items: Vec<(String, Value)> = Vec::new();
    for (canvas, doc) in baak.canvases(project).await? {
        let description: String = doc["descricao"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(120)
            .collect();
        let description = if description.is_empty() {
            format!("canvas r{}", canvas.revision.unwrap_or(0))
        } else {
            description
        };
        let uri = format!("baak://{project}/canvas/{}", canvas.id);
        items.push((
            uri.clone(),
            json!({"uri": uri, "name": canvas.title, "description": description}),
        ));
    }
    let (graph, _) = baak.graph(project).await?;
    for node in graph
        .nodes
        .iter()
        .filter(|n| n.cycle.status != baak_core::Status::Obsolete)
    {
        let uri = format!("baak://{project}/node/{}", node.id);
        items.push((
            uri.clone(),
            json!({"uri": uri, "name": node.title, "description": node.summary.chars().take(120).collect::<String>()}),
        ));
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));
    let total = items.len();
    let page: Vec<Value> = items
        .into_iter()
        .skip(offset)
        .take(PAGE)
        .map(|(_, v)| v)
        .collect();
    let mut out = json!({"resources": page});
    if offset + PAGE < total {
        out["nextCursor"] = json!((offset + PAGE).to_string());
    }
    Ok(out)
}

/// URI templates for the host to complete (`resources/templates/list`).
pub(crate) fn templates(project: &str) -> Value {
    let list = json!([
        {"uriTemplate": format!("baak://{project}/node/{{id}}"), "name": "Graph node", "mimeType": "text/markdown",
         "description": "Atomic fact with source: title, summary, status, sources and relations"},
        {"uriTemplate": format!("baak://{project}/edge/{{id}}"), "name": "Edge", "mimeType": "text/markdown",
         "description": "Described relation between two nodes (id <from>|<type>|<to>)"},
        {"uriTemplate": format!("baak://{project}/canvas/{{id}}"), "name": "Canvas", "mimeType": "application/json",
         "description": "Whole visual document with its current revision"},
        {"uriTemplate": format!("baak://{project}/canvas/{{id}}/section/{{section}}"), "name": "Canvas section",
         "mimeType": "application/json", "description": "Only the requested section, in document order"},
        {"uriTemplate": format!("baak://{project}/health"), "name": "Graph health", "mimeType": "application/json",
         "description": "Health report: authorship, review backlog, gaps"},
    ]);
    // `resourceTemplates` is the key of the protocol; `templates` is what the Python server
    // answered, kept so that clients written against it keep working
    json!({"resourceTemplates": list, "templates": list})
}

/// Ids of the nodes and canvases of a project: a change in this set is `list_changed`.
async fn id_set(baak: &Baak, project: &str) -> Result<BTreeSet<String>, BaakError> {
    let (graph, _) = baak.graph(project).await?;
    let mut ids: BTreeSet<String> = graph.nodes.iter().map(|n| n.id.clone()).collect();
    ids.extend(baak.canvases(project).await?.into_iter().map(|(c, _)| c.id));
    Ok(ids)
}

#[derive(Default)]
struct State {
    /// uri → the text last announced to the host
    subs: BTreeMap<String, String>,
    /// project → (revision seen, ids seen)
    projects: HashMap<String, (i64, BTreeSet<String>)>,
}

/// Subscriptions, the outgoing queue of notifications and the observer task.
pub(crate) struct Hub {
    state: Mutex<State>,
    sink: Mutex<Option<UnboundedSender<Value>>>,
    observer: Mutex<Option<JoinHandle<()>>>,
    poll: Mutex<Duration>,
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Hub {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::default(),
            sink: Mutex::new(None),
            observer: Mutex::new(None),
            poll: Mutex::new(DEFAULT_POLL),
        })
    }

    pub(crate) fn set_poll(&self, every: Duration) {
        *locked(&self.poll) = every;
    }

    /// Where notifications go: the one queue the stdio writer drains.
    pub(crate) fn set_sink(&self, sink: Option<UnboundedSender<Value>>) {
        *locked(&self.sink) = sink;
    }

    pub(crate) fn stop(&self) {
        if let Some(handle) = locked(&self.observer).take() {
            handle.abort();
        }
    }

    fn notify(&self, method: &str, params: Value) {
        if let Some(sink) = locked(&self.sink).as_ref() {
            let _ = sink.send(json!({"jsonrpc": "2.0", "method": method, "params": params}));
        }
    }

    pub(crate) fn unsubscribe(&self, uri: &str) {
        locked(&self.state).subs.remove(uri);
    }

    /// Accepts a subscription (at most [`MAX_SUBSCRIPTIONS`]; subscribing again refreshes) and
    /// starts the observer on demand. The URI must be readable now: an error beats silence.
    pub(crate) async fn subscribe(self: &Arc<Self>, baak: &Baak, uri: &str) -> Result<(), BaakError> {
        let parsed = parse(uri)?;
        {
            let state = locked(&self.state);
            if !state.subs.contains_key(uri) && state.subs.len() >= MAX_SUBSCRIPTIONS {
                return Err(BaakError::invalid(format!(
                    "limit of {MAX_SUBSCRIPTIONS} subscriptions; cancel one with resources/unsubscribe"
                ))
                .at("uri"));
            }
        }
        // the baseline is taken BEFORE reading: a write in between shows up at the next poll
        let revision = baak.project(&parsed.project).await?.revision;
        let ids = id_set(baak, &parsed.project).await?;
        let (_, text) = read(baak, &parsed).await?;
        {
            let mut state = locked(&self.state);
            state.subs.insert(uri.to_string(), text);
            state
                .projects
                .entry(parsed.project)
                .or_insert((revision, ids));
        }
        let mut observer = locked(&self.observer);
        if observer.as_ref().is_none_or(JoinHandle::is_finished) {
            let (hub, baak) = (Arc::clone(self), baak.clone());
            *observer = Some(tokio::spawn(async move { hub.observe(baak).await }));
        }
        Ok(())
    }

    async fn observe(self: Arc<Self>, baak: Baak) {
        loop {
            let every = *locked(&self.poll);
            tokio::time::sleep(every).await;
            let mut by_project: BTreeMap<String, Vec<String>> = BTreeMap::new();
            {
                let mut state = locked(&self.state);
                if state.subs.is_empty() {
                    state.projects.clear();
                    return;
                }
                for uri in state.subs.keys() {
                    if let Some(p) = project_of(uri) {
                        by_project
                            .entry(p.to_string())
                            .or_default()
                            .push(uri.clone());
                    }
                }
                state.projects.retain(|p, _| by_project.contains_key(p));
            }
            for (project, uris) in by_project {
                self.check(&baak, &project, uris).await;
            }
        }
    }

    /// One project: nothing to do unless its revision moved.
    async fn check(&self, baak: &Baak, project: &str, uris: Vec<String>) {
        let Ok(current) = baak.project(project).await else {
            return;
        };
        let known = locked(&self.state).projects.get(project).map(|(r, _)| *r);
        if known == Some(current.revision) {
            return;
        }
        let Ok(ids) = id_set(baak, project).await else {
            return;
        };
        let previous = locked(&self.state)
            .projects
            .insert(project.to_string(), (current.revision, ids.clone()))
            .map(|(_, ids)| ids);
        if previous.is_some_and(|p| p != ids) {
            self.notify("notifications/resources/list_changed", json!({}));
        }
        for uri in uris {
            let Ok(parsed) = parse(&uri) else { continue };
            // deleted or unreadable: nothing new to announce
            let Ok((_, text)) = read(baak, &parsed).await else {
                continue;
            };
            let changed = {
                let mut state = locked(&self.state);
                match state.subs.get_mut(&uri) {
                    Some(old) if *old != text => {
                        *old = text;
                        true
                    }
                    _ => false,
                }
            };
            if changed {
                self.notify("notifications/resources/updated", json!({"uri": uri}));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uris_parse_with_current_and_legacy_words() {
        let u = parse("baak://demo/node/concept:x").unwrap();
        assert_eq!(
            (u.project.as_str(), u.target),
            ("demo", Target::Node("concept:x".into()))
        );
        assert_eq!(
            parse("baak://demo/no/servico:x").unwrap().target,
            Target::Node("servico:x".into())
        );
        assert_eq!(
            parse("baak://demo/aresta/a|b|c").unwrap().target,
            Target::Edge("a|b|c".into())
        );
        assert_eq!(parse("baak://demo/saude").unwrap().target, Target::Health);
        assert_eq!(
            parse("baak://demo/canvas/c/secao/riscos").unwrap().target,
            Target::Canvas {
                id: "c".into(),
                section: Some("riscos".into())
            }
        );
        for bad in [
            "baak://demo/coisa/x",
            "baak://demo/health/x",
            "baak://demo/node",
            "baak://demo/node/a/b",
            "baak://demo/canvas/c/x/y",
            "http://x",
            "baak://",
            "baak:///node/x",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(project_of("baak://demo/health"), Some("demo"));
        assert_eq!(project_of("nope"), None);
    }
}

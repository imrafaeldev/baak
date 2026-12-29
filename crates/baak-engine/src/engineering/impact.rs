use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use baak_core::{Source, Status, lifecycle::effective_status, sources, time};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::changes::Tx;

use super::snapshot::{File, Snapshot, sanitize};
use super::{Result, digest, invalid};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Context {
    pub graph_revision: i64,
    pub normative_hash: String,
    pub change_id: Option<String>,
    pub change_baseline: Option<Value>,
    pub spec_baselines: BTreeMap<String, Value>,
    pub files: Vec<Value>,
}

impl Context {
    pub fn summary(&self) -> Value {
        let references = |kind: &str| {
            self.files
                .iter()
                .flat_map(|impact| array(&impact[kind]))
                .filter_map(|entry| entry["id"].as_str())
                .collect::<BTreeSet<_>>()
        };
        let mut changes = references("changes");
        changes.extend(self.change_id.as_deref());
        json!({
            "graphRevision": self.graph_revision,
            "normativeHash": self.normative_hash,
            "changeId": self.change_id,
            "nodes": references("nodes"),
            "specs": references("specs"),
            "changes": changes,
        })
    }

    pub fn check_references(&self, inputs: &[super::findings::FindingInput]) -> Result<()> {
        let mut specs = BTreeSet::new();
        let mut nodes = BTreeSet::new();
        for impact in &self.files {
            for node in array(&impact["nodes"]) {
                nodes.extend(node["id"].as_str());
            }
            for spec in array(&impact["specs"]) {
                if let Some(reference) = spec["id"].as_str() {
                    specs.insert(reference.to_owned());
                    for scenario in array(&spec["scenarios"]) {
                        if let Some(id) = scenario["id"].as_str() {
                            specs.insert(format!("{reference}#{id}"));
                        }
                    }
                }
            }
        }
        for input in inputs {
            if input
                .nodes
                .iter()
                .any(|node| !nodes.contains(node.as_str()))
            {
                return Err(invalid(
                    "nodes",
                    "one cited graph node is absent from the captured context",
                ));
            }
            if input.specs.iter().any(|spec| !specs.contains(spec)) {
                return Err(invalid(
                    "specs",
                    "one cited requirement or scenario is absent from the captured context",
                ));
            }
        }
        Ok(())
    }
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn source_matches(file: &File, source: &Source) -> bool {
    let Some(path) = source.path.as_deref() else {
        return false;
    };
    let path = path.strip_prefix("./").unwrap_or(path);
    if source.repo.as_deref().unwrap_or("workspace") == file.repo
        && (path == file.path || file.old_path.as_deref() == Some(path))
    {
        return true;
    }
    source.repo.is_none()
        && (path == format!("{}/{}", file.repo, file.path)
            || file
                .old_path
                .as_ref()
                .is_some_and(|old| path == format!("{}/{old}", file.repo)))
}

fn source_report(root: &Path, source: &Source) -> Value {
    let path = sources::resolve(root, source);
    let canonical = path.canonicalize().ok().filter(|file| {
        root.canonicalize().is_ok_and(|root| file.starts_with(root))
            && !super::snapshot::sensitive_path(&file.to_string_lossy())
            && file
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 2 * 1024 * 1024)
    });
    let observed_hash = canonical
        .as_ref()
        .and_then(|path| sources::file_hash(path, source.lines).ok().flatten());
    let (state, current_lines) = match if !source.is_local() {
        sources::SourceState::NotLocal
    } else if let Some(canonical) = canonical {
        let checked = Source {
            kind: baak_core::SourceKind::Doc,
            repo: None,
            path: Some(canonical.to_string_lossy().into_owned()),
            ..source.clone()
        };
        sources::verify(root, &checked)
    } else if !path.exists() {
        sources::SourceState::Removed
    } else {
        sources::SourceState::Unavailable
    } {
        sources::SourceState::Ok => ("ok", None),
        sources::SourceState::Moved(lines) => ("moved", Some(lines)),
        sources::SourceState::Changed => ("changed", None),
        sources::SourceState::Removed => ("removed", None),
        sources::SourceState::NotLocal => ("not_local", None),
        _ => ("unavailable", None),
    };
    json!({
        "kind": source.kind, "repo": source.repo, "path": source.path,
        "lines": source.lines, "currentLines": current_lines,
        "hash": source.hash, "observedHash": observed_hash, "commit": source.commit, "state": state,
    })
}

fn cached_sources(
    root: &Path,
    sources: &[Source],
    cached: &mut BTreeMap<String, Value>,
) -> Vec<Value> {
    sources
        .iter()
        .take(8)
        .map(|source| {
            let key = serde_json::to_string(source).unwrap_or_default();
            cached
                .entry(key)
                .or_insert_with(|| source_report(root, source))
                .clone()
        })
        .collect()
}

fn spec_source_matches(file: &File, source: &Value) -> bool {
    serde_json::from_value::<Source>(source.clone())
        .or_else(|_| {
            sources::from_legacy(source)
                .map_err(|e| <serde_json::Error as serde::de::Error>::custom(e.to_string()))
        })
        .is_ok_and(|source| source_matches(file, &source))
}

fn scope_matches(file: &File, entry: &str) -> bool {
    let scope = entry
        .strip_prefix("./")
        .unwrap_or(entry)
        .trim_end_matches('/');
    if scope.is_empty() || scope == "." {
        return false;
    }
    let qualified = format!("{}/{}", file.repo, file.path);
    Path::new(&qualified).starts_with(scope)
        || Path::new(&file.path).starts_with(scope)
        || file.old_path.as_ref().is_some_and(|path| {
            Path::new(&format!("{}/{path}", file.repo)).starts_with(scope)
                || Path::new(path).starts_with(scope)
        })
}

fn bounded(text: &str, max: usize) -> String {
    let mut output = text.chars().take(max).collect::<String>();
    if output.len() < text.len() {
        output.push('…');
    }
    output
}

fn literal(value: &Value, max: usize) -> Value {
    value
        .as_str()
        .map(|value| json!(bounded(value, max)))
        .unwrap_or(Value::Null)
}

fn current(tx: &Tx, linked: Option<&str>) -> Result<(baak_core::norms::model::Specs, Vec<Value>)> {
    let specs = tx.read_specs()?;
    let changes = tx.all_changes()?;
    if linked.is_some_and(|id| !changes.iter().any(|c| c["contrato"]["id"] == id)) {
        return Err(invalid("changeId", "the linked Change does not exist"));
    }
    Ok((specs, changes))
}

pub(super) fn version(
    tx: &Tx,
    snapshot: &Snapshot,
    profile: &str,
    linked: Option<&str>,
) -> Result<String> {
    build(tx, snapshot, profile, linked).map(|context| context.normative_hash)
}

pub(super) fn build(
    tx: &Tx,
    snapshot: &Snapshot,
    profile: &str,
    linked: Option<&str>,
) -> Result<Context> {
    let (specs, changes) = current(tx, linked)?;
    let mut normative = BTreeMap::new();
    let mut spec_baselines = BTreeMap::new();
    let change_baseline = if let Some(linked) = linked {
        let change = tx.read_change(linked)?;
        normative.insert(
            format!("change:{linked}"),
            digest(
                &serde_json::to_vec(&(
                    &change["contrato"],
                    &change["estado"]["estado"],
                    &change["estado"]["revisao"],
                ))
                .unwrap_or_default(),
            ),
        );
        Some(
            json!({"id": linked, "hash": change["estado"]["hash"], "revision": change["estado"]["revisao"]}),
        )
    } else {
        None
    };
    let (depth, cap) = match profile {
        "quick" => (1, 12),
        "deep" => (3, 40),
        _ => (2, 24),
    };
    let now = time::now();
    let active_nodes = tx
        .graph
        .nodes
        .iter()
        .filter(|node| effective_status(&node.cycle, now) != Status::Obsolete)
        .map(|node| (node.id.as_str(), node))
        .collect::<BTreeMap<_, _>>();
    let mut citations = BTreeMap::<&str, Vec<(&str, &Source)>>::new();
    for (id, node) in &active_nodes {
        for source in &node.sources {
            if let Some(path) = source.path.as_deref() {
                citations
                    .entry(path.trim_start_matches("./"))
                    .or_default()
                    .push((id, source));
            }
        }
    }
    let mut adjacency = BTreeMap::<&str, Vec<_>>::new();
    let mut edge_citations = BTreeMap::<&str, Vec<_>>::new();
    let mut source_cache = BTreeMap::new();
    let edges = tx
        .graph
        .edges
        .iter()
        .filter(|edge| {
            effective_status(&edge.cycle, now) != Status::Obsolete
                && active_nodes.contains_key(edge.from.as_str())
                && active_nodes.contains_key(edge.to.as_str())
        })
        .collect::<Vec<_>>();
    for edge in &edges {
        for source in &edge.sources {
            if let Some(path) = source.path.as_deref() {
                edge_citations
                    .entry(path.trim_start_matches("./"))
                    .or_default()
                    .push((*edge, source));
            }
        }
        adjacency
            .entry(&edge.from)
            .or_default()
            .push((*edge, edge.to.as_str()));
        adjacency
            .entry(&edge.to)
            .or_default()
            .push((*edge, edge.from.as_str()));
    }
    let mut files = Vec::with_capacity(snapshot.files.len());
    for file in &snapshot.files {
        let current_path = format!("{}/{}", file.repo, file.path);
        let old_path = file
            .old_path
            .as_ref()
            .map(|path| format!("{}/{path}", file.repo));
        let file_paths = [
            Some(file.path.as_str()),
            file.old_path.as_deref(),
            Some(current_path.as_str()),
            old_path.as_deref(),
        ]
        .into_iter()
        .flatten()
        .collect::<BTreeSet<_>>();
        let mut direct = BTreeMap::<&str, Vec<Value>>::new();
        for path in file_paths {
            for (id, source) in citations.get(path).into_iter().flatten() {
                if source_matches(file, source) {
                    let matches = direct.entry(id).or_default();
                    if matches.len() < 4 {
                        matches.extend(cached_sources(
                            &tx.root,
                            std::slice::from_ref(*source),
                            &mut source_cache,
                        ));
                    }
                }
            }
            for (edge, source) in edge_citations.get(path).into_iter().flatten() {
                if source_matches(file, source) {
                    direct.entry(&edge.from).or_default();
                    direct.entry(&edge.to).or_default();
                }
            }
        }
        let mut found = BTreeMap::<&str, (usize, Vec<&str>, Vec<&str>)>::new();
        let mut frontier = Vec::new();
        let mut truncated = direct.len() > cap;
        for id in direct.keys().take(cap) {
            found.insert(id, (0, vec![id], vec![]));
            frontier.push(*id);
        }
        let mut relationships = BTreeMap::new();
        for distance in 1..=depth {
            let mut next = Vec::new();
            for node in &frontier {
                for (edge, neighbor) in adjacency.get(node).into_iter().flatten() {
                    if !found.contains_key(neighbor) {
                        if found.len() >= cap {
                            truncated = true;
                            continue;
                        }
                        let (_, mut path, mut via) = found[node].clone();
                        path.push(neighbor);
                        via.push(&edge.id);
                        found.insert(neighbor, (distance, path, via));
                        next.push(*neighbor);
                    }
                    if relationships.contains_key(&edge.id) {
                        continue;
                    }
                    if relationships.len() < cap * 3 {
                        let evidence = cached_sources(&tx.root, &edge.sources, &mut source_cache);
                        let status = effective_status(&edge.cycle, now);
                        normative.insert(
                            format!("edge:{}", edge.id),
                            digest(
                                &serde_json::to_vec(&(
                                    &edge.description,
                                    edge.proximity,
                                    status,
                                    &evidence,
                                ))
                                .unwrap_or_default(),
                            ),
                        );
                        relationships.insert(
                            &edge.id,
                            json!({
                                "id": edge.id, "from": edge.from, "to": edge.to, "type": edge.kind,
                                "description": bounded(&edge.description, 500),
                                "status": status, "sources": evidence,
                            }),
                        );
                    } else {
                        truncated = true;
                    }
                }
            }
            frontier = next;
        }
        let nodes = found
            .iter()
            .map(|(id, (distance, path, via))| {
                let node = active_nodes[id];
                let sources = cached_sources(&tx.root, &node.sources, &mut source_cache);
                let status = effective_status(&node.cycle, now);
                let uncertain = status != Status::Active
                    || sources.iter().any(|source| {
                        !matches!(source["state"].as_str(), Some("ok" | "moved" | "not_local"))
                    });
                normative.insert(
                    format!("node:{id}"),
                    digest(
                        &serde_json::to_vec(&(
                            &node.kind,
                            &node.title,
                            &node.summary,
                            &node.details,
                            status,
                            &sources,
                        ))
                        .unwrap_or_default(),
                    ),
                );
                json!({
                    "id": id, "type": node.kind, "title": bounded(&node.title, 200),
                    "summary": bounded(&node.summary, 800), "status": status,
                    "details": node.details.as_ref().map(|details| bounded(details, 1400)),
                    "sources": sources, "distance": distance, "path": path, "relations": via,
                    "uncertain": uncertain,
                })
            })
            .collect::<Vec<_>>();
        let mut requirements = Vec::new();
        for (capability, spec) in &specs {
            for requirement in array(&spec["requisitos"]) {
                let related = array(&requirement["nos"])
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|id| {
                        found.contains_key(id)
                            || tx
                                .id_map
                                .get(id)
                                .is_some_and(|id| found.contains_key(id.as_str()))
                    });
                let cited = array(&requirement["fontes"])
                    .iter()
                    .any(|source| spec_source_matches(file, source));
                if related || cited {
                    if requirements.len() >= cap {
                        truncated = true;
                        continue;
                    }
                    let id = requirement["id"].as_str().unwrap_or_default();
                    let hash = digest(&serde_json::to_vec(requirement).unwrap_or_default());
                    normative.insert(format!("spec:{capability}#{id}"), hash.clone());
                    let spec_reference = format!("{capability}#{id}");
                    let normative_requirement = baak_core::norms::model::requirement_hash(
                        requirement["nome"].as_str().unwrap_or_default(),
                        requirement,
                    );
                    spec_baselines.insert(
                        spec_reference,
                        json!({
                            "hash": normative_requirement, "specRevision": spec["revisao"],
                        }),
                    );
                    requirements.push(json!({
                        "id": format!("{capability}#{id}"), "capability": capability, "requirement": id,
                        "title": literal(&requirement["nome"], 200),
                        "statement": literal(&requirement["enunciado"], 1200),
                        "revision": requirement["revisao"], "specRevision": spec["revisao"],
                        "nodes": array(&requirement["nos"]).iter().take(cap).collect::<Vec<_>>(),
                        "scenarios": array(&requirement["cenarios"]).iter().take(8).map(|scenario| json!({
                            "id": scenario["id"], "title": literal(&scenario["nome"], 200),
                            "steps": array(&scenario["passos"]).iter().take(8).map(|step| literal(step, 400)).collect::<Vec<_>>(),
                        })).collect::<Vec<_>>(),
                        "hash": hash,
                    }));
                }
            }
        }
        let mut affected = Vec::new();
        for change in &changes {
            let contract = &change["contrato"];
            let is_linked = contract["id"].as_str().is_some_and(|id| Some(id) == linked);
            if !is_linked && !contract["correcao"].is_null() {
                continue;
            }
            let tasks = array(&contract["tarefas"])
                .iter()
                .filter(|task| {
                    array(&task["escopo"])
                        .iter()
                        .filter_map(Value::as_str)
                        .any(|scope| scope_matches(file, scope))
                })
                .take(cap)
                .map(|task| json!({"id": task["id"], "title": literal(&task["titulo"], 200)}))
                .collect::<Vec<_>>();
            let linked = is_linked;
            let matched_scope = array(&contract["escopo"])
                .iter()
                .filter_map(Value::as_str)
                .any(|scope| scope_matches(file, scope));
            let spec_link = array(&contract["deltas"]).iter().any(|delta| {
                requirements.iter().any(|spec| {
                    spec["capability"] == delta["capacidade"]
                        && spec["requirement"] == delta["requisito"]
                })
            });
            if linked || !tasks.is_empty() || matched_scope || spec_link {
                if affected.len() >= cap && !linked {
                    truncated = true;
                    continue;
                }
                let hash = digest(&serde_json::to_vec(contract).unwrap_or_default());
                if !linked {
                    let id = contract["id"].as_str().unwrap_or_default();
                    normative.insert(
                        format!("change:{id}"),
                        digest(
                            &serde_json::to_vec(&(
                                &hash,
                                &change["estado"]["estado"],
                                &change["estado"]["revisao"],
                            ))
                            .unwrap_or_default(),
                        ),
                    );
                }
                affected.push(json!({
                    "id": contract["id"], "title": literal(&contract["titulo"], 200),
                    "status": change["estado"]["estado"], "revision": change["estado"]["revisao"],
                    "hash": hash,
                    "tasks": tasks, "linked": linked,
                }));
            }
        }
        let mut output = json!({
            "nodes": nodes, "relations": relationships.into_values().collect::<Vec<_>>(),
            "specs": requirements, "changes": affected, "truncated": truncated,
        });
        sanitize(&mut output);
        files.push(output);
    }
    Ok(Context {
        graph_revision: tx.graph_revision(),
        normative_hash: digest(&serde_json::to_vec(&normative).unwrap_or_default()),
        change_id: linked.map(str::to_owned),
        change_baseline,
        spec_baselines,
        files,
    })
}

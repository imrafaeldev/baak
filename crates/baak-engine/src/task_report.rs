//! Read-only reports that combine the same task across independent projects.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use baak_core::{Graph, BaakError, Status, lifecycle, tasks, time};
use serde_json::{Value, json};
use tokio::sync::OnceCell;

use crate::{Baak, Result, home::encode};

const GROUPS: &[&str] = &[
    "decisions",
    "rulesAndFlows",
    "knowledge",
    "canvases",
    "specs",
    "pending",
    "obsolete",
];

struct TaskProject<'a> {
    name: &'a str,
    graph: Graph,
    canvases: Vec<(tasks::CanvasRef, Value)>,
    specs: OnceCell<TaskSpecs>,
}

struct TaskSpecs {
    id_map: HashMap<String, String>,
    documents: Vec<(String, Value)>,
}

impl<'a> TaskProject<'a> {
    async fn load(baak: &Baak, name: &'a str) -> Result<Self> {
        let ((graph, _), canvases) = tokio::try_join!(baak.graph(name), baak.canvases(name))?;
        Ok(Self {
            name,
            graph,
            canvases,
            specs: OnceCell::new(),
        })
    }

    async fn specs(&self, baak: &Baak) -> Result<&TaskSpecs> {
        self.specs
            .get_or_try_init(|| async {
                let (id_map, summaries) =
                    tokio::try_join!(baak.id_map(self.name), baak.specs(self.name))?;
                let mut documents = Vec::with_capacity(summaries.len());
                for summary in summaries {
                    let capability = summary["capability"].as_str().unwrap_or("");
                    documents.push((capability.to_owned(), baak.spec(self.name, capability).await?));
                }
                Ok(TaskSpecs { id_map, documents })
            })
            .await
    }
}

impl Baak {
    async fn task_projects<'a>(&self, projects: &'a [String]) -> Result<Vec<TaskProject<'a>>> {
        let mut seen = BTreeSet::new();
        let mut inputs = Vec::new();
        for name in projects {
            if seen.insert(name) {
                inputs.push(TaskProject::load(self, name).await?);
            }
        }
        Ok(inputs)
    }

    /// A task's data and Markdown report, aggregating all requested projects.
    pub async fn task_report_multi(
        &self,
        projects: &[String],
        task: &str,
        base_url: Option<&str>,
    ) -> Result<Value> {
        let (id, tag) = tasks::task_id(task)?;
        let projects = self.task_projects(projects).await?;
        let data = self.task_data(&projects, id, tag, time::now()).await?;
        let markdown = markdown(&data, base_url);
        Ok(json!({"data": data, "markdown": markdown}))
    }

    async fn task_data(
        &self,
        projects: &[TaskProject<'_>],
        id: String,
        tag: String,
        now: time::Timestamp,
    ) -> Result<Value> {
        let mut groups: BTreeMap<&str, Vec<Value>> =
            GROUPS.iter().map(|g| (*g, Vec::new())).collect();
        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        let mut authors = BTreeSet::new();
        let mut dates = Vec::new();
        let mut registered = Vec::new();
        let mut present = BTreeSet::new();
        let mut types: BTreeMap<String, usize> = BTreeMap::new();
        for input in projects {
            let project = input.name;
            let graph = &input.graph;
            let members: Vec<_> = graph
                .nodes
                .iter()
                .filter(|n| tasks::has_task_tag(&n.tags, &id) && !tasks::is_extracted(n))
                .collect();
            let docs: Vec<_> = input
                .canvases
                .iter()
                .filter(|(c, _)| tasks::has_task_tag(&c.tags, &id))
                .collect();
            let record = graph.tasks.get(&id);
            if members.is_empty() && docs.is_empty() && record.is_none() {
                continue;
            }
            present.insert(project);
            if let Some(record) = record {
                registered.push(
                    serde_json::to_value(record).map_err(|e| BaakError::invalid(e.to_string()))?,
                );
            }
            let mut active_ids = BTreeSet::new();
            for node in members {
                let status = lifecycle::effective_status(&node.cycle, now);
                dates.extend([
                    time::format(node.cycle.created_at),
                    time::format(node.cycle.validated_at),
                ]);
                dates.extend(node.cycle.history.iter().map(|h| time::format(h.at)));
                dates.extend(node.provenance.updated_at.map(time::format));
                authors.insert(node.provenance.created_by.clone());
                authors.extend(node.provenance.updated_by.clone());
                authors.extend(node.cycle.history.iter().filter_map(|h| h.by.clone()));
                let item = json!({"id": node.id, "nature": "node", "title": node.title, "status": status,
                    "sources": node.sources, "type": node.kind, "summary": node.summary, "project": project});
                if status == Status::Obsolete {
                    groups.get_mut("obsolete").unwrap().push(item);
                    continue;
                }
                active_ids.insert(node.id.clone());
                *types.entry(node.kind.clone()).or_default() += 1;
                let group = match node.kind.as_str() {
                    "decision" | "decisao" => "decisions",
                    "business-rule" | "regra-negocio" | "flow" | "fluxo" | "runbook" => {
                        "rulesAndFlows"
                    }
                    _ => "knowledge",
                };
                groups.get_mut(group).unwrap().push(item.clone());
                if matches!(status, Status::Expired | Status::Suspect) {
                    groups.get_mut("pending").unwrap().push(item.clone());
                }
                nodes.push(item);
            }
            for edge in graph
                .edges
                .iter()
                .filter(|e| active_ids.contains(&e.from) && active_ids.contains(&e.to))
            {
                edges.push(json!({"id": edge.id, "nature": "edge", "title": "", "status": lifecycle::effective_status(&edge.cycle, now),
                    "sources": edge.sources, "type": edge.kind, "from": edge.from, "to": edge.to,
                    "description": edge.description, "proximity": edge.proximity, "project": project}));
            }
            for (canvas, raw) in docs {
                for key in ["criadoEm", "atualizadoEm"] {
                    if let Some(date) = raw
                        .get(key)
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        dates.push(date.to_string());
                    }
                }
                for key in ["criadoPor", "atualizadoPor"] {
                    if let Some(author) = raw
                        .get(key)
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        authors.insert(author.to_string());
                    }
                }
                for history in raw["historico"].as_array().into_iter().flatten() {
                    if let Some(author) = history["por"].as_str().filter(|s| !s.is_empty()) {
                        authors.insert(author.to_string());
                    }
                }
                groups.get_mut("canvases").unwrap().push(json!({"id": canvas.id, "nature": "canvas", "title": canvas.title,
                    "status": canvas.state.as_deref().unwrap_or("atual"), "sources": raw.get("fontes").cloned().unwrap_or(json!([])),
                    "revision": canvas.revision, "state": canvas.state.as_deref().unwrap_or("atual"), "project": project}));
            }
            let linked: BTreeSet<String> = record
                .and_then(|r| r.extra.get("specs"))
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect();
            let TaskSpecs { id_map, documents } = input.specs(self).await?;
            let mut spec_items = BTreeMap::new();
            for capability in &linked {
                spec_items.insert(capability.clone(), json!({"capability": capability, "linked": true, "exists": false,
                    "purpose": "", "revision": null, "requirements": 0, "cites": [], "project": project}));
            }
            for (capability, spec) in documents {
                let requirements = spec["requisitos"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                let cites: Vec<Value> = requirements.iter().filter_map(|r| {
                    let ids: Vec<String> = r["nos"].as_array().into_iter().flatten().filter_map(Value::as_str)
                        .map(|n| id_map.get(n).cloned().unwrap_or_else(|| n.to_string()))
                        .filter(|n| active_ids.contains(n)).collect::<BTreeSet<_>>().into_iter().collect();
                    (!ids.is_empty()).then(|| json!({"requirement": r["id"], "name": r.get("nome").unwrap_or(&r["id"]), "nodes": ids}))
                }).collect();
                if !cites.is_empty() || linked.contains(capability) {
                    spec_items.insert(capability.to_string(), json!({"capability": capability, "linked": linked.contains(capability),
                        "exists": true, "purpose": spec.get("proposito").and_then(Value::as_str).unwrap_or(""),
                        "revision": spec.get("revisao"), "requirements": requirements.len(), "cites": cites, "project": project}));
                }
            }
            groups
                .get_mut("specs")
                .unwrap()
                .extend(spec_items.into_values());
        }
        if present.is_empty() {
            return Err(BaakError::new(
                "TASK_UNKNOWN",
                format!("nenhum nó, canvas ou registro da tarefa {id}"),
            )
            .at("task"));
        }
        for group in ["decisions", "rulesAndFlows", "knowledge"] {
            groups.get_mut(group).unwrap().sort_by_key(|i| {
                (
                    i["type"].as_str().unwrap_or("").to_string(),
                    i["title"].as_str().unwrap_or("").to_lowercase(),
                    i["id"].as_str().unwrap_or("").to_string(),
                    i["project"].as_str().unwrap_or("").to_string(),
                )
            });
        }
        groups.get_mut("canvases").unwrap().sort_by_key(|i| {
            (
                i["id"].as_str().unwrap_or("").to_string(),
                i["project"].as_str().unwrap_or("").to_string(),
            )
        });
        groups.get_mut("specs").unwrap().sort_by_key(|i| {
            (
                !i["linked"].as_bool().unwrap_or(false),
                i["capability"].as_str().unwrap_or("").to_string(),
                i["project"].as_str().unwrap_or("").to_string(),
            )
        });
        let record = if registered.len() == 1 {
            registered.pop().unwrap()
        } else if registered.is_empty() {
            Value::Null
        } else {
            let all_closed = registered.iter().all(|r| r["state"] == "closed");
            let merged = |key: &str| -> Vec<String> {
                registered
                    .iter()
                    .flat_map(|r| r[key].as_array().into_iter().flatten())
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect()
            };
            json!({"state": if all_closed {"closed"} else {"open"}, "syntheses": merged("syntheses"), "specs": merged("specs")})
        };
        let mut data = json!({"task": id, "tag": tag, "period": {"from": dates.iter().min(), "to": dates.iter().max()},
            "authors": authors, "counts": {"nodes": nodes.len(), "obsolete": groups["obsolete"].len(),
            "edges": edges.len(), "canvases": groups["canvases"].len(), "specs": groups["specs"].len(),
            "pending": groups["pending"].len(), "byType": types}, "excerpt": {"nodes": nodes, "edges": edges},
            "record": record, "project": if present.len() == 1 {present.iter().next()} else {None}, "projects": present});
        for (name, items) in groups {
            data[name] = json!(items);
        }
        Ok(data)
    }

    /// Unified index of task IDs from the requested projects.
    pub async fn tasks_multi(&self, projects: &[String]) -> Result<Vec<Value>> {
        let projects = self.task_projects(projects).await?;
        let mut ids = BTreeSet::new();
        for project in &projects {
            ids.extend(project.graph.tasks.keys().cloned());
            for node in &project.graph.nodes {
                ids.extend(tasks::tasks_of(&node.tags));
            }
            for (canvas, _) in &project.canvases {
                ids.extend(tasks::tasks_of(&canvas.tags));
            }
        }
        let now = time::now();
        let mut result = Vec::new();
        for id in ids {
            let (report_id, tag) = tasks::task_id(&id)?;
            let data = match self.task_data(&projects, report_id, tag, now).await {
                Ok(data) => data,
                Err(error) if error.code == "TASK_UNKNOWN" => continue,
                Err(error) => return Err(error),
            };
            let summaries: BTreeSet<&str> = data["record"]["syntheses"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let knowledge = ["decisions", "rulesAndFlows", "knowledge"];
            let highlight = knowledge
                .iter()
                .flat_map(|g| data[g].as_array().into_iter().flatten())
                .find(|item| item["id"].as_str().is_some_and(|id| summaries.contains(id)))
                .and_then(|item| item["title"].as_str())
                .or_else(|| {
                    knowledge.iter().chain(["canvases"].iter()).find_map(|g| {
                        data[g]
                            .as_array()
                            .and_then(|a| a.first())
                            .and_then(|v| v["title"].as_str())
                    })
                })
                .unwrap_or("");
            result.push(json!({"task": id, "period": data["period"], "authors": data["authors"], "counts": data["counts"],
                "state": data["record"]["state"], "highlight": highlight, "projects": data["projects"]}));
        }
        result.sort_by(|a, b| {
            b["period"]["to"]
                .as_str()
                .cmp(&a["period"]["to"].as_str())
                .then_with(|| b["task"].as_str().cmp(&a["task"].as_str()))
        });
        Ok(result)
    }
}

pub fn markdown(data: &Value, base_url: Option<&str>) -> String {
    let base_url = base_url
        .filter(|s| !s.is_empty())
        .unwrap_or("http://127.0.0.1:8765")
        .trim_end_matches('/');
    let base = |project: Option<&str>| match project {
        Some(p) => format!("{base_url}/{}/", encode(p)),
        None => format!("{base_url}/"),
    };
    let fallback = data["project"].as_str();
    let array = |key: &str| data[key].as_array().expect("report group");
    let mut lines = vec![
        format!("# Tarefa {}", data["task"].as_str().unwrap_or("")),
        String::new(),
    ];
    lines.push(format!(
        "**Período:** {} — {}",
        data["period"]["from"].as_str().unwrap_or("desconhecido"),
        data["period"]["to"].as_str().unwrap_or("desconhecido")
    ));
    let authors: Vec<&str> = array("authors").iter().filter_map(Value::as_str).collect();
    lines.push(format!(
        "**Autores:** {}",
        if authors.is_empty() {
            "não registrados".into()
        } else {
            authors.join(", ")
        }
    ));
    if let Some(state) = data["record"]["state"].as_str() {
        lines.push(format!(
            "**Estado:** {}",
            match state {
                "open" => "aberta",
                "closed" => "encerrada",
                other => other,
            }
        ));
    }
    let c = &data["counts"];
    lines.push(format!(
        "**Contagens:** {} nós, {} obsoletos, {} arestas, {} canvases, {} specs",
        c["nodes"], c["obsolete"], c["edges"], c["canvases"], c["specs"]
    ));
    lines.extend([
        String::new(),
        format!(
            "[Abrir página da tarefa]({}tarefa.html?t={})",
            base(fallback),
            encode(data["task"].as_str().unwrap_or(""))
        ),
    ]);
    for (group, title) in [
        ("decisions", "Decisões"),
        ("rulesAndFlows", "Regras e fluxos"),
        ("knowledge", "Conhecimento"),
    ] {
        let items = array(group);
        lines.extend([String::new(), format!("## {title} ({})", items.len())]);
        for item in items.iter().take(30) {
            let source = item["sources"].as_array().and_then(|s| s.first());
            let source = source
                .and_then(|s| {
                    s["path"]
                        .as_str()
                        .or_else(|| s["url"].as_str())
                        .or_else(|| s["reference"].as_str())
                })
                .unwrap_or("não registrada");
            lines.extend([
                String::new(),
                format!("### {}", item["title"].as_str().unwrap_or("")),
                format!("- ID: `{}`", item["id"].as_str().unwrap_or("")),
                format!("- Resumo: {}", item["summary"].as_str().unwrap_or("")),
                format!("- Fonte: {source}"),
            ]);
        }
        if items.len() > 30 {
            lines.extend([
                String::new(),
                format!("_Exibidos 30 de {}; veja todos no grafo._", items.len()),
                format!(
                    "[Ver nós da tarefa]({}index.html#tags={})",
                    base(items[0]["project"].as_str().or(fallback)),
                    encode(data["tag"].as_str().unwrap_or(""))
                ),
            ]);
        }
    }
    lines.extend([
        String::new(),
        format!("## Canvases ({})", array("canvases").len()),
    ]);
    for item in array("canvases") {
        lines.push(format!(
            "- [{}]({}index.html#c={})",
            item["title"].as_str().unwrap_or(""),
            base(item["project"].as_str().or(fallback)),
            encode(item["id"].as_str().unwrap_or(""))
        ));
    }
    lines.extend([
        String::new(),
        format!("## Specs ({})", array("specs").len()),
    ]);
    for item in array("specs") {
        let mut origin = if item["linked"] == true {
            "vinculada".to_string()
        } else {
            "citada pelos requisitos".to_string()
        };
        if item["exists"] == false {
            origin.push_str(", não existe mais");
        }
        let cites = item["cites"].as_array().map_or(0, Vec::len);
        if cites > 0 {
            origin.push_str(&format!("; {cites} requisito(s) citam nós da tarefa"));
        }
        let capability = item["capability"].as_str().unwrap_or("");
        lines.push(format!(
            "- [{capability}]({}changes.html#spec={}) — {origin}",
            base(item["project"].as_str().or(fallback)),
            encode(capability)
        ));
    }
    lines.extend([
        String::new(),
        format!("## Pendentes ({})", array("pending").len()),
    ]);
    for item in array("pending") {
        lines.push(format!(
            "- `{}` — {} ({})",
            item["id"].as_str().unwrap_or(""),
            item["title"].as_str().unwrap_or(""),
            match item["status"].as_str().unwrap_or("") {
                "expired" => "vencido",
                "suspect" => "suspeito",
                other => other,
            }
        ));
    }
    if let Some(syntheses) = data["record"]["syntheses"]
        .as_array()
        .filter(|s| !s.is_empty())
    {
        lines.extend([String::new(), "## Sínteses".into()]);
        lines.extend(
            syntheses
                .iter()
                .filter_map(Value::as_str)
                .map(|s| format!("- `{s}`")),
        );
    }
    lines.join("\n").trim_end().to_string() + "\n"
}

//! Operations on Changes: creation, optimistic revision, presentation, approval, execution, verification and
//! consolidation (port of the legacy `normas/mudancas.py` and `normas/repo.py`).
//!
//! States: proposta → em-implementacao → concluida (cancelada keeps the history). Approval and verification are
//! records on the Change, shown as labels: they never gate a transition. Starting needs the dependencies concluded
//! and no blocking conflict; concluding consolidates the deltas into the specs (so it also needs the consolidation to
//! apply). Changes stored with the legacy seven states are read in the three-state lifecycle
//! ([`model::canonical_state`]) and written back in it on the next write.
//! Changing the normative content creates a new revision and clears the approval and verification records of the
//! previous one; progress, evidence and classification are operational and keep the revision. Every write is one transaction of the project:
//! the documents are committed together with the project revision, so concurrent writers retry on conflict.
//!
//! Documents keep the legacy layout (`specs/<cap>.toon`, `changes/<id>/{change.toon,estado.json,manifesto.json,
//! canvas.json}`, `changes/<id>/historico/<rev>/…`, `normativo/<registry>.json`) under kind `legacy/<first dir>`.

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use baak_core::norms::model::{self, Specs, arr, refuse, s, strs, truthy};
use baak_core::norms::{classification, conformance, impact, presentation};
use baak_core::time::{self, Timestamp};
use baak_core::{ChangeSet, DocumentWrite, Graph, JournalEntry, BaakError, secrets, toon};
use baak_store::StoreError;
use serde_json::{Map, Value, json};

use crate::canvas::serialize as dumps;

mod read;
mod review;
pub use read::{ReadOptions, SECTIONS};

use crate::{Baak, MAX_ATTEMPTS, Result, WriteMeta, store_error};

pub const STATES: &[&str] = model::CHANGE_STATES;
pub const FINAL: &[&str] = &["concluida", "cancelada"];
const HISTORY_MAX: usize = 500;
const NORM_KINDS: &[&str] = &["legacy/specs", "legacy/changes", "legacy/normativo"];
type Reports = (Specs, Option<Value>, Option<Vec<Value>>, Option<Value>);

pub(crate) fn err(code: &str, message: impl Into<String>, path: &str, hint: &str) -> BaakError {
    model::err(code, message, path, hint)
}

fn kind_of(id: &str) -> String {
    format!("legacy/{}", id.split('/').next().unwrap_or(""))
}

fn content_type(id: &str) -> &'static str {
    if id.ends_with(".toon") {
        "text/x-toon"
    } else {
        "application/json"
    }
}

fn is_history(id: &str) -> bool {
    id.contains("/historico/") || id.contains("/.historico/")
}

fn open_states() -> Vec<&'static str> {
    STATES
        .iter()
        .copied()
        .filter(|e| !FINAL.contains(e))
        .collect()
}

fn natural_key(value: &str) -> Vec<(u8, usize, String)> {
    let re = regex::Regex::new(r"[0-9]+|[^0-9]+").expect("constant expression");
    re.find_iter(value)
        .map(|part| {
            let part = part.as_str();
            if part.as_bytes()[0].is_ascii_digit() {
                let number = part.trim_start_matches('0');
                (0, number.len(), number.to_string())
            } else {
                (1, 0, part.to_lowercase())
            }
        })
        .collect()
}

/// Which phase of a write a request carries: who writes, when, under which session.
pub struct Tx {
    pub project: String,
    pub root: PathBuf,
    pub graph: Graph,
    pub nodes: HashSet<String>,
    /// legacy node id → current id (imported projects keep the old ids in contracts and traceability)
    pub id_map: std::collections::HashMap<String, String>,
    revision: i64,
    docs: BTreeMap<String, String>,
    writes: BTreeMap<String, String>,
    pub now: String,
    pub now_ts: Timestamp,
    pub by: String,
    pub session: String,
    pub secret_confirmed: bool,
    journal: Vec<(String, String, Map<String, Value>)>,
    /// Task (work item) the write belongs to: a Change created under it is linked to its record.
    pub task: Option<String>,
    /// Graph as loaded, kept only once the transaction changes task records.
    graph_before: Option<Graph>,
    /// Loaded for a listing: the graph (and so task records) was not read.
    pub(crate) listing: bool,
}

impl Tx {
    fn roadmap(&self, include_cancelled: bool) -> Result<Value> {
        self.roadmap_for(&self.all_changes()?, include_cancelled)
    }

    fn roadmap_for(&self, changes: &[Value], include_cancelled: bool) -> Result<Value> {
        let states: std::collections::HashMap<&str, &str> = changes
            .iter()
            .map(|c| (s(&c["contrato"], "id"), s(&c["estado"], "estado")))
            .collect();
        let mut phases: BTreeMap<String, Value> = BTreeMap::new();
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        let mut total = 0;
        let mut ready_count = 0;
        for c in changes {
            let (contract, state) = (&c["contrato"], &c["estado"]);
            let status = s(state, "estado");
            if status == "cancelada" && !include_cancelled {
                continue;
            }
            let id = s(contract, "id");
            let dependencies = strs(contract, "dependencias");
            let missing: Vec<&String> = dependencies
                .iter()
                .filter(|d| !states.contains_key(d.as_str()))
                .collect();
            let blocked: Vec<&String> = dependencies
                .iter()
                .filter(|d| {
                    states
                        .get(d.as_str())
                        .is_some_and(|status| *status != "concluida")
                })
                .collect();
            let ready = status == "proposta" && missing.is_empty() && blocked.is_empty();
            let mut dependents: Vec<&str> = changes
                .iter()
                .filter(|other| {
                    strs(&other["contrato"], "dependencias")
                        .iter()
                        .any(|d| d == id)
                })
                .map(|other| s(&other["contrato"], "id"))
                .collect();
            dependents.sort();
            let phase = state.get("fase").filter(|p| p.is_object());
            let phase_id = phase.map(|p| s(p, "id")).unwrap_or("sem-fase");
            let lane = phases.entry(phase_id.to_string()).or_insert_with(|| {
                json!({"id": phase_id, "name": if phase_id == "sem-fase" { Some("Sem fase") } else { None }, "changes": []})
            });
            if lane["name"].is_null()
                && let Some(name) = phase
                    .and_then(|p| p.get("nome"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            {
                lane["name"] = json!(name);
            }
            let tasks = arr(contract, "tarefas");
            let done = tasks
                .iter()
                .filter(|task| state["tarefas"][s(task, "id")]["status"] == "concluida")
                .count();
            lane["changes"].as_array_mut().unwrap().push(json!({
                "id": id, "title": contract["titulo"], "state": status, "revision": state["revisao"],
                "dependencies": dependencies, "dependents": dependents, "ready": ready,
                "blockedBy": blocked, "missingDependencies": missing,
                "tasks": {"total": tasks.len(), "completed": done}, "updatedAt": state.get("atualizadoEm")
            }));
            total += 1;
            ready_count += usize::from(ready);
            *counts.entry(status.to_string()).or_default() += 1;
        }
        let mut lanes: Vec<Value> = phases.into_values().collect();
        lanes.sort_by_key(|lane| (lane["id"] == "sem-fase", natural_key(s(lane, "id"))));
        for lane in &mut lanes {
            lane["changes"]
                .as_array_mut()
                .unwrap()
                .sort_by_key(|c| natural_key(s(c, "id")));
        }
        // changes#intersecao-no-roadmap: open Changes with a delta on the same requirement (the structural rule of
        // baak_change_conflicts), so the Roadmap links their cards and compares the deltas side by side
        let mut by_requirement: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for c in changes {
            let status = s(&c["estado"], "estado");
            if ["concluida", "cancelada"].contains(&status) {
                continue;
            }
            for d in arr(&c["contrato"], "deltas") {
                let key = format!("{}#{}", s(d, "capacidade"), s(d, "requisito"));
                let list = by_requirement.entry(key).or_default();
                let id = s(&c["contrato"], "id");
                if !list.iter().any(|x| x["id"] == id) {
                    list.push(json!({"id": id, "title": c["contrato"]["titulo"], "state": status, "revision": c["estado"]["revisao"],
                        "delta": d["id"], "operation": d["operacao"], "name": d["nome"],
                        "statement": d["conteudo"]["enunciado"], "scenarios": d["conteudo"]["cenarios"]}));
                }
            }
        }
        let intersections: Vec<Value> = by_requirement
            .into_iter()
            .filter(|(_, list)| list.len() > 1)
            .map(|(requirement, mut list)| {
                list.sort_by(|a, b| s(a, "id").cmp(s(b, "id")));
                json!({"requirement": requirement, "changes": list})
            })
            .collect();
        for lane in &mut lanes {
            for card in lane["changes"].as_array_mut().unwrap() {
                let id = card["id"].clone();
                let shared: Vec<&Value> = intersections
                    .iter()
                    .filter(|x| x["changes"].as_array().is_some_and(|l| l.iter().any(|c| c["id"] == id)))
                    .map(|x| &x["requirement"])
                    .collect();
                card["intersects"] = json!(shared);
            }
        }
        Ok(
            json!({"generatedAt": self.now, "states": STATES, "totals": {
            "changes": total, "ready": ready_count, "byState": counts
        }, "phases": lanes, "intersections": intersections}),
        )
    }
    // ------------------------------------------------------------------ documents

    fn put(&mut self, id: &str, body: String) {
        if self.docs.get(id) == Some(&body) && !self.writes.contains_key(id) {
            return;
        }
        self.docs.insert(id.into(), body.clone());
        self.writes.insert(id.into(), body);
    }

    fn json_doc(&self, id: &str) -> Result<Value> {
        match self.docs.get(id) {
            None => Ok(Value::Null),
            Some(b) => serde_json::from_str(b).map_err(|e| {
                err(
                    "DADO_CORROMPIDO",
                    format!("{id} is not valid JSON: {e}"),
                    id,
                    "Restore the document from a backup",
                )
            }),
        }
    }

    fn toon_doc(&self, id: &str) -> Result<Option<Value>> {
        match self.docs.get(id) {
            None => Ok(None),
            Some(b) => toon::decode(b).map(Some).map_err(|e| {
                err(
                    "DADO_CORROMPIDO",
                    format!("{id} is invalid: {}", e.message),
                    &format!("{id} {}", e.path.unwrap_or_default()),
                    "Restore the document from a backup",
                )
            }),
        }
    }

    // ------------------------------------------------------------------ specs

    pub fn capabilities(&self) -> Vec<String> {
        let mut caps: Vec<String> = self
            .docs
            .keys()
            .filter(|k| !is_history(k))
            .filter_map(|k| {
                k.strip_prefix("specs/")
                    .and_then(|r| r.strip_suffix(".toon"))
            })
            .map(String::from)
            .collect();
        caps.sort();
        caps
    }

    pub fn read_spec(&self, cap: &str) -> Result<Option<Value>> {
        self.toon_doc(&format!("specs/{cap}.toon"))
    }

    /// Graph revision this transaction read.
    pub fn graph_revision(&self) -> i64 {
        self.revision
    }

    pub fn read_specs(&self) -> Result<Specs> {
        let mut out = Specs::new();
        for cap in self.capabilities() {
            if let Some(sp) = self.read_spec(&cap)? {
                out.insert(cap, sp);
            }
        }
        Ok(out)
    }

    fn write_spec(&mut self, spec: &Value) -> Result<()> {
        let text = toon::encode(spec)?;
        let cap = s(spec, "capacidade").to_string();
        self.put(&format!("specs/{cap}.toon"), text.clone());
        self.put(
            &format!("specs/.historico/{cap}/{}.toon", spec["revisao"]),
            text,
        );
        Ok(())
    }

    // ------------------------------------------------------------------ changes

    pub fn change_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .docs
            .keys()
            .filter_map(|k| {
                k.strip_prefix("changes/")
                    .and_then(|r| r.strip_suffix("/change.toon"))
            })
            .filter(|id| !id.contains('/') && model::is_change_id(id))
            .map(String::from)
            .collect();
        ids.sort();
        ids
    }

    pub fn exists(&self, cid: &str) -> bool {
        self.docs
            .contains_key(&format!("changes/{cid}/change.toon"))
    }

    pub fn read_change(&self, cid: &str) -> Result<Value> {
        check_id(cid)?;
        let p = format!("changes/{cid}");
        let Some(contract) = self.toon_doc(&format!("{p}/change.toon"))? else {
            return Err(err(
                "CHANGE_NAO_ENCONTRADA",
                format!("Change not found: {cid}"),
                "id",
                "List them with baak_change_list",
            ));
        };
        let mut state = self.json_doc(&format!("{p}/estado.json"))?;
        if let Some(e) = state.get("estado").and_then(Value::as_str) {
            let canonical = model::canonical_state(e);
            if canonical != e {
                state["estado"] = canonical.into();
            }
        }
        Ok(json!({
            "contrato": contract, "estado": state,
            "canvas": self.json_doc(&format!("{p}/canvas.json"))?, "manifesto": self.json_doc(&format!("{p}/manifesto.json"))?,
        }))
    }

    pub fn all_changes(&self) -> Result<Vec<Value>> {
        self.change_ids()
            .iter()
            .map(|i| self.read_change(i))
            .collect()
    }

    /// Writes what changed of the Change `c` (`{contrato, estado, canvas, manifesto}`).
    pub(crate) fn write_change(&mut self, c: &mut Value, contract_changed: bool) -> Result<()> {
        let cid = s(&c["contrato"], "id").to_string();
        let p = format!("changes/{cid}");
        let text = model::serialize_contract(&c["contrato"])?;
        let rev = c["estado"]["revisao"].clone();
        if contract_changed {
            self.put(&format!("{p}/change.toon"), text.clone());
            self.put(&format!("{p}/historico/{rev}/change.toon"), text);
        }
        c["manifesto"]["revisao"] = rev.clone();
        c["manifesto"]["hash"] = c["estado"]["hash"].clone();
        if !c["canvas"].is_null() {
            let canvas = dumps(&c["canvas"]);
            let info = json!({"revisao": c["canvas"]["mudanca"]["revisao"], "hash": c["canvas"]["mudanca"]["hash"], "conteudo": model::sha(&canvas)});
            if c["manifesto"].get("canvas") != Some(&info) {
                self.put(&format!("{p}/canvas.json"), canvas.clone());
                if info["revisao"] == rev {
                    self.put(&format!("{p}/historico/{rev}/canvas.json"), canvas);
                    if let Some(entry) = c["manifesto"]["revisoes"]
                        .as_array_mut()
                        .and_then(|l| l.iter_mut().find(|r| r["revisao"] == rev))
                    {
                        entry["canvas"] = info["conteudo"].clone();
                    }
                }
            }
            c["manifesto"]["canvas"] = info;
        }
        let manifest = dumps(&c["manifesto"]);
        let state = dumps(&c["estado"]);
        self.put(&format!("{p}/manifesto.json"), manifest);
        self.put(&format!("{p}/estado.json"), state);
        Ok(())
    }

    pub fn read_registry(&self, name: &str) -> Result<Value> {
        let v = self.json_doc(&format!("normativo/{name}.json"))?;
        Ok(if v.is_null() { json!({}) } else { v })
    }

    fn write_registry(&mut self, name: &str, data: &Value) {
        self.put(&format!("normativo/{name}.json"), dumps(data));
    }

    pub(crate) fn journal(&mut self, operation: &str, cid: &str, fields: Map<String, Value>) {
        self.journal.push((operation.into(), cid.into(), fields));
    }

    // ------------------------------------------------------------------ audit and guards

    /// The Change's own audit (distinct from the graph journal): actor, session, revision, instant and transition.
    pub(crate) fn record(&self, state: &mut Value, operation: &str, extra: Vec<(&str, Value)>) {
        let mut entry = Map::new();
        entry.insert("em".into(), self.now.clone().into());
        entry.insert("por".into(), self.by.clone().into());
        entry.insert("sessao".into(), self.session.clone().into());
        entry.insert("operacao".into(), operation.into());
        entry.insert("revisao".into(), state["revisao"].clone());
        for (k, v) in extra {
            if !v.is_null() {
                entry.insert(k.into(), v);
            }
        }
        let mut history: Vec<Value> = arr(state, "historico").to_vec();
        history.push(Value::Object(entry));
        let skip = history.len().saturating_sub(HISTORY_MAX);
        state["historico"] = Value::Array(history.into_iter().skip(skip).collect());
        state["atualizadoEm"] = self.now.clone().into();
        state["atualizadoPor"] = self.by.clone().into();
    }

    fn transition(
        &self,
        state: &mut Value,
        to: &str,
        operation: &str,
        mut extra: Vec<(&str, Value)>,
    ) {
        let from = state["estado"].clone();
        state["estado"] = to.into();
        let mut all = vec![("de", from), ("para", Value::from(to))];
        all.append(&mut extra);
        self.record(state, operation, all);
    }

    pub(crate) fn require_no_secret(&self, item: &Value, label: &str) -> Result<()> {
        if self.secret_confirmed {
            return Ok(());
        }
        let found = secrets::scan(item);
        if found.is_empty() {
            return Ok(());
        }
        let details: Vec<String> = found
            .iter()
            .map(|(p, k)| format!("field '{p}': {k}"))
            .collect();
        Err(BaakError::new(
            "SEGREDO_DETECTADO",
            format!("{label}: possible secret detected ({})", details.join("; ")),
        )
        .at(found[0].0.clone())
        .hint(secrets::HINT))
    }

    /// Specs in force plus what the open Changes in `dependencias` will consolidate.
    /// `v` with the legacy node ids in every `nos` list replaced by the current ones (for graph lookups; stored data
    /// keeps what it has).
    pub fn remap(&self, v: &Value) -> Value {
        if self.id_map.is_empty() {
            return v.clone();
        }
        match v {
            Value::Array(a) => Value::Array(a.iter().map(|x| self.remap(x)).collect()),
            Value::Object(o) => Value::Object(
                o.iter()
                    .map(|(k, x)| {
                        let x = match (k.as_str(), x) {
                            ("nos", Value::Array(ids)) => Value::Array(
                                ids.iter()
                                    .map(|i| match i.as_str().and_then(|i| self.id_map.get(i)) {
                                        Some(new) => Value::from(new.as_str()),
                                        None => i.clone(),
                                    })
                                    .collect(),
                            ),
                            _ => self.remap(x),
                        };
                        (k.clone(), x)
                    })
                    .collect(),
            ),
            other => other.clone(),
        }
    }

    fn remap_specs(&self, specs: &Specs) -> Specs {
        match self.remap(&Value::Object(specs.clone())) {
            Value::Object(o) => o,
            _ => specs.clone(),
        }
    }

    pub fn effective_specs(&self, contract: &Value) -> Result<Specs> {
        let mut seen = HashSet::from([s(contract, "id").to_string()]);
        self.effective_inner(contract, self.read_specs()?, &mut seen)
    }

    fn effective_inner(
        &self,
        contract: &Value,
        mut specs: Specs,
        seen: &mut HashSet<String>,
    ) -> Result<Specs> {
        for dep in strs(contract, "dependencias") {
            if seen.contains(&dep) || !self.exists(&dep) {
                continue;
            }
            seen.insert(dep.clone());
            let other = self.read_change(&dep)?;
            if FINAL.contains(&s(&other["estado"], "estado")) {
                continue;
            }
            specs = self.effective_inner(&other["contrato"], specs, seen)?;
            let (new, problems) = model::simulate(&specs, &other["contrato"], "", "");
            if problems.is_empty() {
                for (k, v) in new {
                    specs.insert(k, v);
                }
            }
        }
        Ok(specs)
    }

    fn check_references(&self, contract: &Value) -> Result<Vec<Value>> {
        let mut problems = Vec::new();
        for (i, d) in arr(contract, "deltas").iter().enumerate() {
            for (j, n) in d
                .get("conteudo")
                .map(|c| strs(c, "nos"))
                .unwrap_or_default()
                .iter()
                .enumerate()
            {
                if !self.nodes.contains(n) {
                    problems.push(json!({"code": "REFERENCIA_INVALIDA", "path": format!("deltas[{i}].conteudo.nos[{j}]"), "message": format!("node not in the graph: {n}")}));
                }
            }
        }
        let cid = s(contract, "id").to_string();
        let mut deps: Vec<(String, Vec<String>)> =
            vec![(cid.clone(), strs(contract, "dependencias"))];
        for (i, dep) in strs(contract, "dependencias").iter().enumerate() {
            if !self.exists(dep) {
                problems.push(json!({"code": "REFERENCIA_INVALIDA", "path": format!("dependencias[{i}]"), "message": format!("unknown Change: {dep}")}));
            }
        }
        for other in self.change_ids() {
            if other != cid {
                deps.push((
                    other.clone(),
                    strs(&self.read_change(&other)?["contrato"], "dependencias"),
                ));
            }
        }
        if let Some(cycle) = model::cycle_in(&deps) {
            problems.push(json!({"code": "DEPENDENCIA_CICLICA", "path": "dependencias", "message": format!("Changes depend on each other in a cycle: {}", cycle.join(" → "))}));
        }
        Ok(problems)
    }

    fn delta_problems(&self, contract: &Value) -> Result<Vec<Value>> {
        Ok(model::simulate(&self.effective_specs(contract)?, contract, "", "").1)
    }

    pub fn conflicts_of(&self, c: &Value, specs: Option<&Specs>) -> Result<Vec<Value>> {
        let owned;
        let specs = match specs {
            Some(sp) => sp,
            None => {
                owned = self.read_specs()?;
                &owned
            }
        };
        Ok(impact::conflicts(
            c,
            &self.all_changes()?,
            specs,
            &self.read_registry("conflitos")?,
        ))
    }

    fn require_no_blocking(&self, c: &Value, action: &str) -> Result<()> {
        let specs = self.effective_specs(&c["contrato"])?;
        let blocking: Vec<Value> = self
            .conflicts_of(c, Some(&specs))?
            .into_iter()
            .filter(|x| x["bloqueia"] == true)
            .collect();
        if let Some(first) = blocking.first() {
            let more = if blocking.len() > 1 {
                format!(" (and {} more)", blocking.len() - 1)
            } else {
                String::new()
            };
            return Err(err(
                "CONFLITO_BLOQUEANTE",
                format!("cannot {action}: {}{more}", s(first, "mensagem")),
                "conflitos",
                "Resolve it with baak_change_resolve or rebase",
            )
            .with_errors(blocking));
        }
        Ok(())
    }

    /// Specs, impact, conflicts and conformance for presentation and validation.
    pub fn reports(&self, c: &Value, with_reports: bool) -> Result<Reports> {
        let specs = self.effective_specs(&c["contrato"])?;
        if !with_reports {
            return Ok((specs, None, None, None));
        }
        let rev = c["estado"]["revisao"].as_i64().unwrap_or(0);
        let trace = self.remap(&self.read_registry("rastreabilidade")?);
        let imp = impact::analyze(
            &self.remap(&c["contrato"]),
            rev,
            s(&c["estado"], "hash"),
            &self.remap_specs(&specs),
            &self.graph,
            &trace,
            None,
            Some(&self.root),
            self.now_ts,
        );
        let conf = self.conflicts_of(c, Some(&specs))?;
        let matrix = conformance::matrix(&self.root, &c["contrato"], &c["estado"]);
        Ok((specs, Some(imp), Some(conf), Some(matrix)))
    }

    /// The normative canvas is legacy DSL: its human-readable paths must use
    /// the original graph identifiers, not the internal English identifiers.
    fn presentation_impact(&self, c: &Value, specs: &Specs, depth: Option<i64>) -> Result<Value> {
        let reverse: std::collections::HashMap<&str, &str> = self
            .id_map
            .iter()
            .map(|(legacy, current)| (current.as_str(), legacy.as_str()))
            .collect();
        let mut graph = self.graph.clone();
        for node in &mut graph.nodes {
            if let Some(legacy) = reverse.get(node.id.as_str()) {
                node.id = (*legacy).to_string();
                if let Some((kind, _)) = legacy.split_once(':') {
                    node.kind = kind.to_string();
                }
            }
        }
        for edge in &mut graph.edges {
            if let Some(legacy) = reverse.get(edge.id.as_str()) {
                edge.id = (*legacy).to_string();
                if let Some((_, rest)) = legacy.split_once('|')
                    && let Some((kind, _)) = rest.split_once('|')
                {
                    edge.kind = kind.to_string();
                }
            }
            if let Some(legacy) = reverse.get(edge.from.as_str()) {
                edge.from = (*legacy).to_string();
            }
            if let Some(legacy) = reverse.get(edge.to.as_str()) {
                edge.to = (*legacy).to_string();
            }
        }
        Ok(impact::analyze(
            &c["contrato"],
            c["estado"]["revisao"].as_i64().unwrap_or(0),
            s(&c["estado"], "hash"),
            specs,
            &graph,
            &self.read_registry("rastreabilidade")?,
            depth,
            Some(&self.root),
            self.now_ts,
        ))
    }

    fn presentation_problems(&self, c: &Value, canvas: &Value) -> Result<(Vec<Value>, Vec<Value>)> {
        let (specs, imp, conf, matrix) = self.reports(c, true)?;
        let ctx = presentation::Context {
            contract: &c["contrato"],
            state: &c["estado"],
            revision: c["estado"]["revisao"].as_i64().unwrap_or(0),
            hash: s(&c["estado"], "hash"),
            specs: &specs,
            nodes: &self.nodes,
            impact: imp,
            conflicts: conf,
            conformance: matrix,
        };
        Ok(presentation::validate(canvas, &ctx))
    }

    fn validate_canvas(&self, c: &Value, canvas: &Value) -> Result<Vec<Value>> {
        let (problems, warnings) = self.presentation_problems(c, canvas)?;
        refuse(&problems)?;
        Ok(warnings)
    }

    fn new_task(&self, info: Option<&Value>) -> Value {
        let mut t = json!({"status": "pendente", "tentativas": [], "atualizadoEm": self.now, "atualizadoPor": self.by});
        if let Some(info) = info {
            for (k, v) in info.as_object().unwrap() {
                t[k.as_str()] = v.clone();
            }
            t["origemNivel"] = "proposta".into();
            t["historicoNivel"] = json!([{"nivel": info["nivel"], "motivo": info["justificativa"], "em": self.now, "por": self.by, "origem": "proposta"}]);
        }
        t
    }

    /// Done and unchanged stays; the rest goes back to the queue: blocks and dispatches spoke of the old revision.
    fn task_in_new_revision(&self, op: &Value, definition_changed: bool) -> Value {
        let status = op
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("pendente");
        if (status == "concluida" && !definition_changed)
            || (status == "pendente" && !truthy(op.get("lease")))
        {
            return op.clone();
        }
        let mut op = op.clone();
        op["status"] = "pendente".into();
        op["atualizadoEm"] = self.now.clone().into();
        op["atualizadoPor"] = self.by.clone().into();
        let o = op.as_object_mut().unwrap();
        o.shift_remove("nota");
        if let Some(lease) = o.shift_remove("lease").filter(|l| !l.is_null()) {
            // the package handed to the executor got stale: its result does not count
            let mut attempts: Vec<Value> = o
                .get("tentativas")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            attempts.push(json!({
                "n": lease["tentativa"], "lease": lease["token"], "agente": lease["agente"], "harness": lease["harness"], "nivel": lease["nivel"],
                "perfilSolicitado": lease["perfil"], "inicio": lease["em"], "fim": self.now, "resultado": "descartada", "causa": "outro",
                "resumo": "the Change got a new revision", "por": self.by, "sessao": self.session,
            }));
            o.insert("tentativas".into(), attempts.into());
        }
        op
    }

    fn classifications(&self, contract: &Value, raw: &Value) -> Result<Vec<(String, Value)>> {
        let ids: HashSet<&str> = arr(contract, "tarefas")
            .iter()
            .map(|t| s(t, "id"))
            .collect();
        let empty = Map::new();
        let map = match raw {
            Value::Null => &empty,
            Value::Object(o) => o,
            _ => {
                return Err(err(
                    "CLASSIFICACAO_INVALIDA",
                    "classifications are an object by task id",
                    "classificacoes",
                    "",
                ));
            }
        };
        let mut unknown: Vec<&String> = map.keys().filter(|k| !ids.contains(k.as_str())).collect();
        unknown.sort();
        if !unknown.is_empty() {
            return Err(err(
                "CLASSIFICACAO_INVALIDA",
                format!(
                    "classification for an unknown task: {}",
                    unknown
                        .iter()
                        .map(|s| s.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
                "classificacoes",
                "",
            ));
        }
        map.iter()
            .map(|(k, v)| Ok((k.clone(), classification::classify(v)?)))
            .collect()
    }

    fn apply_level(
        &self,
        op: &mut Value,
        info: &Value,
        origin: &str,
        extra: Vec<(&str, Value)>,
    ) -> bool {
        if op.get("nivel") == info.get("nivel")
            && op.get("justificativa") == info.get("justificativa")
        {
            return false;
        }
        for (k, v) in info.as_object().unwrap() {
            op[k.as_str()] = v.clone();
        }
        op["origemNivel"] = origin.into();
        op["atualizadoEm"] = self.now.clone().into();
        op["atualizadoPor"] = self.by.clone().into();
        if info.get("sugerido").is_none()
            && let Some(o) = op.as_object_mut()
        {
            o.shift_remove("sugerido");
        }
        let mut entry = json!({"nivel": info["nivel"], "motivo": info["justificativa"], "em": self.now, "por": self.by, "origem": origin});
        for (k, v) in extra {
            entry[k] = v;
        }
        let mut hist: Vec<Value> = arr(op, "historicoNivel").to_vec();
        hist.push(entry);
        op["historicoNivel"] = hist.into();
        true
    }
}

pub fn check_id(cid: &str) -> Result<()> {
    if !model::is_change_id(cid) || cid.chars().count() > 80 {
        return Err(err(
            "CHANGE_ID_INVALIDO",
            format!("invalid Change id: {cid:?}"),
            "id",
            "Use kebab-case, up to 80",
        ));
    }
    Ok(())
}

pub(crate) fn require_state(c: &Value, allowed: &[&str]) -> Result<()> {
    let e = s(&c["estado"], "estado");
    if !allowed.contains(&e) {
        let list: Vec<String> = allowed.iter().map(|p| format!("'{p}'")).collect();
        return Err(err(
            "TRANSICAO_INVALIDA",
            format!(
                "the Change {} is '{e}'; the operation requires {}",
                s(&c["contrato"], "id"),
                list.join(" or ")
            ),
            "estado",
            "",
        ));
    }
    Ok(())
}

pub(crate) fn require_revision(c: &Value, revision: Option<i64>) -> Result<()> {
    let current = c["estado"]["revisao"].as_i64().unwrap_or(0);
    let Some(asked) = revision else {
        return Err(err(
            "REVISAO_AUSENTE",
            "give the expected revision",
            "revisao",
            &format!("The current one is {current}"),
        ));
    };
    if asked != current {
        return Err(err("REVISAO_CONFLITANTE", format!("revision {asked} is stale: the current one is {current}"), "revisao", "Reread the Change, reapply your change over the current one and send the current revision")
            .with("currentRevision", current)
            .with("diff", json!([]))
            .with("_change", s(&c["contrato"], "id"))
            .with("_asked", asked));
    }
    Ok(())
}

pub(crate) fn require_approval(c: &Value) -> Result<()> {
    let a = &c["estado"]["aprovacao"];
    if a.is_null()
        || a.get("hash") != c["estado"].get("hash")
        || a.get("revisao") != c["estado"].get("revisao")
    {
        return Err(err(
            "APROVACAO_AUSENTE",
            format!(
                "revision {} has no valid human approval",
                c["estado"]["revisao"]
            ),
            "aprovacao",
            "Present the revision to the user and record the approval (baak_change_approve)",
        ));
    }
    Ok(())
}

pub(crate) fn task_of<'a>(c: &'a Value, tid: &str) -> Result<&'a Value> {
    arr(&c["contrato"], "tarefas")
        .iter()
        .find(|t| s(t, "id") == tid)
        .ok_or_else(|| {
            err(
                "TAREFA_INEXISTENTE",
                format!("unknown task: {tid}"),
                "tarefa",
                "",
            )
        })
}

pub(crate) fn pending_dependencies(c: &Value, t: &Value) -> Vec<String> {
    strs(t, "depende")
        .into_iter()
        .filter(|d| c["estado"]["tarefas"].get(d).map(|x| s(x, "status")) != Some("concluida"))
        .collect()
}

fn presentation_state(c: &Value) -> &'static str {
    presentation::situation(
        Some(&c["canvas"]),
        c["estado"]["revisao"].as_i64().unwrap_or(0),
        s(&c["estado"], "hash"),
    )
}

/// Summary returned by every operation.
pub fn summary(c: &Value, warnings: &[Value]) -> Value {
    let st = &c["estado"];
    let mut out = json!({
        "id": s(&c["contrato"], "id"), "title": s(&c["contrato"], "titulo"), "state": st["estado"], "revision": st["revisao"],
        "hash": st["hash"], "presentation": presentation_state(c),
    });
    if truthy(st.get("fase")) {
        out["phase"] = st["fase"].clone();
    }
    if truthy(c.get("canvas")) {
        out["canvasHash"] = c["manifesto"]
            .get("canvas")
            .and_then(|x| x.get("conteudo"))
            .cloned()
            .unwrap_or(Value::Null);
    }
    if !warnings.is_empty() {
        out["warnings"] = warnings.to_vec().into();
    }
    out
}

pub(crate) fn with(mut v: Value, k: &str, x: impl Into<Value>) -> Value {
    v[k] = x.into();
    v
}

/// Reads a contract given as TOON, JSON text or an object: `(normalized contract, phase if present)`.
fn read_contract(input: &Value, strict: bool) -> Result<(Value, Option<Option<Value>>)> {
    let mut raw = match input {
        Value::String(t) if t.trim_start().starts_with('{') => {
            serde_json::from_str(t).map_err(|e| {
                err(
                    "CONTRATO_INVALIDO",
                    format!("invalid JSON: {e}"),
                    &format!("line {}", e.line()),
                    "",
                )
            })?
        }
        Value::String(t) => toon::decode(t)?,
        other => other.clone(),
    };
    let mut phase = None;
    if let Some(o) = raw.as_object_mut()
        && let Some(f) = o.shift_remove("fase")
    {
        phase = Some(model::normalize_phase(&f, "fase")?);
    }
    Ok((model::normalize_contract(&raw, strict)?, phase))
}

/// Input of a Change write.
#[derive(Debug, Clone, Default)]
pub struct ChangeInput {
    pub contract: Value,
    pub canvas: Option<Value>,
    pub classifications: Value,
    pub note: Option<String>,
}

impl Tx {
    // ------------------------------------------------------------------ creation and revision

    pub fn create(&mut self, input: &ChangeInput, simulate: bool) -> Result<Value> {
        let (mut contract, phase) = read_contract(&input.contract, true)?;
        self.require_no_secret(&contract, "change.toon")?;
        let cid = s(&contract, "id").to_string();
        if self.exists(&cid) {
            return Err(err(
                "CHANGE_JA_EXISTE",
                format!("the Change {cid} already exists"),
                "id",
                "Use baak_change_revise with the current revision, or another id",
            ));
        }
        refuse(&self.check_references(&contract)?)?;
        let specs = self.effective_specs(&contract)?;
        model::fill_bases(&mut contract, &specs, None);
        refuse(&self.delta_problems(&contract)?)?;
        let classes = self.classifications(&contract, &input.classifications)?;
        let hash = model::contract_hash(&contract)?;
        let mut tasks = Map::new();
        for t in arr(&contract, "tarefas") {
            let info = classes
                .iter()
                .find(|(k, _)| k == s(t, "id"))
                .map(|(_, v)| v);
            tasks.insert(s(t, "id").into(), self.new_task(info));
        }
        let mut state = json!({
            "versao": 1, "id": cid, "estado": "proposta", "revisao": 1, "hash": hash, "criadoEm": self.now, "criadoPor": self.by,
            "aprovacao": null, "verificacao": null, "consolidacao": null, "evidencias": [], "historico": [], "tarefas": tasks,
        });
        if let Some(Some(f)) = phase {
            state["fase"] = f;
        }
        self.record(&mut state, "criar", vec![("para", "proposta".into())]);
        let mut c = json!({"contrato": contract, "estado": state, "canvas": null,
            "manifesto": {"revisoes": [{"revisao": 1, "hash": hash, "em": self.now, "por": self.by}]}});
        let canvas = input
            .canvas
            .clone()
            .unwrap_or_else(|| presentation::generate(&c["contrato"], 1, &hash, &self.nodes, None));
        let warnings = self.validate_canvas(&c, &canvas)?;
        c["canvas"] = canvas;
        if simulate {
            return Ok(with(summary(&c, &warnings), "simulated", true));
        }
        self.write_change(&mut c, true)?;
        self.journal("create", &cid, Map::new());
        let mut out = summary(&c, &warnings);
        if let Some(task) = self.task.clone() {
            let (tid, _) = baak_core::tasks::task_id(&task)?;
            if self.graph_before.is_none() {
                self.graph_before = Some(self.graph.clone());
            }
            let actor = baak_core::Actor {
                by: Some(self.by.clone()).filter(|b| !b.is_empty()),
                session: Some(self.session.clone()).filter(|s| !s.is_empty()),
            };
            baak_core::tasks::link_change(&mut self.graph, &tid, &cid, &actor, self.now_ts)?;
            out["projectTasks"] = json!([tid]);
        }
        Ok(out)
    }

    /// Replaces the contract from revision `revision`; without a semantic change the revision stays.
    pub fn revise(
        &mut self,
        cid: &str,
        input: &ChangeInput,
        revision: Option<i64>,
    ) -> Result<Value> {
        let (contract, phase) = read_contract(&input.contract, true)?;
        self.require_no_secret(&contract, "change.toon")?;
        let mut c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        if s(&contract, "id") != cid {
            return Err(err(
                "CONTRATO_INVALIDO",
                format!(
                    "the contract belongs to the Change {}, not {cid}",
                    s(&contract, "id")
                ),
                "id",
                "",
            ));
        }
        if let Some(p) = phase {
            self.change_phase(&mut c["estado"], p);
        }
        self.publish_revision(
            c,
            contract,
            input.canvas.clone(),
            &input.classifications,
            input.note.clone(),
            "revisar",
        )
    }

    fn publish_revision(
        &mut self,
        mut c: Value,
        mut contract: Value,
        canvas: Option<Value>,
        classifications: &Value,
        note: Option<String>,
        operation: &str,
    ) -> Result<Value> {
        let previous = c["contrato"].clone();
        refuse(&self.check_references(&contract)?)?;
        let specs = self.effective_specs(&contract)?;
        model::fill_bases(&mut contract, &specs, Some(&previous));
        // a divergent baseline does not stop revising (the rebase is explicit and approval stays blocked by it)
        let problems: Vec<Value> = self
            .delta_problems(&contract)?
            .into_iter()
            .filter(|p| s(p, "code") != "BASELINE_DIVERGENTE")
            .collect();
        refuse(&problems)?;
        let classes = self.classifications(&contract, classifications)?;
        let hash = model::contract_hash(&contract)?;
        let changed = Some(hash.as_str()) != c["estado"]["hash"].as_str();
        let mut invalidated = Vec::new();
        if changed {
            let rev = c["estado"]["revisao"].as_i64().unwrap_or(0) + 1;
            c["estado"]["revisao"] = rev.into();
            c["estado"]["hash"] = hash.clone().into();
            for k in ["aprovacao", "verificacao"] {
                if truthy(c["estado"].get(k)) {
                    invalidated.push(Value::from(k));
                }
            }
            c["estado"]["aprovacao"] = Value::Null;
            c["estado"]["verificacao"] = Value::Null;
            let mut tasks = Map::new();
            for t in arr(&contract, "tarefas") {
                let tid = s(t, "id");
                let op = match c["estado"]["tarefas"].get(tid) {
                    None => self.new_task(None),
                    Some(op) => {
                        let old = arr(&previous, "tarefas").iter().find(|x| s(x, "id") == tid);
                        self.task_in_new_revision(op, old != Some(t))
                    }
                };
                tasks.insert(tid.into(), op);
            }
            c["estado"]["tarefas"] = Value::Object(tasks);
            c["contrato"] = contract.clone();
            c["manifesto"]["revisoes"]
                .as_array_mut()
                .unwrap()
                .push(json!({"revisao": rev, "hash": hash, "em": self.now, "por": self.by}));
        }
        for (tid, info) in &classes {
            let mut op = c["estado"]["tarefas"][tid.as_str()].clone();
            self.apply_level(&mut op, info, "proposta", vec![]);
            c["estado"]["tarefas"][tid.as_str()] = op;
        }
        let mut warnings = Vec::new();
        let had_canvas = canvas.is_some();
        if let Some(cv) = canvas {
            warnings = self.validate_canvas(&c, &cv)?;
            c["canvas"] = cv;
        }
        let mut state = c["estado"].take();
        if changed {
            // a new revision keeps the state: approval and verification are records, not gates
            self.record(
                &mut state,
                operation,
                vec![
                    ("nota", note.clone().into()),
                    (
                        "invalidou",
                        if invalidated.is_empty() {
                            Value::Null
                        } else {
                            invalidated.into()
                        },
                    ),
                ],
            );
        } else {
            self.record(
                &mut state,
                if had_canvas {
                    "reapresentar"
                } else {
                    operation
                },
                vec![("nota", note.into())],
            );
        }
        c["estado"] = state;
        self.write_change(&mut c, changed)?;
        let cid = s(&c["contrato"], "id").to_string();
        self.journal(
            if operation == "rebase" {
                "rebase"
            } else {
                "revise"
            },
            &cid,
            Map::new(),
        );
        Ok(with(summary(&c, &warnings), "revisionChanged", changed))
    }

    /// Publishes the presentation of the current revision; `canvas` None regenerates it keeping the narrative.
    pub fn publish_canvas(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        canvas: Option<Value>,
        canvas_base: Option<String>,
    ) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        let current = c["manifesto"]
            .get("canvas")
            .and_then(|x| x.get("conteudo"))
            .and_then(Value::as_str)
            .map(String::from);
        if canvas.is_some() && presentation_state(&c) == "atual" && canvas_base != current {
            return Err(err(
                "APRESENTACAO_CONFLITANTE",
                "another presentation of this revision is already published",
                "canvasBase",
                "Reread the canvas and send canvasBase with the current hash",
            )
            .with("currentRevision", revision)
            .with("canvasHash", current));
        }
        let rev = c["estado"]["revisao"].as_i64().unwrap_or(0);
        let canvas = match canvas {
            Some(cv) => cv,
            None => presentation::update(
                Some(&c["canvas"]).filter(|x| !x.is_null()),
                &c["contrato"],
                rev,
                s(&c["estado"], "hash"),
                &self.nodes,
            ),
        };
        let warnings = self.validate_canvas(&c, &canvas)?;
        c["canvas"] = canvas;
        let mut state = c["estado"].take();
        self.record(&mut state, "reapresentar", vec![]);
        c["estado"] = state;
        self.write_change(&mut c, false)?;
        self.journal("publish-canvas", cid, Map::new());
        Ok(summary(&c, &warnings))
    }

    /// Service-level publication: your own `canvas`, a `narrative` (explanatory blocks, replacing the current
    /// ones) or nothing (regenerates keeping the narrative). A narrative needs no base: it is built on the
    /// current canvas.
    pub fn publish(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        canvas: Option<Value>,
        narrative: Option<&Value>,
        canvas_base: Option<String>,
    ) -> Result<Value> {
        match (canvas, narrative) {
            (Some(_), Some(_)) => Err(err(
                "ARGUMENTO_INVALIDO",
                "send canvas or narrative, not both",
                "narrativa",
                "",
            )),
            (None, Some(n)) => {
                let c = self.read_change(cid)?;
                let doc = presentation::generate(
                    &c["contrato"],
                    c["estado"]["revisao"].as_i64().unwrap_or(0),
                    s(&c["estado"], "hash"),
                    &self.nodes,
                    Some(n),
                );
                let base = canvas_base.or_else(|| {
                    c["manifesto"]
                        .get("canvas")
                        .and_then(|x| x.get("conteudo"))
                        .and_then(Value::as_str)
                        .map(String::from)
                });
                self.publish_canvas(cid, revision, Some(doc), base)
            }
            (canvas, None) => self.publish_canvas(cid, revision, canvas, canvas_base),
        }
    }

    // ------------------------------------------------------------------ validation

    /// Everything missing for the current revision to be proposed/approved, with paths.
    pub fn problems_to_propose(&self, c: &Value) -> Result<Vec<Value>> {
        let contract = &c["contrato"];
        let mut problems = self.delta_problems(contract)?;
        problems.extend(self.check_references(contract)?);
        let mut add = |code: &str, path: &str, message: String, hint: &str| {
            let mut p = json!({"code": code, "path": path, "message": message});
            if !hint.is_empty() {
                p["hint"] = hint.into();
            }
            problems.push(p);
        };
        if arr(contract, "deltas").is_empty() {
            add(
                "CHANGE_INCOMPLETA",
                "deltas",
                "the Change changes no requirement".into(),
                "",
            );
        }
        if arr(contract, "tarefas").is_empty() {
            add(
                "CHANGE_INCOMPLETA",
                "tarefas",
                "the Change has no task".into(),
                "",
            );
        }
        if arr(contract, "decisoes").is_empty() && s(contract, "design").is_empty() {
            add(
                "CHANGE_INCOMPLETA",
                "design",
                "record the design or at least one decision".into(),
                "",
            );
        }
        for t in arr(contract, "tarefas") {
            let tid = s(t, "id");
            if !truthy(c["estado"]["tarefas"].get(tid).and_then(|x| x.get("nivel"))) {
                add(
                    "TAREFA_SEM_CLASSIFICACAO",
                    &format!("tarefas.{tid}"),
                    format!("task {tid} without a level and justification"),
                    &format!("Send classificacoes: {{\"{tid}\": {{nivel, justificativa}}}}"),
                );
            }
        }
        if !truthy(c.get("canvas")) {
            add(
                "APRESENTACAO_AUSENTE",
                "canvas",
                "the Change has no published canvas".into(),
                "",
            );
        } else {
            let (p, _) = self.presentation_problems(c, &c["canvas"])?;
            problems.extend(p);
        }
        Ok(problems)
    }

    pub fn validate(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        if FINAL.contains(&s(&c["estado"], "estado")) {
            return Ok(with(
                with(
                    with(summary(&c, &[]), "problems", json!([])),
                    "conflicts",
                    json!([]),
                ),
                "ready",
                false,
            ));
        }
        let problems = self.problems_to_propose(&c)?;
        let specs = self.effective_specs(&c["contrato"])?;
        let conflicts = self.conflicts_of(&c, Some(&specs))?;
        let ready = problems.is_empty() && !conflicts.iter().any(|x| x["bloqueia"] == true);
        Ok(with(
            with(
                with(summary(&c, &[]), "problems", problems),
                "conflicts",
                conflicts,
            ),
            "ready",
            ready,
        ))
    }

    /// The next authorized step of the current revision and what blocks it, checked with the same preconditions as
    /// the transitions (`propose`, `approve`, `start`, `verify`, `archive`). Read-only: it never changes state and it
    /// never relaxes a guard; the transition still checks everything again with the expected revision.
    pub fn next_step(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        let st = &c["estado"];
        let state = s(st, "estado");
        let revision = st["revisao"].as_i64().unwrap_or(0);
        let author = arr(st, "historico")
            .iter()
            .find(|h| s(h, "operacao") == "criar")
            .and_then(|h| h.get("por").cloned())
            .unwrap_or(Value::Null);
        let approval = &st["aprovacao"];
        let approval_valid = require_approval(&c).is_ok();
        let blocker = |code: &str, message: String, items: Value| json!({"code": code, "message": message, "items": items});
        let guard = |result: Result<()>| {
            result
                .err()
                .map(|error| blocker(&error.code, error.message, json!([])))
        };
        let mut blockers: Vec<Value> = Vec::new();
        // informational only: approval, verification, pending tasks and scenarios without evidence never block
        let mut notes: Vec<Value> = Vec::new();
        if !approval_valid && FINAL.iter().all(|f| *f != state) {
            notes.push(blocker(
                "APROVACAO_AUSENTE",
                format!("revision {revision} has no human approval recorded"),
                json!([]),
            ));
        }
        let (action, human) = match state {
            "proposta" => {
                blockers.extend(guard(self.require_dependencies(&c)));
                blockers.extend(guard(
                    self.require_no_blocking(&c, "start the implementation"),
                ));
                ("start", false)
            }
            "em-implementacao" => {
                let m = conformance::matrix(&self.root, &c["contrato"], st);
                let tasks = strs(&m, "tarefasPendentes");
                if !tasks.is_empty() {
                    notes.push(blocker(
                        "TAREFA_PENDENTE",
                        format!("{} required task(s) not done", tasks.len()),
                        json!(tasks),
                    ));
                }
                let no_proof = strs(&m, "semProva");
                if !no_proof.is_empty() {
                    notes.push(blocker(
                        "CENARIO_SEM_EVIDENCIA",
                        format!(
                            "{} required scenario(s) without approved evidence",
                            no_proof.len()
                        ),
                        json!(no_proof),
                    ));
                }
                if st["verificacao"].get("hash") != st.get("hash") {
                    notes.push(blocker(
                        "VERIFICACAO_AUSENTE",
                        format!("revision {revision} has no verification recorded"),
                        json!([]),
                    ));
                }
                // concluding consolidates the deltas: the dependencies, the conflicts and the specs must allow it
                blockers.extend(guard(self.require_dependencies(&c)));
                blockers.extend(guard(self.require_no_blocking(&c, "conclude")));
                let specs = self.read_specs()?;
                let (_, problems) = model::simulate(&specs, &c["contrato"], &self.now, &self.by);
                blockers.extend(guard(refuse(&problems)));
                ("archive", false)
            }
            _ => ("none", false),
        };
        Ok(json!({
            "id": cid,
            "state": state,
            "revision": revision,
            "hash": st["hash"],
            "author": author,
            "approval": if approval.is_null() { Value::Null } else {
                json!({"revision": approval["revisao"], "by": approval["aprovadoPor"], "valid": approval_valid})
            },
            "dependencies": strs(&c["contrato"], "dependencias"),
            "action": action,
            "human": human,
            "allowed": action != "none" && blockers.is_empty(),
            "blockers": blockers,
            "notes": notes,
        }))
    }

    /// How the specs would look if the Change were consolidated now (writes nothing).
    pub fn simulation(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        let specs = self.effective_specs(&c["contrato"])?;
        let (new, problems) = model::simulate(&specs, &c["contrato"], &self.now, "simulacao");
        let mut keys: Vec<&String> = new.keys().collect();
        keys.sort();
        let list: Vec<Value> = if problems.is_empty() {
            keys.iter().map(|k| new[k.as_str()].clone()).collect()
        } else {
            vec![]
        };
        Ok(
            json!({"id": cid, "revision": c["estado"]["revisao"], "problems": problems, "specs": list}),
        )
    }

    // ------------------------------------------------------------------ lifecycle

    fn change_phase(&self, state: &mut Value, phase: Option<Value>) -> bool {
        let previous = state.get("fase").cloned().filter(|f| !f.is_null());
        if previous == phase {
            return false;
        }
        match &phase {
            None => {
                state.as_object_mut().unwrap().shift_remove("fase");
            }
            Some(f) => state["fase"] = f.clone(),
        }
        let pid = |p: &Option<Value>| p.as_ref().map(|x| x["id"].clone()).unwrap_or(Value::Null);
        self.record(
            state,
            "fase",
            vec![("faseAnterior", pid(&previous)), ("fase", pid(&phase))],
        );
        true
    }

    /// Sets (or removes, with null) the planning phase in any state, without a new revision or invalidating approval.
    pub fn set_phase(&mut self, cid: &str, phase: &Value) -> Result<Value> {
        let phase = model::normalize_phase(phase, "fase")?;
        let mut c = self.read_change(cid)?;
        let changed = self.change_phase(&mut c["estado"], phase);
        if changed {
            self.write_change(&mut c, false)?;
            self.journal("phase", cid, Map::new());
        }
        Ok(with(summary(&c, &[]), "changed", changed))
    }

    /// Kept for compatibility: every open Change is already `proposta`; this only checks that the contract and its
    /// presentation are complete (nothing is written).
    pub fn propose(&mut self, cid: &str, revision: Option<i64>) -> Result<Value> {
        let c = self.read_change(cid)?;
        require_state(&c, &["proposta"])?;
        require_revision(&c, revision)?;
        refuse(&self.problems_to_propose(&c)?)?;
        Ok(with(summary(&c, &[]), "alreadyProposed", true))
    }

    /// Records the human approval of this revision (obtained in the conversation; the agent only records it).
    /// The approval is a record shown as a label: it never moves the Change nor gates any other operation.
    pub fn approve(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        approved_by: Option<&str>,
        confirmation: Option<&str>,
    ) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        let (name, phrase) =
            conformance::human_approval(approved_by, confirmation, &self.by, "aprovadoPor")?;
        if c["estado"]["aprovacao"].get("hash") == c["estado"].get("hash") {
            return Ok(with(
                with(
                    summary(&c, &[]),
                    "approval",
                    c["estado"]["aprovacao"].clone(),
                ),
                "alreadyApproved",
                true,
            ));
        }
        c["estado"]["aprovacao"] = json!({
            "revisao": revision, "hash": c["estado"]["hash"], "aprovadoPor": name, "confirmacao": phrase, "registradoPor": self.by,
            "sessao": self.session, "em": self.now, "canvas": c["manifesto"]["canvas"]["conteudo"],
        });
        let mut st = c["estado"].take();
        self.record(
            &mut st,
            "aprovar",
            vec![("aprovadoPor", name.clone().into())],
        );
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal(
            "approve",
            cid,
            Map::from_iter([("approvedBy".to_string(), Value::from(name))]),
        );
        Ok(with(
            summary(&c, &[]),
            "approval",
            c["estado"]["aprovacao"].clone(),
        ))
    }

    fn require_dependencies(&self, c: &Value) -> Result<()> {
        let mut pending = Vec::new();
        for d in strs(&c["contrato"], "dependencias") {
            if !self.exists(&d) || s(&self.read_change(&d)?["estado"], "estado") != "concluida" {
                pending.push(d);
            }
        }
        if !pending.is_empty() {
            return Err(err(
                "DEPENDENCIA_PENDENTE",
                format!(
                    "Changes this one depends on are not concluded yet: {}",
                    pending.join(", ")
                ),
                "dependencias",
                "",
            ));
        }
        Ok(())
    }

    /// Starts the implementation (apply): `proposta` → `em-implementacao`. Needs the dependencies concluded and no
    /// blocking conflict; approval is not required (it stays a record).
    pub fn start(&mut self, cid: &str, revision: Option<i64>) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &["proposta", "em-implementacao"])?;
        require_revision(&c, revision)?;
        self.require_dependencies(&c)?;
        self.require_no_blocking(&c, "start the implementation")?;
        if s(&c["estado"], "estado") != "em-implementacao" {
            let mut st = c["estado"].take();
            self.transition(&mut st, "em-implementacao", "iniciar", vec![]);
            c["estado"] = st;
            self.write_change(&mut c, false)?;
            self.journal("start", cid, Map::new());
        }
        Ok(summary(&c, &[]))
    }

    /// Execution happens in `em-implementacao`; touching the work clears a verification recorded before it.
    pub fn require_executing(&self, c: &mut Value, operation: &str) -> Result<()> {
        require_state(c, &["em-implementacao"])?;
        if truthy(c["estado"].get("verificacao")) {
            c["estado"]["verificacao"] = Value::Null;
            let mut st = c["estado"].take();
            self.record(
                &mut st,
                operation,
                vec![("nota", "verification invalidated".into())],
            );
            c["estado"] = st;
        }
        Ok(())
    }

    /// Operational progress: keeps the revision and the approval.
    pub fn update_task(
        &mut self,
        cid: &str,
        tid: &str,
        status: &str,
        revision: Option<i64>,
        note: Option<&str>,
    ) -> Result<Value> {
        if ![
            "pendente",
            "em-andamento",
            "concluida",
            "bloqueada",
            "falhou",
        ]
        .contains(&status)
        {
            return Err(err(
                "STATUS_INVALIDO",
                format!("invalid status: {status:?}"),
                "status",
                "Use pendente, em-andamento, concluida, bloqueada or falhou",
            ));
        }
        let mut c = self.read_change(cid)?;
        require_revision(&c, revision)?;
        let t = task_of(&c, tid)?.clone();
        let op = c["estado"]["tarefas"][tid].clone();
        if s(&op, "status") == status {
            return Ok(with(
                with(with(summary(&c, &[]), "task", tid), "status", status),
                "unchanged",
                true,
            ));
        }
        self.require_executing(&mut c, "tarefa")?;
        if truthy(op.get("lease")) {
            return Err(err(
                "TAREFA_DESPACHADA",
                format!("task {tid} is dispatched to {}", s(&op["lease"], "agente")),
                "tarefa",
                "Record the result through the orchestrator (baak_orchestrate_result)",
            ));
        }
        let missing = pending_dependencies(&c, &t);
        if (status == "em-andamento" || status == "concluida") && !missing.is_empty() {
            return Err(err(
                "DEPENDENCIA_PENDENTE",
                format!("task {tid} depends on: {}", missing.join(", ")),
                "tarefa",
                "",
            ));
        }
        let entry = &mut c["estado"]["tarefas"][tid];
        entry["status"] = status.into();
        entry["atualizadoEm"] = self.now.clone().into();
        entry["atualizadoPor"] = self.by.clone().into();
        if let Some(n) = note.filter(|n| !n.is_empty()) {
            self.require_no_secret(&json!({"nota": n}), "note")?;
            c["estado"]["tarefas"][tid]["nota"] = n.chars().take(2000).collect::<String>().into();
        }
        let mut st = c["estado"].take();
        self.record(
            &mut st,
            "tarefa",
            vec![
                ("tarefa", tid.into()),
                ("status", status.into()),
                ("nota", note.map(Value::from).unwrap_or(Value::Null)),
            ],
        );
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal(
            "task",
            cid,
            Map::from_iter([
                ("task".to_string(), Value::from(tid)),
                ("status".to_string(), Value::from(status)),
            ]),
        );
        Ok(with(with(summary(&c, &[]), "task", tid), "status", status))
    }

    /// Level override before execution: by the user (with approvedBy) or by the orchestrator, always with a reason.
    #[allow(clippy::too_many_arguments)]
    pub fn reclassify(
        &mut self,
        cid: &str,
        tid: &str,
        level: &str,
        reason: &str,
        revision: Option<i64>,
        approved_by: Option<&str>,
        confirmation: Option<&str>,
    ) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        task_of(&c, tid)?;
        let mut op = c["estado"]["tarefas"][tid].clone();
        if truthy(op.get("lease")) || matches!(s(&op, "status"), "despachada" | "concluida") {
            return Err(err(
                "TAREFA_EM_EXECUCAO",
                format!(
                    "task {tid} is already {}: the level only changes before execution",
                    s(&op, "status")
                ),
                "tarefa",
                "",
            ));
        }
        let info = classification::classify(
            &json!({"nivel": level, "justificativa": reason, "criterios": op.get("criterios").cloned().unwrap_or(Value::Null)}),
        )?;
        let (mut extra, mut origin) = (vec![], "orquestrador");
        if approved_by.is_some() || confirmation.is_some() {
            let (name, phrase) =
                conformance::human_approval(approved_by, confirmation, &self.by, "aprovadoPor")?;
            extra = vec![
                ("decididoPor", Value::from(name)),
                ("confirmacao", Value::from(phrase)),
            ];
            origin = "usuario";
        } else if s(&op, "origemNivel") == "usuario" && s(&op, "nivel") != level {
            return Err(err(
                "OVERRIDE_DO_USUARIO",
                "the level was chosen by the user; only the user can change it",
                "nivel",
                "Ask for the decision and pass approvedBy and confirmation",
            ));
        }
        if self.apply_level(&mut op, &info, origin, extra) {
            c["estado"]["tarefas"][tid] = op;
            let mut st = c["estado"].take();
            self.record(
                &mut st,
                "reclassificar",
                vec![
                    ("tarefa", tid.into()),
                    ("nivel", level.into()),
                    ("nota", reason.into()),
                    ("origem", origin.into()),
                ],
            );
            c["estado"] = st;
            self.write_change(&mut c, false)?;
            self.journal("reclassify", cid, Map::new());
        }
        Ok(with(
            with(with(summary(&c, &[]), "task", tid), "level", level),
            "origin",
            origin,
        ))
    }

    pub fn record_evidence(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        data: &Value,
        executed: Option<&conformance::Executed>,
    ) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &["em-implementacao"])?;
        require_revision(&c, revision)?;
        let ev = conformance::build_evidence(
            &self.root,
            &c["contrato"],
            &c["estado"],
            data,
            &self.by,
            &self.session,
            self.now_ts,
            executed,
        )?;
        c["estado"]["evidencias"]
            .as_array_mut()
            .unwrap()
            .push(ev.clone());
        let mut st = c["estado"].take();
        self.record(
            &mut st,
            "evidencia",
            vec![
                ("evidencia", ev["id"].clone()),
                ("cenario", ev["cenario"].clone()),
                ("resultado", ev["resultado"].clone()),
            ],
        );
        c["estado"] = st;
        if truthy(c["estado"].get("verificacao"))
            && conformance::matrix(&self.root, &c["contrato"], &c["estado"])["verificavel"] != true
        {
            c["estado"]["verificacao"] = Value::Null;
            let mut st = c["estado"].take();
            self.record(
                &mut st,
                "evidencia",
                vec![("nota", "verification invalidated".into())],
            );
            c["estado"] = st;
        }
        self.write_change(&mut c, false)?;
        self.journal(
            "evidence",
            cid,
            Map::from_iter([("scenario".to_string(), ev["cenario"].clone())]),
        );
        Ok(with(summary(&c, &[]), "evidence", ev))
    }

    /// Evaluates the conformance matrix and records the result (a label: it never moves the Change). Approved only
    /// with every task done and every scenario proved; a failed verification is recorded and returned as
    /// `Ok(Err(..))` so the audit entry is committed.
    pub fn verify(
        &mut self,
        cid: &str,
        revision: Option<i64>,
    ) -> Result<std::result::Result<Value, BaakError>> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &["em-implementacao"])?;
        require_revision(&c, revision)?;
        let m = conformance::matrix(&self.root, &c["contrato"], &c["estado"]);
        let ok = m["verificavel"] == true;
        let result = json!({"revisao": revision, "hash": c["estado"]["hash"], "em": self.now, "por": self.by, "sessao": self.session,
            "resumo": m["resumo"], "resultado": if ok { "aprovado" } else { "reprovado" }});
        let mut st = c["estado"].take();
        st["verificacao"] = if ok { result } else { Value::Null };
        self.record(
            &mut st,
            "verificar",
            vec![(
                "resultado",
                if ok { "aprovado" } else { "reprovado" }.into(),
            )],
        );
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal(
            "verify",
            cid,
            Map::from_iter([(
                "result".to_string(),
                Value::from(if ok { "approved" } else { "rejected" }),
            )]),
        );
        if !ok {
            let mut missing: Vec<String> = strs(&m, "tarefasPendentes")
                .iter()
                .map(|t| format!("pending task: {t}"))
                .collect();
            let no_proof = strs(&m, "semProva");
            missing.extend(
                arr(&m, "cenarios")
                    .iter()
                    .filter(|x| no_proof.iter().any(|r| r == s(x, "ref")))
                    .map(|x| format!("{}: {}", s(x, "ref"), s(x, "estado"))),
            );
            let shown: Vec<String> = missing.into_iter().take(8).collect();
            return Ok(Err(err(
                "VERIFICACAO_REPROVADA",
                format!("the Change is not verified: {}", shown.join("; ")),
                "conformidade",
                "Finish the tasks and record evidence for each scenario",
            )
            .with("matrix", m)));
        }
        Ok(Ok(with(
            with(
                summary(&c, &[]),
                "verification",
                c["estado"]["verificacao"].clone(),
            ),
            "matrix",
            m,
        )))
    }

    /// Concludes the Change: `em-implementacao` → `concluida`, consolidating the deltas into the specs in one
    /// transaction (repeating it changes nothing). Approval, verification and pending tasks do not gate it; the
    /// dependencies must be concluded, no conflict may block and the consolidation must apply to the current specs.
    pub fn archive(
        &mut self,
        cid: &str,
        revision: Option<i64>,
    ) -> Result<std::result::Result<Value, BaakError>> {
        let mut c = self.read_change(cid)?;
        if s(&c["estado"], "estado") == "concluida" {
            return Ok(Ok(with(
                with(
                    summary(&c, &[]),
                    "consolidation",
                    c["estado"]["consolidacao"].clone(),
                ),
                "alreadyArchived",
                true,
            )));
        }
        require_state(&c, &["em-implementacao"])?;
        require_revision(&c, revision)?;
        self.require_dependencies(&c)?;
        self.require_no_blocking(&c, "conclude")?;
        let specs = self.read_specs()?;
        let (new, problems) = model::simulate(&specs, &c["contrato"], &self.now, &self.by);
        refuse(&problems)?;
        let mut before = Map::new();
        for d in arr(&c["contrato"], "deltas") {
            if let Some(r) = model::requirement_of(specs.get(s(d, "capacidade")), s(d, "requisito"))
            {
                before.insert(s(d, "id").into(), r.clone());
            }
        }
        for spec in new.values() {
            self.write_spec(spec)?;
        }
        let mut trace = self.read_registry("rastreabilidade")?;
        for d in arr(&c["contrato"], "deltas") {
            if s(d, "operacao") == "remover" {
                trace
                    .as_object_mut()
                    .unwrap()
                    .shift_remove(&model::requirement_ref(
                        s(d, "capacidade"),
                        s(d, "requisito"),
                    ));
            }
        }
        for (r, mut info) in conformance::consolidated_trace(
            &self.root,
            &self.remap(&c["contrato"]),
            &c["estado"],
            &self.graph,
            &self.now,
        ) {
            let previous = trace.get(&r).cloned().unwrap_or(json!({}));
            if arr(&info, "fontes").is_empty() {
                info["fontes"] = previous.get("fontes").cloned().unwrap_or(json!([]));
            }
            if arr(&info, "nos").is_empty() {
                info["nos"] = previous.get("nos").cloned().unwrap_or(json!([]));
            }
            trace[r.as_str()] = info;
        }
        self.write_registry("rastreabilidade", &trace);
        let mut caps: Vec<&String> = new.keys().collect();
        caps.sort();
        let spec_revs: Map<String, Value> = caps
            .iter()
            .map(|k| ((*k).clone(), new[k.as_str()]["revisao"].clone()))
            .collect();
        c["estado"]["consolidacao"] = json!({"em": self.now, "por": self.by, "sessao": self.session, "revisao": revision, "antes": before, "specs": spec_revs});
        // what the work may have made stale (informative, never blocks): changes#revisao-apos-conclusao
        c["estado"]["revisao"] = self.review_list(&c)?;
        let mut st = c["estado"].take();
        self.transition(&mut st, "concluida", "concluir", vec![]);
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal("archive", cid, Map::new());
        Ok(Ok(with(
            with(
                summary(&c, &[]),
                "consolidation",
                c["estado"]["consolidacao"].clone(),
            ),
            "review",
            c["estado"]["revisao"].clone(),
        )))
    }

    pub fn cancel(&mut self, cid: &str, reason: &str) -> Result<Value> {
        if reason.trim().is_empty() {
            return Err(err(
                "MOTIVO_AUSENTE",
                "say why the Change is cancelled",
                "motivo",
                "",
            ));
        }
        let mut c = self.read_change(cid)?;
        if s(&c["estado"], "estado") == "cancelada" {
            return Ok(with(summary(&c, &[]), "alreadyCancelled", true));
        }
        require_state(
            &c,
            &STATES
                .iter()
                .copied()
                .filter(|e| *e != "concluida")
                .collect::<Vec<_>>(),
        )?;
        self.require_no_secret(&json!({"motivo": reason}), "reason")?;
        if let Some(tasks) = c["estado"]["tarefas"].as_object_mut() {
            for op in tasks.values_mut() {
                if let Some(o) = op.as_object_mut() {
                    o.shift_remove("lease");
                }
            }
        }
        let mut st = c["estado"].take();
        self.transition(
            &mut st,
            "cancelada",
            "cancelar",
            vec![(
                "nota",
                reason.trim().chars().take(2000).collect::<String>().into(),
            )],
        );
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal("cancel", cid, Map::new());
        Ok(summary(&c, &[]))
    }

    // ------------------------------------------------------------------ rebase and conflicts

    /// Moves the Change to the current baseline with an explicit decision for each divergent delta.
    /// `resolutions`: `{deltaId: {acao: manter|substituir|descartar, justificativa, delta?}}`.
    pub fn rebase(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        resolutions: &Value,
        canvas: Option<Value>,
    ) -> Result<Value> {
        let c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        let mut contract = c["contrato"].clone();
        let specs = self.effective_specs(&contract)?;
        let mut divergent: Vec<(String, Value)> = Vec::new();
        for d in arr(&contract, "deltas") {
            let spec = specs.get(s(d, "capacidade"));
            let r = model::requirement_of(spec, s(d, "requisito"));
            if s(d, "operacao") == "adicionar" {
                if r.is_some()
                    || spec.is_some_and(|sp| {
                        arr(sp, "removidos")
                            .iter()
                            .any(|x| s(x, "id") == s(d, "requisito"))
                    })
                {
                    divergent.push((s(d, "id").into(), Value::Null));
                }
            } else {
                let base = d.get("base").cloned().unwrap_or(json!({}));
                if r.is_none_or(|r| {
                    base.get("hash") != r.get("hash") || base.get("revisao") != r.get("revisao")
                }) {
                    divergent.push((s(d, "id").into(), r.cloned().unwrap_or(Value::Null)));
                }
            }
        }
        if divergent.is_empty() {
            return Err(err(
                "REBASE_DESNECESSARIO",
                "no delta diverges from the current baseline",
                "deltas",
                "",
            ));
        }
        let empty = Map::new();
        let res = resolutions.as_object().unwrap_or(&empty);
        let ids: Vec<&String> = divergent.iter().map(|(k, _)| k).collect();
        let mut missing: Vec<&String> = ids
            .iter()
            .copied()
            .filter(|k| !res.contains_key(*k))
            .collect();
        missing.sort();
        let mut extra: Vec<&String> = res.keys().filter(|k| !ids.contains(k)).collect();
        extra.sort();
        if !missing.is_empty() || !extra.is_empty() {
            let list = if missing.is_empty() { extra } else { missing };
            return Err(err(
                "REBASE_SEM_RESOLUCAO",
                format!(
                    "give one resolution for each divergent delta (and only them): {}",
                    list.iter()
                        .map(|s| s.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
                "resolucoes",
                "acao: manter, substituir (with 'delta') or descartar; always with a justification",
            )
            .with(
                "divergent",
                Value::Object(divergent.iter().cloned().collect()),
            ));
        }
        let mut new_deltas = Vec::new();
        let mut notes = Vec::new();
        for d in arr(&contract, "deltas") {
            let id = s(d, "id").to_string();
            let Some((_, current)) = divergent.iter().find(|(k, _)| *k == id) else {
                new_deltas.push(d.clone());
                continue;
            };
            let r = &res[&id];
            let action = r.get("acao").and_then(Value::as_str).unwrap_or("");
            let why = r
                .get("justificativa")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if !["manter", "substituir", "descartar"].contains(&action) || why.is_empty() {
                return Err(err(
                    "REBASE_SEM_RESOLUCAO",
                    "each resolution needs acao and justificativa",
                    &format!("resolucoes.{id}"),
                    "",
                ));
            }
            notes.push(format!("{id}: {action} — {why}"));
            if action == "descartar" {
                continue;
            }
            let mut nd = if action == "manter" {
                if current.is_null() {
                    return Err(err(
                        "REBASE_IMPOSSIVEL",
                        format!(
                            "{id}: cannot keep it (requirement missing or identity already used); replace or discard it"
                        ),
                        &format!("resolucoes.{id}"),
                        "",
                    ));
                }
                d.clone()
            } else {
                let Some(o) = r.get("delta").and_then(Value::as_object) else {
                    return Err(err(
                        "REBASE_SEM_RESOLUCAO",
                        "'substituir' requires the new delta in 'delta'",
                        &format!("resolucoes.{id}.delta"),
                        "",
                    ));
                };
                let mut o = o.clone();
                o.insert("id".into(), id.clone().into());
                Value::Object(o)
            };
            nd.as_object_mut().unwrap().shift_remove("base");
            if s(&nd, "operacao") != "adicionar"
                && let Some(rq) =
                    model::requirement_of(specs.get(s(&nd, "capacidade")), s(&nd, "requisito"))
            {
                nd["base"] = json!({"revisao": rq["revisao"], "hash": rq["hash"]});
            }
            new_deltas.push(nd);
        }
        contract["deltas"] = new_deltas.into();
        let contract = model::normalize_contract(&contract, true)?;
        self.require_no_secret(&contract, "change.toon")?;
        let canvas = match canvas {
            Some(cv) => cv,
            None => {
                let hash = model::contract_hash(&contract)?;
                presentation::update(
                    Some(&c["canvas"]).filter(|x| !x.is_null()),
                    &contract,
                    c["estado"]["revisao"].as_i64().unwrap_or(0) + 1,
                    &hash,
                    &self.nodes,
                )
            }
        };
        self.publish_revision(
            c,
            contract,
            Some(canvas),
            &Value::Null,
            Some(notes.join("; ")),
            "rebase",
        )
    }

    /// Explicit resolution: says which Change goes first. The other stays blocked until a rebase or cancellation.
    pub fn resolve_conflict(
        &mut self,
        cid: &str,
        conflict: &str,
        precedent: &str,
        justification: &str,
        approved_by: Option<&str>,
        confirmation: Option<&str>,
    ) -> Result<Value> {
        let c = self.read_change(cid)?;
        let Some(item) = self
            .conflicts_of(&c, None)?
            .into_iter()
            .find(|x| s(x, "id") == conflict)
        else {
            return Err(err(
                "CONFLITO_INEXISTENTE",
                format!("conflict not found in this revision: {conflict}"),
                "conflito",
                "List them with baak_change_conflicts",
            ));
        };
        if s(&item, "tipo") == "baseline-divergente" {
            return Err(err(
                "CONFLITO_EXIGE_REBASE",
                "a divergent baseline is only resolved by an explicit rebase",
                "conflito",
                "Use baak_change_rebase",
            ));
        }
        let mut involved = vec![cid.to_string()];
        involved.extend(strs(&item, "outras"));
        if !involved.iter().any(|x| x == precedent) {
            return Err(err(
                "RESOLUCAO_INVALIDA",
                format!(
                    "the precedent must be one of the Changes in conflict: {}",
                    involved.join(", ")
                ),
                "precedente",
                "",
            ));
        }
        if justification.trim().is_empty() {
            return Err(err(
                "RESOLUCAO_INVALIDA",
                "the resolution needs a justification",
                "justificativa",
                "",
            ));
        }
        self.require_no_secret(&json!({"j": justification}), "justification")?;
        let j: String = justification.trim().chars().take(2000).collect();
        let mut entry = json!({"precedente": precedent, "justificativa": j, "tipo": item["tipo"], "changes": involved, "por": self.by, "sessao": self.session, "em": self.now});
        if approved_by.is_some() || confirmation.is_some() {
            let (name, phrase) =
                conformance::human_approval(approved_by, confirmation, &self.by, "aprovadoPor")?;
            entry["aprovadoPor"] = name.into();
            entry["confirmacao"] = phrase.into();
        }
        let mut registry = self.read_registry("conflitos")?;
        registry[conflict] = entry.clone();
        self.write_registry("conflitos", &registry);
        for other in &involved {
            let mut o = if other == cid {
                c.clone()
            } else {
                self.read_change(other)?
            };
            let mut st = o["estado"].take();
            self.record(
                &mut st,
                "resolver-conflito",
                vec![
                    ("conflito", conflict.into()),
                    ("precedente", precedent.into()),
                    ("nota", j.clone().into()),
                ],
            );
            o["estado"] = st;
            self.write_change(&mut o, false)?;
        }
        self.journal(
            "resolve-conflict",
            cid,
            Map::from_iter([("conflict".to_string(), Value::from(conflict))]),
        );
        Ok(json!({"id": cid, "conflict": conflict, "resolution": entry}))
    }

    // ------------------------------------------------------------------ reads

    pub fn get(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        Ok(
            json!({"summary": summary(&c, &[]), "contrato": c["contrato"], "estado": c["estado"], "manifesto": c["manifesto"], "canvas": c["canvas"]}),
        )
    }

    /// The canvas resolved from the canonical source (what a reader shows).
    pub fn resolved_canvas(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        if c["canvas"].is_null() {
            return Err(err(
                "APRESENTACAO_AUSENTE",
                "the Change has no published canvas",
                "canvas",
                "Publish it with baak_change_publish_canvas",
            ));
        }
        let (specs, imp, conf, matrix) = self.reports(&c, true)?;
        let ctx = presentation::Context {
            contract: &c["contrato"],
            state: &c["estado"],
            revision: c["estado"]["revisao"].as_i64().unwrap_or(0),
            hash: s(&c["estado"], "hash"),
            specs: &specs,
            nodes: &self.nodes,
            impact: imp,
            conflicts: conf,
            conformance: matrix,
        };
        Ok(
            json!({"summary": summary(&c, &[]), "canvas": baak_core::locale::scoped(crate::harness::setup::request_locale(), || presentation::resolve(&c["canvas"], &ctx))}),
        )
    }

    pub fn impact(&self, cid: &str, depth: Option<i64>) -> Result<Value> {
        let c = self.read_change(cid)?;
        let specs = self.effective_specs(&c["contrato"])?;
        let trace = self.remap(&self.read_registry("rastreabilidade")?);
        let mut result = impact::analyze(
            &self.remap(&c["contrato"]),
            c["estado"]["revisao"].as_i64().unwrap_or(0),
            s(&c["estado"], "hash"),
            &self.remap_specs(&specs),
            &self.graph,
            &trace,
            depth,
            Some(&self.root),
            self.now_ts,
        );
        let legacy = self.presentation_impact(&c, &specs, depth)?;
        if let Some(files) = result["arquivos"].as_array_mut() {
            for file in files {
                if let Some(original) = arr(&legacy, "arquivos")
                    .iter()
                    .find(|original| original["arquivo"] == file["arquivo"])
                {
                    file["via"] = original["via"].clone();
                }
            }
        }
        if let Some(entities) = result["entidades"].as_array_mut() {
            for entity in entities {
                if let Some(original) = arr(&legacy, "entidades").iter().find(|original| {
                    let id = s(original, "id");
                    self.id_map.get(id).map_or(id, String::as_str) == s(entity, "id")
                }) {
                    entity["motivo"] = original["motivo"].clone();
                }
            }
        }
        Ok(result)
    }

    pub fn conflicts(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        let specs = self.effective_specs(&c["contrato"])?;
        let items = self.conflicts_of(&c, Some(&specs))?;
        Ok(
            json!({"id": cid, "revision": c["estado"]["revisao"], "blocked": items.iter().any(|x| x["bloqueia"] == true), "conflicts": items}),
        )
    }

    pub fn conformance(&self, cid: &str) -> Result<Value> {
        let c = self.read_change(cid)?;
        Ok(conformance::matrix(
            &self.root,
            &c["contrato"],
            &c["estado"],
        ))
    }

    pub fn drift(&self) -> Result<Value> {
        let specs = self.remap_specs(&self.read_specs()?);
        Ok(conformance::drift(
            &self.root,
            &specs,
            &self.remap(&self.read_registry("rastreabilidade")?),
            &self.graph,
            self.now_ts,
        ))
    }
}

impl Baak {
    /// Next authorized step of a Change and its blockers (read-only; see `Tx::next_step`).
    pub async fn change_next(&self, project: &str, cid: &str) -> Result<Value> {
        self.changes_read(project, |tx| tx.next_step(cid)).await
    }

    /// Roadmap grouped by phase; this is read-only and never infers phases.
    pub async fn roadmap(&self, project: &str, include_cancelled: bool) -> Result<Value> {
        self.changes_read(project, |tx| tx.roadmap(include_cancelled))
            .await
    }

    /// Index of the project's Changes read from the normative documents only (no graph load, no `projectTasks`).
    pub async fn changes_listing(&self, project: &str) -> Result<Vec<Value>> {
        self.load_change_tx(project, &WriteMeta::default(), false, true)
            .await?
            .index(&[])
    }

    /// Operational state of a Work item (project task `id`) for agents and hooks: its linked Changes from the
    /// normative index (one read, no graph load: `graph` is the caller's), in implementation first, and the next step
    /// of the featured one (the open Change updated most recently, implementation before proposal). `None` when the
    /// Work item has no record and no Change.
    pub(crate) async fn work_state(
        &self,
        project: &str,
        graph: &Graph,
        id: &str,
    ) -> Result<Option<Value>> {
        let record = graph.tasks.get(id);
        let linked = baak_core::tasks::linked_changes(graph, id);
        if record.is_none() && linked.is_empty() {
            return Ok(None);
        }
        let state = record.map(|r| json!(r.state));
        let url = crate::viewer::work_path(project, id);
        let mut out = json!({"id": id, "state": state, "url": url, "changes": [], "featured": null, "missing": []});
        if linked.is_empty() {
            return Ok(Some(out));
        }
        let tx = self
            .load_change_tx(project, &WriteMeta::default(), false, true)
            .await?;
        let index = tx.index(&[])?;
        let rank = |st: &str| match st {
            "em-implementacao" => 0,
            "proposta" => 1,
            "concluida" => 2,
            _ => 3,
        };
        let mut rows: Vec<&Value> = Vec::new();
        let mut missing = Vec::new();
        for cid in &linked {
            match index.iter().find(|e| s(e, "id") == cid) {
                Some(row) => rows.push(row),
                None => missing.push(cid.clone()),
            }
        }
        rows.sort_by(|a, b| {
            rank(s(a, "estado"))
                .cmp(&rank(s(b, "estado")))
                .then_with(|| s(b, "atualizadoEm").cmp(s(a, "atualizadoEm")))
                .then_with(|| s(a, "id").cmp(s(b, "id")))
        });
        let changes: Vec<Value> = rows
            .iter()
            .map(|r| {
                json!({"id": r["id"], "title": r["titulo"], "goal": r["objetivo"], "state": r["estado"],
                    "revision": r["revisao"], "tasks": {"total": r["tarefas"]["total"], "completed": r["tarefas"]["concluidas"]},
                    "blockingConflicts": r["conflitosBloqueantes"]})
            })
            .collect();
        if let Some(f) = rows.iter().find(|r| rank(s(r, "estado")) < 2) {
            let fid = s(f, "id");
            let next = tx.next_step(fid)?;
            let codes = |k: &str| -> Vec<Value> {
                arr(&next, k)
                    .iter()
                    .map(|b| json!({"code": b["code"], "message": b["message"]}))
                    .collect()
            };
            out["featured"] = json!({"id": fid, "title": f["titulo"], "state": f["estado"],
                "tasks": {"total": f["tarefas"]["total"], "completed": f["tarefas"]["concluidas"]},
                "next": {"action": next["action"], "allowed": next["allowed"], "blockers": codes("blockers"), "notes": codes("notes")}});
        }
        out["changes"] = json!(changes);
        out["missing"] = json!(missing);
        Ok(Some(out))
    }

    /// IDs of the project's Changes, read from the normative documents only (no graph load).
    pub async fn change_ids(&self, project: &str) -> Result<Vec<String>> {
        Ok(self
            .load_change_tx(project, &WriteMeta::default(), false, true)
            .await?
            .change_ids())
    }

    pub async fn changes_index_and_roadmap(
        &self,
        project: &str,
        states: &[String],
    ) -> Result<(Vec<Value>, Value)> {
        let tx = self
            .load_change_tx(project, &WriteMeta::default(), false, true)
            .await?;
        let all = tx.all_changes()?;
        Ok((tx.index_for(&all, states)?, tx.roadmap_for(&all, true)?))
    }
    async fn change_tx(
        &self,
        project: &str,
        meta: &WriteMeta,
        secret_confirmed: bool,
    ) -> Result<Tx> {
        self.load_change_tx(project, meta, secret_confirmed, false)
            .await
    }

    async fn load_change_tx(
        &self,
        project: &str,
        meta: &WriteMeta,
        secret_confirmed: bool,
        listing: bool,
    ) -> Result<Tx> {
        // Index and roadmap use normative documents and the root for verification.
        let graph = async {
            if listing {
                Ok((Graph::default(), self.project(project).await?.revision))
            } else {
                self.graph(project).await
            }
        };
        let ids = async {
            if listing {
                Ok(Default::default())
            } else {
                self.id_map(project).await
            }
        };
        let documents = |kind| async move {
            self.store
                .current_documents(project, kind)
                .await
                .map_err(store_error)
        };
        let ((graph, revision), root, id_map, specs, changes, registry) = tokio::try_join!(
            graph,
            self.root(project),
            ids,
            documents(NORM_KINDS[0]),
            documents(NORM_KINDS[1]),
            documents(NORM_KINDS[2]),
        )?;
        let docs = specs
            .into_iter()
            .chain(changes)
            .chain(registry)
            .filter(|d| !is_history(&d.meta.id))
            .map(|d| (d.meta.id, d.body))
            .collect();
        let now_ts = time::now();
        let nodes = graph
            .nodes
            .iter()
            .map(|n| n.id.clone())
            .chain(id_map.keys().cloned())
            .collect();
        Ok(Tx {
            project: project.into(),
            root,
            graph,
            nodes,
            id_map,
            revision,
            docs,
            writes: BTreeMap::new(),
            now: time::format(now_ts),
            now_ts,
            by: meta.by.clone().unwrap_or_default(),
            session: meta
                .session
                .clone()
                .or_else(|| std::env::var("BAAK_SESSION").ok())
                .unwrap_or_default(),
            secret_confirmed,
            journal: Vec::new(),
            task: meta.task.clone().filter(|t| !t.trim().is_empty()),
            graph_before: None,
            listing,
        })
    }

    /// Adds the semantic diff to a stale-revision error (it needs the history, read outside the transaction).
    async fn enrich(&self, project: &str, mut e: BaakError) -> BaakError {
        let Some(extra) = e.extra.as_mut() else {
            return e;
        };
        let cid = extra.shift_remove("_change");
        let asked = extra.shift_remove("_asked");
        if let (Some(Value::String(cid)), Some(asked)) = (cid, asked) {
            let old = self
                .store
                .get_document(
                    project,
                    "legacy/changes",
                    &format!("changes/{cid}/historico/{asked}/change.toon"),
                )
                .await
                .ok()
                .flatten();
            let cur = self
                .store
                .get_document(
                    project,
                    "legacy/changes",
                    &format!("changes/{cid}/change.toon"),
                )
                .await
                .ok()
                .flatten();
            if let (Some(old), Some(cur)) = (old, cur)
                && let (Ok(a), Ok(b)) = (toon::decode(&old.body), toon::decode(&cur.body))
            {
                extra.insert("diff".into(), model::diff_contracts(&a, &b).into());
            }
        }
        e
    }

    /// Read-only access to the normative documents of a project.
    pub async fn changes_read<T>(
        &self,
        project: &str,
        f: impl FnOnce(&Tx) -> Result<T>,
    ) -> Result<T> {
        let tx = self
            .change_tx(project, &WriteMeta::default(), false)
            .await?;
        f(&tx)
    }

    /// One Change transaction: load, run `f`, commit the documents with the project revision; retried on conflict.
    pub async fn changes_write<T>(
        &self,
        project: &str,
        meta: &WriteMeta,
        secret_confirmed: bool,
        mut f: impl FnMut(&mut Tx) -> Result<T>,
    ) -> Result<T> {
        if meta.by.as_deref().is_none_or(|b| b.trim().is_empty()) {
            return Err(BaakError::new("AUTHOR_MISSING", "who writes is unknown")
                .at("by")
                .hint("pass 'by' or set BAAK_AGENT"));
        }
        for attempt in 1..=MAX_ATTEMPTS {
            let mut tx = self.change_tx(project, meta, secret_confirmed).await?;
            let out = match f(&mut tx) {
                Ok(o) => o,
                Err(e) => return Err(self.enrich(project, e).await),
            };
            let graph_changes = tx
                .graph_before
                .as_ref()
                .map(|before| ChangeSet::between(before, &tx.graph))
                .unwrap_or_default();
            if tx.writes.is_empty() && graph_changes.upsert_tasks.is_empty() {
                return Ok(out);
            }
            let cs = ChangeSet {
                upsert_tasks: graph_changes.upsert_tasks,
                put_documents: tx
                    .writes
                    .iter()
                    .map(|(id, body)| DocumentWrite {
                        kind: kind_of(id),
                        id: id.clone(),
                        content_type: content_type(id).into(),
                        body: body.clone(),
                    })
                    .collect(),
                ..Default::default()
            };
            let journal: Vec<JournalEntry> = tx
                .journal
                .iter()
                .map(|(op, cid, fields)| {
                    let mut extra = BTreeMap::new();
                    if !fields.is_empty() {
                        extra.insert("fields".to_string(), Value::Object(fields.clone()));
                    }
                    JournalEntry {
                        at: tx.now_ts,
                        operation: op.clone(),
                        id: cid.clone(),
                        nature: "change".into(),
                        by: meta.by.clone(),
                        session: meta.session.clone(),
                        task: meta.task.clone(),
                        extra,
                    }
                })
                .collect();
            match self.store.commit(project, tx.revision, &cs, &journal).await {
                Ok(_) => return Ok(out),
                Err(StoreError::Conflict { .. }) if attempt < MAX_ATTEMPTS => continue,
                Err(e) => return Err(store_error(e)),
            }
        }
        unreachable!("the last attempt returns")
    }
}

impl Baak {
    /// Runs a test command and records its result as the evidence of one scenario (`baak change
    /// evidence --run`): the scenario must apply to the Change before anything runs, the command
    /// (argument list, no shell) runs inside the project root (or `dir` below it), and the
    /// evidence is the `teste` one the exit code decides (`aprovado` or `falhou`).
    #[allow(clippy::too_many_arguments)]
    pub async fn change_evidence_run(
        &self,
        project: &str,
        meta: &WriteMeta,
        secret_confirmed: bool,
        cid: &str,
        revision: Option<i64>,
        mut data: Value,
        command: &[String],
        dir: Option<&str>,
    ) -> Result<Value> {
        let matrix = self.changes_read(project, |tx| tx.conformance(cid)).await?;
        let scenario = data
            .get("cenario")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let applies = matrix["cenarios"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|row| s(row, "ref") == scenario);
        if !applies {
            return Err(err(
                "CENARIO_NAO_APLICAVEL",
                format!("scenario outside this revision: {scenario:?}"),
                "cenario",
                "",
            ));
        }
        let root = self.root(project).await?;
        let ran =
            conformance::run_command(&root, command, dir, std::time::Duration::from_secs(900))?;
        let exit_code = ran["codigoSaida"].as_i64().unwrap_or(-1) as i32;
        if let Some(object) = data.as_object_mut() {
            object.insert("tipo".into(), "teste".into());
            for (key, from) in [
                ("resultado", "resultado"),
                ("comando", "comando"),
                ("saida", "saida"),
            ] {
                object.insert(key.into(), ran[from].clone());
            }
        }
        let executed = conformance::Executed { exit_code };
        self.changes_write(project, meta, secret_confirmed, |tx| {
            tx.record_evidence(cid, revision, &data, Some(&executed))
        })
        .await
    }
}

impl Baak {
    async fn history_doc(&self, project: &str, id: &str) -> Result<Option<String>> {
        Ok(self
            .store
            .get_document(project, "legacy/changes", id)
            .await
            .map_err(store_error)?
            .map(|d| d.body))
    }

    /// Contract and canvas of a past revision.
    pub async fn change_revision(&self, project: &str, cid: &str, revision: i64) -> Result<Value> {
        check_id(cid)?;
        let base = format!("changes/{cid}/historico/{revision}");
        let Some(text) = self
            .history_doc(project, &format!("{base}/change.toon"))
            .await?
        else {
            return Err(err(
                "REVISAO_INEXISTENTE",
                format!("revision {revision} of {cid} does not exist"),
                "revisao",
                "",
            ));
        };
        let canvas = match self
            .history_doc(project, &format!("{base}/canvas.json"))
            .await?
        {
            Some(b) => serde_json::from_str(&b).unwrap_or(Value::Null),
            None => Value::Null,
        };
        Ok(json!({"contrato": toon::decode(&text)?, "canvas": canvas}))
    }

    /// Semantic differences between two revisions (default: previous → current).
    pub async fn change_diff(
        &self,
        project: &str,
        cid: &str,
        from: Option<i64>,
        to: Option<i64>,
    ) -> Result<Value> {
        let current = self.changes_read(project, |tx| tx.read_change(cid)).await?;
        let cur = current["estado"]["revisao"].as_i64().unwrap_or(1);
        let to = to.unwrap_or(cur);
        let from = from.unwrap_or((to - 1).max(1));
        let a = if from == cur {
            current["contrato"].clone()
        } else {
            self.change_revision(project, cid, from).await?["contrato"].clone()
        };
        let b = if to == cur {
            current["contrato"].clone()
        } else {
            self.change_revision(project, cid, to).await?["contrato"].clone()
        };
        Ok(json!({"id": cid, "from": from, "to": to, "diff": model::diff_contracts(&a, &b)}))
    }
}

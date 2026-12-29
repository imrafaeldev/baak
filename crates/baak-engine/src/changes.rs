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
//! the documents are committed together with the project revision, so concurrent writers retry on conflict. Concluding
//! also writes, in that same transaction, the graph nodes of the decisions a person made ([`Tx::archive`]).
//!
//! Documents keep the legacy layout (`specs/<cap>.toon`, `changes/<id>/{change.toon,estado.json,manifesto.json,
//! canvas.json}`, `changes/<id>/historico/<rev>/…`, `normativo/<registry>.json`) under kind `legacy/<first dir>`.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::PathBuf;

use baak_core::norms::model::{self, Specs, arr, refuse, s, strs, truthy};
use baak_core::norms::{classification, conformance, impact, presentation};
use baak_core::time::{self, Timestamp};
use baak_core::{
    ChangeSet, DocumentWrite, Graph, JournalEntry, BaakError, Schema, Source, SourceKind, Status,
    messages, ops, secrets, text, toon,
};
use baak_store::StoreError;
use serde_json::{Map, Value, json};

use crate::canvas::serialize as dumps;

mod read;
mod review;
pub use read::{ReadOptions, SECTIONS};

use crate::{
    Batch, BatchOperation, Baak, MAX_ATTEMPTS, Operation, Result, WriteMeta, journal_for, store_error,
};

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
    /// Graph as loaded, kept by [`Tx::graph_mut`] once the transaction changes the graph: without it, nothing of
    /// `graph` is written.
    graph_before: Option<Graph>,
    /// Schema of the project, loaded only for writes ([`Baak::changes_write`]).
    schema: Schema,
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
    /// The graph to change: what differs from the loaded one is committed with the documents.
    fn graph_mut(&mut self) -> &mut Graph {
        self.graph_before.get_or_insert_with(|| self.graph.clone());
        &mut self.graph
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
        let mut manifest = self.json_doc(&format!("{p}/manifesto.json"))?;
        restore_revision(&mut state, &mut manifest);
        Ok(json!({
            "contrato": contract, "estado": state,
            "canvas": self.json_doc(&format!("{p}/canvas.json"))?, "manifesto": manifest,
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
        let correction = &contract["correcao"];
        for (i, reference) in arr(correction, "specs").iter().enumerate() {
            let (cap, req) = s(reference, "ref").split_once('#').unwrap_or_default();
            let valid = self
                .read_spec(cap)?
                .as_ref()
                .zip(reference["revisao"].as_u64())
                .and_then(|(spec, rev)| model::spec_requirement_hash_at(spec, req, rev))
                .as_deref()
                == reference["hash"].as_str();
            if !valid {
                problems.push(json!({"code": "REFERENCIA_INVALIDA", "path": format!("correcao.specs[{i}]"), "message": "the cited Spec revision and requirement hash do not match"}));
            }
        }
        if let Some(reference) = correction.get("change") {
            let linked = s(reference, "id");
            let valid = linked != s(contract, "id")
                && self.exists(linked)
                && arr(&self.read_change(linked)?["manifesto"], "revisoes")
                    .iter()
                    .any(|entry| {
                        entry["revisao"] == reference["revisao"]
                            && entry["hash"] == reference["hash"]
                    });
            if !valid {
                problems.push(json!({"code": "REFERENCIA_INVALIDA", "path": "correcao.change", "message": "the cited Change revision and hash do not match"}));
            }
        }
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

// ------------------------------------------------------------------ decision origin

/// Origin a decision holds today (see [`effective_origin`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EffectiveOrigin<'a> {
    /// `pessoa`, `delegada`, `spec`, `suposicao` or `nao-informada`.
    pub origin: &'a str,
    /// `{por, confirmacao, em, sessao, registradoPor, revisao, hashDecisao}` of the person who confirmed an
    /// assumption. When present the decision was born as `suposicao` and now holds as `pessoa`.
    pub confirmed: Option<&'a Value>,
}

/// What a confirmation refers to: the whole content of the decision, whatever the order of its fields.
fn decision_fingerprint(decision: &Value) -> String {
    let fields: BTreeMap<&String, &Value> = decision.as_object().into_iter().flatten().collect();
    model::sha(&json!(fields).to_string())
}

/// The origin of a decision of the contract, given the Change's state (`estado`). The only place that reads
/// `decisoesConfirmadas`: a confirmation counts for an assumption, and only while the decision is the confirmed one.
pub fn effective_origin<'a>(decision: &'a Value, state: &'a Value) -> EffectiveOrigin<'a> {
    let declared = model::decision_origin(decision);
    let confirmed = state
        .get("decisoesConfirmadas")
        .and_then(|all| all.get(s(decision, "id")))
        .filter(|c| {
            declared == "suposicao" && s(c, "hashDecisao") == decision_fingerprint(decision)
        });
    EffectiveOrigin {
        origin: if confirmed.is_some() {
            "pessoa"
        } else {
            declared
        },
        confirmed,
    }
}

/// The decisions of a task package: `(decided, open)`. A decided one carries the origin that holds today; an open one
/// is a question, marked when it touches one of the task's `scenarios`.
pub(crate) fn package_decisions(c: &Value, scenarios: &[&str]) -> (Vec<Value>, Vec<Value>) {
    let (mut decided, mut open) = (Vec::new(), Vec::new());
    for d in arr(&c["contrato"], "decisoes") {
        if s(d, "situacao") == model::DECISION_OPEN {
            let cited = strs(d, "cenarios");
            let touches = cited.iter().any(|r| scenarios.contains(&r.as_str()));
            let mut q = json!({"id": d["id"], "titulo": d["titulo"], "texto": d["texto"], "pergunta": d["pergunta"],
                "cenarios": cited, "afetaEstaTarefa": touches});
            if touches {
                q["orientacao"] = baak_core::locale::l(
                    "esta tarefa depende desta dúvida: não a resolva por conta própria; devolva bloqueada com a pergunta",
                    "this task depends on this question: do not settle it yourself; return bloqueada with the question",
                )
                .into();
            }
            open.push(q);
            continue;
        }
        let holds = effective_origin(d, &c["estado"]);
        let mut item = d.clone();
        item["origem"] = holds.origin.into();
        if let Some(confirmation) = holds.confirmed {
            item["origemDeclarada"] = model::decision_origin(d).into();
            item["por"] = confirmation["por"].clone();
            item["confirmacao"] = confirmation["confirmacao"].clone();
            item["confirmadaEm"] = confirmation["em"].clone();
        }
        decided.push(item);
    }
    (decided, open)
}

// ------------------------------------------------------------------ effects outside the contract

const EFFECT_OPEN: &str = "aberto";
const EFFECT_RESOLUTIONS: &[&str] = &["aceito", "removido", "no-contrato"];

/// What identifies an effect: its description and where it is, whatever the order of the sources and what they held
/// (hash, commit, instant) when recorded.
fn effect_key(effect: &Value) -> (&str, BTreeSet<String>) {
    let places = arr(effect, "fontes").iter().map(|f| {
        json!([
            f["tipo"],
            f["repo"],
            f["caminho"],
            f["linhas"],
            f["url"],
            f["referencia"]
        ])
        .to_string()
    });
    (s(effect, "descricao"), places.collect())
}

/// Up to 0.6.0 concluding a Change wrote its review list over the revision number (state, manifest and the history
/// entry of the conclusion), and the proofs then read as from another revision. Gives the number back and moves the
/// list to `aRevisar`. Applied when reading, so what is stored needs no migration.
pub(crate) fn restore_revision(state: &mut Value, manifest: &mut Value) {
    if !state["revisao"].is_object() {
        return;
    }
    let number = state["consolidacao"]["revisao"]
        .as_i64()
        .or_else(|| {
            arr(manifest, "revisoes")
                .iter()
                .filter_map(|r| r["revisao"].as_i64())
                .max()
        })
        .unwrap_or(1);
    let list = std::mem::replace(&mut state["revisao"], number.into());
    if state["aRevisar"].is_null() {
        state["aRevisar"] = list;
    }
    if manifest["revisao"].is_object() {
        manifest["revisao"] = number.into();
    }
    for entry in state["historico"].as_array_mut().into_iter().flatten() {
        if entry["revisao"].is_object() {
            entry["revisao"] = number.into();
        }
    }
}

/// Adds what a screen needs to present the notes of `next`: `names` (title of each cited task, decision and scenario,
/// and of the requirement of each scenario) and the `total` of required tasks and scenarios. Kept out of `next_step`,
/// whose result also goes to the agents' context.
fn name_items(next: &mut Value, contract: &Value) {
    let required = |v: &Value| v["obrigatorio"].as_bool().unwrap_or(true);
    let scenarios = model::applicable_scenarios(contract);
    let mut names = Map::new();
    for note in next["notes"].as_array_mut().into_iter().flatten() {
        let items = strs(note, "items");
        let cited = |id: &str| items.iter().any(|i| i == id);
        match s(note, "code") {
            "TAREFA_PENDENTE" => {
                let tasks = arr(contract, "tarefas");
                for t in tasks.iter().filter(|t| cited(s(t, "id"))) {
                    names.insert(s(t, "id").into(), t["titulo"].clone());
                }
                note["total"] = tasks
                    .iter()
                    .filter(|t| t["obrigatoria"].as_bool().unwrap_or(true))
                    .count()
                    .into();
            }
            "DECISAO_ABERTA" => {
                for d in arr(contract, "decisoes")
                    .iter()
                    .filter(|d| cited(s(d, "id")))
                {
                    names.insert(s(d, "id").into(), d["titulo"].clone());
                }
            }
            "CENARIO_SEM_EVIDENCIA" => {
                for x in scenarios.iter().filter(|x| cited(s(x, "ref"))) {
                    names.insert(s(x, "ref").into(), x["cenario"]["nome"].clone());
                    if let Some(d) = arr(contract, "deltas")
                        .iter()
                        .find(|d| d["id"] == x["delta"])
                    {
                        let name = [&d["nome"], &d["conteudo"]["nome"]]
                            .into_iter()
                            .find(|n| n.is_string());
                        names.insert(s(x, "requisito").into(), json!(name));
                    }
                }
                note["total"] = scenarios
                    .iter()
                    .filter(|x| required(&x["cenario"]))
                    .count()
                    .into();
            }
            _ => {}
        }
    }
    names.retain(|_, n| n.as_str().is_some_and(|n| !n.is_empty()));
    next["names"] = names.into();
}

fn open_effects(state: &Value) -> Vec<&Value> {
    arr(state, "efeitos")
        .iter()
        .filter(|e| s(e, "situacao") == EFFECT_OPEN)
        .collect()
}

/// `out` plus the effects still open, when there are any (shown, never blocking).
fn with_open_effects(mut out: Value, state: &Value) -> Value {
    let open: Vec<Value> = open_effects(state).into_iter().cloned().collect();
    if !open.is_empty() {
        out["openEffects"] = open.into();
    }
    out
}

// ------------------------------------------------------------------ decisions in the graph

/// `out` plus what the conclusion did with the decisions, when the Change has any.
fn with_decisions(mut out: Value, report: Option<Value>) -> Value {
    if let Some(report) = report {
        out["decisions"] = report;
    }
    out
}

/// Only decisions written before the origin existed: their Change is stored as it always was.
fn only_uninformed(report: &Value) -> bool {
    arr(report, "criadas").is_empty()
        && arr(report, "existentes").is_empty()
        && arr(report, "foraDoGrafo")
            .iter()
            .all(|x| s(x, "motivo") == "sem-origem")
}

/// Why a decision does not go to the graph, `(reason, explanation)`; `None` when the person decided it.
fn kept_out(decision: &Value, state: &Value) -> Option<(&'static str, String)> {
    use baak_core::locale::l;
    if s(decision, "situacao") == model::DECISION_OPEN {
        let detail = l("a dúvida continua em aberto", "the question is still open");
        return Some(("duvida-aberta", detail.into()));
    }
    match effective_origin(decision, state).origin {
        "pessoa" | "delegada" => None,
        "suposicao" => {
            let detail = l(
                "ninguém confirmou a suposição",
                "nobody confirmed the assumption",
            );
            Some(("suposicao-nao-confirmada", detail.into()))
        }
        "spec" => Some((
            "origem-spec",
            baak_core::lf!(
                "a decisão já está na spec: {}",
                "the decision is already in the spec: {}",
                s(decision, "requisito")
            ),
        )),
        _ => {
            let detail = l(
                "a decisão não informa quem decidiu",
                "the decision does not say who decided it",
            );
            Some(("sem-origem", detail.into()))
        }
    }
}

/// The Change and the decision as a source: `items: ["decisao:<id>"]` of `baak_change_get` reads it back.
fn decision_source(cid: &str, decision: &str) -> Source {
    Source {
        kind: SourceKind::Conversation,
        repo: None,
        path: None,
        lines: None,
        url: None,
        reference: Some(format!("change:{cid}#decisao:{decision}")),
        hash: None,
        commit: None,
        uncommitted: false,
        at: None,
    }
}

/// The node of a decision. A text over the summary limit goes whole to `details`.
fn decision_node(
    decision: &Value,
    graph: &Graph,
    max_summary: usize,
    source: Source,
) -> ops::NewNode {
    let title = s(decision, "titulo");
    // The same title may belong to an obsolete node or to another decision. The next free id lets the graph's own
    // duplicate check compare the contents instead of refusing by the id alone.
    let base = format!("decision:{}", text::slugify(title));
    let id = std::iter::once(base.clone())
        .chain((2..).map(|n| format!("{base}-{n}")))
        .find(|id| graph.node(id).is_none());
    let body = s(decision, "texto").trim();
    let summary = shortened(&text::squash(body), max_summary);
    ops::NewNode {
        id,
        kind: "decision".into(),
        title: title.into(),
        details: (summary != body).then(|| body.to_string()),
        summary,
        sources: vec![source],
        ..Default::default()
    }
}

/// `line` within `max` characters, cut at a word when it does not fit.
fn shortened(line: &str, max: usize) -> String {
    if line.chars().count() <= max {
        return line.to_string();
    }
    let head: String = line.chars().take(max.saturating_sub(1)).collect();
    let cut = head.rfind(' ').unwrap_or(head.len());
    format!("{}…", head[..cut].trim_end())
}

/// Why the graph refused an item, in the current language. A possible secret is not described by the original
/// message, which carries the id made from the title.
fn refusal(e: &BaakError) -> String {
    if e.code == "SEGREDO_DETECTADO" {
        return baak_core::locale::l(
            "possível segredo no título ou no texto da decisão",
            "possible secret in the title or in the text of the decision",
        )
        .into();
    }
    messages::translate(&e.message, baak_core::locale::current()).unwrap_or(e.message.clone())
}

fn problem(e: BaakError) -> Value {
    json!({"code": e.code, "path": e.path, "message": e.message, "hint": e.hint.unwrap_or_default()})
}

fn trimmed<'a>(fields: &'a Map<String, Value>, name: &str) -> &'a str {
    fields
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
}

/// A field the item does not take is refused instead of silently dropped.
fn unexpected_fields(
    fields: &Map<String, Value>,
    allowed: &[&str],
    path: &str,
    hint: &str,
) -> Vec<Value> {
    fields
        .iter()
        .filter(|(name, value)| !value.is_null() && !allowed.contains(&name.as_str()))
        .map(|(name, _)| {
            problem(err(
                "EFEITO_INVALIDO",
                format!("unexpected field: {name}"),
                &format!("{path}.{name}"),
                hint,
            ))
        })
        .collect()
}

/// Effects take no `secretConfirmed`, like the texts of an evidence.
fn effect_secret(text: &str, path: &str) -> Option<Value> {
    secrets::detect(text).map(|kind| {
        problem(err(
            "SEGREDO_DETECTADO",
            format!("effect: possible secret ({kind})"),
            path,
            "Write it without the secret value; nothing was recorded",
        ))
    })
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
        self.check_decisions(&contract)?;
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
            let actor = baak_core::Actor {
                by: Some(self.by.clone()).filter(|b| !b.is_empty()),
                session: Some(self.session.clone()).filter(|s| !s.is_empty()),
            };
            let now = self.now_ts;
            baak_core::tasks::link_change(self.graph_mut(), &tid, &cid, &actor, now)?;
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
        self.check_decisions(&contract)?;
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

    /// What only `create` and `revise` check about the decisions: a cited requirement is in force (in the current
    /// specs, not in this Change's deltas) and the person named is not who writes. Stored Changes are not re-checked.
    fn check_decisions(&self, contract: &Value) -> Result<()> {
        let specs = self.read_specs()?;
        let mut problems = Vec::new();
        for (i, d) in arr(contract, "decisoes").iter().enumerate() {
            match s(d, "origem") {
                "spec" => {
                    let cited = s(d, "requisito");
                    let (cap, rid) = cited.split_once('#').unwrap_or_default();
                    if model::requirement_of(specs.get(cap), rid).is_none() {
                        problems.push(json!({
                            "code": "REQUISITO_INEXISTENTE",
                            "path": format!("decisoes[{i}].requisito"),
                            "message": format!("the cited requirement is not in force: {cited}"),
                            "hint": "Cite <capability>#<requirement> of a current spec (baak_spec_list, baak_spec_get); a requirement this Change only proposes does not count",
                        }));
                    }
                }
                "pessoa" | "delegada" => {
                    if let Err(e) = conformance::human_approval(
                        d["por"].as_str(),
                        d["confirmacao"].as_str(),
                        &self.by,
                        &format!("decisoes[{i}].por"),
                    ) {
                        problems.push(json!({"code": e.code, "path": e.path, "message": e.message, "hint": e.hint}));
                    }
                }
                _ => {}
            }
        }
        refuse(&problems)
    }

    /// Drops the confirmations of the decisions that changed or disappeared in `contract`; the others stay.
    fn discard_confirmations(&self, state: &mut Value, contract: &Value) {
        let Some(all) = state.get("decisoesConfirmadas").and_then(Value::as_object) else {
            return;
        };
        let stale: Vec<(String, Value)> = all
            .iter()
            .filter(|(id, confirmation)| {
                !arr(contract, "decisoes").iter().any(|d| {
                    s(d, "id") == id.as_str()
                        && s(confirmation, "hashDecisao") == decision_fingerprint(d)
                })
            })
            .map(|(id, confirmation)| (id.clone(), confirmation["por"].clone()))
            .collect();
        for (id, by) in stale {
            if let Some(all) = state["decisoesConfirmadas"].as_object_mut() {
                all.shift_remove(&id);
            }
            self.record(
                state,
                "descartar-confirmacao",
                vec![("decisao", id.into()), ("confirmadoPor", by)],
            );
        }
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
            // revise and rebase end here: the only paths that replace the contract
            self.discard_confirmations(&mut state, &c["contrato"]);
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
        if arr(contract, "deltas").is_empty() && contract.get("correcao").is_none() {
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
        // an open decision is shown, never blocking
        if matches!(state, "proposta" | "em-implementacao") {
            let open: Vec<&str> = arr(&c["contrato"], "decisoes")
                .iter()
                .filter(|d| s(d, "situacao") == model::DECISION_OPEN)
                .map(|d| s(d, "id"))
                .collect();
            if !open.is_empty() {
                notes.push(blocker(
                    "DECISAO_ABERTA",
                    format!("{} decision(s) still open", open.len()),
                    json!(open),
                ));
            }
        }
        // shown until a person accepts it, it is removed or the contract covers it; never blocking. A cancelled Change
        // takes no effects, so it has nothing to warn about
        let effects: Vec<&str> = open_effects(st).iter().map(|e| s(e, "id")).collect();
        if !effects.is_empty() && state != "cancelada" {
            notes.push(blocker(
                "EFEITO_FORA_DO_CONTRATO",
                format!(
                    "{} effect(s) outside the contract still open",
                    effects.len()
                ),
                json!(effects),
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

    /// Records that a person confirmed an assumption (origin `suposicao`). Like the phase, it is state: the
    /// revision, the hash, the approval, the verification and the evidence stay as they are.
    pub fn confirm_decision(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        decision: &str,
        confirmed_by: Option<&str>,
        confirmation: Option<&str>,
    ) -> Result<Value> {
        let mut c = self.read_change(cid)?;
        require_state(&c, &open_states())?;
        require_revision(&c, revision)?;
        let Some(d) = arr(&c["contrato"], "decisoes")
            .iter()
            .find(|d| s(d, "id") == decision)
        else {
            return Err(err(
                "DECISAO_INEXISTENTE",
                format!("unknown decision: {decision}"),
                "decisao",
                "Use an id of decisoes[] of the current revision (baak_change_get, section decisoes)",
            ));
        };
        if s(d, "situacao") == model::DECISION_OPEN {
            return Err(err(
                "DECISAO_ABERTA",
                format!("the decision {decision} is still open: there is nothing to confirm"),
                "decisao",
                "Answer it in a new revision (baak_change_revise): remove situacao and record the origin",
            ));
        }
        let origin = model::decision_origin(d);
        if origin != "suposicao" {
            return Err(err(
                "DECISAO_SEM_SUPOSICAO",
                format!(
                    "the decision {decision} has origin {origin}: only a suposicao is confirmed"
                ),
                "decisao",
                "Confirm only decisions with origem suposicao; to change another one, revise the contract",
            ));
        }
        let (name, phrase) =
            conformance::human_approval(confirmed_by, confirmation, &self.by, "confirmadoPor")?;
        let answer = |mut out: Value, record: &Value| {
            out["decision"] = decision.into();
            out["confirmation"] = record.clone();
            out
        };
        if let Some(record) = effective_origin(d, &c["estado"]).confirmed {
            return Ok(with(
                answer(summary(&c, &[]), record),
                "alreadyConfirmed",
                true,
            ));
        }
        let record = json!({
            "por": name, "confirmacao": phrase, "em": self.now, "sessao": self.session, "registradoPor": self.by,
            "revisao": revision, "hashDecisao": decision_fingerprint(d),
        });
        c["estado"]["decisoesConfirmadas"][decision] = record.clone();
        let mut st = c["estado"].take();
        self.record(
            &mut st,
            "confirmar-decisao",
            vec![
                ("decisao", decision.into()),
                ("confirmadoPor", name.clone().into()),
            ],
        );
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal(
            "confirm-decision",
            cid,
            Map::from_iter([
                ("decision".to_string(), Value::from(decision)),
                ("confirmedBy".to_string(), Value::from(name)),
            ]),
        );
        Ok(answer(summary(&c, &[]), &record))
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

    /// Applies the effects a verification carries to `state`: new findings `{descricao, fontes}` and resolutions of
    /// recorded ones `{id, situacao, ...}` (only these when `resolutions_only`). Every item is checked and all the
    /// problems are returned together; with any of them the caller fails, so nothing is written.
    fn apply_effects(
        &self,
        contract: &Value,
        state: &mut Value,
        effects: &Value,
        resolutions_only: bool,
    ) -> Result<()> {
        let Some(items) = effects.as_array() else {
            return Err(err(
                "EFEITO_INVALIDO",
                "efeitos must be a list",
                "efeitos",
                "Send a list: new effects {descricao, fontes}, resolutions {id, situacao, ...}",
            ));
        };
        let mut problems = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let path = format!("efeitos[{i}]");
            let Some(fields) = item.as_object() else {
                problems.push(problem(err(
                    "EFEITO_INVALIDO",
                    "each effect is an object",
                    &path,
                    "Send a list: new effects {descricao, fontes}, resolutions {id, situacao, ...}",
                )));
                continue;
            };
            problems.extend(if fields.get("id").is_some_and(|id| !id.is_null()) {
                self.resolve_effect(contract, state, fields, &path)
            } else if resolutions_only {
                vec![problem(err(
                    "EFEITO_EM_CHANGE_CONCLUIDA",
                    "a concluded Change takes no new effect",
                    &path,
                    "Send only resolutions {id, situacao, ...} of its recorded effects; report something new in an open Change",
                ))]
            } else {
                self.register_effect(state, fields, &path)
            });
        }
        refuse(&problems)
    }

    /// The only thing a concluded Change still takes: resolutions of the effects it was concluded with, whose warning
    /// would otherwise be permanent. Nothing is evaluated again: the verification, the specs, the consolidation and
    /// the state stay as they are.
    fn resolve_concluded_effects(
        &mut self,
        mut c: Value,
        revision: Option<i64>,
        effects: &Value,
    ) -> Result<Value> {
        require_revision(&c, revision)?;
        let mut st = c["estado"].take();
        let before = st.clone();
        self.apply_effects(&c["contrato"], &mut st, effects, true)?;
        let resolved: Vec<Value> = arr(&st, "efeitos")
            .iter()
            .zip(arr(&before, "efeitos"))
            .filter(|(now, was)| now != was)
            .map(|(now, _)| now["id"].clone())
            .collect();
        let list = arr(&st, "efeitos").to_vec();
        c["estado"] = st;
        if !resolved.is_empty() {
            let cid = s(&c["contrato"], "id").to_string();
            self.write_change(&mut c, false)?;
            self.journal(
                "resolve-effect",
                &cid,
                Map::from_iter([("effects".to_string(), Value::from(resolved))]),
            );
        }
        let out = with(summary(&c, &[]), "revision", revision);
        Ok(with(out, "effects", list))
    }

    /// One source of an effect, normalized like the sources of an evidence. That normalization is only public through
    /// the building of an evidence, so this builds a throwaway inspection of a placeholder scenario and keeps its source.
    fn effect_source(&self, source: &Value) -> Result<Value> {
        let contract = json!({"deltas": [{"capacidade": "c", "requisito": "r", "conteudo": {"cenarios": [{"id": "s"}]}}]});
        let data = json!({"cenario": "c#r#s", "tipo": "inspecao", "resultado": "aprovado", "ambiente": "x",
            "justificativa": "x", "fontes": [source]});
        let mut inspection = conformance::build_evidence(
            &self.root,
            &contract,
            &json!({}),
            &data,
            &self.by,
            &self.session,
            self.now_ts,
            None,
        )?;
        Ok(inspection["fontes"][0].take())
    }

    /// Records a new effect. One already recorded with the same description and sources is left as it is, unless it
    /// was removed: found again, it is open again as a new record. Returns the problems of the item.
    fn register_effect(
        &self,
        state: &mut Value,
        fields: &Map<String, Value>,
        path: &str,
    ) -> Vec<Value> {
        let mut problems = unexpected_fields(
            fields,
            &["descricao", "fontes"],
            path,
            "A new effect takes descricao and fontes; resolve it afterwards, by its id",
        );
        let description = trimmed(fields, "descricao");
        let at = format!("{path}.descricao");
        if description.is_empty() {
            problems.push(problem(err(
                "EFEITO_INVALIDO",
                "say what the effect is",
                &at,
                "Describe in descricao what the implementation does beyond the contract",
            )));
        }
        problems.extend(effect_secret(description, &at));
        let cited = fields
            .get("fontes")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        if cited.is_empty() {
            problems.push(problem(err(
                "EFEITO_SEM_FONTE",
                "an effect needs at least one source",
                &format!("{path}.fontes"),
                "Cite an existing file: a path relative to the workspace, codigo:<repo>:<path>[:N-M] or doc:<path>",
            )));
        }
        let mut sources = Vec::new();
        for (j, source) in cited.iter().enumerate() {
            match self.effect_source(source) {
                Ok(normalized) => sources.push(normalized),
                Err(mut e) => {
                    e.path = Some(format!("{path}.fontes[{j}]"));
                    problems.push(problem(e));
                }
            }
        }
        if !problems.is_empty() {
            return problems;
        }
        let mut effects = arr(state, "efeitos").to_vec();
        let effect = json!({
            "id": format!("ef-{}", effects.len() + 1), "descricao": description, "fontes": sources,
            "situacao": EFFECT_OPEN, "por": self.by, "sessao": self.session, "em": self.now,
            "revisao": state["revisao"],
        });
        let key = effect_key(&effect);
        if effects
            .iter()
            .any(|e| s(e, "situacao") != "removido" && effect_key(e) == key)
        {
            return problems;
        }
        let id = effect["id"].clone();
        effects.push(effect);
        state["efeitos"] = effects.into();
        self.record(state, "registrar-efeito", vec![("efeito", id)]);
        problems
    }

    /// Resolves a recorded effect: accepted by a person, removed from the code or covered by the contract. Repeating
    /// the recorded resolution changes nothing; another one is refused. Returns the problems of the item.
    fn resolve_effect(
        &self,
        contract: &Value,
        state: &mut Value,
        fields: &Map<String, Value>,
        path: &str,
    ) -> Vec<Value> {
        let id = trimmed(fields, "id");
        let Some(index) = arr(state, "efeitos").iter().position(|e| s(e, "id") == id) else {
            return vec![problem(err(
                "EFEITO_INEXISTENTE",
                format!("unknown effect: {id}"),
                &format!("{path}.id"),
                "Use an id of an open effect (next step of the Change); a new effect has no id",
            ))];
        };
        let situation = trimmed(fields, "situacao");
        if !EFFECT_RESOLUTIONS.contains(&situation) {
            return vec![problem(err(
                "EFEITO_INVALIDO",
                format!("unknown situation: {situation}"),
                &format!("{path}.situacao"),
                "Use: aceito, removido, no-contrato",
            ))];
        }
        let mut allowed = vec!["id", "situacao"];
        let mut resolution: Vec<(&'static str, Value)> = Vec::new();
        let mut problems = Vec::new();
        match situation {
            "aceito" => {
                allowed.extend(["aceitoPor", "confirmacao"]);
                match conformance::human_approval(
                    fields.get("aceitoPor").and_then(Value::as_str),
                    fields.get("confirmacao").and_then(Value::as_str),
                    &self.by,
                    &format!("{path}.aceitoPor"),
                ) {
                    Ok((name, phrase)) => resolution
                        .extend([("aceitoPor", name.into()), ("confirmacao", phrase.into())]),
                    Err(mut e) => {
                        if matches!(
                            e.code.as_str(),
                            "APROVACAO_SEM_CONFIRMACAO" | "SEGREDO_DETECTADO"
                        ) {
                            e.path = Some(format!("{path}.confirmacao"));
                        }
                        problems.push(problem(e));
                    }
                }
            }
            "removido" => {
                allowed.push("justificativa");
                let why = trimmed(fields, "justificativa");
                let at = format!("{path}.justificativa");
                if why.is_empty() {
                    problems.push(problem(err(
                        "EFEITO_SEM_JUSTIFICATIVA",
                        "a removed effect needs a justification",
                        &at,
                        "Say in justificativa how it was removed",
                    )));
                }
                problems.extend(effect_secret(why, &at));
                resolution.push(("justificativa", why.into()));
            }
            _ => {
                allowed.push("requisito");
                resolution.push(("requisito", trimmed(fields, "requisito").into()));
            }
        }
        problems.extend(unexpected_fields(
            fields,
            &allowed,
            path,
            "aceito takes aceitoPor and confirmacao; removido, justificativa; no-contrato, requisito",
        ));
        if !problems.is_empty() {
            return problems;
        }
        let effect = &state["efeitos"][index];
        let current = s(effect, "situacao");
        if current != EFFECT_OPEN {
            // checked before the requirement: a later revision must not turn a repetition into an error
            if current == situation
                && resolution
                    .iter()
                    .all(|(name, value)| effect["resolucao"].get(name) == Some(value))
            {
                return problems;
            }
            return vec![problem(err(
                "EFEITO_JA_RESOLVIDO",
                format!("the effect {id} is already resolved as {current}"),
                &format!("{path}.situacao"),
                "The recorded resolution stands; for something else that is there, register a new effect with its own description and sources",
            ))];
        }
        if situation == "no-contrato" {
            let cited = trimmed(fields, "requisito");
            if !arr(contract, "deltas")
                .iter()
                .any(|d| model::requirement_ref(s(d, "capacidade"), s(d, "requisito")) == cited)
            {
                return vec![problem(err(
                    "REQUISITO_FORA_DA_CHANGE",
                    format!("the requirement is not in this revision of the Change: {cited}"),
                    &format!("{path}.requisito"),
                    "Cite <capability>#<requirement> of a delta of this revision; an open Change can be revised to include it",
                ))];
            }
        }
        let mut record: Map<String, Value> = resolution
            .iter()
            .map(|(name, value)| (name.to_string(), value.clone()))
            .collect();
        record.insert("por".into(), self.by.clone().into());
        record.insert("sessao".into(), self.session.clone().into());
        record.insert("em".into(), self.now.clone().into());
        record.insert("revisao".into(), state["revisao"].clone());
        state["efeitos"][index]["situacao"] = situation.into();
        state["efeitos"][index]["resolucao"] = record.into();
        let mut entry = vec![("efeito", id.into()), ("situacao", situation.into())];
        entry.extend(resolution);
        self.record(state, "resolver-efeito", entry);
        problems
    }

    /// Evaluates the conformance matrix and records the result (a label: it never moves the Change). Approved only
    /// with every task done and every scenario proved; a failed verification is recorded and returned as
    /// `Ok(Err(..))` so the audit entry is committed.
    pub fn verify(
        &mut self,
        cid: &str,
        revision: Option<i64>,
    ) -> Result<std::result::Result<Value, BaakError>> {
        self.verify_with_effects(cid, revision, None)
    }

    /// [`Tx::verify`] that also records `effects`, what the implementation does that the contract does not cover
    /// (see `apply_effects`). They are state, not contract, and do not change the result: they are kept even when the
    /// verification fails, and both answers list them. A concluded Change takes only resolutions (nothing is
    /// verified again) and a cancelled one takes none.
    pub fn verify_with_effects(
        &mut self,
        cid: &str,
        revision: Option<i64>,
        effects: Option<&Value>,
    ) -> Result<std::result::Result<Value, BaakError>> {
        let mut c = self.read_change(cid)?;
        let effects = effects.filter(|e| !e.is_null());
        if let Some(items) = effects
            && s(&c["estado"], "estado") == "concluida"
        {
            return Ok(Ok(self.resolve_concluded_effects(c, revision, items)?));
        }
        require_state(&c, &["em-implementacao"])?;
        require_revision(&c, revision)?;
        if let Some(items) = effects {
            let mut st = c["estado"].take();
            self.apply_effects(&c["contrato"], &mut st, items, false)?;
            c["estado"] = st;
        }
        let listed = effects.map(|_| Value::from(arr(&c["estado"], "efeitos").to_vec()));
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
            let mut rejected = err(
                "VERIFICACAO_REPROVADA",
                format!("the Change is not verified: {}", shown.join("; ")),
                "conformidade",
                "Finish the tasks and record evidence for each scenario",
            )
            .with("matrix", m);
            if let Some(list) = listed {
                rejected = rejected.with("effects", list);
            }
            return Ok(Err(rejected));
        }
        let mut out = with(
            with(
                summary(&c, &[]),
                "verification",
                c["estado"]["verificacao"].clone(),
            ),
            "matrix",
            m,
        );
        if let Some(list) = listed {
            out["effects"] = list;
        }
        Ok(Ok(out))
    }

    /// Concludes the Change: `em-implementacao` → `concluida`, consolidating the deltas into the specs in one
    /// transaction (repeating it changes nothing). Approval, verification and pending tasks do not gate it; the
    /// dependencies must be concluded, no conflict may block and the consolidation must apply to the current specs.
    /// Effects outside the contract still open do not block either: they are listed in `openEffects`.
    ///
    /// The decisions of the person become `decision` nodes in the same transaction ([`Tx::record_decisions`]);
    /// `decisions` says what happened to each one.
    pub fn archive(
        &mut self,
        cid: &str,
        revision: Option<i64>,
    ) -> Result<std::result::Result<Value, BaakError>> {
        let mut c = self.read_change(cid)?;
        if s(&c["estado"], "estado") == "concluida" {
            let out = with(
                with(
                    summary(&c, &[]),
                    "consolidation",
                    c["estado"]["consolidacao"].clone(),
                ),
                "alreadyArchived",
                true,
            );
            let decisions = c["estado"]["consolidacao"].get("decisoes").cloned();
            let out = with_decisions(out, decisions);
            return Ok(Ok(with_open_effects(out, &c["estado"])));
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
        if c["contrato"].get("correcao").is_none() {
            self.write_registry("rastreabilidade", &trace);
        }
        let mut caps: Vec<&String> = new.keys().collect();
        caps.sort();
        let spec_revs: Map<String, Value> = caps
            .iter()
            .map(|k| ((*k).clone(), new[k.as_str()]["revisao"].clone()))
            .collect();
        c["estado"]["consolidacao"] = json!({"em": self.now, "por": self.by, "sessao": self.session, "revisao": revision, "antes": before, "specs": spec_revs});
        // what the work may have made stale (informative, never blocks): changes#revisao-apos-conclusao
        c["estado"]["aRevisar"] = self.review_list(&c)?;
        // after the review list, which is about what already existed
        let decisions = self.record_decisions(&c);
        if let Some(report) = decisions.as_ref().filter(|r| !only_uninformed(r)) {
            c["estado"]["consolidacao"]["decisoes"] = report.clone();
        }
        let mut st = c["estado"].take();
        self.transition(&mut st, "concluida", "concluir", vec![]);
        c["estado"] = st;
        self.write_change(&mut c, false)?;
        self.journal("archive", cid, Map::new());
        let out = with(
            with(
                summary(&c, &[]),
                "consolidation",
                c["estado"]["consolidacao"].clone(),
            ),
            "review",
            c["estado"]["aRevisar"].clone(),
        );
        let out = with_decisions(out, decisions);
        Ok(Ok(with_open_effects(out, &c["estado"])))
    }

    /// changes/decisoes#no-grafo: a `decision` node for each decision whose origin today is the person
    /// (`pessoa`, `delegada` or a confirmed `suposicao`), created and linked by the same path as `baak_record`.
    ///
    /// No decision stops the conclusion: what the graph refuses stays out with the reason. Returns
    /// `{criadas: [{decisao, no}], existentes: [{decisao, no, similaridade}], foraDoGrafo: [{decisao, motivo, detalhe}]}`
    /// (plus `avisos` of the graph), or `None` when the contract has no decision. The person's answer and name are
    /// not copied: the source cites the Change and the decision, where they are kept.
    fn record_decisions(&mut self, c: &Value) -> Option<Value> {
        let decisions = arr(&c["contrato"], "decisoes");
        if decisions.is_empty() {
            return None;
        }
        let cid = s(&c["contrato"], "id");
        let cited = self.cited_by_deltas(&c["contrato"]);
        let meta = WriteMeta {
            by: Some(self.by.clone()),
            session: Some(self.session.clone()).filter(|x| !x.is_empty()),
            task: self.task.clone(),
            ..Default::default()
        };
        let mut batch = Batch {
            meta: &meta,
            out: Default::default(),
            refs: Default::default(),
            created: Vec::new(),
        };
        let mut operations: Vec<BatchOperation> = Vec::new();
        let (mut created, mut existing, mut left_out) = (Vec::new(), Vec::new(), Vec::new());
        for d in decisions {
            let id = s(d, "id");
            if let Some((reason, detail)) = kept_out(d, &c["estado"]) {
                left_out.push(json!({"decisao": id, "motivo": reason, "detalhe": detail}));
                continue;
            }
            self.graph_mut();
            // a secret confirmed for the contract is not confirmed for the graph (`secret_confirmed` of the operation)
            let ctx = ops::Ctx {
                schema: &self.schema,
                root: &self.root,
                now: self.now_ts,
                actor: meta.actor(),
                secret_confirmed: false,
            };
            let source = decision_source(cid, id);
            let node = decision_node(d, &self.graph, self.schema.max_summary, source.clone());
            let create = Operation::CreateNode {
                reference: None,
                node,
            };
            let at = operations.len();
            operations.push(create.into());
            if let Err(e) = batch.apply(at, &operations[at], &mut self.graph, &ctx) {
                let duplicate = e
                    .extra
                    .as_deref()
                    .filter(|_| e.code == "NO_PROVAVEL_DUPLICADO")
                    .and_then(|x| x.get("candidates")?.get(0));
                match duplicate {
                    Some(same) => existing.push(
                        json!({"decisao": id, "no": same["id"], "similaridade": same["similarity"]}),
                    ),
                    None => left_out.push(
                        json!({"decisao": id, "motivo": "recusada-pelo-grafo", "detalhe": refusal(&e)}),
                    ),
                }
                continue;
            }
            let node = batch.created.last().expect("just created").1.clone();
            let mut isolated = baak_core::lf!(
                "nenhum delta da Change {} cita um nó ativo do grafo",
                "no delta of the Change {} cites an active node of the graph",
                cid
            );
            for (target, requirements) in &cited {
                let link = Operation::Link {
                    edge: ops::NewEdge {
                        from: target.clone(),
                        kind: "related-to".into(),
                        to: node.clone(),
                        description: baak_core::lf!(
                            "A decisão foi tomada na Change {}, que altera {}, e esse conteúdo cita este nó.",
                            "The decision was made in the Change {}, which changes {}, and that content cites this node.",
                            cid,
                            requirements.join(", ")
                        ),
                        sources: vec![source.clone()],
                        ..Default::default()
                    },
                };
                let i = operations.len();
                operations.push(link.into());
                if let Err(e) = batch.apply(i, &operations[i], &mut self.graph, &ctx) {
                    isolated = refusal(&e);
                }
            }
            // used only when no relation was made
            operations[at].isolated_allowed = Some(isolated);
            created.push(json!({"decisao": id, "no": node}));
        }
        let ctx = ops::Ctx {
            schema: &self.schema,
            root: &self.root,
            now: self.now_ts,
            actor: meta.actor(),
            secret_confirmed: false,
        };
        batch.isolated(&operations, &mut self.graph, &ctx);
        let mut report =
            json!({"criadas": created, "existentes": existing, "foraDoGrafo": left_out});
        if !batch.out.warnings.is_empty() {
            report["avisos"] = batch.out.warnings.into();
        }
        Some(report)
    }

    /// Nodes of the graph cited in `nos` of the deltas that are in use, with the requirements that cite each one.
    fn cited_by_deltas(&self, contract: &Value) -> BTreeMap<String, Vec<String>> {
        let mut out: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for d in arr(&self.remap(contract), "deltas") {
            let requirement = model::requirement_ref(s(d, "capacidade"), s(d, "requisito"));
            for id in d
                .get("conteudo")
                .map(|x| strs(x, "nos"))
                .unwrap_or_default()
            {
                let in_use = self.graph.node(&id).is_some_and(|n| {
                    n.cycle.status != Status::Obsolete
                        && baak_core::tasks::consolidated_into(n).is_none()
                });
                if in_use {
                    let by = out.entry(id).or_default();
                    if !by.contains(&requirement) {
                        by.push(requirement.clone());
                    }
                }
            }
        }
        out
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
        self.changes_read(project, |tx| {
            let mut next = tx.next_step(cid)?;
            name_items(&mut next, &tx.read_change(cid)?["contrato"]);
            Ok(next)
        })
        .await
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
            schema: Schema::default(),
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

    /// One Change transaction: load, run `f`, commit the documents and the changes made to the graph with the project
    /// revision; retried on conflict, with everything read again.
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
        let schema = self.schema(project).await?;
        for attempt in 1..=MAX_ATTEMPTS {
            let mut tx = self.change_tx(project, meta, secret_confirmed).await?;
            tx.schema = schema.clone();
            let out = match f(&mut tx) {
                Ok(o) => o,
                Err(e) => return Err(self.enrich(project, e).await),
            };
            let mut cs = tx
                .graph_before
                .as_ref()
                .map(|before| ChangeSet::between(before, &tx.graph))
                .unwrap_or_default();
            cs.put_documents = tx
                .writes
                .iter()
                .map(|(id, body)| DocumentWrite {
                    kind: kind_of(id),
                    id: id.clone(),
                    content_type: content_type(id).into(),
                    body: body.clone(),
                })
                .collect();
            if cs.is_empty() {
                return Ok(out);
            }
            let mut journal: Vec<JournalEntry> = tx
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
            if let Some(before) = &tx.graph_before {
                journal.extend(journal_for(before, &cs, meta, tx.now_ts));
            }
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

#[cfg(test)]
mod decision_tests {
    //! changes/decisoes: origin of each decision, confirmation of assumptions and open questions.

    use std::path::{Path, PathBuf};

    use baak_core::norms::model::{self, arr, s};
    use serde_json::{Value, json};

    use super::{ChangeInput, Tx, effective_origin};
    use crate::{Baak, Result, WriteMeta, orchestration};

    const SCENARIO: &str = "catalogo/resposta#contadores#c1";

    #[tokio::test]
    async fn corrective_change_verifies_and_archives_without_mutating_the_specs() {
        let e = env("corrective").await;
        let spec = "catalogo/resposta";
        let source = "shop-rules";
        write(&e, |tx| {
            tx.create(&input(contract(source, "contadores", json!([]))), false)
        })
        .await
        .unwrap();
        write(&e, |tx| tx.start(source, Some(1))).await.unwrap();
        write(&e, |tx| tx.archive(source, Some(1)))
            .await
            .unwrap()
            .unwrap();
        let spec_before = e
            .baak
            .changes_read("p", |tx| tx.read_spec(spec))
            .await
            .unwrap();

        let review =
            json!({"id": "review-shop", "title": "Contadores da loja", "changeId": source});
        let findings = [json!({
            "id": "finding-shop", "title": "Contadores vazios", "status": "confirmed",
            "description": "Os contadores aparecem vazios quando a lista está vazia.", "runId": "run-shop",
            "repo": "workspace", "path": "prova.txt", "line": 1, "side": "new", "severity": "high",
            "solution": "Usar zero na resposta para a lista vazia.", "expected": "Os contadores exibem zero.",
            "evidence": [{"kind": "snapshot", "description": "Retorno observado na lista vazia.", "fileHash": "abc"}],
            "specs": [SCENARIO], "nodes": []
        })];
        let preview = e
            .baak
            .create_corrective("p", &review, &findings, true)
            .await
            .unwrap();
        let id = s(&preview, "id");
        assert_eq!(preview["simulated"], true);
        assert!(
            !e.baak
                .changes_read("p", |tx| Ok(tx.exists(id)))
                .await
                .unwrap()
        );
        let first = e
            .baak
            .create_corrective("p", &review, &findings, false)
            .await
            .unwrap();
        let repeat = e
            .baak
            .create_corrective("p", &review, &findings, false)
            .await
            .unwrap();
        assert_eq!(first["id"], id);
        assert_eq!(repeat["id"], id);
        assert_eq!(repeat["alreadyCreated"], true);
        let draft = change(&e, id).await;
        let correction = &draft["contrato"]["correcao"];
        assert_eq!(correction["change"]["id"], source);
        assert_eq!(
            correction["specs"][0]["ref"],
            "catalogo/resposta#contadores"
        );
        assert_eq!(
            correction["achados"][0]["evidencias"],
            findings[0]["evidence"]
        );
        assert_eq!(draft["estado"]["tarefas"]["achado-1"]["nivel"], "alto");
        assert_eq!(draft["estado"]["evidencias"], json!([]));
        let hash = model::contract_hash(&draft["contrato"]).unwrap();
        assert_eq!(first["hash"], hash);
        assert!(
            e.baak
                .changes_read("p", |tx| {
                    let valid = tx.validate(id)?;
                    assert_eq!(valid["ready"], true, "{valid}");
                    let resolved = tx.resolved_canvas(id)?.to_string();
                    assert!(resolved.contains("regressao#achado-1"));
                    assert!(resolved.contains("catalogo/resposta#contadores"));
            assert!(resolved.contains("Retorno observado na lista vazia."));
                    Ok(true)
                })
                .await
                .unwrap()
        );

        write(&e, |tx| tx.start(id, Some(1))).await.unwrap();
        let without_proof = write(&e, |tx| tx.verify(id, Some(1))).await.unwrap().unwrap_err();
        assert_eq!(without_proof.code, "VERIFICACAO_REPROVADA");
        let proof = json!({"cenario": "regressao#achado-1", "tipo": "inspecao",
            "resultado": "aprovado", "ambiente": "local", "justificativa": "Saída zero conferida.",
            "fontes": ["prova.txt"]});
        write(&e, |tx| tx.record_evidence(id, Some(1), &proof, None))
            .await
            .unwrap();
        write(&e, |tx| {
            tx.update_task(id, "achado-1", "concluida", Some(1), None)
        })
        .await
        .unwrap();
        let verified = write(&e, |tx| tx.verify(id, Some(1)))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(verified["verification"]["resultado"], "aprovado");
        let archived = write(&e, |tx| tx.archive(id, Some(1)))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(archived["state"], "concluida");
        assert_eq!(archived["consolidation"]["specs"], json!({}));
        assert_eq!(archived["hash"], hash);
        assert_eq!(
            e.baak
                .changes_read("p", |tx| tx.read_spec(spec))
                .await
                .unwrap(),
            spec_before
        );
    }

    pub(super) struct Env {
        pub(super) baak: Baak,
        pub(super) root: PathBuf,
    }

    impl Drop for Env {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.root).ok();
        }
    }

    pub(super) async fn env(name: &str) -> Env {
        let root = std::env::temp_dir().join(format!("baak-decisoes-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("prova.txt"), "ok\n").unwrap();
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", Some(root.to_str().unwrap()), &Default::default())
            .await
            .unwrap();
        Env {
            baak: Baak::new(store),
            root,
        }
    }

    pub(super) fn meta(by: &str) -> WriteMeta {
        WriteMeta {
            by: Some(by.into()),
            session: Some("s1".into()),
            task: Some("trab".into()),
            ..Default::default()
        }
    }

    pub(super) async fn write<T>(env: &Env, f: impl FnMut(&mut Tx) -> Result<T>) -> Result<T> {
        env.baak.changes_write("p", &meta("executor"), false, f).await
    }

    pub(super) async fn change(env: &Env, cid: &str) -> Value {
        env.baak
            .changes_read("p", |tx| tx.read_change(cid))
            .await
            .unwrap()
    }

    pub(super) fn contract(id: &str, requirement: &str, decisions: Value) -> Value {
        json!({"esquema": 1, "id": id, "titulo": format!("Change {id}"), "objetivo": "a", "escopo": ["x"],
        "naoObjetivos": ["y"], "design": "d", "decisoes": decisions, "dependencias": [],
        "deltas": [{"id": "d1", "capacidade": "catalogo/resposta", "operacao": "adicionar", "requisito": requirement,
            "nome": format!("Req {requirement}"), "conteudo": {"enunciado": "O sistema DEVE testar.", "cenarios": [
                {"id": "c1", "nome": "c1", "obrigatorio": true, "passos": ["WHEN algo", "THEN outra coisa"]},
                {"id": "c2", "nome": "c2", "obrigatorio": false, "passos": ["WHEN outro", "THEN resultado"]}],
                "nos": [], "fontes": [], "depende": []}}],
        "tarefas": [{"id": "t1", "titulo": "T", "obrigatoria": true, "depende": [],
            "cenarios": [format!("catalogo/resposta#{requirement}#c1")], "escopo": ["x"], "criterios": ["y"]}]})
    }

    pub(super) fn input(contract: Value) -> ChangeInput {
        ChangeInput {
            contract,
            canvas: None,
            classifications: json!({"t1": {"nivel": "simples", "justificativa": "teste"}}),
            note: None,
        }
    }

    fn assumption(id: &str, text: &str) -> Value {
        json!({"id": id, "titulo": format!("Ponto {id}"), "texto": text, "origem": "suposicao"})
    }

    async fn create(env: &Env, cid: &str, decisions: Value) {
        let i = input(contract(cid, "contadores", decisions));
        write(env, |tx| tx.create(&i, false)).await.unwrap();
    }

    async fn confirm(env: &Env, cid: &str, revision: i64, decision: &str) -> Result<Value> {
        write(env, |tx| {
            tx.confirm_decision(
                cid,
                Some(revision),
                decision,
                Some("Ana"),
                Some("sim, pode"),
            )
        })
        .await
    }

    /// In implementation, with the task done and the scenario proved, verified and approved.
    async fn prove(env: &Env, cid: &str) {
        write(env, |tx| tx.start(cid, Some(1))).await.unwrap();
        let evidence = json!({"cenario": SCENARIO, "tipo": "inspecao", "resultado": "aprovado", "ambiente": "local",
            "justificativa": "conferido", "fontes": ["prova.txt"]});
        write(env, |tx| tx.record_evidence(cid, Some(1), &evidence, None))
            .await
            .unwrap();
        write(env, |tx| {
            tx.update_task(cid, "t1", "concluida", Some(1), None)
        })
        .await
        .unwrap();
        write(env, |tx| tx.verify(cid, Some(1)))
            .await
            .unwrap()
            .unwrap();
        write(env, |tx| {
            tx.approve(cid, Some(1), Some("Ana"), Some("aprovo"))
        })
        .await
        .unwrap();
    }

    pub(super) fn history<'a>(change: &'a Value, operation: &str) -> Vec<&'a Value> {
        arr(&change["estado"], "historico")
            .iter()
            .filter(|h| s(h, "operacao") == operation)
            .collect()
    }

    fn origin_of<'a>(change: &'a Value, id: &str) -> (&'a str, bool) {
        let d = arr(&change["contrato"], "decisoes")
            .iter()
            .find(|d| s(d, "id") == id)
            .unwrap();
        let holds = effective_origin(d, &change["estado"]);
        (holds.origin, holds.confirmed.is_some())
    }

    async fn scenario_states(env: &Env, cid: &str) -> Value {
        env.baak
            .changes_read("p", |tx| tx.conformance(cid))
            .await
            .unwrap()["resumo"]
            .clone()
    }

    /// changes/decisoes#origem#spec-inexistente
    #[tokio::test]
    async fn a_cited_requirement_must_be_in_force_and_the_person_is_not_the_writer() {
        let e = env("spec").await;
        let spec = |r: &str| json!([{"id": "regra", "titulo": "R", "texto": "t", "origem": "spec", "requisito": r}]);
        // neither an unknown requirement nor one only this Change's own delta adds
        for cited in [
            "catalogo/resposta#nao-existe",
            "catalogo/resposta#contadores",
        ] {
            let i = input(contract("nova", "contadores", spec(cited)));
            let error = write(&e, |tx| tx.create(&i, false)).await.unwrap_err();
            assert_eq!(error.code, "REQUISITO_INEXISTENTE", "{cited}: {error:?}");
            assert_eq!(error.path.as_deref(), Some("decisoes[0].requisito"));
            assert!(error.hint.is_some());
        }
        // once consolidated, the requirement is in force: create and revise accept it
        create(&e, "base", json!([])).await;
        write(&e, |tx| tx.start("base", Some(1))).await.unwrap();
        write(&e, |tx| tx.archive("base", Some(1)))
            .await
            .unwrap()
            .unwrap();
        let cited = spec("catalogo/resposta#contadores");
        let i = input(contract("nova", "nomes", cited.clone()));
        write(&e, |tx| tx.create(&i, false)).await.unwrap();
        let mut decisions = cited;
        decisions[0]["requisito"] = "catalogo/resposta#sumiu".into();
        let i = input(contract("nova", "nomes", decisions));
        let error = write(&e, |tx| tx.revise("nova", &i, Some(1)))
            .await
            .unwrap_err();
        assert_eq!(error.code, "REQUISITO_INEXISTENTE");
        assert_eq!(error.path.as_deref(), Some("decisoes[0].requisito"));
        assert_eq!(change(&e, "nova").await["estado"]["revisao"], 1);
        // the writer cannot name itself as the person who decided
        for origin in ["pessoa", "delegada"] {
            let own = json!([{"id": "minha", "titulo": "M", "texto": "t", "origem": origin, "por": "Executor", "confirmacao": "sim"}]);
            let i = input(contract("outra", "nomes", own.clone()));
            let error = write(&e, |tx| tx.create(&i, false)).await.unwrap_err();
            assert_eq!(error.code, "APROVACAO_NAO_HUMANA", "{error:?}");
            assert_eq!(error.path.as_deref(), Some("decisoes[0].por"));
            let i = input(contract("nova", "nomes", own));
            let error = write(&e, |tx| tx.revise("nova", &i, Some(1)))
                .await
                .unwrap_err();
            assert_eq!(error.code, "APROVACAO_NAO_HUMANA");
        }
    }

    /// changes/decisoes#confirmacao#confirmar
    #[tokio::test]
    async fn confirming_during_implementation_keeps_revision_and_proofs() {
        let e = env("confirmar").await;
        create(
            &e,
            "um",
            json!([
                assumption("cache", "Sem cache.\nSegunda linha."),
                {"id": "dele", "titulo": "D", "texto": "t", "origem": "pessoa", "por": "Ana", "confirmacao": "sim"},
                {"id": "velha", "titulo": "V", "texto": "t"},
                {"id": "duvida", "titulo": "Q", "texto": "t", "origem": "suposicao", "situacao": "aberta", "pergunta": "qual?"},
            ]),
        )
        .await;
        prove(&e, "um").await;
        let before = change(&e, "um").await;
        assert_eq!(origin_of(&before, "cache"), ("suposicao", false));
        let proofs = scenario_states(&e, "um").await;
        assert_eq!(proofs["aprovado"], 1, "{proofs}");

        for (by, answer, code, path) in [
            (
                Some("claude"),
                Some("sim"),
                "APROVACAO_NAO_HUMANA",
                "confirmadoPor",
            ),
            (
                Some("executor"),
                Some("sim"),
                "APROVACAO_NAO_HUMANA",
                "confirmadoPor",
            ),
            (
                None,
                Some("sim"),
                "APROVACAO_HUMANA_AUSENTE",
                "confirmadoPor",
            ),
            (
                Some("Ana"),
                Some(" "),
                "APROVACAO_SEM_CONFIRMACAO",
                "confirmacao",
            ),
            (
                Some("Ana"),
                None,
                "APROVACAO_SEM_CONFIRMACAO",
                "confirmacao",
            ),
        ] {
            let error = write(&e, |tx| {
                tx.confirm_decision("um", Some(1), "cache", by, answer)
            })
            .await
            .unwrap_err();
            assert_eq!(
                (error.code.as_str(), error.path.as_deref()),
                (code, Some(path))
            );
        }
        for (id, code) in [
            ("nada", "DECISAO_INEXISTENTE"),
            ("duvida", "DECISAO_ABERTA"),
            ("dele", "DECISAO_SEM_SUPOSICAO"),
            ("velha", "DECISAO_SEM_SUPOSICAO"),
        ] {
            let error = confirm(&e, "um", 1, id).await.unwrap_err();
            assert_eq!(error.code, code, "{id}");
            assert_eq!(error.path.as_deref(), Some("decisao"));
            assert!(error.hint.is_some());
        }
        assert_eq!(
            confirm(&e, "um", 2, "cache").await.unwrap_err().code,
            "REVISAO_CONFLITANTE"
        );
        assert_eq!(change(&e, "um").await, before, "a refusal writes nothing");

        let out = confirm(&e, "um", 1, "cache").await.unwrap();
        assert_eq!(out["revision"], 1);
        assert_eq!(out["confirmation"]["por"], "Ana");
        assert!(out.get("alreadyConfirmed").is_none());
        let after = change(&e, "um").await;
        assert_eq!(after["contrato"], before["contrato"]);
        for k in [
            "estado",
            "revisao",
            "hash",
            "aprovacao",
            "verificacao",
            "evidencias",
            "tarefas",
        ] {
            assert_eq!(after["estado"][k], before["estado"][k], "{k}");
        }
        assert!(
            after["estado"]["verificacao"].is_object() && after["estado"]["aprovacao"].is_object()
        );
        assert_eq!(scenario_states(&e, "um").await, proofs);
        assert_eq!(origin_of(&after, "cache"), ("pessoa", true));
        assert_eq!(origin_of(&after, "dele"), ("pessoa", false));
        assert_eq!(
            origin_of(&after, "velha"),
            (model::ORIGIN_UNINFORMED, false)
        );
        let record = &after["estado"]["decisoesConfirmadas"]["cache"];
        assert_eq!(
            (s(record, "por"), s(record, "confirmacao")),
            ("Ana", "sim, pode")
        );
        assert_eq!(
            (s(record, "registradoPor"), s(record, "sessao")),
            ("executor", "s1")
        );
        assert!(!s(record, "em").is_empty());
        let entries = history(&after, "confirmar-decisao");
        assert_eq!(entries.len(), 1);
        assert_eq!(s(entries[0], "confirmadoPor"), "Ana");
        assert_eq!(s(entries[0], "decisao"), "cache");
        assert_eq!(s(entries[0], "em"), s(record, "em"));

        // whoever reads the Change sees the confirmation beside the contract, which stays as written
        let read = async |sections: &[&str], items: &[&str]| {
            let own = |l: &[&str]| l.iter().map(|x| x.to_string()).collect();
            let opts = crate::changes::ReadOptions {
                id: "um".into(),
                sections: own(sections),
                items: own(items),
                ..Default::default()
            };
            e.baak.change_read("p", &opts).await.unwrap()
        };
        let shown = json!({"cache": {"por": "Ana", "confirmacao": "sim, pode", "em": record["em"]}});
        let all = read(&[], &[]).await;
        assert_eq!(all["decisoesConfirmadas"], shown);
        assert_eq!(all["contrato"], after["contrato"]);
        assert_eq!(read(&["decisoes"], &[]).await["decisoesConfirmadas"], shown);
        assert_eq!(
            read(&[], &["decisao:cache"]).await["decisoesConfirmadas"],
            shown
        );
        for other in [
            read(&[], &["decisao:dele"]).await,
            read(&["objetivo"], &[]).await,
        ] {
            assert!(other.get("decisoesConfirmadas").is_none(), "{other}");
        }

        // repeating it changes nothing
        let again = confirm(&e, "um", 1, "cache").await.unwrap();
        assert_eq!(again["alreadyConfirmed"], true);
        assert_eq!(again["confirmation"], *record);
        assert_eq!(change(&e, "um").await, after);

        // a concluded Change takes no confirmation
        write(&e, |tx| tx.archive("um", Some(1)))
            .await
            .unwrap()
            .unwrap();
        let error = confirm(&e, "um", 1, "cache").await.unwrap_err();
        assert_eq!(error.code, "TRANSICAO_INVALIDA");
    }

    /// changes/decisoes#confirmacao#texto-mudou
    #[tokio::test]
    async fn only_the_confirmation_of_a_changed_decision_is_discarded() {
        let e = env("texto").await;
        let kept = assumption("fica", "Linha um.\n  linha dois: a, b");
        let mut tied = kept.clone();
        tied["cenarios"] = json!([SCENARIO, "catalogo/resposta#contadores#c2"]);
        create(
            &e,
            "um",
            json!([
                assumption("muda", "Antes."),
                tied.clone(),
                assumption("some", "Some.")
            ]),
        )
        .await;
        for id in ["muda", "fica", "some"] {
            confirm(&e, "um", 1, id).await.unwrap();
        }
        let i = input(contract(
            "um",
            "contadores",
            json!([assumption("muda", "Depois."), tied]),
        ));
        let out = write(&e, |tx| tx.revise("um", &i, Some(1))).await.unwrap();
        assert_eq!(out["revision"], 2);
        let c = change(&e, "um").await;
        assert_eq!(origin_of(&c, "fica"), ("pessoa", true));
        assert_eq!(origin_of(&c, "muda"), ("suposicao", false));
        let confirmed: Vec<&String> = c["estado"]["decisoesConfirmadas"]
            .as_object()
            .unwrap()
            .keys()
            .collect();
        assert_eq!(confirmed, ["fica"]);
        let dropped: Vec<(&str, &str, i64)> = history(&c, "descartar-confirmacao")
            .iter()
            .map(|h| {
                (
                    s(h, "decisao"),
                    s(h, "confirmadoPor"),
                    h["revisao"].as_i64().unwrap(),
                )
            })
            .collect();
        assert_eq!(dropped, [("muda", "Ana", 2), ("some", "Ana", 2)]);

        // going back to the old text does not bring the confirmation back
        let i = input(contract(
            "um",
            "contadores",
            json!([assumption("muda", "Antes.")]),
        ));
        write(&e, |tx| tx.revise("um", &i, Some(2))).await.unwrap();
        let c = change(&e, "um").await;
        assert_eq!(origin_of(&c, "muda"), ("suposicao", false));
        assert!(
            c["estado"]
                .get("decisoesConfirmadas")
                .is_none_or(|x| x.as_object().unwrap().is_empty())
        );
    }

    /// changes/decisoes#duvida-aberta#aviso
    #[tokio::test]
    async fn an_open_question_is_a_note_that_blocks_nothing() {
        let _english = baak_core::locale::enter(baak_core::locale::Locale::English);
        let e = env("aviso").await;
        create(
            &e,
            "um",
            json!([
                {"id": "prazo", "titulo": "P", "texto": "t", "situacao": "aberta", "pergunta": "qual prazo?"},
                assumption("cache", "Sem cache."),
            ]),
        )
        .await;
        for (state, action) in [("proposta", "start"), ("em-implementacao", "archive")] {
            let next = e.baak.change_next("p", "um").await.unwrap();
            assert_eq!(next["state"], state);
            assert_eq!(
                (&next["action"], &next["allowed"]),
                (&json!(action), &json!(true)),
                "{next}"
            );
            assert_eq!(next["blockers"], json!([]));
            let note = arr(&next, "notes")
                .iter()
                .find(|n| s(n, "code") == "DECISAO_ABERTA")
                .unwrap_or_else(|| panic!("{next}"));
            assert_eq!(note["items"], json!(["prazo"]));
            let notice = e.baak.briefing(&e.root, baak_core::time::now()).await.unwrap();
            let lines: Vec<&str> = notice.lines().collect();
            let at = lines
                .iter()
                .position(|l| l.starts_with("tasks with activity"))
                .expect(&notice);
            let work: Vec<&str> = lines[at + 1..]
                .iter()
                .take_while(|l| **l != crate::hooks::reminder())
                .copied()
                .collect();
            assert_eq!(work.len(), 3, "{notice}");
            assert!(work[1].contains("DECISAO_ABERTA"), "{notice}");
            if state == "proposta" {
                // and it does advance
                write(&e, |tx| tx.start("um", Some(1))).await.unwrap();
            }
        }
        write(&e, |tx| tx.archive("um", Some(1)))
            .await
            .unwrap()
            .unwrap();
        let next = e.baak.change_next("p", "um").await.unwrap();
        assert!(!next.to_string().contains("DECISAO_ABERTA"), "{next}");
    }

    async fn package(env: &Env, cid: &str) -> Value {
        env.baak
            .changes_read("p", |tx| {
                orchestration::package(&tx.read_change(cid)?, "t1", &tx.read_specs()?)
            })
            .await
            .unwrap()
    }

    /// changes/decisoes#duvida-aberta#pacote and #suposicao-no-pacote
    #[tokio::test]
    async fn the_package_separates_questions_from_decisions() {
        let _english = baak_core::locale::enter(baak_core::locale::Locale::English);
        let e = env("pacote").await;
        let open = |id: &str, scenarios: Value| json!({"id": id, "titulo": id, "texto": "t", "situacao": "aberta", "pergunta": format!("{id}?"), "cenarios": scenarios});
        create(
            &e,
            "um",
            json!([
                assumption("cache", "Sem cache."),
                {"id": "velha", "titulo": "V", "texto": "t"},
                open("desta", json!([SCENARIO])),
                open("de-outra", json!(["catalogo/resposta#contadores#c2"])),
                open("solta", json!([])),
            ]),
        )
        .await;
        let p = package(&e, "um").await;
        let decided: Vec<(&str, &str)> = arr(&p, "decisoes")
            .iter()
            .map(|d| (s(d, "id"), s(d, "origem")))
            .collect();
        assert_eq!(
            decided,
            [("cache", "suposicao"), ("velha", model::ORIGIN_UNINFORMED)]
        );
        let questions: Vec<(&str, &str, bool, bool)> = arr(&p, "duvidasAbertas")
            .iter()
            .map(|d| {
                (
                    s(d, "id"),
                    s(d, "pergunta"),
                    d["afetaEstaTarefa"].as_bool().unwrap(),
                    s(d, "orientacao").contains("bloqueada"),
                )
            })
            .collect();
        assert_eq!(
            questions,
            [
                ("desta", "desta?", true, true),
                ("de-outra", "de-outra?", false, false),
                ("solta", "solta?", false, false),
            ]
        );
        assert_eq!(p["duvidasAbertas"][0]["cenarios"], json!([SCENARIO]));
        assert!(s(&p["retorno"]["evidencias"][0], "resultado").contains("nao-executado"));
        assert!(s(&p["retorno"], "regrasDeEvidencia").contains("nao-executado"));

        confirm(&e, "um", 1, "cache").await.unwrap();
        let p = package(&e, "um").await;
        let d = &p["decisoes"][0];
        assert_eq!(
            (s(d, "origem"), s(d, "origemDeclarada")),
            ("pessoa", "suposicao")
        );
        assert_eq!((s(d, "por"), s(d, "confirmacao")), ("Ana", "sim, pode"));
        assert!(!s(d, "confirmadaEm").is_empty());
    }

    /// The conclusion keeps the revision number, so its proofs still count; a Change stored by 0.6.0, with the review
    /// list over the number, reads the same.
    #[tokio::test]
    async fn concluding_keeps_the_revision_number_and_older_records_are_restored() {
        let e = env("revisao-preservada").await;
        let i = input(contract("um", "contadores", json!([])));
        write(&e, |tx| tx.create(&i, false)).await.unwrap();
        prove(&e, "um").await;
        write(&e, |tx| tx.archive("um", Some(1)))
            .await
            .unwrap()
            .unwrap();

        // as stored, before anything is restored by the reading
        let stored = e
            .baak
            .changes_read("p", |tx| tx.json_doc("changes/um/estado.json"))
            .await
            .unwrap();
        assert_eq!(stored["revisao"], 1);
        let done = change(&e, "um").await;
        assert_eq!(done["estado"]["revisao"], 1);
        assert_eq!(done["manifesto"]["revisao"], 1);
        assert_eq!(history(&done, "concluir")[0]["revisao"], 1);
        assert!(done["estado"]["aRevisar"]["itens"].is_array());
        let proved = |m: &Value| {
            arr(m, "cenarios")
                .iter()
                .find(|x| s(x, "ref") == SCENARIO)
                .map(|x| s(x, "estado").to_string())
        };
        let matrix = |e: &Env| {
            let baak = e.baak.clone();
            async move {
                baak.changes_read("p", |tx| tx.conformance("um"))
                    .await
                    .unwrap()
            }
        };
        assert_eq!(proved(&matrix(&e).await).as_deref(), Some("aprovado"));

        // what 0.6.0 left stored
        let (mut state, mut manifest) = (done["estado"].clone(), done["manifesto"].clone());
        let list = state.as_object_mut().unwrap().remove("aRevisar").unwrap();
        state["revisao"] = list.clone();
        manifest["revisao"] = list.clone();
        for entry in state["historico"].as_array_mut().unwrap() {
            if entry["operacao"] == "concluir" {
                entry["revisao"] = list.clone();
            }
        }
        write(&e, |tx| {
            tx.put("changes/um/estado.json", state.to_string());
            tx.put("changes/um/manifesto.json", manifest.to_string());
            Ok(())
        })
        .await
        .unwrap();
        assert_eq!(change(&e, "um").await, done);
        assert_eq!(proved(&matrix(&e).await).as_deref(), Some("aprovado"));
        assert_eq!(e.baak.change("p", "um").await.unwrap()["state"], done["estado"]);
    }

    /// changes/decisoes#origem#antiga
    #[tokio::test]
    async fn a_change_stored_without_origin_keeps_hash_approval_and_proofs() {
        let e = env("antiga").await;
        create(
            &e,
            "um",
            json!([{"id": "velha", "titulo": "V", "texto": "t"}]),
        )
        .await;
        prove(&e, "um").await;
        let before = change(&e, "um").await;
        assert_eq!(
            before["contrato"]["decisoes"],
            json!([{"id": "velha", "titulo": "V", "texto": "t"}])
        );
        assert_eq!(
            before["estado"]["hash"],
            json!(model::contract_hash(&before["contrato"]).unwrap())
        );
        let proofs = scenario_states(&e, "um").await;
        assert_eq!(proofs["aprovado"], 1, "{proofs}");

        assert_eq!(
            package(&e, "um").await["decisoes"][0]["origem"],
            model::ORIGIN_UNINFORMED
        );
        assert_eq!(
            origin_of(&before, "velha"),
            (model::ORIGIN_UNINFORMED, false)
        );
        e.baak.change_next("p", "um").await.unwrap();
        // sending the same contract again is not a new revision
        let i = input(before["contrato"].clone());
        let out = write(&e, |tx| tx.revise("um", &i, Some(1))).await.unwrap();
        assert_eq!(out["revisionChanged"], false);
        let after = change(&e, "um").await;
        assert_eq!(after["contrato"], before["contrato"]);
        for k in ["revisao", "hash", "aprovacao", "verificacao", "evidencias"] {
            assert_eq!(after["estado"][k], before["estado"][k], "{k}");
        }
        assert!(after["estado"].get("decisoesConfirmadas").is_none());
        assert_eq!(scenario_states(&e, "um").await, proofs);
        assert!(Path::new(&e.root).join("prova.txt").exists());
    }
}

#[cfg(test)]
mod effect_tests {
    //! changes/efeitos: what the implementation does that the contract does not cover.

    use baak_core::norms::model::{arr, s};
    use serde_json::{Value, json};

    use super::decision_tests::{Env, change, contract, env, history, input, meta, write};
    use crate::{BaakError, Result};

    const REQUIREMENT: &str = "catalogo/resposta#contadores";

    /// A Change in implementation, with its task pending (so a verification is rejected), and a source to cite.
    async fn started(name: &str) -> Env {
        let e = env(name).await;
        std::fs::write(e.root.join("app.rs"), "fn main() {}\nfn extra() {}\n").unwrap();
        let i = input(contract("um", "contadores", json!([])));
        write(&e, |tx| tx.create(&i, false)).await.unwrap();
        write(&e, |tx| tx.start("um", Some(1))).await.unwrap();
        e
    }

    fn finding() -> Value {
        json!({"descricao": "envia métricas sem pedido", "fontes": ["app.rs:2", "prova.txt"]})
    }

    async fn verify(
        e: &Env,
        revision: i64,
        effects: Value,
    ) -> Result<std::result::Result<Value, BaakError>> {
        write(e, |tx| {
            tx.verify_with_effects("um", Some(revision), Some(&effects))
        })
        .await
    }

    /// The effects listed by the answer, approved or rejected.
    async fn listed(e: &Env, effects: Value) -> Vec<Value> {
        let answer = match verify(e, 1, effects).await.unwrap() {
            Ok(ok) => ok["effects"].clone(),
            Err(rejected) => rejected.extra.unwrap()["effects"].clone(),
        };
        answer.as_array().unwrap().clone()
    }

    async fn effects(e: &Env) -> Vec<Value> {
        arr(&change(e, "um").await["estado"], "efeitos").to_vec()
    }

    async fn note(e: &Env) -> Option<Value> {
        let next = e.baak.change_next("p", "um").await.unwrap();
        assert!(
            !arr(&next, "blockers")
                .iter()
                .any(|b| s(b, "code") == "EFEITO_FORA_DO_CONTRATO")
        );
        arr(&next, "notes")
            .iter()
            .find(|n| s(n, "code") == "EFEITO_FORA_DO_CONTRATO")
            .map(|n| n["items"].clone())
    }

    /// `(code, path)` of every error of a refused call.
    fn refused<T: std::fmt::Debug>(r: Result<T>) -> Vec<(String, String)> {
        let e = r.unwrap_err();
        let all = e.errors.as_deref().unwrap();
        for item in all {
            assert!(!s(item, "hint").is_empty(), "{item}");
        }
        all.iter()
            .map(|x| (s(x, "code").to_string(), s(x, "path").to_string()))
            .collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(c, p)| (c.to_string(), p.to_string()))
            .collect()
    }

    /// changes/efeitos#registro#registrar
    #[tokio::test]
    async fn an_effect_is_kept_when_the_verification_is_rejected_and_is_not_duplicated() {
        let e = started("efeito-registrar").await;
        write(&e, |tx| {
            tx.approve("um", Some(1), Some("Ana"), Some("aprovo"))
        })
        .await
        .unwrap();
        let before = change(&e, "um").await;
        assert_eq!(note(&e).await, None);

        let rejected = verify(&e, 1, json!([finding()]))
            .await
            .unwrap()
            .unwrap_err();
        assert_eq!(rejected.code, "VERIFICACAO_REPROVADA");
        assert_eq!(rejected.extra.unwrap()["effects"][0]["id"], "ef-1");

        let after = change(&e, "um").await;
        let recorded = &after["estado"]["efeitos"][0];
        assert_eq!(recorded["situacao"], "aberto");
        assert_eq!(recorded["descricao"], "envia métricas sem pedido");
        assert_eq!(
            (&recorded["por"], &recorded["sessao"], &recorded["revisao"]),
            (&json!("executor"), &json!("s1"), &json!(1))
        );
        assert!(!s(recorded, "em").is_empty());
        let source = &recorded["fontes"][0];
        assert_eq!(
            (&source["caminho"], &source["linhas"]),
            (&json!("app.rs"), &json!([2, 2]))
        );
        assert!(!s(source, "hash").is_empty());
        for key in ["revisao", "hash", "aprovacao", "evidencias", "tarefas"] {
            assert_eq!(after["estado"][key], before["estado"][key], "{key}");
        }
        assert_eq!(after["contrato"], before["contrato"]);
        assert_eq!(history(&after, "registrar-efeito")[0]["efeito"], "ef-1");
        assert_eq!(note(&e).await, Some(json!(["ef-1"])));
        // reading the Change tells what the effect is, not only its id
        for sections in [vec![], vec!["efeitos".to_string()]] {
            let opts = crate::changes::ReadOptions {
                id: "um".into(),
                sections,
                ..Default::default()
            };
            let read = e.baak.change_read("p", &opts).await.unwrap();
            assert_eq!(read["efeitos"], json!([recorded]));
        }

        // same description and places: another writer, another order of the sources, other content in the file
        std::fs::write(e.root.join("app.rs"), "fn main() {}\nfn other() {}\n").unwrap();
        let again = json!({"descricao": " envia métricas sem pedido ", "fontes": ["prova.txt", "app.rs:2"]});
        e.baak.changes_write("p", &meta("revisor"), false, |tx| {
            tx.verify_with_effects("um", Some(1), Some(&json!([again, finding()])))
        })
        .await
        .unwrap()
        .unwrap_err();
        assert_eq!(effects(&e).await, vec![recorded.clone()]);
        assert_eq!(
            history(&change(&e, "um").await, "registrar-efeito").len(),
            1
        );

        // other places are another effect
        let other = json!({"descricao": "envia métricas sem pedido", "fontes": ["app.rs:1"]});
        assert_eq!(listed(&e, json!([other])).await.len(), 2);
        assert_eq!(note(&e).await, Some(json!(["ef-1", "ef-2"])));
    }

    #[tokio::test]
    async fn a_refused_list_reports_every_problem_and_writes_nothing() {
        let e = started("efeito-recusa").await;
        let before = change(&e, "um").await;
        let secret = "token ghp_abcdefghij0123456789ABCDEFGHIJ";
        let items = json!([
            finding(),
            {"descricao": secret, "fontes": ["prova.txt"]},
            {"descricao": "sem fonte"},
            {"descricao": "", "fontes": ["nao-existe.rs", "app.rs:40"], "situacao": "aceito"},
            "solto",
            {"id": "ef-9", "situacao": "removido", "justificativa": "x"},
        ]);
        let expected = pairs(&[
            ("SEGREDO_DETECTADO", "efeitos[1].descricao"),
            ("EFEITO_SEM_FONTE", "efeitos[2].fontes"),
            ("EFEITO_INVALIDO", "efeitos[3].situacao"),
            ("EFEITO_INVALIDO", "efeitos[3].descricao"),
            ("EVIDENCIA_FONTE_INVALIDA", "efeitos[3].fontes[0]"),
            ("EVIDENCIA_FONTE_INVALIDA", "efeitos[3].fontes[1]"),
            ("EFEITO_INVALIDO", "efeitos[4]"),
            ("EFEITO_INEXISTENTE", "efeitos[5].id"),
        ]);
        assert_eq!(refused(verify(&e, 1, items.clone()).await), expected);
        // the confirmation of a secret does not apply, as in the texts of an evidence
        let confirmed =
            e.baak.changes_write("p", &meta("executor"), true, |tx| {
                tx.verify_with_effects("um", Some(1), Some(&items))
            })
            .await;
        assert_eq!(refused(confirmed), expected);
        let not_a_list = verify(&e, 1, finding()).await.unwrap_err();
        assert_eq!(
            (not_a_list.code.as_str(), not_a_list.path.as_deref()),
            ("EFEITO_INVALIDO", Some("efeitos"))
        );
        assert_eq!(change(&e, "um").await, before);
    }

    #[tokio::test]
    async fn without_effects_the_verification_answers_as_before() {
        let e = started("efeito-sem-parametro").await;
        verify(&e, 1, json!([finding()]))
            .await
            .unwrap()
            .unwrap_err();
        let rejected = write(&e, |tx| tx.verify("um", Some(1)))
            .await
            .unwrap()
            .unwrap_err();
        assert!(!rejected.extra.unwrap().contains_key("effects"));
        let null = verify(&e, 1, Value::Null).await.unwrap().unwrap_err();
        assert!(!null.extra.unwrap().contains_key("effects"));
        assert_eq!(effects(&e).await.len(), 1);

        // the result does not depend on the effects: with everything proved, an open one does not reject it
        let evidence = json!({"cenario": format!("{REQUIREMENT}#c1"), "tipo": "inspecao", "resultado": "aprovado",
            "ambiente": "local", "justificativa": "conferido", "fontes": ["prova.txt"]});
        write(&e, |tx| tx.record_evidence("um", Some(1), &evidence, None))
            .await
            .unwrap();
        write(&e, |tx| {
            tx.update_task("um", "t1", "concluida", Some(1), None)
        })
        .await
        .unwrap();
        let plain = write(&e, |tx| tx.verify("um", Some(1)))
            .await
            .unwrap()
            .unwrap();
        assert!(plain.get("effects").is_none());
        let with = verify(&e, 1, json!([])).await.unwrap().unwrap();
        assert_eq!(with["verification"]["resultado"], "aprovado");
        assert_eq!(with["effects"][0]["situacao"], "aberto");
    }

    /// changes/efeitos#registro#aceitar
    #[tokio::test]
    async fn accepting_needs_the_person_and_their_answer() {
        let e = started("efeito-aceitar").await;
        listed(&e, json!([finding()])).await;
        let open = change(&e, "um").await;
        let accept = |extra: Value| {
            let mut item = json!({"id": "ef-1", "situacao": "aceito"});
            for (k, v) in extra.as_object().unwrap() {
                item[k.as_str()] = v.clone();
            }
            json!([item])
        };
        for (extra, code, path) in [
            (json!({}), "APROVACAO_HUMANA_AUSENTE", "aceitoPor"),
            (
                json!({"confirmacao": "sim"}),
                "APROVACAO_HUMANA_AUSENTE",
                "aceitoPor",
            ),
            (
                json!({"aceitoPor": "Ana"}),
                "APROVACAO_SEM_CONFIRMACAO",
                "confirmacao",
            ),
            (
                json!({"aceitoPor": "executor", "confirmacao": "sim"}),
                "APROVACAO_NAO_HUMANA",
                "aceitoPor",
            ),
            (
                json!({"aceitoPor": "Ana", "confirmacao": "AKIAABCDEFGHIJKLMNOP"}),
                "SEGREDO_DETECTADO",
                "confirmacao",
            ),
            (
                json!({"aceitoPor": "Ana", "confirmacao": "sim", "justificativa": "x"}),
                "EFEITO_INVALIDO",
                "justificativa",
            ),
        ] {
            let path = format!("efeitos[0].{path}");
            assert_eq!(
                refused(verify(&e, 1, accept(extra)).await),
                pairs(&[(code, &path)])
            );
        }
        assert_eq!(change(&e, "um").await, open);
        assert_eq!(note(&e).await, Some(json!(["ef-1"])));

        let yes = json!({"aceitoPor": "Ana", "confirmacao": "sim, pode ficar"});
        listed(&e, accept(yes.clone())).await;
        assert_eq!(note(&e).await, None);
        let accepted = effects(&e).await[0].clone();
        assert_eq!(accepted["situacao"], "aceito");
        assert_eq!(
            accepted["descricao"],
            open["estado"]["efeitos"][0]["descricao"]
        );
        let how = &accepted["resolucao"];
        assert_eq!(
            (&how["aceitoPor"], &how["confirmacao"], &how["por"]),
            (&json!("Ana"), &json!("sim, pode ficar"), &json!("executor"))
        );
        let c = change(&e, "um").await;
        let entry = history(&c, "resolver-efeito")[0];
        assert_eq!(
            (&entry["efeito"], &entry["situacao"], &entry["aceitoPor"]),
            (&json!("ef-1"), &json!("aceito"), &json!("Ana"))
        );

        // repeating the finding or the same resolution changes nothing; another resolution is refused
        listed(&e, json!([finding()])).await;
        listed(&e, accept(yes)).await;
        for other in [
            accept(json!({"aceitoPor": "Bia", "confirmacao": "sim, pode ficar"})),
            json!([{"id": "ef-1", "situacao": "removido", "justificativa": "saiu"}]),
        ] {
            assert_eq!(
                refused(verify(&e, 1, other).await),
                pairs(&[("EFEITO_JA_RESOLVIDO", "efeitos[0].situacao")])
            );
        }
        assert_eq!(effects(&e).await, vec![accepted]);
        assert_eq!(history(&change(&e, "um").await, "resolver-efeito").len(), 1);
    }

    /// changes/efeitos#registro#resolver
    #[tokio::test]
    async fn removing_or_covering_by_the_contract_clears_the_warning() {
        let e = started("efeito-resolver").await;
        let second = json!({"descricao": "grava um arquivo", "fontes": [{"tipo": "codigo", "repo": "workspace",
            "caminho": "app.rs", "linhas": [1, 1]}]});
        listed(&e, json!([finding(), second])).await;
        let new_requirement = "catalogo/resposta#arquivos";
        let removed =
            json!({"id": "ef-1", "situacao": "removido", "justificativa": "código apagado"});
        let covered =
            json!({"id": "ef-2", "situacao": "no-contrato", "requisito": new_requirement});
        for (item, code, path) in [
            (
                json!({"id": "ef-1", "situacao": "removido"}),
                "EFEITO_SEM_JUSTIFICATIVA",
                "justificativa",
            ),
            (
                json!({"id": "ef-1", "situacao": "aberto"}),
                "EFEITO_INVALIDO",
                "situacao",
            ),
            (covered.clone(), "REQUISITO_FORA_DA_CHANGE", "requisito"),
        ] {
            let path = format!("efeitos[0].{path}");
            assert_eq!(
                refused(verify(&e, 1, json!([item])).await),
                pairs(&[(code, &path)])
            );
        }
        listed(&e, json!([removed])).await;
        assert_eq!(note(&e).await, Some(json!(["ef-2"])));

        // the effects outlive a new revision, which is how one gets into the contract
        let mut revised = contract("um", "contadores", json!([]));
        let mut delta = revised["deltas"][0].clone();
        delta["id"] = "d2".into();
        delta["requisito"] = "arquivos".into();
        delta["nome"] = "Req arquivos".into();
        revised["deltas"].as_array_mut().unwrap().push(delta);
        let before = effects(&e).await;
        let i = input(revised);
        write(&e, |tx| tx.revise("um", &i, Some(1))).await.unwrap();
        assert_eq!(effects(&e).await, before);
        verify(&e, 2, json!([covered])).await.unwrap().unwrap_err();
        assert_eq!(note(&e).await, None);
        let c = change(&e, "um").await;
        let stored = arr(&c["estado"], "efeitos");
        assert_eq!(stored[0]["resolucao"]["justificativa"], "código apagado");
        assert_eq!(stored[1]["situacao"], "no-contrato");
        assert_eq!(stored[1]["resolucao"]["requisito"], new_requirement);
        assert_eq!(stored[1]["resolucao"]["revisao"], 2);
        let entries = history(&c, "resolver-efeito");
        assert_eq!(entries[0]["justificativa"], "código apagado");
        assert_eq!(entries[1]["requisito"], new_requirement);

        // the same resolution stays idempotent after the requirement leaves a later revision
        let i = input(contract("um", "contadores", json!([])));
        write(&e, |tx| tx.revise("um", &i, Some(2))).await.unwrap();
        verify(&e, 3, json!([covered])).await.unwrap().unwrap_err();
        assert_eq!(history(&change(&e, "um").await, "resolver-efeito").len(), 2);

        // a removed effect found again is a new open one, once
        for _ in 0..2 {
            verify(&e, 3, json!([finding()]))
                .await
                .unwrap()
                .unwrap_err();
        }
        assert_eq!(effects(&e).await.len(), 3);
        assert_eq!(note(&e).await, Some(json!(["ef-3"])));
    }

    /// changes/efeitos#registro#nao-bloqueia
    #[tokio::test]
    async fn concluding_with_an_open_effect_concludes_and_lists_it() {
        let e = started("efeito-concluir").await;
        let other = json!({"descricao": "outro", "fontes": ["prova.txt"]});
        listed(&e, json!([finding(), other])).await;
        listed(
            &e,
            json!([{"id": "ef-2", "situacao": "removido", "justificativa": "saiu"}]),
        )
        .await;
        for repeated in [false, true] {
            let done = write(&e, |tx| tx.archive("um", Some(1)))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(done["state"], "concluida");
            assert_eq!(done["alreadyArchived"] == true, repeated);
            let open = done["openEffects"].as_array().unwrap();
            assert_eq!(open.len(), 1);
            assert_eq!(open[0]["id"], "ef-1");
            assert_eq!(open[0]["descricao"], "envia métricas sem pedido");
        }
        assert_eq!(note(&e).await, Some(json!(["ef-1"])));
    }

    async fn specs(e: &Env) -> Value {
        e.baak.changes_read("p", |tx| Ok(json!(tx.read_specs()?)))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_concluded_change_takes_only_resolutions_and_keeps_everything_else() {
        let e = started("efeito-concluida").await;
        let other = json!({"descricao": "outro", "fontes": ["prova.txt"]});
        let third = json!({"descricao": "terceiro", "fontes": ["app.rs:1"]});
        listed(&e, json!([finding(), other, third])).await;
        let evidence = json!({"cenario": format!("{REQUIREMENT}#c1"), "tipo": "inspecao", "resultado": "aprovado",
            "ambiente": "local", "justificativa": "conferido", "fontes": ["prova.txt"]});
        write(&e, |tx| tx.record_evidence("um", Some(1), &evidence, None))
            .await
            .unwrap();
        write(&e, |tx| {
            tx.update_task("um", "t1", "concluida", Some(1), None)
        })
        .await
        .unwrap();
        write(&e, |tx| tx.verify("um", Some(1)))
            .await
            .unwrap()
            .unwrap();
        write(&e, |tx| tx.archive("um", Some(1)))
            .await
            .unwrap()
            .unwrap();
        let before = change(&e, "um").await;
        let specs_before = specs(&e).await;
        assert_eq!(before["estado"]["verificacao"]["resultado"], "aprovado");
        assert_eq!(note(&e).await, Some(json!(["ef-1", "ef-2", "ef-3"])));
        let next = e.baak.change_next("p", "um").await.unwrap();
        assert_eq!(next["revision"], 1);

        // without effects it is refused as any other operation of the implementation
        for attempt in [
            write(&e, |tx| tx.verify("um", Some(1))).await,
            verify(&e, 1, Value::Null).await,
        ] {
            assert_eq!(attempt.unwrap_err().code, "TRANSICAO_INVALIDA");
        }
        // one new effect refuses the whole list, resolutions included
        let accept =
            json!({"id": "ef-1", "situacao": "aceito", "aceitoPor": "Ana", "confirmacao": "sim"});
        let mixed = json!([accept, {"descricao": "novo", "fontes": ["prova.txt"]}]);
        assert_eq!(
            refused(verify(&e, 1, mixed).await),
            pairs(&[("EFEITO_EM_CHANGE_CONCLUIDA", "efeitos[1]")])
        );
        let stale = verify(&e, 0, json!([accept])).await.unwrap_err();
        assert_eq!(stale.code, "REVISAO_CONFLITANTE");
        assert_eq!(stale.extra.unwrap()["currentRevision"], 1);
        assert_eq!(change(&e, "um").await, before);

        let removed = json!({"id": "ef-2", "situacao": "removido", "justificativa": "saiu"});
        let covered = json!({"id": "ef-3", "situacao": "no-contrato", "requisito": REQUIREMENT});
        let resolutions = json!([accept, removed, covered]);
        let answer = verify(&e, 1, resolutions.clone()).await.unwrap().unwrap();
        assert_eq!(
            (&answer["state"], &answer["revision"]),
            (&json!("concluida"), &json!(1))
        );
        assert!(answer.get("verification").is_none() && answer.get("matrix").is_none());
        let situations: Vec<&str> = arr(&answer, "effects")
            .iter()
            .map(|x| s(x, "situacao"))
            .collect();
        assert_eq!(situations, ["aceito", "removido", "no-contrato"]);
        assert_eq!(note(&e).await, None);

        let after = change(&e, "um").await;
        for key in [
            "estado",
            "revisao",
            "hash",
            "verificacao",
            "consolidacao",
            "aprovacao",
            "evidencias",
            "tarefas",
        ] {
            assert_eq!(after["estado"][key], before["estado"][key], "{key}");
        }
        assert_eq!(after["contrato"], before["contrato"]);
        assert_eq!(specs(&e).await, specs_before);
        let entries = history(&after, "resolver-efeito");
        assert_eq!(entries.len(), 3);
        for (entry, effect) in entries.iter().zip(arr(&after["estado"], "efeitos")) {
            assert_eq!(entry["revisao"], 1);
            assert_eq!(effect["resolucao"]["revisao"], 1);
        }
        assert_eq!(
            history(&after, "verificar").len(),
            history(&before, "verificar").len()
        );
        let journal = e.baak.journal("p", 100).await.unwrap();
        let logged: Vec<_> = journal
            .iter()
            .filter(|j| j.operation == "resolve-effect")
            .collect();
        assert_eq!(logged.len(), 1);
        assert_eq!(logged[0].id, "um");
        assert_eq!(
            logged[0].extra["fields"]["effects"],
            json!(["ef-1", "ef-2", "ef-3"])
        );

        // repeating them writes nothing
        verify(&e, 1, resolutions).await.unwrap().unwrap();
        assert_eq!(change(&e, "um").await, after);
    }

    #[tokio::test]
    async fn a_cancelled_change_takes_no_effect_and_shows_no_warning() {
        let e = started("efeito-cancelada").await;
        listed(&e, json!([finding()])).await;
        write(&e, |tx| tx.cancel("um", "desistimos")).await.unwrap();
        let before = change(&e, "um").await;
        assert_eq!(before["estado"]["efeitos"][0]["situacao"], "aberto");
        assert_eq!(note(&e).await, None);
        let removed = json!({"id": "ef-1", "situacao": "removido", "justificativa": "saiu"});
        for items in [json!([removed]), json!([finding()]), json!([])] {
            assert_eq!(
                verify(&e, 1, items).await.unwrap_err().code,
                "TRANSICAO_INVALIDA"
            );
        }
        assert_eq!(change(&e, "um").await, before);
    }
}

#[cfg(test)]
mod decision_node_tests {
    //! changes/decisoes#no-grafo: the decisions of the person become nodes when the Change concludes.

    use baak_core::norms::model::{self, arr, s};
    use baak_core::{Graph, Node, ReviewResult, Status};
    use serde_json::{Value, json};

    use super::decision_tests::{Env, change, contract, env, input, meta, write};
    use crate::{BatchOperation, Baak};

    const ANSWER: &str = "pode seguir assim mesmo";
    const PERSON: &str = "Beatriz Quadros";

    fn decided(id: &str, title: &str, text: &str) -> Value {
        json!({"id": id, "titulo": title, "texto": text, "origem": "pessoa", "por": PERSON, "confirmacao": ANSWER})
    }

    async fn record(baak: &Baak, operations: Value) {
        let operations: Vec<BatchOperation> = serde_json::from_value(operations).unwrap();
        baak.record("p", operations, &meta("outro"), false)
            .await
            .map_err(|e| format!("{e:?}"))
            .unwrap();
    }

    fn node(kind: &str, title: &str, summary: &str) -> Value {
        json!({"op": "create_node", "type": kind, "title": title, "summary": summary,
            "sources": [{"kind": "conversation", "reference": "teste"}], "isolatedAllowed": "teste"})
    }

    /// In implementation; the requirement cites `nodes`.
    async fn started(e: &Env, cid: &str, requirement: &str, decisions: Value, nodes: &[&str]) {
        let mut c = contract(cid, requirement, decisions);
        c["deltas"][0]["conteudo"]["nos"] = json!(nodes);
        let i = input(c);
        write(e, |tx| tx.create(&i, false)).await.unwrap();
        write(e, |tx| tx.start(cid, Some(1))).await.unwrap();
    }

    async fn archive(e: &Env, cid: &str) -> Value {
        write(e, |tx| tx.archive(cid, Some(1)))
            .await
            .unwrap()
            .unwrap()
    }

    async fn graph(e: &Env) -> Graph {
        e.baak.graph("p").await.unwrap().0
    }

    fn decisions_of(g: &Graph) -> Vec<&Node> {
        g.nodes.iter().filter(|n| n.kind == "decision").collect()
    }

    fn reasons(report: &Value) -> Vec<(&str, &str)> {
        arr(report, "foraDoGrafo")
            .iter()
            .map(|x| (s(x, "decisao"), s(x, "motivo")))
            .collect()
    }

    /// Runs `f`, async, in the middle of the synchronous closure of a transaction.
    fn meanwhile<T>(f: impl Future<Output = T>) -> T {
        tokio::task::block_in_place(|| tokio::runtime::Handle::current().block_on(f))
    }

    /// changes/decisoes#no-grafo#criar and #repetir
    #[tokio::test]
    async fn concluding_creates_only_the_decisions_of_the_person() {
        let e = env("nos-criar").await;
        started(&e, "base", "vigente", json!([]), &[]).await;
        let without = archive(&e, "base").await;
        assert!(without.get("decisions").is_none());
        record(
            &e.baak,
            json!([
                node("module", "Leitor do catálogo", "Lê o catálogo do disco."),
                node(
                    "module",
                    "Gravador antigo",
                    "Gravava os totais num arquivo."
                ),
            ]),
        )
        .await;
        let old = "module:gravador-antigo";
        e.baak.revalidate("p", old, ReviewResult::Invalid, &meta("outro"))
            .await
            .unwrap();
        let list = json!([
            decided("cache", "Sem cache na leitura", "A leitura vai sempre ao disco."),
            {"id": "ordem", "titulo": "Ordenação alfabética", "texto": "Itens saem por nome.",
                "origem": "delegada", "por": PERSON, "confirmacao": ANSWER},
            {"id": "limite", "titulo": "Limite de cem itens", "texto": "Uma página tem até 100 itens.", "origem": "suposicao"},
            {"id": "formato", "titulo": "Saída em JSON", "texto": "A resposta usa JSON.", "origem": "suposicao"},
            {"id": "prazo", "titulo": "Prazo de expiração", "texto": "Falta definir.", "origem": "pessoa", "por": PERSON,
                "confirmacao": ANSWER, "situacao": "aberta", "pergunta": "Quantos dias?"},
            {"id": "regra", "titulo": "Contagem por tipo", "texto": "Conta cada tipo.", "origem": "spec",
                "requisito": "catalogo/resposta#vigente"},
            {"id": "velha", "titulo": "Nome dos campos", "texto": "Campos em português."},
        ]);
        started(
            &e,
            "um",
            "contadores",
            list,
            &["module:leitor-do-catalogo", old],
        )
        .await;
        write(&e, |tx| {
            tx.confirm_decision("um", Some(1), "limite", Some(PERSON), Some(ANSWER))
        })
        .await
        .unwrap();
        let before = graph(&e).await;
        assert!(decisions_of(&before).is_empty());

        let done = archive(&e, "um").await;
        let report = &done["decisions"];
        assert_eq!(
            report["criadas"],
            json!([
                {"decisao": "cache", "no": "decision:sem-cache-na-leitura"},
                {"decisao": "ordem", "no": "decision:ordenacao-alfabetica"},
                {"decisao": "limite", "no": "decision:limite-de-cem-itens"},
            ])
        );
        assert_eq!(report["existentes"], json!([]));
        assert_eq!(
            reasons(report),
            [
                ("formato", "suposicao-nao-confirmada"),
                ("prazo", "duvida-aberta"),
                ("regra", "origem-spec"),
                ("velha", "sem-origem"),
            ]
        );
        assert!(
            arr(report, "foraDoGrafo")
                .iter()
                .all(|x| !s(x, "detalhe").is_empty())
        );

        let after = graph(&e).await;
        assert_eq!(decisions_of(&after).len(), 3);
        assert_eq!(after.nodes.len(), before.nodes.len() + 3);
        let n = after.node("decision:sem-cache-na-leitura").unwrap();
        assert_eq!(n.title, "Sem cache na leitura");
        assert_eq!(n.summary, "A leitura vai sempre ao disco.");
        assert_eq!(n.details, None);
        assert_eq!(n.sources.len(), 1);
        assert_eq!(
            n.sources[0].reference.as_deref(),
            Some("change:um#decisao:cache")
        );
        assert_eq!(n.provenance.created_by, "executor");
        assert_eq!(n.provenance.session.as_deref(), Some("s1"));
        assert_eq!(n.tags, ["task-trab"]);
        // linked to the cited node in use, not to the obsolete one
        let edges: Vec<_> = after
            .edges
            .iter()
            .filter(|x| x.from == n.id || x.to == n.id)
            .collect();
        assert_eq!(edges.len(), 1);
        assert_eq!(edges[0].from, "module:leitor-do-catalogo");
        assert_eq!(edges[0].kind, "related-to");
        assert!(
            edges[0]
                .description
                .contains("catalogo/resposta#contadores")
        );
        assert!(after.edges.iter().all(|x| x.from != old && x.to != old));
        // the answer and the name of the person stay in the Change
        let journal = e.baak.journal("p", 200).await.unwrap();
        let concluded: Vec<_> = journal
            .iter()
            .filter(|j| j.operation != "confirm-decision")
            .collect();
        let written = json!([after, concluded, report]).to_string();
        assert!(!written.contains(ANSWER) && !written.contains(PERSON));
        for id in [n.id.as_str(), edges[0].id.as_str()] {
            let entry = journal.iter().find(|j| j.id == id).unwrap();
            assert_eq!(entry.by.as_deref(), Some("executor"));
            assert_eq!(entry.task.as_deref(), Some("trab"));
            assert_eq!(entry.operation, if id == n.id { "create" } else { "link" });
        }
        // what the conclusion created is not something to review because of it
        assert!(!done["review"].to_string().contains("decision:"));
        assert!(e.baak.change_reviews("p").await.unwrap().is_empty());

        // again: the same answer about the decisions, and nothing written
        let revision = e.baak.project("p").await.unwrap().revision;
        let again = archive(&e, "um").await;
        assert_eq!(again["alreadyArchived"], true);
        assert_eq!(&again["decisions"], report);
        assert_eq!(e.baak.project("p").await.unwrap().revision, revision);
        assert_eq!(graph(&e).await, after);
    }

    #[tokio::test]
    async fn a_change_without_origins_concludes_as_before() {
        let e = env("nos-antiga").await;
        let list =
            json!([{"id": "velha", "titulo": "Nome dos campos", "texto": "Campos em português."}]);
        started(&e, "um", "contadores", list, &[]).await;
        let before = graph(&e).await;
        let done = archive(&e, "um").await;
        assert_eq!(
            reasons(&done["decisions"]),
            [("velha", "sem-origem")],
            "{done}"
        );
        assert_eq!(graph(&e).await, before);
        let c = change(&e, "um").await;
        assert_eq!(c["estado"]["estado"], "concluida");
        assert!(c["estado"]["consolidacao"].get("decisoes").is_none());
    }

    #[tokio::test]
    async fn a_decision_without_cited_nodes_says_why_it_is_isolated() {
        let e = env("nos-isolado").await;
        let list = json!([decided("a", "Sem cache na leitura", "Vai sempre ao disco.")]);
        started(&e, "um", "contadores", list, &[]).await;
        archive(&e, "um").await;
        let g = graph(&e).await;
        assert!(g.edges.is_empty());
        let history = json!(decisions_of(&g)[0].cycle.history).to_string();
        assert!(
            history.contains("nenhum delta da Change um cita um nó ativo"),
            "{history}"
        );
    }

    /// changes/decisoes#no-grafo#parecido
    #[tokio::test]
    async fn an_equivalent_node_is_pointed_at_and_not_duplicated() {
        let e = env("nos-parecido").await;
        let text = "A leitura vai sempre ao disco.";
        record(
            &e.baak,
            json!([
                node("decision", "Leitura sem cache", text),
                node("decision", "Formato", "Datas aparecem como dia, mês e ano."),
                node("decision", "Limite de itens", "Uma página traz cem itens."),
            ]),
        )
        .await;
        let obsolete = "decision:limite-de-itens";
        e.baak.revalidate("p", obsolete, ReviewResult::Invalid, &meta("outro"))
            .await
            .unwrap();
        let before = graph(&e).await;
        let list = json!([
            decided("cache", "Leitura sem cache", text),
            decided("palavras", "Sem cache na leitura", text),
            // the same title with another content is another decision
            decided(
                "formato",
                "Formato",
                "A resposta da rota sai em JSON compacto."
            ),
            // two alike in the same Change
            decided("nome", "Nome do binário", "O executável se chama baak."),
            decided("nome2", "Nome do binário", "O executável se chama baak."),
            // only an obsolete node says it
            decided("limite", "Limite de itens", "Uma página traz cem itens."),
        ]);
        started(&e, "um", "contadores", list, &[]).await;
        let done = archive(&e, "um").await;
        assert_eq!(done["state"], "concluida");
        let pairs = |key: &str| -> Vec<(String, String)> {
            arr(&done["decisions"], key)
                .iter()
                .map(|x| (s(x, "decisao").into(), s(x, "no").into()))
                .collect()
        };
        let expected = |list: &[(&str, &str)]| -> Vec<(String, String)> {
            list.iter()
                .map(|(a, b)| (a.to_string(), format!("decision:{b}")))
                .collect()
        };
        assert_eq!(
            pairs("existentes"),
            expected(&[
                ("cache", "leitura-sem-cache"),
                ("palavras", "leitura-sem-cache"),
                ("nome2", "nome-do-binario"),
            ])
        );
        assert_eq!(
            pairs("criadas"),
            expected(&[
                ("formato", "formato-2"),
                ("nome", "nome-do-binario"),
                ("limite", "limite-de-itens-2"),
            ])
        );
        assert_eq!(done["decisions"]["foraDoGrafo"], json!([]));
        let after = graph(&e).await;
        assert_eq!(after.nodes.len(), before.nodes.len() + 3);
        for n in &before.nodes {
            assert_eq!(after.node(&n.id), Some(n));
        }
    }

    /// No decision stops the conclusion for a reason that did not exist before.
    #[tokio::test]
    async fn what_the_graph_refuses_stays_out_with_the_reason() {
        let e = env("nos-recusa").await;
        let secret = "ghp_abcdefghij0123456789ABCDEFGHIJ";
        let long = "palavra ".repeat(120);
        let list = json!([
            decided(
                "segredo",
                "Token do robô",
                &format!("Usar {secret} no envio.")
            ),
            decided("titulo", &format!("Usar {secret}"), "Vale para o envio."),
            decided("simbolos", "???", "Título sem letra nem número."),
            decided("vazia", "Texto perdido", "será apagado"),
            decided("longa", &"Título comprido ".repeat(18), &long),
            decided("linhas", "Passos do envio", "Primeiro.\nSegundo."),
        ]);
        let i = input(contract("um", "contadores", list));
        e.baak.changes_write("p", &meta("executor"), true, |tx| tx.create(&i, false))
            .await
            .unwrap();
        write(&e, |tx| tx.start("um", Some(1))).await.unwrap();
        // a stored contract that today's validation would refuse
        write(&e, |tx| {
            let mut c = tx.read_change("um")?;
            c["contrato"]["decisoes"][3]["texto"] = "".into();
            tx.write_change(&mut c, true)
        })
        .await
        .unwrap();
        // confirming the secret for the Change does not put it in the graph
        let done =
            e.baak.changes_write("p", &meta("executor"), true, |tx| tx.archive("um", Some(1)))
                .await
                .unwrap()
                .unwrap();
        assert_eq!(done["state"], "concluida");
        let report = &done["decisions"];
        assert_eq!(
            reasons(report),
            [
                ("segredo", "recusada-pelo-grafo"),
                ("titulo", "recusada-pelo-grafo"),
                ("simbolos", "recusada-pelo-grafo"),
                ("vazia", "recusada-pelo-grafo"),
            ]
        );
        assert!(s(&report["foraDoGrafo"][0], "detalhe").contains("segredo"));
        let g = graph(&e).await;
        assert_eq!(decisions_of(&g).len(), 2);
        let leaked = json!([g.nodes, report, e.baak.journal("p", 100).await.unwrap()])
            .to_string()
            .to_lowercase();
        assert!(!leaked.contains("abcdefghij0123456789"), "{leaked}");
        let n = g
            .nodes
            .iter()
            .find(|n| n.title.starts_with("Título"))
            .unwrap();
        assert!(n.summary.chars().count() <= 280 && n.summary.ends_with("palavra…"));
        assert_eq!(n.details.as_deref(), Some(long.trim()));
        let n = g.node("decision:passos-do-envio").unwrap();
        assert_eq!(n.summary, "Primeiro. Segundo.");
        assert_eq!(n.details.as_deref(), Some("Primeiro.\nSegundo."));
    }

    /// changes/decisoes#no-grafo#falha
    #[tokio::test]
    async fn a_refused_consolidation_writes_no_node() {
        let e = env("nos-falha").await;
        let list = json!([decided("a", "Sem cache na leitura", "Vai sempre ao disco.")]);
        started(&e, "dois", "contadores", list, &[]).await;
        // the requirement this Change adds appears in the specs: the consolidation no longer applies
        write(&e, |tx| {
            let other = contract("outra", "contadores", json!([]));
            let (specs, _) = model::simulate(&Default::default(), &other, "", "");
            tx.write_spec(&specs["catalogo/resposta"])
        })
        .await
        .unwrap();
        let (before, stored) = (graph(&e).await, change(&e, "dois").await);
        let error = write(&e, |tx| tx.archive("dois", Some(1)))
            .await
            .unwrap_err();
        assert_eq!(error.code, "ID_DUPLICADO", "{error:?}");
        assert_eq!(graph(&e).await, before);
        assert_eq!(change(&e, "dois").await, stored);
    }

    /// A concurrent write makes the conclusion run again over what is stored now: it neither duplicates the nodes nor
    /// loses the other write.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_conflict_repeats_the_conclusion_without_duplicating_or_losing_writes() {
        let e = env("nos-conflito").await;
        record(
            &e.baak,
            json!([
                node("module", "Leitor do catálogo", "Lê o catálogo do disco."),
                node("module", "Tela inicial", "Mostra os totais."),
            ]),
        )
        .await;
        let list = json!([
            decided("cache", "Sem cache na leitura", "Vai sempre ao disco."),
            decided("ordem", "Ordenação alfabética", "Itens saem por nome."),
        ]);
        started(&e, "um", "contadores", list, &["module:leitor-do-catalogo"]).await;
        let mut attempts = 0;
        let done = write(&e, |tx| {
            attempts += 1;
            let out = tx.archive("um", Some(1))?;
            assert_eq!(
                out.as_ref().unwrap()["decisions"]["criadas"]
                    .as_array()
                    .unwrap()
                    .len(),
                if attempts == 1 { 2 } else { 1 }
            );
            if attempts == 1 {
                meanwhile(record(
                    &e.baak,
                    json!([
                        {"op": "update_node", "id": "module:tela-inicial", "summary": "Mostra os totais do dia."},
                        {"op": "update_node", "id": "module:leitor-do-catalogo", "summary": "Lê o catálogo da rede."},
                        node("decision", "Ordenação alfabética", "Itens saem por nome."),
                    ]),
                ));
            }
            Ok(out)
        })
        .await
        .unwrap()
        .unwrap();
        assert_eq!(attempts, 2);
        assert_eq!(done["decisions"]["existentes"][0]["decisao"], "ordem");
        let g = graph(&e).await;
        assert_eq!(decisions_of(&g).len(), 2);
        assert_eq!(g.edges.len(), 1);
        let summary = |id: &str| g.node(id).unwrap().summary.clone();
        assert_eq!(summary("module:tela-inicial"), "Mostra os totais do dia.");
        assert_eq!(
            summary("module:leitor-do-catalogo"),
            "Lê o catálogo da rede."
        );
        assert_eq!(
            g.node("decision:ordenacao-alfabetica")
                .unwrap()
                .provenance
                .created_by,
            "outro"
        );
        let journal = e.baak.journal("p", 100).await.unwrap();
        let count = |op: &str, id: &str| {
            journal
                .iter()
                .filter(|j| j.operation == op && j.id == id)
                .count()
        };
        assert_eq!(count("create", "decision:sem-cache-na-leitura"), 1);
        assert_eq!(count("archive", "um"), 1);
        let spec =
            e.baak.changes_read("p", |tx| tx.read_spec("catalogo/resposta"))
                .await
                .unwrap()
                .unwrap();
        assert_eq!(spec["revisao"], 1);
        assert!(g.nodes.iter().all(|n| n.cycle.status != Status::Obsolete));
    }

    /// The write that fails takes the specs, the state and the nodes with it.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_commit_leaves_specs_state_and_graph_untouched() {
        let e = env("nos-gravacao").await;
        record(
            &e.baak,
            json!([node("module", "Tela inicial", "Mostra os totais.")]),
        )
        .await;
        let list = json!([decided("a", "Sem cache na leitura", "Vai sempre ao disco.")]);
        started(&e, "um", "contadores", list, &["module:tela-inicial"]).await;
        let before = change(&e, "um").await;
        let mut attempts = 0;
        let error = write(&e, |tx| {
            attempts += 1;
            let out = tx.archive("um", Some(1))?;
            assert_eq!(arr(&out.as_ref().unwrap()["decisions"], "criadas").len(), 1);
            let summary = format!("Mostra os totais ({attempts}).");
            meanwhile(record(
                &e.baak,
                json!([{"op": "update_node", "id": "module:tela-inicial", "summary": summary}]),
            ));
            Ok(out)
        })
        .await
        .unwrap_err();
        assert_eq!((attempts, error.code.as_str()), (3, "CONFLICT"));
        let g = graph(&e).await;
        assert!(decisions_of(&g).is_empty() && g.edges.is_empty());
        assert_eq!(
            g.node("module:tela-inicial").unwrap().summary,
            "Mostra os totais (3)."
        );
        assert_eq!(change(&e, "um").await, before);
        let spec =
            e.baak.changes_read("p", |tx| tx.read_spec("catalogo/resposta"))
                .await
                .unwrap();
        assert!(spec.is_none());
    }

    /// Only the operations that change the graph on purpose write it: for the others it stays a copy for reading.
    #[tokio::test]
    async fn other_operations_do_not_write_the_graph() {
        let e = env("nos-outras").await;
        started(&e, "um", "contadores", json!([]), &[]).await;
        let before = graph(&e).await;
        write(&e, |tx| {
            tx.graph.nodes.clear();
            tx.graph.tasks.clear();
            tx.set_phase("um", &json!("F1"))
        })
        .await
        .unwrap();
        assert_eq!(graph(&e).await, before);
        assert!(!before.tasks.is_empty());
    }
}

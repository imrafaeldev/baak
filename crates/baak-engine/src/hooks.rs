//! Session hooks for the agent hosts (port of the legacy `hooks/`): briefing at the start, the edit
//! mark and the stop check ("record what you learned or declare nothing to record"), plus the
//! about-file context injected when the agent reads or edits a file.
//!
//! One core decides; the host adapters (claude, codex, opencode) only normalize the input and format
//! the output. Failures are silent (a hook never breaks the session; `BAAK_DEBUG=1` echoes on stderr)
//! and `BAAK_HOOKS=0` turns everything off. Per-session state lives outside the repository, in the
//! system's runtime/temp directory, with the same file names as the legacy hooks.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use baak_core::lifecycle::effective_status;
use baak_core::sources::{self, SourceState};
use baak_core::time::{self, Timestamp};
use baak_core::{Source, Status};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{Baak, Result};

pub const ATTENTION_LIMIT: usize = 5;
/// The flow reminder that closes every briefing, in the language of the process.
pub fn reminder() -> &'static str {
    baak_core::locale::l(
        "fluxo do baak: consulte antes de explorar (baak_context), confirme na fonte o que estiver vencido ou suspeito e registre ao final (baak_record); nada de valor? declare baak_nothing_to_record.",
        "baak flow: query before exploring (baak_context), confirm at the source whatever is expired or suspect, and record at the end (baak_record); nothing of value? declare baak_nothing_to_record.",
    )
}
const ABOUT_MAX_SOURCES: usize = 20;
const ABOUT_SEEN_MAX: usize = 500;

pub fn stop_reason(host: &str, session: &str) -> String {
    baak_core::lf!(
        "Esta sessão mudou arquivos e ainda não gravou nada no baak. Registre o conhecimento não trivial (com fontes e ligado a nós existentes, baak_record) ou declare o fim com baak_nothing_to_record (motivo obrigatório, host={host}, session={session}) e pare.",
        "This session changed files and has not written anything to the baak yet. Record the non-trivial knowledge (with sources and linked to existing nodes, baak_record) or declare the end with baak_nothing_to_record (reason required, host={host}, session={session}) and stop."
    )
}

/// What a compaction must keep, in the language of the process.
pub fn compact() -> &'static str {
    baak_core::locale::l(
        "Ao resumir, mantenha os ids do baak citados (nós, arestas, canvases) e o que ainda falta registrar ao final da tarefa (baak_record, ou baak_nothing_to_record se não houver nada de valor).",
        "When summarizing, keep the baak ids cited (nodes, edges, canvases) and what is still to be recorded at the end of the task (baak_record, or baak_nothing_to_record if nothing of value).",
    )
}

pub fn hooks_enabled() -> bool {
    std::env::var("BAAK_HOOKS").map(|v| v != "0").unwrap_or(true)
}

fn runtime_dir() -> PathBuf {
    std::env::var_os("XDG_RUNTIME_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

/// Stable, safe file name for a host session id.
fn state_key(session: &str) -> String {
    let clean: String = session
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .take(60)
        .collect();
    let digest = format!("{:x}", Sha256::digest(session.as_bytes()));
    format!("{clean}-{}", &digest[..8])
}

pub fn state_path(host: &str, session: &str) -> PathBuf {
    runtime_dir().join(format!("baak-hook-{host}-{}.json", state_key(session)))
}

fn read_state(host: &str, session: &str) -> Value {
    std::fs::read_to_string(state_path(host, session))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({}))
}

fn write_state(host: &str, session: &str, state: &Value) {
    let path = state_path(host, session);
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, state.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

/// The event every adapter turns its payload into.
#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub kind: String,
    pub session: String,
    pub cwd: Option<String>,
    pub continued: bool,
}

/// Canonical event name (legacy Portuguese names accepted).
pub fn event_name(e: &str) -> &str {
    match e {
        "inicio" | "start" => "start",
        "editou" | "edit" => "edit",
        "parada" | "stop" => "stop",
        "compactar" | "compact" => "compact",
        other => other,
    }
}

/// Host payload → common event; `None` when the event says nothing to the baak.
pub fn normalize(host: &str, event: &str, input: &Value) -> Option<Event> {
    let event = event_name(event);
    let s = |k: &str| input.get(k).and_then(Value::as_str).map(str::to_string);
    let (session, cwd, tool) = match host {
        "opencode" => {
            if input
                .get("parent")
                .is_some_and(|p| !p.is_null() && p != &json!(false) && p != &json!(""))
            {
                return None; // child sessions are not checked
            }
            (
                s("sessao").or_else(|| s("session")),
                s("cwd"),
                s("ferramenta").or_else(|| s("tool")),
            )
        }
        _ => (s("session_id"), s("cwd"), s("tool_name")),
    };
    let edits: &[&str] = match host {
        "claude" => &["Edit", "Write", "MultiEdit", "NotebookEdit"],
        "codex" => &["apply_patch"],
        "opencode" => &["edit", "write", "patch", "multiedit"],
        _ => return None,
    };
    let continued = match host {
        "opencode" => input
            .get("continuado")
            .or_else(|| input.get("continued"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        _ => input
            .get("stop_hook_active")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    };
    match event {
        "start" | "stop" => {}
        "edit" if tool.as_deref().is_some_and(|t| edits.contains(&t)) => {}
        "compact" if host == "opencode" => {}
        _ => return None,
    }
    Some(Event {
        kind: event.to_string(),
        session: session.unwrap_or_default(),
        cwd,
        continued,
    })
}

/// Output when there is nothing to say.
pub fn neutral(host: &str) -> String {
    if host == "opencode" {
        String::new()
    } else {
        "{}".into()
    }
}

/// Briefing (start), stop reason (stop) or compaction instruction, formatted for the host.
pub fn format(host: &str, event: &str, decision: Option<&str>) -> String {
    match (host, event, decision) {
        ("claude", "start", Some(d)) => {
            json!({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": d}})
                .to_string()
        }
        ("codex", "start", d) => d.unwrap_or_default().to_string(), // plain text is developer context on SessionStart
        ("opencode", _, d) => d.unwrap_or_default().to_string(),
        (_, "stop", Some(d)) => json!({"decision": "block", "reason": d}).to_string(),
        _ => neutral(host),
    }
}

/// Repository cited by sources from the session directory (`shop-projects/<repo>` or `<repo>/...`).
fn repo_of_cwd(root: &Path, cwd: &Path) -> Option<String> {
    let rel = cwd
        .canonicalize()
        .ok()?
        .strip_prefix(root.canonicalize().ok()?)
        .ok()?
        .to_path_buf();
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    match parts.as_slice() {
        [] => None,
        [first, second, ..] if first == "shop-projects" => Some(second.clone()),
        [first, ..] if ["data", "docs", "knowledge", "scripts"].contains(&first.as_str()) => None,
        [first, ..] => Some(first.clone()),
    }
}

fn cites_repo(sources: &[Source], repo: &str) -> bool {
    sources.iter().any(|s| {
        s.repo.as_deref() == Some(repo)
            || s.path
                .as_deref()
                .is_some_and(|p| p.starts_with(&format!("{repo}/")))
    })
}

impl Baak {
    /// At most 15 lines: project, other projects, recent tasks, attention for the repository and the flow reminder.
    pub async fn briefing(&self, cwd: &Path, now: Timestamp) -> Result<String> {
        let project = self.project_for_dir(cwd).await?;
        let mut lines = vec![baak_core::lf!("baak — projeto {project}", "baak — project {project}")];
        let others: Vec<String> = self
            .projects()
            .await?
            .into_iter()
            .map(|p| p.name)
            .filter(|n| *n != project)
            .collect();
        if !others.is_empty() {
            lines.push(baak_core::lf!(
                "outros projetos: {} (passe 'project' às ferramentas do baak)",
                "other projects: {} (pass 'project' to the baak tools)",
                others.join(", ")
            ));
        }
        if self.project(&project).await.is_ok() {
            let entries = self
                .store
                .journal_range(&project, Some(now - chrono::Duration::days(7)), None)
                .await
                .map_err(crate::store_error)?;
            let mut tasks: Vec<String> = Vec::new();
            for e in entries.iter().rev() {
                if let Some(t) = &e.task
                    && !tasks.contains(t)
                {
                    tasks.push(t.clone());
                }
                if tasks.len() == 3 {
                    break;
                }
            }
            if !tasks.is_empty() {
                lines.push(baak_core::lf!("tarefas com atividade (7 d): {}", "tasks with activity (7 d): {}", tasks.join(", ")));
                lines.extend(self.work_notice(&project, &tasks[0]).await?);
            }
            if let Ok(root) = self.root(&project).await
                && let Some(repo) = repo_of_cwd(&root, cwd)
            {
                let (g, _) = self.evidence_graph(&project).await?;
                let mut ids = Vec::new();
                let flag = |st: Status| matches!(st, Status::Suspect | Status::Expired);
                for n in &g.nodes {
                    let st = effective_status(&n.cycle, now);
                    if flag(st) && cites_repo(&n.sources, &repo) {
                        ids.push(format!("{} ({})", n.id, st.as_str()));
                    }
                }
                for e in &g.edges {
                    let st = effective_status(&e.cycle, now);
                    if flag(st) && cites_repo(&e.sources, &repo) {
                        ids.push(format!("{} ({})", e.id, st.as_str()));
                    }
                }
                if !ids.is_empty() {
                    lines.push(baak_core::lf!("atenção — {} itens vencidos/suspeitos com fontes em {repo}; confirme na fonte:", "attention — {} expired/suspect items with sources in {repo}; confirm at the source:", ids.len()));
                    lines.extend(ids.iter().take(ATTENTION_LIMIT).map(|i| format!("  - {i}")));
                }
            }
        }
        lines.push(reminder().to_string());
        Ok(lines.join("\n"))
    }

    /// Up to three lines about the Work item with the most recent activity: its Change in progress (or the latest
    /// proposal), the next step with what blocks or is pending, and the viewer address with the Work item active.
    /// Nothing when the task has no record and no Change (the notice stays as before).
    async fn work_notice(&self, project: &str, task: &str) -> Result<Vec<String>> {
        let Ok((id, _)) = baak_core::tasks::task_id(task) else {
            return Ok(vec![]);
        };
        let (g, _) = self.graph(project).await?;
        let Some(work) = self.work_state(project, &g, &id).await? else {
            return Ok(vec![]);
        };
        let base = std::env::var("BAAK_APP_URL")
            .ok()
            .filter(|b| !b.trim().is_empty());
        let base = base
            .as_deref()
            .unwrap_or(crate::viewer::DEFAULT_BASE)
            .trim_end_matches('/');
        let url = format!("{base}/{}", work["url"].as_str().unwrap_or_default());
        let f = &work["featured"];
        if f.is_null() {
            return Ok(vec![baak_core::lf!("trabalho ativo: {id} — nenhuma Change aberta · {url}", "active work: {id} — no open Change · {url}")]);
        }
        let str_of = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let tasks = &f["tasks"];
        let next = &f["next"];
        let codes = |k: &str| -> Vec<String> {
            next[k]
                .as_array()
                .into_iter()
                .flatten()
                .map(|b| str_of(&b["code"]))
                .collect()
        };
        let blockers = codes("blockers");
        let notes: Vec<String> = codes("notes")
            .into_iter()
            .filter(|c| c != "APROVACAO_AUSENTE")
            .collect();
        let step = if !blockers.is_empty() {
            baak_core::lf!(
                "{} bloqueado por {}",
                "{} blocked by {}",
                str_of(&next["action"]),
                blockers.join(", ")
            )
        } else if !notes.is_empty() {
            baak_core::lf!(
                "{} (pendente: {})",
                "{} (pending: {})",
                str_of(&next["action"]),
                notes.join(", ")
            )
        } else {
            baak_core::lf!("{} (pronto)", "{} (ready)", str_of(&next["action"]))
        };
        Ok(vec![
            baak_core::lf!(
                "trabalho ativo: {id} — Change {} \"{}\" ({}, {}/{} tarefas)",
                "active work: {id} — Change {} \"{}\" ({}, {}/{} tasks)",
                str_of(&f["id"]),
                str_of(&f["title"]),
                str_of(&f["state"]),
                tasks["completed"],
                tasks["total"]
            ),
            baak_core::lf!("próximo: {step} · baak_context task={id} para o estado completo", "next: {step} · baak_context task={id} for the full state"),
            baak_core::lf!("visualizador: {url}", "viewer: {url}"),
        ])
    }

    /// Start (or compaction, which keeps the session state): records the start and returns the briefing.
    pub async fn hook_start(&self, host: &str, session: &str, cwd: &Path) -> Result<String> {
        let now = time::now();
        let mut st = read_state(host, session);
        let o = st.as_object_mut().expect("object");
        o.entry("inicio").or_insert(json!(time::format(now)));
        o.entry("editou").or_insert(json!(false));
        o.entry("cobrado").or_insert(json!(false));
        write_state(host, session, &st);
        self.briefing(cwd, now).await
    }

    /// Marks the edit; returns fast (the agent's tool result cannot wait).
    pub fn hook_edit(host: &str, session: &str) {
        let mut st = read_state(host, session);
        if st.as_object().is_none_or(|o| o.is_empty()) {
            st = json!({"inicio": time::format(time::now())}); // hook installed mid-session: the first event counts
        }
        st["editou"] = json!(true);
        write_state(host, session, &st);
    }

    /// The stop reason, or `None` to let the session stop. Once per session; checks every project
    /// (the agent may have written to another one through the MCP).
    pub async fn hook_stop(
        &self,
        host: &str,
        session: &str,
        continued: bool,
    ) -> Result<Option<String>> {
        let mut st = read_state(host, session);
        if st.get("editou") != Some(&json!(true))
            || st.get("cobrado") == Some(&json!(true))
            || continued
        {
            return Ok(None);
        }
        let since = st
            .get("inicio")
            .and_then(Value::as_str)
            .and_then(|s| time::parse(s).ok())
            .unwrap_or_else(time::now);
        for p in self.projects().await? {
            let wrote = match self.store.journal_range(&p.name, Some(since), None).await {
                Ok(entries) => entries.iter().any(|e| e.by.as_deref() == Some(host)),
                Err(_) => true, // the check failed: do not block
            };
            if wrote {
                return Ok(None);
            }
            let declared = self
                .store
                .sessions(&p.name, 10_000)
                .await
                .map(|list| {
                    list.iter().any(|r| {
                        r.host.as_deref() == Some(host)
                            && r.session.as_deref() == Some(session)
                            && r.at >= since
                    })
                })
                .unwrap_or(true);
            if declared {
                return Ok(None);
            }
        }
        st["cobrado"] = json!(true);
        write_state(host, session, &st);
        Ok(Some(stop_reason(host, session)))
    }

    /// Runs one host hook. Never fails: any problem yields the neutral output.
    pub async fn hook(&self, host: &str, event: &str, input: &Value, default_cwd: &Path) -> String {
        if !["claude", "codex", "opencode"].contains(&host) {
            return String::new();
        }
        let Some(ev) = normalize(host, event, input).filter(|_| hooks_enabled()) else {
            return neutral(host);
        };
        let cwd = ev
            .cwd
            .as_deref()
            .map(PathBuf::from)
            .unwrap_or_else(|| default_cwd.to_path_buf());
        let out: Result<String> = async {
            Ok(match ev.kind.as_str() {
                "start" => format(
                    host,
                    "start",
                    Some(&self.hook_start(host, &ev.session, &cwd).await?),
                ),
                "edit" => {
                    Self::hook_edit(host, &ev.session);
                    neutral(host)
                }
                "stop" => format(
                    host,
                    "stop",
                    self.hook_stop(host, &ev.session, ev.continued)
                        .await?
                        .as_deref(),
                ),
                "compact" => format(host, "compact", Some(compact())),
                _ => neutral(host),
            })
        }
        .await;
        out.unwrap_or_else(|e| {
            if std::env::var("BAAK_DEBUG").is_ok() {
                eprintln!("baak hook: {e:?}");
            }
            neutral(host)
        })
    }

    /// Knowledge citing a file: `[{id, nature, title, status, summary?, confirm}]`, line-range matches first.
    pub async fn about_path(
        &self,
        project: &str,
        file: &Path,
        lines: Option<[u32; 2]>,
    ) -> Result<Vec<Value>> {
        let root = self.root(project).await?;
        let abs = if file.is_absolute() {
            file.to_path_buf()
        } else {
            root.join(file)
        };
        let abs = abs.canonicalize().unwrap_or(abs);
        let (g, _) = self.evidence_graph(project).await?;
        let now = time::now();
        let matches = |s: &Source| -> bool {
            s.is_local() && s.path.is_some() && {
                let path = sources::resolve(&root, s);
                path.canonicalize().unwrap_or(path) == abs
            }
        };
        let priority = |s: &Source| -> u8 {
            match (lines, s.lines) {
                (None, _) => 0,
                (Some(_), None) => 1,
                (Some(r), Some(c)) if c[0] <= r[1] && r[0] <= c[1] => 0,
                _ => 2,
            }
        };
        let mut found: Vec<(u8, &str, String, Value)> = Vec::new();
        let mut consider = |nature: &'static str,
                            id: &str,
                            title: &str,
                            status: String,
                            summary: Option<&str>,
                            srcs: &[Source]| {
            let hits: Vec<&Source> = srcs.iter().filter(|s| matches(s)).collect();
            if hits.is_empty() {
                return;
            }
            let p = hits.iter().map(|s| priority(s)).min().unwrap_or(0);
            let confirm = status != "active"
                || hits.len() > ABOUT_MAX_SOURCES
                || hits.iter().take(ABOUT_MAX_SOURCES).any(|s| {
                    matches!(
                        sources::verify(&root, s),
                        SourceState::Changed | SourceState::Removed | SourceState::Unavailable
                    )
                });
            let mut v = json!({"id": id, "nature": nature, "title": title, "status": status, "confirm": confirm});
            if let Some(sm) = summary {
                v["summary"] = json!(sm);
            }
            found.push((p, nature, id.to_string(), v));
        };
        for n in &g.nodes {
            let st = effective_status(&n.cycle, now);
            if st != Status::Obsolete {
                consider(
                    "node",
                    &n.id,
                    &n.title,
                    st.as_str().to_string(),
                    Some(&n.summary),
                    &n.sources,
                );
            }
        }
        for e in &g.edges {
            let st = effective_status(&e.cycle, now);
            if st != Status::Obsolete {
                consider(
                    "edge",
                    &e.id,
                    &e.description,
                    st.as_str().to_string(),
                    None,
                    &e.sources,
                );
            }
        }
        drop(consider);
        found.sort_by(|a, b| (a.0, a.1, &a.2).cmp(&(b.0, b.1, &b.2)));
        Ok(found.into_iter().map(|(_, _, _, v)| v).collect())
    }

    /// PreToolUse/PostToolUse context for Claude Code (Read, Edit, Write): who in the baak cites the file,
    /// once per file per session. Never fails.
    pub async fn about_hook(&self, input: &str, default_cwd: &Path) -> String {
        let r: Result<Option<String>> = async {
            let Ok(v) = serde_json::from_str::<Value>(input) else { return Ok(None) };
            let tool = v.get("tool_name").and_then(Value::as_str).unwrap_or_default();
            if !["Read", "Edit", "Write"].contains(&tool) {
                return Ok(None);
            }
            let ti = v.get("tool_input").cloned().unwrap_or(json!({}));
            let Some(path) = ti.get("file_path").or_else(|| ti.get("path")).and_then(Value::as_str).filter(|p| !p.is_empty()) else { return Ok(None) };
            let Some(session) = v.get("session_id").and_then(Value::as_str).filter(|s| !s.is_empty()) else { return Ok(None) };
            let range = match (ti.get("offset").and_then(Value::as_u64), ti.get("limit").and_then(Value::as_u64)) {
                (Some(o), Some(l)) if l > 0 => Some([o as u32, (o + l - 1) as u32]),
                _ => None,
            };
            let cwd = v.get("cwd").and_then(Value::as_str).map(PathBuf::from).unwrap_or_else(|| default_cwd.to_path_buf());
            let project = self.project_for_dir(&cwd).await?;
            if self.project(&project).await.is_err() {
                return Ok(None);
            }
            let file = if Path::new(path).is_absolute() { PathBuf::from(path) } else { cwd.join(path) };
            let items = self.about_path(&project, &file, range).await?;
            if items.is_empty() {
                return Ok(None);
            }
            // Deduplicate a projection, not a path: a new divergence must interrupt the session.
            let key = format!("{:x}", Sha256::digest(serde_json::to_vec(&(&project, &file, &items)).unwrap_or_default()));
            let seen_path = runtime_dir().join(format!("baak-sobre-arquivo-{}.json", &format!("{:x}", Sha256::digest(session.as_bytes()))[..24]));
            let mut seen: Vec<String> = std::fs::read_to_string(&seen_path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
            if seen.contains(&key) {
                return Ok(None);
            }
            seen.push(key);
            let skip = seen.len().saturating_sub(ABOUT_SEEN_MAX);
            let seen: Vec<String> = seen.into_iter().skip(skip).collect();
            let tmp = seen_path.with_extension("tmp");
            if std::fs::write(&tmp, serde_json::to_string(&seen).unwrap_or_default()).is_ok() {
                let _ = std::fs::rename(&tmp, &seen_path);
            }
            let mut lines = vec![baak_core::lf!("baak sobre {path}:", "baak about {path}:")];
            for it in items.iter().take(10) {
                if it["confirm"] == true {
                    lines.push(baak_core::lf!("- {} [em quarentena, confira a fonte]", "- {} [quarantined, verify source]", it["id"].as_str().unwrap_or_default()));
                    continue;
                }
                let text = it.get("summary").and_then(Value::as_str).filter(|s| !s.is_empty()).or_else(|| it["title"].as_str()).unwrap_or_default();
                lines.push(format!("- {} [{}]: {text}", it["id"].as_str().unwrap_or_default(), it["status"].as_str().unwrap_or_default()));
            }
            lines.push(baak_core::locale::l("Veja baak_about_file para fontes e linhas.", "See baak_about_file for sources and lines.").into());
            let event = v.get("hook_event_name").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| if tool == "Read" { "PostToolUse".into() } else { "PreToolUse".into() });
            Ok(Some(json!({"hookSpecificOutput": {"hookEventName": event, "additionalContext": lines.join("\n")}}).to_string()))
        }
        .await;
        match r {
            Ok(Some(s)) => s,
            Ok(None) => String::new(),
            Err(e) => {
                if std::env::var("BAAK_DEBUG").is_ok() {
                    eprintln!("baak about --hook: {e:?}");
                }
                String::new()
            }
        }
    }
}

/// Repositories cited by a set of sources (for diagnostics).
pub fn repos(sources: &[Source]) -> BTreeSet<String> {
    baak_core::sources::repos(sources)
}

#[cfg(test)]
mod tests {
    use super::reminder;
    use crate::changes::ChangeInput;
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    fn input(id: &str) -> ChangeInput {
        ChangeInput {
            contract: json!({"esquema":1,"id":id,"titulo":format!("Change {id}"),"objetivo":"a","escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"deltas":[{"id":"d1","capacidade":format!("teste/{id}"),"operacao":"adicionar","requisito":"req",
            "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":[format!("teste/{id}#req#c1")],"escopo":["x"],"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        }
    }

    async fn baak_with(projects: &[(&str, &std::path::Path)]) -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        for (name, root) in projects {
            store
                .create_project(name, Some(root.to_str().unwrap()), &Default::default())
                .await
                .unwrap();
        }
        Baak::new(store)
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("baak-hooks-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// agentes/retomada#aviso-de-sessao#aviso: the Work item with the latest activity, its Change in progress, the
    /// next step and the viewer address, in at most three lines after the task list.
    #[tokio::test]
    async fn session_notice_points_to_the_work() {
        let _english = baak_core::locale::enter(baak_core::locale::Locale::English);
        let root = dir("aviso");
        let baak = baak_with(&[("p", &root)]).await;
        let meta = WriteMeta {
            by: Some("agente".into()),
            task: Some("trab".into()),
            session: Some("s1".into()),
            ..Default::default()
        };
        baak.changes_write("p", &meta, false, |tx| tx.create(&input("um"), false))
            .await
            .unwrap();
        baak.changes_write("p", &meta, false, |tx| tx.create(&input("dois"), false))
            .await
            .unwrap();
        baak.changes_write("p", &meta, false, |tx| tx.start("dois", Some(1)))
            .await
            .unwrap();
        let text = baak.briefing(&root, baak_core::time::now()).await.unwrap();
        let lines: Vec<&str> = text.lines().collect();
        let at = lines
            .iter()
            .position(|l| l.starts_with("tasks with activity"))
            .expect(&text);
        assert_eq!(lines[at], "tasks with activity (7 d): trab");
        let work: Vec<&str> = lines[at + 1..]
            .iter()
            .take_while(|l| **l != reminder())
            .copied()
            .collect();
        assert!(work.len() <= 3, "{work:?}");
        assert_eq!(
            work[0],
            "active work: trab — Change dois \"Change dois\" (em-implementacao, 0/1 tasks)"
        );
        assert!(
            work[1].starts_with("next: archive (pending: TAREFA_PENDENTE"),
            "{}",
            work[1]
        );
        assert!(work[1].ends_with("baak_context task=trab for the full state"));
        assert!(
            work[2].starts_with("viewer: http") && work[2].ends_with("/#/p/p/tasks/trab?w=trab"),
            "{}",
            work[2]
        );
        assert!(lines.len() <= 15);
        std::fs::remove_dir_all(root).ok();
    }

    /// agentes/retomada#aviso-de-sessao#vazio: without recent activity the notice is the same as before.
    #[tokio::test]
    async fn session_notice_without_work_is_unchanged() {
        let _english = baak_core::locale::enter(baak_core::locale::Locale::English);
        let root = dir("vazio");
        let baak = baak_with(&[("q", &root)]).await;
        let text = baak.briefing(&root, baak_core::time::now()).await.unwrap();
        assert_eq!(text, format!("baak — project q\n{}", reminder()));
        // activity under a task without Change (a node written under it opens the Work item record)
        let meta = WriteMeta {
            by: Some("agente".into()),
            task: Some("solta".into()),
            ..Default::default()
        };
        baak.add_node(
            "q",
            baak_core::ops::NewNode {
                kind: "concept".into(),
                title: "Solta".into(),
                summary: "nó escrito sob a tarefa".into(),
                sources: vec![baak_core::sources::parse_short("conversation:test").unwrap()],
                ..Default::default()
            },
            &meta,
        )
        .await
        .unwrap();
        // with activity but no Change, one line: the Work item and its address, no next step to invent
        let text = baak.briefing(&root, baak_core::time::now()).await.unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[1], "tasks with activity (7 d): solta");
        assert!(
            lines[2].starts_with("active work: solta — no open Change · http")
                && lines[2].ends_with("/#/p/q/tasks/solta?w=solta"),
            "{text}"
        );
        assert_eq!(lines[3], reminder());
        std::fs::remove_dir_all(root).ok();
    }
}

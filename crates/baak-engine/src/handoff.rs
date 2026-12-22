//! A question package built from a selection (agentes/delegacao#pacote-da-selecao): the objects, the recorded path
//! between the first two, their sources with the state on disk, the graph revision, the question and the declared
//! gaps, plus a prompt and a viewer link. The viewer (`GET /handoff`) and `baak_context` with `selection` return the
//! same package; resuming with `since` (the `consultedAt` of an earlier package) marks what changed since then.

use std::collections::BTreeMap;

use baak_core::lifecycle::effective_status;
use baak_core::sources::{self, SourceState};
use baak_core::time::{self, Timestamp};
use baak_core::{BaakError, lf};
use serde_json::{Value, json};

use crate::{Baak, Result, store_error};

/// Objects in one package.
pub const MAX_SELECTION: usize = 5;

fn state_name(s: &SourceState) -> &'static str {
    match s {
        SourceState::Ok => "ok",
        SourceState::Moved(_) => "moved",
        SourceState::Changed => "changed",
        SourceState::Removed => "removed",
        SourceState::Unavailable => "unavailable",
        SourceState::NotLocal => "not-local",
    }
}

fn source_text(s: &baak_core::Source) -> String {
    if let Some(path) = &s.path {
        let base = format!("{}:{path}", s.repo.as_deref().unwrap_or("workspace"));
        return match s.lines {
            Some([a, b]) => format!("{base}:{a}-{b}"),
            None => base,
        };
    }
    s.url.clone().or_else(|| s.reference.clone()).unwrap_or_default()
}

/// Viewer address (hash route) that opens the selection: the first object selected, the second pinned.
pub fn viewer_link(project: &str, selection: &[String]) -> String {
    let enc = |v: &str| v.replace('%', "%25").replace('&', "%26").replace('#', "%23").replace('?', "%3F").replace(' ', "%20");
    let mut link = format!("#/p/{}/graph?sel={}", enc(project), enc(&selection[0]));
    if let Some(second) = selection.get(1) {
        link.push_str(&format!("&fixo={}", enc(second)));
    }
    link
}

impl Baak {
    /// The package of a selection (1 to [`MAX_SELECTION`] node ids). `since`: instant of an earlier package.
    pub async fn handoff(&self, project: &str, selection: &[String], question: Option<&str>, since: Option<Timestamp>) -> Result<Value> {
        let selection: Vec<String> = {
            let mut seen = Vec::new();
            for id in selection.iter().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                if !seen.iter().any(|x| x == id) {
                    seen.push(id.to_string());
                }
            }
            seen
        };
        if selection.is_empty() {
            return Err(BaakError::invalid("selection needs at least one node id").at("selection"));
        }
        if selection.len() > MAX_SELECTION {
            return Err(BaakError::invalid(format!("selection takes at most {MAX_SELECTION} node ids")).at("selection"));
        }
        let (graph, revision) = self.graph(project).await?;
        let root = self.root(project).await?;
        let now = time::now();
        let mut gaps: Vec<Value> = Vec::new();
        let mut objects = Vec::new();
        let mut found = Vec::new();
        let mut sources_out = Vec::new();
        for id in &selection {
            let Some(n) = graph.node(id) else {
                gaps.push(json!({"code": "OBJETO_AUSENTE", "item": id, "message": lf!(
                    "{} não está no grafo (removido ou renomeado)", "{} is not in the graph (removed or renamed)", id)}));
                continue;
            };
            found.push(id.clone());
            let status = effective_status(&n.cycle, now);
            objects.push(json!({
                "id": n.id, "title": n.title, "type": n.kind, "summary": n.summary,
                "status": status, "validityReading": baak_core::validity::reading(&n.extra, now),
                "link": viewer_link(project, std::slice::from_ref(&n.id)),
            }));
            if n.sources.is_empty() {
                gaps.push(json!({"code": "SEM_FONTE", "item": id, "message": lf!(
                    "{} não tem fonte registrada", "{} has no recorded source", id)}));
            }
            for (index, s) in n.sources.iter().enumerate() {
                let state = sources::verify(&root, s);
                if matches!(state, SourceState::Changed | SourceState::Removed | SourceState::Unavailable) {
                    gaps.push(json!({"code": "FONTE_DIVERGENTE", "item": id, "message": lf!(
                        "a fonte {} de {} está '{}': confira antes de confiar", "source {} of {} is '{}': check it before trusting",
                        source_text(s), id, state_name(&state))}));
                }
                sources_out.push(json!({"item": id, "index": index, "kind": s.kind, "source": source_text(s), "state": state_name(&state)}));
            }
        }
        if found.is_empty() {
            return Err(BaakError::not_found("none of the selected nodes is in the graph").at("selection"));
        }

        // the recorded path between the first two objects, from the same Baak::paths of the viewer, MCP and CLI
        let path = if found.len() >= 2 {
            let p = self.paths(project, &found[0], &found[1], None).await?;
            for g in p["gaps"].as_array().into_iter().flatten() {
                gaps.push(g.clone());
            }
            json!({"from": found[0], "to": found[1], "maxHops": p["maxHops"], "best": p["paths"].get(0).cloned()})
        } else {
            Value::Null
        };

        // what changed since an earlier package
        let changed_since = match since {
            None => Value::Null,
            Some(t) => {
                let entries = self.store.journal_range(project, Some(t), None).await.map_err(store_error)?;
                let mut by_item: BTreeMap<&str, Vec<&baak_core::JournalEntry>> = BTreeMap::new();
                for e in &entries {
                    let touches = found.iter().any(|id| e.id == *id || e.id.split('|').enumerate().any(|(i, part)| i != 1 && part == id));
                    if touches {
                        by_item.entry(e.id.as_str()).or_default().push(e);
                    }
                }
                json!(by_item
                    .into_iter()
                    .map(|(id, es)| {
                        let last = es.last().expect("non-empty");
                        json!({"id": id, "operations": es.iter().map(|e| e.operation.as_str()).collect::<Vec<_>>(),
                               "at": time::format(last.at), "by": last.by})
                    })
                    .collect::<Vec<_>>())
            }
        };

        let question = question.map(str::trim).filter(|q| !q.is_empty()).map(str::to_string);
        if question.is_none() {
            gaps.push(json!({"code": "SEM_PERGUNTA", "message": baak_core::locale::l(
                "nenhuma pergunta escrita: o agente recebe só o contexto", "no question written: the agent gets only the context")}));
        }
        let consulted_at = time::format(now);
        let link = viewer_link(project, &found);
        let package = json!({
            "project": project,
            "selection": found,
            "revision": revision,
            "consultedAt": consulted_at,
            "since": since.map(time::format),
            "question": question,
            "objects": objects,
            "path": path,
            "sources": sources_out,
            "changedSince": changed_since,
            "gaps": gaps,
            "link": link,
        });
        let prompt = prompt_of(&package);
        let mut package = package;
        package["prompt"] = json!(prompt);
        Ok(package)
    }
}

/// The prompt an agent receives: plain text, every object by id (readable with baak_show) and the way to resume.
fn prompt_of(p: &Value) -> String {
    let mut out = Vec::new();
    let project = p["project"].as_str().unwrap_or_default();
    match p["question"].as_str() {
        Some(q) => out.push(lf!("Pergunta: {}", "Question: {}", q)),
        None => out.push(baak_core::locale::l("Pergunta: (não escrita)", "Question: (not written)").to_string()),
    }
    out.push(lf!("Projeto {} na revisão {} (consultado em {}).", "Project {} at revision {} (consulted at {}).",
        project, p["revision"], p["consultedAt"].as_str().unwrap_or_default()));
    out.push(baak_core::locale::l("Objetos (leia cada um com baak_show):", "Objects (read each one with baak_show):").to_string());
    for o in p["objects"].as_array().into_iter().flatten() {
        out.push(format!("- {} — {} [{}, {}]", o["id"].as_str().unwrap_or_default(), o["title"].as_str().unwrap_or_default(),
            o["type"].as_str().unwrap_or_default(), o["status"].as_str().unwrap_or_default()));
    }
    if let Some(best) = p["path"]["best"].as_object() {
        out.push(baak_core::locale::l("Caminho registrado:", "Recorded path:").to_string());
        for s in best.get("steps").and_then(Value::as_array).into_iter().flatten() {
            out.push(format!("- {} --{}--> {}", s["from"].as_str().unwrap_or_default(),
                s["reading"].as_str().or(s["type"].as_str()).unwrap_or_default(), s["to"].as_str().unwrap_or_default()));
        }
    }
    let sources: Vec<&Value> = p["sources"].as_array().into_iter().flatten().collect();
    if !sources.is_empty() {
        out.push(baak_core::locale::l("Fontes (estado no disco):", "Sources (state on disk):").to_string());
        for s in sources {
            out.push(format!("- {}: {} ({})", s["item"].as_str().unwrap_or_default(), s["source"].as_str().unwrap_or_default(),
                s["state"].as_str().unwrap_or_default()));
        }
    }
    if let Some(changed) = p["changedSince"].as_array().filter(|c| !c.is_empty()) {
        out.push(baak_core::locale::l("Mudou desde a consulta anterior:", "Changed since the earlier consultation:").to_string());
        for c in changed {
            out.push(format!("- {} ({})", c["id"].as_str().unwrap_or_default(),
                c["operations"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")));
        }
    }
    let gaps: Vec<&Value> = p["gaps"].as_array().into_iter().flatten().collect();
    out.push(if gaps.is_empty() {
        baak_core::locale::l("Lacunas: nenhuma declarada.", "Gaps: none declared.").to_string()
    } else {
        baak_core::locale::l("Lacunas:", "Gaps:").to_string()
    });
    for g in gaps {
        out.push(format!("- {}", g["message"].as_str().unwrap_or_default()));
    }
    let selection: Vec<String> = p["selection"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|s| format!("\"{s}\"")).collect();
    out.push(lf!(
        "Para retomar: baak_context com selection [{}] e since \"{}\". Visualizador: {}",
        "To resume: baak_context with selection [{}] and since \"{}\". Viewer: {}",
        selection.join(", "), p["consultedAt"].as_str().unwrap_or_default(), p["link"].as_str().unwrap_or_default()
    ));
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use crate::{Baak, WriteMeta};
    use serde_json::json;

    async fn fixture() -> Baak {
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("p", None, &Default::default()).await.unwrap();
        let baak = Baak::new(store);
        let src = json!([{"kind":"conversation","reference":"t"}]);
        let batch = json!([
            {"op":"create_node","ref":"$ui","type":"module","title":"Seletor web","summary":"s","sources":src},
            {"op":"create_node","ref":"$api","type":"endpoint","title":"Catálogo de projetos","summary":"c","sources":src},
            {"op":"link","from":"$ui","type":"calls","to":"$api","description":"o seletor chama o catálogo"}
        ]);
        let ops: Vec<crate::BatchOperation> = serde_json::from_value(batch).unwrap();
        baak.record("p", ops, &WriteMeta { by: Some("tester".into()), ..Default::default() }, false).await.ok().unwrap();
        baak
    }

    #[tokio::test]
    async fn the_package_has_objects_path_sources_and_gaps_always() {
        let baak = fixture().await;
        let sel = vec!["module:seletor-web".to_string(), "endpoint:catalogo-de-projetos".to_string(), "concept:sumiu".to_string()];
        let p = baak.handoff("p", &sel, Some("Por que o seletor espera os totais?"), None).await.unwrap();
        assert_eq!(p["selection"], json!(["module:seletor-web", "endpoint:catalogo-de-projetos"]));
        assert_eq!(p["objects"].as_array().unwrap().len(), 2);
        assert_eq!(p["path"]["best"]["steps"][0]["reading"], "calls");
        assert_eq!(p["sources"][0]["state"], "not-local");
        assert!(p["gaps"].as_array().unwrap().iter().any(|g| g["code"] == "OBJETO_AUSENTE"));
        assert_eq!(p["link"], "#/p/p/graph?sel=module:seletor-web&fixo=endpoint:catalogo-de-projetos");
        let prompt = p["prompt"].as_str().unwrap();
        assert!(prompt.contains("module:seletor-web") && prompt.contains("baak_context"), "{prompt}");
        assert!(p["changedSince"].is_null());

        // without a question the gaps still say so: never an absent field
        let bare = baak.handoff("p", &sel[..1], None, None).await.unwrap();
        assert!(bare["gaps"].as_array().unwrap().iter().any(|g| g["code"] == "SEM_PERGUNTA"));
        assert!(bare["path"].is_null());
    }

    #[tokio::test]
    async fn resuming_marks_what_changed_since() {
        let baak = fixture().await;
        let sel = vec!["module:seletor-web".to_string()];
        // `consultedAt` has second precision and the comparison includes that second (it may over-report, never miss)
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        let first = baak.handoff("p", &sel, Some("q"), None).await.unwrap();
        let at = baak_core::time::parse(first["consultedAt"].as_str().unwrap()).unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        let patch = baak_core::ops::NodePatch { summary: Some("lista nomes antes dos totais".into()), note: Some("t".into()), ..Default::default() };
        baak.update_node("p", "module:seletor-web", patch, &WriteMeta { by: Some("tester".into()), ..Default::default() }).await.unwrap();
        let again = baak.handoff("p", &sel, Some("q"), Some(at)).await.unwrap();
        assert!(again["revision"].as_i64() > first["revision"].as_i64());
        let changed = again["changedSince"].as_array().unwrap();
        assert!(changed.iter().any(|c| c["id"] == "module:seletor-web"), "{changed:?}");
        assert!(again["prompt"].as_str().unwrap().contains("module:seletor-web (update"), "{}", again["prompt"]);
    }
}

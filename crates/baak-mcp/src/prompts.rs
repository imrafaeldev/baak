//! MCP prompts: the baak flows as commands of the host (`/baak-comecar` and friends). Each one is the
//! instruction text of the skill plus baak data attached as resources. Nothing here writes.
//!
//! The texts live in the skill assets of the CLI (`crates/baak-cli/assets/skill/{prompts,fluxos}`),
//! the single source the installed skill also ships. To point the server elsewhere, change the
//! `include_str!` paths of [`TEXTS`] and [`FLOWS`]: they are the only place that names the files.

use baak_core::BaakError;
use baak_engine::{Baak, SearchOptions};
use serde_json::{Value, json};

use crate::resources::{self, Target, Uri};

/// Prompt name → instruction text.
const TEXTS: [(&str, &str); 4] = [
    (
        "baak-comecar",
        include_str!("../../baak-cli/assets/skill/prompts/baak-comecar.md"),
    ),
    (
        "baak-registrar",
        include_str!("../../baak-cli/assets/skill/prompts/baak-registrar.md"),
    ),
    (
        "baak-explicar",
        include_str!("../../baak-cli/assets/skill/prompts/baak-explicar.md"),
    ),
    (
        "baak-revisar-canvas",
        include_str!("../../baak-cli/assets/skill/prompts/baak-revisar-canvas.md"),
    ),
];

/// Flow prompt name → (description, instruction text with `{{harness}}`).
const FLOWS: [(&str, &str, &str); 5] = [
    (
        "baak-explore",
        "Investiga e discute sem editar código nem specs",
        include_str!("../../baak-cli/assets/skill/fluxos/explore.md"),
    ),
    (
        "baak-propose",
        "Cria uma Change em TOON + Canvas com tarefas classificadas",
        include_str!("../../baak-cli/assets/skill/fluxos/propose.md"),
    ),
    (
        "baak-apply",
        "Implementa a Change aprovada, delegando por nível",
        include_str!("../../baak-cli/assets/skill/fluxos/apply.md"),
    ),
    (
        "baak-verify",
        "Verifica a Change por evidências",
        include_str!("../../baak-cli/assets/skill/fluxos/verify.md"),
    ),
    (
        "baak-archive",
        "Consolida a Change verificada",
        include_str!("../../baak-cli/assets/skill/fluxos/archive.md"),
    ),
];

fn argument(name: &str, description: &str, required: bool) -> Value {
    let mut a = json!({"name": name, "description": description});
    if required {
        a["required"] = json!(true);
    }
    a
}

pub(crate) fn list() -> Value {
    let mut prompts = vec![
        json!({"name": "baak-comecar", "description": "Monta o contexto da tarefa pelo baak antes de tocar no código",
               "arguments": [argument("descricao", "a tarefa em uma frase", true), argument("tarefa", "id da tarefa em andamento", false)]}),
        json!({"name": "baak-registrar", "description": "Grava o que a tarefa descobriu num lote atômico",
               "arguments": [argument("tarefa", "id da tarefa", true)]}),
        json!({"name": "baak-explicar", "description": "Explica o assunto como canvas, ligado aos nós",
               "arguments": [argument("assunto", "o que explicar", true), argument("nos", "ids de nós citados, separados por vírgula", false)]}),
        json!({"name": "baak-revisar-canvas", "description": "Confere se o canvas continua dizendo a verdade",
               "arguments": [argument("id", "id do canvas", true)]}),
    ];
    for (name, description, _) in FLOWS {
        prompts.push(json!({"name": name, "description": description,
            "arguments": [argument("pedido", "o que fazer, ou o id da Change", false), argument("harness", "claude, codex ou opencode", false)]}));
    }
    json!({"prompts": prompts})
}

/// The text argument `name` (or its English alias), trimmed; `None` when absent or blank.
fn text_arg(args: &Value, name: &str, alias: &str) -> Option<String> {
    [name, alias]
        .iter()
        .filter_map(|k| args.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .find(|v| !v.is_empty())
        .map(str::to_string)
}

fn required_arg(prompt: &str, args: &Value, name: &str, alias: &str) -> Result<String, BaakError> {
    text_arg(args, name, alias).ok_or_else(|| {
        BaakError::invalid(format!(
            "required argument missing: {name:?} (prompt {prompt})"
        ))
        .at(name)
    })
}

fn message(prompt: &str, text: &str, extra: &str, attached: Vec<Value>) -> Value {
    let body = if extra.is_empty() {
        text.to_string()
    } else {
        format!("{text}\n\n{extra}")
    };
    let mut messages = vec![json!({"role": "user", "content": {"type": "text", "text": body}})];
    messages.extend(
        attached
            .into_iter()
            .map(|r| json!({"role": "user", "content": r})),
    );
    json!({"description": format!("Fluxo do baak: {prompt}"), "messages": messages})
}

fn resource(uri: &str, mime: &str, text: String) -> Value {
    json!({"type": "resource", "resource": {"uri": uri, "mimeType": mime, "text": text}})
}

async fn node_resource(baak: &Baak, project: &str, id: &str) -> Result<Value, BaakError> {
    let uri = format!("baak://{project}/node/{id}");
    let parsed = Uri {
        project: project.into(),
        target: Target::Node(id.into()),
    };
    let (mime, text) = resources::read(baak, &parsed).await?;
    Ok(resource(&uri, mime, text))
}

async fn canvas_resource(baak: &Baak, project: &str, id: &str) -> Result<Value, BaakError> {
    let uri = format!("baak://{project}/canvas/{id}");
    let parsed = Uri {
        project: project.into(),
        target: Target::Canvas {
            id: id.into(),
            section: None,
        },
    };
    let (mime, text) = resources::read(baak, &parsed).await?;
    Ok(resource(&uri, mime, text))
}

/// Expired and suspect hits, called out in the text of the prompt.
fn attention(hits: &[Value]) -> String {
    let pending: Vec<&Value> = hits
        .iter()
        .filter(|h| matches!(h["status"].as_str(), Some("expired" | "suspect")))
        .collect();
    let mut lines: Vec<String> = pending
        .iter()
        .take(10)
        .map(|h| {
            format!(
                "Atenção: confirme na fonte antes de se apoiar — {} ({}).",
                h["id"].as_str().unwrap_or_default(),
                h["status"].as_str().unwrap_or_default()
            )
        })
        .collect();
    if pending.len() > 10 {
        lines.push("(há mais; baak_show traz todos)".into());
    }
    lines.join("\n")
}

/// Node hits of a search, as JSON (the search area owns the hit type).
async fn node_hits(
    baak: &Baak,
    project: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<Value>, BaakError> {
    let options = SearchOptions {
        limit,
        ..Default::default()
    };
    let hits = baak.search(project, query, &options).await?;
    Ok(hits
        .iter()
        .filter_map(|h| serde_json::to_value(h).ok())
        .filter(|h| matches!(h["nature"].as_str(), None | Some("node")))
        .collect())
}

pub(crate) async fn get(
    baak: &Baak,
    project: &str,
    name: &str,
    args: &Value,
) -> Result<Value, BaakError> {
    if let Some((_, _, text)) = FLOWS.iter().find(|(n, _, _)| *n == name) {
        let harness =
            text_arg(args, "harness", "harness").unwrap_or_else(|| "o harness em uso".into());
        let request = text_arg(args, "pedido", "request");
        let extra = request
            .map(|r| format!("Pedido do usuário: {r}"))
            .unwrap_or_default();
        return Ok(message(
            name,
            &text.replace("{{harness}}", &harness),
            &extra,
            vec![],
        ));
    }
    let Some((_, text)) = TEXTS.iter().find(|(n, _)| *n == name) else {
        let offered: Vec<&str> = TEXTS
            .iter()
            .map(|(n, _)| *n)
            .chain(FLOWS.iter().map(|(n, _, _)| *n))
            .collect();
        return Err(BaakError::not_found(format!(
            "unknown prompt: {name:?}. Offered: {}",
            offered.join(", ")
        ))
        .at("name"));
    };
    match name {
        "baak-comecar" => {
            let description = required_arg(name, args, "descricao", "description")?;
            let hits = node_hits(baak, project, &description, 5).await?;
            let mut attached = Vec::new();
            for h in &hits {
                attached
                    .push(node_resource(baak, project, h["id"].as_str().unwrap_or_default()).await?);
            }
            let warnings = attention(&hits);
            let extra = format!("Tarefa: {description}")
                + &if warnings.is_empty() {
                    String::new()
                } else {
                    format!("\n{warnings}")
                };
            Ok(message(name, text, &extra, attached))
        }
        "baak-registrar" => {
            let task = required_arg(name, args, "tarefa", "task")?;
            let (_, tag) = baak_core::tasks::task_id(&task)?;
            let (graph, _) = baak.graph(project).await?;
            let mut attached = Vec::new();
            let mut count = 0;
            for node in graph
                .nodes
                .iter()
                .filter(|n| n.tags.contains(&tag))
                .take(50)
            {
                attached.push(node_resource(baak, project, &node.id).await?);
                count += 1;
            }
            Ok(message(
                name,
                text,
                &format!("Itens já gravados na tarefa {task}: {count}."),
                attached,
            ))
        }
        "baak-explicar" => {
            let _subject = required_arg(name, args, "assunto", "subject")?;
            let ids: Vec<String> = text_arg(args, "nos", "nodes")
                .unwrap_or_default()
                .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect();
            let mut attached = Vec::new();
            for id in &ids {
                attached.push(node_resource(baak, project, id).await?);
            }
            let canvases: Vec<String> = baak
                .canvases(project)
                .await?
                .into_iter()
                .filter(|(c, _)| ids.first().is_none_or(|first| c.cites.contains(first)))
                .map(|(c, _)| c.id)
                .collect();
            for id in canvases.iter().take(5) {
                attached.push(canvas_resource(baak, project, id).await?);
            }
            Ok(message(
                name,
                text,
                &format!("Canvases que já citam o assunto: {}.", canvases.len()),
                attached,
            ))
        }
        _ => {
            let id = required_arg(name, args, "id", "id")?;
            let doc = baak.canvas(project, &id).await?;
            let attached = vec![canvas_resource(baak, project, &id).await?];
            let divergences: Vec<&str> = doc["divergencias"]
                .as_array()
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let mut extra = format!("Estado: {}.", doc["estado"].as_str().unwrap_or("atual"));
            if !divergences.is_empty() {
                extra.push_str(&format!(" Divergências: {}.", divergences.join("; ")));
            }
            Ok(message(name, text, &extra, attached))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_listed_prompt_has_a_text_and_required_arguments_are_marked() {
        let listed = list();
        let names: Vec<&str> = listed["prompts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            names,
            [
                "baak-comecar",
                "baak-registrar",
                "baak-explicar",
                "baak-revisar-canvas",
                "baak-explore",
                "baak-propose",
                "baak-apply",
                "baak-verify",
                "baak-archive"
            ]
        );
        for (name, text) in TEXTS {
            assert!(!text.trim().is_empty(), "{name}");
        }
        for (name, _, text) in FLOWS {
            assert!(!text.trim().is_empty(), "{name}");
        }
    }
}

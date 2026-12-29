//! MCP prompts: the baak flows as commands of the host (`/baak-comecar` and friends). Each one is the
//! instruction text of the skill plus baak data attached as resources. Nothing here writes.
//!
//! The texts live in the skill assets of the CLI (`crates/baak-cli/assets/skill/{prompts,fluxos}`),
//! the single source the installed skill also ships. To point the server elsewhere, change the
//! `include_str!` paths of [`TEXTS`] and [`FLOWS`]: they are the only place that names the files.

use baak_core::BaakError;
use baak_engine::Baak;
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

/// The same prompts in English (`crates/baak-cli/assets/skill/en`), served when the process language is English.
const TEXTS_EN: [(&str, &str); 4] = [
    (
        "baak-comecar",
        include_str!("../../baak-cli/assets/skill/en/prompts/baak-comecar.md"),
    ),
    (
        "baak-registrar",
        include_str!("../../baak-cli/assets/skill/en/prompts/baak-registrar.md"),
    ),
    (
        "baak-explicar",
        include_str!("../../baak-cli/assets/skill/en/prompts/baak-explicar.md"),
    ),
    (
        "baak-revisar-canvas",
        include_str!("../../baak-cli/assets/skill/en/prompts/baak-revisar-canvas.md"),
    ),
];

/// Flow prompt name → (English description, English instruction text).
const FLOWS_EN: [(&str, &str, &str); 6] = [
    (
        "baak-explore",
        "Investigates and discusses without editing code or specs",
        include_str!("../../baak-cli/assets/skill/en/fluxos/explore.md"),
    ),
    (
        "baak-propose",
        "Creates a Change in TOON + Canvas with classified tasks",
        include_str!("../../baak-cli/assets/skill/en/fluxos/propose.md"),
    ),
    (
        "baak-apply",
        "Implements the Change, delegating by level",
        include_str!("../../baak-cli/assets/skill/en/fluxos/apply.md"),
    ),
    (
        "baak-verify",
        "Verifies the Change through evidence",
        include_str!("../../baak-cli/assets/skill/en/fluxos/verify.md"),
    ),
    (
        "baak-archive",
        "Concludes the Change and consolidates it into the specs",
        include_str!("../../baak-cli/assets/skill/en/fluxos/archive.md"),
    ),
    (
        "baak-review",
        "Investigates local Git changes with evidence and project context",
        include_str!("../../baak-cli/assets/skill/en/fluxos/review.md"),
    ),
];

fn texts() -> &'static [(&'static str, &'static str); 4] {
    if baak_core::locale::english() { &TEXTS_EN } else { &TEXTS }
}

fn flows() -> &'static [(&'static str, &'static str, &'static str); 6] {
    if baak_core::locale::english() { &FLOWS_EN } else { &FLOWS }
}

/// Flow prompt name → (description, instruction text with `{{harness}}`).
const FLOWS: [(&str, &str, &str); 6] = [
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
        "Implementa a Change, delegando por nível",
        include_str!("../../baak-cli/assets/skill/fluxos/apply.md"),
    ),
    (
        "baak-verify",
        "Verifica a Change por evidências",
        include_str!("../../baak-cli/assets/skill/fluxos/verify.md"),
    ),
    (
        "baak-archive",
        "Conclui a Change e consolida nas specs",
        include_str!("../../baak-cli/assets/skill/fluxos/archive.md"),
    ),
    (
        "baak-review",
        "Investiga alterações locais do Git com evidências e contexto do projeto",
        include_str!("../../baak-cli/assets/skill/fluxos/review.md"),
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
    use baak_core::locale::l;
    // names and argument names are the contract: only the descriptions change language
    let mut prompts = vec![
        json!({"name": "baak-comecar", "description": l("Monta o contexto da tarefa pelo baak antes de tocar no código", "Builds the task context from baak before touching the code"),
               "arguments": [argument("descricao", l("a tarefa em uma frase", "the task in one sentence"), true), argument("tarefa", l("id da tarefa em andamento", "id of the task in progress"), false)]}),
        json!({"name": "baak-registrar", "description": l("Grava o que a tarefa descobriu num lote atômico", "Records what the task found in one atomic batch"),
               "arguments": [argument("tarefa", l("id da tarefa", "task id"), true)]}),
        json!({"name": "baak-explicar", "description": l("Explica o assunto como canvas, ligado aos nós", "Explains the subject as a canvas linked to the nodes"),
               "arguments": [argument("assunto", l("o que explicar", "what to explain"), true), argument("nos", l("ids de nós citados, separados por vírgula", "ids of the cited nodes, comma separated"), false)]}),
        json!({"name": "baak-revisar-canvas", "description": l("Confere se o canvas continua dizendo a verdade", "Checks whether the canvas still tells the truth"),
               "arguments": [argument("id", l("id do canvas", "canvas id"), true)]}),
    ];
    for (name, description, _) in flows() {
        prompts.push(json!({"name": name, "description": description,
            "arguments": [argument("pedido", l("o que fazer, ou o id da Change", "what to do, or the Change id"), false), argument("harness", l("claude, codex ou opencode", "claude, codex or opencode"), false)]}));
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
    json!({"description": baak_core::lf!("Fluxo do baak: {prompt}", "baak flow: {prompt}"), "messages": messages})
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

pub(crate) async fn get(
    baak: &Baak,
    project: &str,
    name: &str,
    args: &Value,
) -> Result<Value, BaakError> {
    if let Some((_, _, text)) = flows().iter().find(|(n, _, _)| *n == name) {
        let harness = text_arg(args, "harness", "harness").unwrap_or_else(|| {
            baak_core::locale::l("o harness em uso", "the harness in use").into()
        });
        let request = text_arg(args, "pedido", "request");
        let extra = request
            .map(|r| baak_core::lf!("Pedido do usuário: {r}", "User request: {r}"))
            .unwrap_or_default();
        return Ok(message(
            name,
            &text.replace("{{harness}}", &harness),
            &extra,
            vec![],
        ));
    }
    let Some((_, text)) = texts().iter().find(|(n, _)| *n == name) else {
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
            let briefing = baak.context(project, &description, &[], 1500).await?;
            Ok(message(name, text, &briefing.to_string(), Vec::new()))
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
                &baak_core::lf!("Itens já gravados na tarefa {task}: {count}.", "Items already recorded in task {task}: {count}."),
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
                &baak_core::lf!("Canvases que já citam o assunto: {}.", "Canvases that already cite the subject: {}.", canvases.len()),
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
            let mut extra = baak_core::lf!("Estado: {}.", "State: {}.", doc["estado"].as_str().unwrap_or("atual"));
            if !divergences.is_empty() {
                extra.push_str(&baak_core::lf!(" Divergências: {}.", " Divergences: {}.", divergences.join("; ")));
            }
            Ok(message(name, text, &extra, attached))
        }
    }
}

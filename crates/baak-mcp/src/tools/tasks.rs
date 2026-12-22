//! Task tools: dossier, linking, report, closing and listing.

use baak_core::BaakError;
use serde_json::{Value, json};

use crate::{Server, arg, required, tool, write_props};

pub fn tools() -> Vec<Value> {
    vec![
        tool("baak_task_dossier", "Everything a task gathered: nodes, relations, canvases, specs, closure.", json!({"id": {"type": "string"}}), &["id"]),
        tool(
            "baak_task_link",
            "Links existing nodes, canvases, specs and Changes to a task (shown as a work item) and unlinks those under remove. Returns every error at once. 'simulate' plans only.",
            write_props(json!({"id": {"type": "string"}, "nodes": {"type": "array", "items": {"type": "string"}}, "canvases": {"type": "array", "items": {"type": "string"}},
                               "specs": {"type": "array", "items": {"type": "string"}}, "changes": {"type": "array", "items": {"type": "string"}},
                               "remove": {"type": "object", "description": "{nodes?, canvases?, specs?, changes?} to unlink"}, "simulate": {"type": "boolean"}})),
            &["id"],
        ),
        tool("baak_task_report", "Task data and Markdown across the selected projects.", json!({"id": {"type": "string"}, "baseUrl": {"type": "string"}, "projects": {"type": "array", "items": {"type": "string"}}}), &["id"]),
        tool(
            "baak_task_close",
            "Closes a task: creates syntheses (decision/flow/concept) and absorbs research/concept nodes into them (consolidatedInto), marking them extracted.",
            write_props(json!({"id": {"type": "string"}, "syntheses": {"type": "array", "items": {"type": "object"}}, "absorb": {"type": "array"},
                               "note": {"type": "string"}, "simulate": {"type": "boolean"}})),
            &["id"],
        ),
        tool("baak_tasks", "Task index across the selected projects.", json!({"projects": {"type": "array", "items": {"type": "string"}}}), &[]),
    ]
}

/// Runs one of this area's tools; `None` when `name` is not one of them.
pub async fn call(server: &Server, p: &str, name: &str, args: &Value) -> Option<Result<Value, BaakError>> {
    let baak = &server.baak;
    let r = async {
        Ok::<Option<Value>, BaakError>(Some(match name {
                "baak_task_dossier" => baak.task_dossier(p, &required::<String>(args, "id")?).await?,
                "baak_task_report" => {
                    let base: Option<String> = arg(args, "baseUrl")?;
                    let projects: Vec<String> = arg(args, "projects")?.unwrap_or_else(|| vec![p.into()]);
                    baak.task_report_multi(&projects, &required::<String>(args, "id")?, base.as_deref()).await?
                }
                "baak_task_link" => {
                    let meta = server.meta(args)?;
                    let id: String = required(args, "id")?;
                    let req = baak_core::tasks::LinkRequest {
                        nodes: arg(args, "nodes")?.unwrap_or_default(),
                        canvases: arg(args, "canvases")?.unwrap_or_default(),
                        specs: arg(args, "specs")?.unwrap_or_default(),
                        changes: arg(args, "changes")?.unwrap_or_default(),
                        remove: arg(args, "remove")?,
                    };
                    match baak.task_link(p, &id, &req, &meta, arg(args, "simulate")?.unwrap_or(false)).await? {
                        Ok(plan) => json!(plan),
                        Err(errors) => json!({"errors": errors}),
                    }
                }
                "baak_task_close" => {
                    let meta = server.meta(args)?;
                    let id: String = required(args, "id")?;
                    let syntheses = arg(args, "syntheses")?.unwrap_or_default();
                    let absorb = arg(args, "absorb")?.unwrap_or_default();
                    json!(baak.task_close(p, &id, syntheses, absorb, &meta, arg(args, "simulate")?.unwrap_or(false)).await?)
                }
                "baak_tasks" => {
                    let projects: Vec<String> = arg(args, "projects")?.unwrap_or_else(|| vec![p.into()]);
                    json!(baak.tasks_multi(&projects).await?)
                },
            _ => return Ok(None),
        }))
    }
    .await;
    r.transpose()
}

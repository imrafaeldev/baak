//! MCP tools for the same saved engineering review used by the CLI and viewer.

use baak_core::BaakError;
use serde_json::{Value, json};

use crate::{Server, merge, tool};

fn array(items: Value) -> Value {
    json!({"type": "array", "items": items})
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

pub fn tools() -> Vec<Value> {
    let text = json!({"type": "string"});
    let flag = json!({"type": "boolean"});
    let offset = json!({"type": "integer", "minimum": 0});
    let positive = json!({"type": "integer", "minimum": 1});
    let id = json!({"id": text});
    let run = merge(id.clone(), json!({"runId": text}));
    let read = merge(run.clone(), json!({"checkStale": flag}));
    let mode = json!({"type": "string", "enum": ["code", "architecture", "spec"]});
    let refs = json!({"base": text, "head": text});
    let target = object(
        merge(
            refs.clone(),
            json!({
                "kind": {"type": "string", "enum": ["working_tree", "staged", "branch", "range"]},
                "repos": array(text.clone()),
                "refs": {"type": "object", "additionalProperties": object(refs, &[])},
            }),
        ),
        &["kind"],
    );

    let location = json!({
        "repo": text, "path": text, "line": positive, "endLine": positive,
        "side": {"type": "string", "enum": ["old", "new"]},
        "layer": {"type": "string", "enum": ["target", "staged"]},
    });
    let evidence = array(object(
        merge(
            location.clone(),
            json!({
                "kind": {"type": "string", "enum": ["snapshot", "test", "human", "independent"]},
                "description": text, "actor": text, "command": text, "outcome": text,
            }),
        ),
        &["kind", "description"],
    ));
    let finding = object(
        merge(
            location,
            json!({
                "title": text, "description": text, "category": text, "severity": text,
                "confidence": {"type": "number", "minimum": 0, "maximum": 1},
                "confidenceRationale": text, "expected": text, "observed": text, "impact": text,
                "evidence": evidence, "counterEvidence": evidence, "solution": text,
                "specs": array(text.clone()), "nodes": array(text.clone()),
            }),
        ),
        &["title", "description", "repo", "path", "line"],
    );

    vec![
        tool(
            "baak_engineering_review_create",
            "Capture local Git changes and project context in a saved engineering review.",
            json!({
                "target": target, "title": text, "changeId": text,
                "profile": {"type": "string", "enum": ["quick", "standard", "deep"]},
                "mode": mode, "modes": array(mode.clone()),
            }),
            &["target"],
        ),
        tool(
            "baak_engineering_review_list",
            "List saved engineering reviews. Filter by Change, Spec or graph node and use nextOffset for the next page.",
            json!({"change": text, "spec": text, "node": text, "offset": offset, "limit": positive}),
            &[],
        ),
        tool(
            "baak_engineering_review_get",
            "Read a saved engineering review with its findings, decisions and run history.",
            read.clone(),
            &["id"],
        ),
        tool(
            "baak_engineering_review_context",
            "Read the captured Git diff and graph, Spec and Change context. Use nextOffset to page through files.",
            merge(
                read,
                json!({"repo": text, "path": text, "offset": offset, "limit": positive}),
            ),
            &["id"],
        ),
        tool(
            "baak_engineering_review_submit",
            "Submit findings as hypotheses, record an empty result, or explain why the run failed.",
            merge(
                run.clone(),
                json!({"actor": text, "findings": array(finding), "failure": text}),
            ),
            &["id", "runId"],
        ),
        tool(
            "baak_engineering_review_validate",
            "Record a validation with evidence and an attempt to refute the finding. Attribute it to the actual reviewer.",
            merge(
                run.clone(),
                json!({
                    "findingId": text, "actor": text, "evidence": evidence, "refutation": text, "solution": text,
                    "decision": {"type": "string", "enum": ["confirmed", "refuted", "needs_review", "dismissed", "resolved"]},
                }),
            ),
            &[
                "id",
                "runId",
                "findingId",
                "decision",
                "evidence",
                "refutation",
            ],
        ),
        tool(
            "baak_engineering_review_finish",
            "Close a review with an optional summary and preserve its history.",
            merge(id.clone(), json!({"summary": text})),
            &["id"],
        ),
        tool(
            "baak_engineering_review_rerun",
            "Capture a new run for a saved review and preserve its prior runs.",
            id,
            &["id"],
        ),
        tool(
            "baak_engineering_review_propose",
            "Draft a corrective Change for selected confirmed findings after the person's decision. Use simulate to preview.",
            merge(run, json!({"findings": array(text), "simulate": flag})),
            &["id", "findings"],
        ),
    ]
}

pub async fn call(
    server: &Server,
    project: &str,
    name: &str,
    args: &Value,
) -> Option<Result<Value, BaakError>> {
    let action = name.strip_prefix("baak_engineering_review_")?;
    match action {
        "create" | "list" | "get" | "context" | "submit" | "validate" | "finish" | "rerun"
        | "propose" => {
            let mut input = args.clone();
            if let Some(object) = input.as_object_mut() {
                object.remove("project");
            }
            Some(
                server
                    .baak
                    .engineering_review(project, action, &input)
                    .await,
            )
        }
        _ => None,
    }
}

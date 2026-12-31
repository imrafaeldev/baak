//! What a diff touches in the project's knowledge, as Markdown for a pull request. Read only.

use std::collections::BTreeMap;

use baak_core::lf;
use baak_core::locale::l;
use serde_json::{Value, json};

use super::impact::Context;
use super::snapshot::Snapshot;

/// Rows of each list; the rest is counted.
const ROWS: usize = 20;

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

/// Text that stays on one line and cannot open a link, a mention, a table or HTML.
fn inline(value: &Value) -> String {
    let text = value.as_str().unwrap_or_default();
    let mut out = String::with_capacity(text.len());
    for c in text.split_whitespace().collect::<Vec<_>>().join(" ").chars() {
        match c {
            '<' => out.push_str("&lt;"),
            '@' => out.push_str("@\u{200b}"),
            '`' | '*' | '_' | '[' | ']' | '|' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out
}

/// The start of a longer text: the comment points at the fact, it does not replace it.
fn short(value: &Value) -> Value {
    const MAX: usize = 180;
    let text = value.as_str().unwrap_or_default();
    match text.char_indices().nth(MAX) {
        Some((at, _)) => json!(format!("{}…", text[..at].trim_end())),
        None => value.clone(),
    }
}

fn section(out: &mut String, title: &str, rows: &[String]) {
    if rows.is_empty() {
        return;
    }
    out.push_str(&format!("\n### {title} ({})\n\n", rows.len()));
    for row in rows.iter().take(ROWS) {
        out.push_str(&format!("- {row}\n"));
    }
    if rows.len() > ROWS {
        out.push_str(&lf!("- … e mais {}\n", "- … and {} more\n", rows.len() - ROWS));
    }
}

/// Facts whose cited content changed come first; the ones whose lines are intact are only counted.
pub(super) fn build(snapshot: &Snapshot, context: &Context) -> Value {
    let mut check = BTreeMap::new();
    let mut intact = BTreeMap::new();
    let mut requirements = BTreeMap::new();
    let mut changes = BTreeMap::new();
    let mut uncited = Vec::new();
    let mut truncated = false;
    for (file, found) in snapshot.files.iter().zip(&context.files) {
        truncated |= found["truncated"] == true;
        let mut direct = array(&found["nodes"]).iter().filter(|n| n["distance"] == 0).peekable();
        if direct.peek().is_none() {
            uncited.push(format!("{}/{}", file.repo, file.path));
        }
        for node in direct {
            let id = node["id"].as_str().unwrap_or_default().to_owned();
            if node["uncertain"] == true { &mut check } else { &mut intact }.insert(id, node.clone());
        }
        for spec in array(&found["specs"]) {
            requirements.insert(spec["id"].as_str().unwrap_or_default().to_owned(), spec.clone());
        }
        for change in array(&found["changes"]).iter().filter(|c| c["status"] != "concluida" && c["status"] != "cancelada") {
            changes.insert(change["id"].as_str().unwrap_or_default().to_owned(), change.clone());
        }
    }
    let ids = |map: &BTreeMap<String, Value>| map.keys().cloned().collect::<Vec<_>>();
    let mut text = format!("## {}\n\n", l("Impacto no conhecimento do projeto", "Impact on the project knowledge"));
    text.push_str(&lf!(
        "{} arquivos alterados · {} fatos a conferir · {} requisitos relacionados\n",
        "{} changed files · {} facts to check · {} related requirements\n",
        snapshot.files.len(),
        check.len(),
        requirements.len()
    ));
    let rows: Vec<String> = check
        .iter()
        .map(|(id, n)| format!("**{}** — {} (`{id}`)", inline(&n["title"]), inline(&short(&n["summary"]))))
        .collect();
    section(&mut text, l("Fatos a conferir", "Facts to check"), &rows);
    let rows: Vec<String> = requirements
        .iter()
        .map(|(id, r)| format!("**{}** — {} (`{id}`)", inline(&r["title"]), inline(&short(&r["statement"]))))
        .collect();
    section(&mut text, l("Requisitos relacionados", "Related requirements"), &rows);
    let rows: Vec<String> = changes.iter().map(|(id, c)| format!("**{}** (`{id}`)", inline(&c["title"]))).collect();
    section(&mut text, l("Changes abertas na mesma área", "Open Changes in the same area"), &rows);
    if !intact.is_empty() {
        text.push_str(&lf!(
            "\n{} fatos citam estes arquivos, mas o trecho citado não mudou.\n",
            "\n{} facts cite these files, but the cited lines did not change.\n",
            intact.len()
        ));
    }
    if !uncited.is_empty() {
        text.push_str(&lf!(
            "\n{} arquivos alterados não são citados por nenhum fato.\n",
            "\n{} changed files are not cited by any fact.\n",
            uncited.len()
        ));
    }
    if truncated {
        text.push_str(l("\nA lista foi limitada; use `--deep` para ampliar.\n", "\nThe list was limited; use `--deep` to widen it.\n"));
    }
    json!({
        "files": snapshot.files.len(), "check": ids(&check), "intact": ids(&intact),
        "requirements": ids(&requirements), "changes": ids(&changes),
        "uncited": uncited, "truncated": truncated, "markdown": text,
    })
}

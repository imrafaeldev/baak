//! First facts of a project, taken from the decision records it already has in Markdown. Read only: the answer is a
//! batch for `baak record`, to be reviewed and edited by a person before anything is written.

use std::path::{Path, PathBuf};

use baak_core::Status;
use serde_json::{Value, json};

use crate::{Baak, Result};

/// Folders that hold decision records.
const FOLDERS: &[&str] = &["adr", "adrs", "decisions", "decisoes", "decision-records"];
const SKIPPED: &[&str] = &["node_modules", "target", "vendor", "dist", "build"];
/// Operations one batch of `baak record` accepts.
const MAX: usize = 100;
const MAX_DEPTH: usize = 8;
const MAX_BYTES: u64 = 512 * 1024;

struct Record {
    title: String,
    summary: String,
    lines: [usize; 2],
    withdrawn: bool,
}

impl Baak {
    /// Decisions written in the repository that no node cites yet, as `operations` for `baak record`.
    pub async fn suggest(&self, project: &str) -> Result<Value> {
        let root = self.root(project).await?;
        let max_summary = self.schema(project).await?.max_summary;
        let (graph, _) = self.graph(project).await?;
        let cited: std::collections::HashSet<&str> = graph
            .nodes
            .iter()
            .filter(|n| n.cycle.status != Status::Obsolete)
            .flat_map(|n| &n.sources)
            .filter_map(|s| s.path.as_deref())
            .collect();
        let mut files = Vec::new();
        walk(&root, &root, 0, false, &mut files);
        files.sort();
        let (mut operations, mut skipped, mut remaining) = (Vec::new(), Vec::new(), 0);
        for path in files {
            let mut skip = |reason: &str| skipped.push(json!({"path": path, "reason": reason}));
            if cited.contains(path.as_str()) {
                skip("already-cited");
                continue;
            }
            let text = std::fs::read_to_string(root.join(&path)).unwrap_or_default();
            match parse(&text, max_summary) {
                None => skip("no-title-or-text"),
                Some(record) if record.withdrawn => skip("withdrawn"),
                Some(_) if operations.len() == MAX => remaining += 1,
                Some(record) => operations.push(json!({
                    "op": "create_node", "type": "decision", "title": record.title, "summary": record.summary,
                    "sources": [{"kind": "doc", "path": path, "lines": record.lines}],
                    "isolatedAllowed": "Imported from a decision record; link it to what it decides",
                })),
            }
        }
        Ok(json!({"operations": operations, "skipped": skipped, "remaining": remaining}))
    }
}

fn walk(root: &Path, dir: &Path, depth: usize, inside: bool, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        // a link could leave the project or loop
        let Ok(kind) = entry.file_type() else { continue };
        let path: PathBuf = entry.path();
        if kind.is_dir() && depth < MAX_DEPTH && !name.starts_with('.') && !SKIPPED.contains(&name.as_str()) {
            walk(root, &path, depth + 1, inside || FOLDERS.contains(&name.as_str()), out);
        } else if kind.is_file()
            && inside
            && name.ends_with(".md")
            && !["readme.md", "index.md", "template.md"].contains(&name.as_str())
            && !name.contains("template")
            && entry.metadata().is_ok_and(|m| m.len() <= MAX_BYTES)
            && let Ok(relative) = path.strip_prefix(root)
        {
            out.push(relative.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// `# 0007. Use one queue` and `# ADR-7: Use one queue` → `Use one queue`.
fn clean_title(text: &str) -> &str {
    let text = text.trim();
    let rest = text
        .strip_prefix("ADR")
        .map_or(text, |r| r.trim_start_matches(['-', ' ', '#']));
    let digits = rest.trim_start_matches(|c: char| c.is_ascii_digit());
    let title = digits.trim_start_matches(['.', ':', '-', '–', '—', ')', ' ']);
    // a number that is part of the sentence stays: "3 retries are enough"
    if digits.len() == rest.len() || (digits.starts_with(' ') && rest.len() == text.len() && title.len() + 1 == digits.len()) || title.is_empty() {
        text
    } else {
        title
    }
}

fn parse(text: &str, max: usize) -> Option<Record> {
    let lines: Vec<&str> = text.lines().collect();
    let mut start = 0;
    if lines.first() == Some(&"---") {
        start = lines.iter().skip(1).position(|l| *l == "---").map_or(0, |i| i + 2);
    }
    let heading = |l: &str| l.starts_with('#').then(|| l.trim_start_matches('#').trim().to_lowercase());
    let at = (start..lines.len()).find(|i| lines[*i].starts_with("# "))?;
    let title = clean_title(&lines[at][2..]).to_string();
    let withdrawn = lines.iter().enumerate().any(|(i, line)| {
        let lower = line.to_lowercase();
        let lower = lower.trim_start_matches(['-', '*', ' ']);
        let status = if let Some(h) = heading(line) {
            if h != "status" {
                return false;
            }
            lines[i + 1..].iter().find(|l| !l.trim().is_empty()).map(|l| l.to_lowercase()).unwrap_or_default()
        } else if lower.starts_with("status") {
            lower.to_string()
        } else {
            return false;
        };
        ["superseded", "deprecated", "rejected", "substituíd", "rejeitad", "obsolet"].iter().any(|w| status.contains(w))
    });
    let decision = (at + 1..lines.len()).find(|i| {
        heading(lines[*i]).is_some_and(|h| ["decision", "decision outcome", "decisão", "a decisão"].contains(&h.as_str()))
    });
    let from = decision.unwrap_or(at) + 1;
    let prose = |l: &str| {
        let l = l.trim();
        !l.is_empty() && !l.starts_with(['#', '|', '<', '`', '>']) && !l.to_lowercase().trim_start_matches(['-', '*', ' ']).starts_with("status")
            && !l.to_lowercase().trim_start_matches(['-', '*', ' ']).starts_with("date")
    };
    let first = (from..lines.len()).find(|i| prose(lines[*i]))?;
    let last = (first..lines.len()).take_while(|i| prose(lines[*i])).last()?;
    let mut summary = lines[first..=last].iter().map(|l| l.trim()).collect::<Vec<_>>().join(" ");
    if summary.chars().count() > max {
        // whole sentences when they fit: a cut in the middle can change the meaning
        let cut: String = summary.chars().take(max.saturating_sub(1)).collect();
        summary = cut.rfind(". ").map_or_else(|| format!("{cut}…"), |i| cut[..=i].to_string());
    }
    Some(Record { title, summary, lines: [first + 1, last + 1], withdrawn })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_lose_the_record_number_only() {
        assert_eq!(clean_title("0007. Use one queue"), "Use one queue");
        assert_eq!(clean_title("ADR-7: Use one queue"), "Use one queue");
        assert_eq!(clean_title("3 retries are enough"), "3 retries are enough");
        assert_eq!(clean_title("Use one queue"), "Use one queue");
    }

    #[tokio::test]
    async fn suggests_live_decisions_not_cited_yet_and_writes_nothing() {
        let root = std::env::temp_dir().join(format!("baak-suggest-{}", std::process::id()));
        std::fs::create_dir_all(root.join("docs/adr")).unwrap();
        let write = |name: &str, text: &str| std::fs::write(root.join(name), text).unwrap();
        write("docs/adr/0001-queue.md", "# 1. Use one queue\n\nDate: 2026-01-02\n\n## Status\n\nAccepted\n\n## Context\n\nTwo queues.\n\n## Decision\n\nOrders go through\none queue.\n\n## Consequences\n\nSlower.\n");
        write("docs/adr/0002-old.md", "# 2. Use two queues\n\nStatus: superseded by 1\n\nOrders use two queues.\n");
        write("docs/adr/template.md", "# Title\n\nText.\n");
        write("docs/guide.md", "# Guide\n\nNot a decision.\n");
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        store.create_project("shop", root.to_str(), &Default::default()).await.unwrap();
        let baak = Baak::new(store);

        let found = baak.suggest("shop").await.unwrap();
        let ops = found["operations"].as_array().unwrap();
        assert_eq!(ops.len(), 1, "{found}");
        assert_eq!(ops[0]["title"], "Use one queue");
        assert_eq!(ops[0]["summary"], "Orders go through one queue.");
        assert_eq!(ops[0]["sources"][0]["lines"], json!([15, 16]));
        assert_eq!(found["skipped"], json!([{"path": "docs/adr/0002-old.md", "reason": "withdrawn"}]));
        assert_eq!(baak.graph("shop").await.unwrap().1, 0);
        std::fs::remove_dir_all(root).unwrap();
    }
}

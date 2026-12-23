//! Where the code names mentioned in a text live: files, directories and definitions.
//!
//! A lightweight "go to definition" with no language server and no index to keep fresh: `git grep` over the tracked
//! files of the project's repositories, ranked by how much a line looks like a definition. Only tracked files take
//! part, so an ignored `.env` can be neither found nor previewed.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use baak_core::{BaakError, Source};
use regex::Regex;
use serde_json::{Value, json};

use crate::source_preview::{add_excerpt, canonicalize_or_missing, remote_url};
use crate::{Baak, Result};

const MAX_NAMES: usize = 120;
const MAX_NAME: usize = 200;
const MAX_REPOS: usize = 64;
/// How deep below the project root a repository can be.
const REPO_DEPTH: usize = 3;
/// Bytes read and time spent on the search of one repository.
const MAX_OUTPUT: usize = 8 * 1024 * 1024;
const SEARCH_TIME: Duration = Duration::from_secs(4);
/// Longer lines are minified or generated.
const MAX_LINE: usize = 600;
const MAX_PLACES: usize = 8;
const MAX_ENTRIES: usize = 60;
const FILE_LINES: u32 = 60;
const BLOCK_LINES: usize = 60;

/// A repository of the project: its folder relative to the root (`""` for the root itself).
#[derive(Clone)]
pub(crate) struct Repo {
    pub(crate) name: String,
    pub(crate) dir: PathBuf,
}

#[derive(Clone, PartialEq)]
struct Place {
    kind: &'static str,
    repo: usize,
    path: String,
    line: Option<u32>,
    /// 3: declaration keyword; 2: assignment, field or method; 1: only a use.
    score: u8,
}

pub(crate) fn repos(root: &Path) -> Vec<Repo> {
    fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Repo>) {
        if dir.join(".git").exists() {
            let name = dir.strip_prefix(root).unwrap_or(dir).to_string_lossy().replace('\\', "/");
            out.push(Repo { name, dir: dir.to_path_buf() });
            return;
        }
        if depth == 0 {
            return;
        }
        let mut children: Vec<PathBuf> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                !name.starts_with('.') && !matches!(name.as_ref(), "node_modules" | "target" | "dist" | "vendor")
            })
            .map(|entry| entry.path())
            .collect();
        children.sort();
        for child in children {
            if out.len() >= MAX_REPOS {
                return;
            }
            walk(root, &child, depth - 1, out);
        }
    }
    let mut out = Vec::new();
    walk(root, root, REPO_DEPTH, &mut out);
    out
}

pub(crate) fn git(dir: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(dir)
        .args(["-c", "core.quotepath=false"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    command
}

fn tracked(repo: &Repo) -> Vec<String> {
    git(&repo.dir)
        .args(["ls-files", "-z"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| {
            String::from_utf8_lossy(&output.stdout)
                .split('\0')
                .filter(|path| !path.is_empty() && !sensitive(path))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Files that hold credentials even when someone committed them.
pub(crate) fn sensitive(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
    (name.starts_with(".env") && !name.ends_with(".example"))
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"].iter().any(|ext| name.ends_with(ext))
}

/// Generated code, tests and prose are worse answers to "where is this defined?".
pub(crate) fn secondary(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    let name = path.rsplit('/').next().unwrap_or(&path);
    path.starts_with("gen/")
        || ["/gen/", "/generated/", "__tests__/", "/testdata/", "/fixtures/", "/mocks/"].iter().any(|part| path.contains(part))
        || path.starts_with("tests/")
        || path.contains("/tests/")
        || name.contains("_test.")
        || name.contains(".test.")
        || name.contains(".spec.")
        || name.contains(".pb.")
        || name.contains(".gen.")
        || [".md", ".mdx", ".txt", ".json", ".lock", ".snap"].iter().any(|ext| name.ends_with(ext))
}

/// How a line can define one name. Built per name, so the name is always escaped.
struct Definition {
    keyword: Regex,
    table: Regex,
    member: Regex,
    literal: Regex,
}

impl Definition {
    fn new(name: &str) -> Option<Self> {
        let n = regex::escape(name);
        let build = |pattern: String| Regex::new(&pattern).ok();
        Some(Self {
            keyword: build(format!(
                r"^\s*(?:(?:export|default|pub(?:\([^)]*\))?|public|private|protected|internal|abstract|static|final|async|unsafe|extern|declare|sealed|override|open|data)\s+)*(?:func|fn|function\*?|def|class|struct|enum|trait|interface|type|mod|module|macro_rules!|const|let|var|val|static|record|message|service|rpc|object|namespace|union)\s+(?:\([^)]*\)\s*)?(?:mut\s+)?{n}(?:\W|$)"
            ))?,
            table: build(format!(
                r#"(?i)\bcreate\s+(?:or\s+replace\s+)?(?:unique\s+|unlogged\s+|temp(?:orary)?\s+|materialized\s+)*(?:table|view|type|index|function|sequence)\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:"?\w+"?\.)?"?{n}(?:\W|$)"#
            ))?,
            member: build(format!(
                r#"^\s*(?:(?:readonly|public|private|protected|static|async|pub|repeated|optional|required|u?int(?:32|64)|string|bool|bytes|double|float)\s+)*(?:"?{n}"?\??\s*(?::[^:]|:$|:=|=[^=]|=$)|{n}\s*\([^)]*\)\s*(?::[^{{]+)?\{{|"?{n}"?\s+(?i:bigint|bigserial|serial|integer|int\d*|smallint|text|varchar|char|uuid|numeric|decimal|boolean|bool|jsonb?|timestamptz?|timestamp|date|time|bytea|real|double)\b)"#
            ))?,
            // the whole line is the assignment: `kind = 'X'` inside a query is a use
            literal: build(format!(r#"^\s*(?:[\w&:<>]+\s+){{0,4}}[\w&:<>]+\s*(?::=|=)\s*["'`]{n}["'`]\s*[,;]?\s*(?://.*|\#.*)?$"#))?,
        })
    }

    fn score(&self, line: &str) -> u8 {
        if self.keyword.is_match(line) || self.table.is_match(line) {
            3
        } else if self.member.is_match(line) || self.literal.is_match(line) {
            2
        } else {
            1
        }
    }
}

/// `Baak::work_scope`, `pkg.Func()` → the last segment, the one a definition line has.
fn symbol(name: &str) -> Option<&str> {
    let name = name.trim_end_matches("()");
    let last = name.rsplit("::").next()?.rsplit('.').next()?;
    let mut chars = last.chars();
    let valid = chars.next().is_some_and(|c| c.is_alphabetic() || c == '_') && chars.all(|c| c.is_alphanumeric() || c == '_');
    (valid && last.chars().count() >= 3).then_some(last)
}

/// `path:12` and `path:12-30` → the path and the first line.
fn split_line(name: &str) -> (&str, Option<u32>) {
    if let Some((path, lines)) = name.rsplit_once(':')
        && let Some(line) = lines.split('-').next().and_then(|n| n.parse().ok())
    {
        return (path, Some(line));
    }
    (name, None)
}

/// Files and directories whose path is `name` or ends in it.
fn find_path(name: &str, line: Option<u32>, repos: &[Repo], files: &[Vec<String>]) -> Vec<Place> {
    let name = name.trim_start_matches("./").trim_end_matches('/');
    if name.is_empty() || name.split('/').any(|part| part == "..") {
        return Vec::new();
    }
    let ends = format!("/{name}");
    let inside = format!("/{name}/");
    let mut out: Vec<Place> = Vec::new();
    for (index, paths) in files.iter().enumerate() {
        // `repo/path`, as people write it when the project has several repositories
        let folder = repos[index].name.rsplit('/').next().unwrap_or_default();
        let local = if folder.is_empty() { None } else { name.strip_prefix(folder).and_then(|rest| rest.strip_prefix('/')) };
        let mut dirs = HashSet::new();
        for path in paths {
            if path == name || path.ends_with(&ends) || local == Some(path.as_str()) {
                out.push(Place { kind: "file", repo: index, path: path.clone(), line, score: if path == name { 3 } else { 2 } });
            } else if name.contains('/') {
                let rooted = format!("/{path}");
                let end = match (rooted.find(&inside), local) {
                    (Some(at), _) => Some(at + inside.len() - 2),
                    (None, Some(local)) if path.starts_with(&format!("{local}/")) => Some(local.len()),
                    _ => None,
                };
                if let Some(end) = end
                    && dirs.insert(path[..end].to_string())
                {
                    out.push(Place { kind: "dir", repo: index, path: path[..end].to_string(), line: None, score: if path[..end] == *name { 3 } else { 2 } });
                }
            }
        }
    }
    out
}

/// Every line of the tracked files with one of `names` as a whole word: `(name index, path, line, score)`.
fn search(repo: &Repo, names: &[&str], matcher: &Regex, definitions: &HashMap<&str, (usize, Definition)>) -> Vec<(usize, String, u32, u8)> {
    let mut command = git(&repo.dir);
    command.args(["grep", "-n", "-I", "-w", "-F", "--no-color", "--full-name"]);
    for name in names {
        command.arg("-e").arg(name);
    }
    let Ok(mut child) = command.stdout(Stdio::piped()).spawn() else {
        return Vec::new();
    };
    let started = Instant::now();
    let mut out = Vec::new();
    let mut read = 0;
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        let mut raw = Vec::new();
        while reader.read_until(b'\n', &mut raw).is_ok_and(|n| n > 0) {
            read += raw.len();
            if read > MAX_OUTPUT || started.elapsed() > SEARCH_TIME {
                break;
            }
            if raw.len() <= MAX_LINE {
                let line = String::from_utf8_lossy(&raw);
                let mut parts = line.trim_end().splitn(3, ':');
                if let (Some(path), Some(Ok(number)), Some(text)) = (parts.next(), parts.next().map(str::parse::<u32>), parts.next())
                    && !sensitive(path)
                {
                    let mut seen = HashSet::new();
                    for found in matcher.find_iter(text) {
                        if let Some((index, definition)) = definitions.get(found.as_str())
                            && seen.insert(*index)
                        {
                            out.push((*index, path.to_string(), number, definition.score(text)));
                        }
                    }
                }
            }
            raw.clear();
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    out
}

fn place_json(place: &Place, repos: &[Repo]) -> Value {
    json!({"kind": place.kind, "repo": repos[place.repo].name, "path": place.path, "line": place.line, "definition": place.score >= 2, "declared": place.score >= 3})
}

fn resolve_names(root: &Path, names: &[String]) -> Value {
    let repos = repos(root);
    let files: Vec<Vec<String>> = in_parallel(&repos, tracked);
    let mut found: Vec<Vec<Place>> = names
        .iter()
        .map(|name| {
            let (path, line) = split_line(name);
            if path.contains('/') || path.contains('.') { find_path(path, line, &repos, &files) } else { Vec::new() }
        })
        .collect();

    // names cited next to a file most likely live in it, or in its repository
    let mut cited_files = HashSet::new();
    let mut cited_repos = HashSet::new();
    for places in &found {
        let owners: HashSet<usize> = places.iter().map(|place| place.repo).collect();
        if owners.len() == 1 {
            cited_repos.extend(owners);
            cited_files.extend(places.iter().filter(|p| p.kind == "file").map(|p| (p.repo, p.path.clone())));
        }
    }

    let mut wanted: Vec<&str> = Vec::new();
    let mut owners: Vec<Vec<usize>> = Vec::new();
    for (index, name) in names.iter().enumerate() {
        if found[index].is_empty()
            && !name.contains('/')
            && let Some(symbol) = symbol(name)
        {
            match wanted.iter().position(|w| *w == symbol) {
                Some(at) => owners[at].push(index),
                None => {
                    wanted.push(symbol);
                    owners.push(vec![index]);
                }
            }
        }
    }
    let mut totals = vec![0usize; names.len()];
    if !wanted.is_empty() {
        let definitions: HashMap<&str, (usize, Definition)> =
            wanted.iter().enumerate().filter_map(|(i, name)| Some((*name, (i, Definition::new(name)?)))).collect();
        let matcher = Regex::new(r"[\p{L}\p{N}_]+").expect("valid pattern");
        for (repo, hits) in in_parallel(&repos, |repo| search(repo, &wanted, &matcher, &definitions)).into_iter().enumerate() {
            for (symbol, path, line, score) in hits {
                for &name in &owners[symbol] {
                    totals[name] += 1;
                    found[name].push(Place { kind: "symbol", repo, path: path.clone(), line: Some(line), score });
                }
            }
        }
    }

    let refs: Vec<Value> = names
        .iter()
        .zip(found)
        .zip(totals)
        .filter(|((_, places), _)| !places.is_empty())
        .map(|((name, mut places), total)| {
            places.sort_by_cached_key(|p| {
                (
                    p.score < 2,
                    secondary(&p.path),
                    !cited_files.contains(&(p.repo, p.path.clone())),
                    !cited_repos.contains(&p.repo),
                    std::cmp::Reverse(p.score),
                    p.repo,
                    p.path.clone(),
                    p.line,
                )
            });
            let count = places.len();
            // the uses only help when there is no definition to show
            if places[0].score >= 2 {
                places.retain(|p| p.score >= 2);
            }
            json!({
                "name": name,
                "at": place_json(&places[0], &repos),
                "others": places[1..].iter().take(MAX_PLACES).map(|p| place_json(p, &repos)).collect::<Vec<_>>(),
                "uses": if total > 0 { total } else { count },
            })
        })
        .collect();
    json!({ "refs": refs })
}

pub(crate) fn in_parallel<T: Send>(repos: &[Repo], work: impl Fn(&Repo) -> T + Sync) -> Vec<T> {
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get()).min(8);
    let mut out = Vec::with_capacity(repos.len());
    for chunk in repos.chunks(workers) {
        std::thread::scope(|scope| {
            let running: Vec<_> = chunk.iter().map(|repo| scope.spawn(|| work(repo))).collect();
            out.extend(running.into_iter().map(|thread| thread.join().expect("search thread")));
        });
    }
    out
}

/// The last line of the definition that starts at `line`: where the indentation comes back to its level.
fn block_end(text: &str, line: u32) -> u32 {
    let lines: Vec<&str> = text.lines().skip(line.saturating_sub(1) as usize).take(BLOCK_LINES).collect();
    let indent = |l: &str| l.len() - l.trim_start().len();
    let Some(first) = lines.first() else { return line };
    let base = indent(first);
    let mut end = 0;
    for (offset, l) in lines.iter().enumerate().skip(1) {
        if l.trim().is_empty() {
            continue;
        }
        if indent(l) <= base {
            // the closing `}` or `)` belongs to the block; anything else starts the next item
            if l.trim_start().starts_with(['}', ')', ']']) {
                end = offset;
                if !l.trim_end().ends_with(['{', '(']) {
                    break;
                }
                continue;
            }
            break;
        }
        end = offset;
    }
    line + end as u32
}

impl Baak {
    /// Where each of `names` (path, `path:line` or symbol) lives in the project's code; names not found are left out.
    pub async fn code_refs(&self, project: &str, names: &[String]) -> Result<Value> {
        let mut unique = HashSet::new();
        let names: Vec<String> = names
            .iter()
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty() && name.len() <= MAX_NAME && !name.chars().any(char::is_control))
            .filter(|name| unique.insert(name.clone()))
            .take(MAX_NAMES)
            .collect();
        if names.is_empty() {
            return Err(BaakError::invalid("informe os nomes a localizar").at("names"));
        }
        let root = self.root(project).await?;
        tokio::task::spawn_blocking(move || resolve_names(&root, &names))
            .await
            .map_err(|e| BaakError::invalid(format!("code search failed: {e}")))
    }

    /// One place of the code: remote link, what the graph knows about it and, with `excerpt`, its text. `repo` and
    /// `path` must name a tracked file or directory of the project; anything else is not found.
    pub async fn code_place(&self, project: &str, repo: &str, path: &str, line: Option<u32>, excerpt: bool) -> Result<Value> {
        let root = self.root(project).await?;
        let (wanted_repo, wanted_path) = (repo.to_string(), path.to_string());
        let base = root.clone();
        let (repo, files) = tokio::task::spawn_blocking(move || {
            let repo = repos(&base).into_iter().find(|r| r.name == wanted_repo)?;
            let inside = format!("{wanted_path}/");
            let files: Vec<String> = tracked(&repo).into_iter().filter(|p| *p == wanted_path || p.starts_with(&inside)).collect();
            (!files.is_empty()).then_some((repo, files))
        })
        .await
        .map_err(|e| BaakError::invalid(format!("code search failed: {e}")))?
        .ok_or_else(|| BaakError::not_found(format!("not in the project's code: {path}")).at("path"))?;

        let target = canonicalize_or_missing(&repo.dir.join(path)).map_err(|_| BaakError::new("SOURCE_FORBIDDEN", "path cannot be safely resolved").at("path"))?;
        // a tracked symlink may point anywhere
        if !repo.dir.canonicalize().is_ok_and(|dir| target.starts_with(dir)) {
            return Err(BaakError::new("SOURCE_FORBIDDEN", "path leaves the repository").at("path"));
        }
        let is_file = files.iter().any(|p| p == path);
        let mut result = json!({"kind": if is_file { "file" } else { "dir" }, "repo": repo.name, "path": path, "line": line, "excerptAllowed": excerpt});
        let source: Source = serde_json::from_value(json!({"kind": "code", "path": path, "lines": line.map(|l| [l, l])}))
            .map_err(|e| BaakError::invalid(format!("invalid place: {e}")))?;
        if let Some(url) = remote_url(&repo.dir, &source) {
            result["remote"] = json!(if is_file { url } else { url.replacen("/blob/", "/tree/", 1) });
        }
        if is_file && excerpt && target.is_file() {
            let lines = match line {
                Some(line) => {
                    let text = std::fs::read(&target).map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default();
                    [line, block_end(&text, line)]
                }
                None => [1, FILE_LINES],
            };
            result = add_excerpt(&mut result, Some(&target), Some(lines))?;
            result["lines"] = json!(line.map(|_| lines));
        }
        if !is_file {
            let start = path.len() + 1;
            let mut entries: Vec<String> = Vec::new();
            for file in &files {
                let rest = &file[start..];
                let entry = rest.split_once('/').map_or_else(|| rest.to_string(), |(dir, _)| format!("{dir}/"));
                if entries.last() != Some(&entry) && !entries.contains(&entry) {
                    entries.push(entry);
                }
            }
            result["more"] = json!(entries.len().saturating_sub(MAX_ENTRIES));
            entries.truncate(MAX_ENTRIES);
            result["entries"] = json!(entries);
        }
        let lines = line.map(|line| line.to_string());
        let about = self.about_file_report(project, None, &target.display().to_string(), lines.as_deref()).await?;
        result["knowledge"] = about["results"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["nature"] != "edge")
            .map(|item| json!({"id": item["id"], "nature": item["nature"], "title": item["title"], "status": item["status"], "type": item["type"], "summary": item["summary"]}))
            .collect();
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::WriteMeta;
    use baak_core::ops::NewNode;

    fn write(root: &Path, path: &str, text: &str) {
        let file = root.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn commit(dir: &Path) {
        for args in [vec!["init", "-q"], vec!["add", "-A", "-f"], vec!["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "x"]] {
            assert!(Command::new("git").arg("-C").arg(dir).args(args).status().unwrap().success());
        }
    }

    fn workspace(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("baak-code-refs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let api = root.join("projects/api");
        write(&api, "internal/repository/projection.go", "package repository\n\nfunc deriveProjection(ctx context.Context) error {\n\tvar stageRank int\n\tif stageRank > 0 {\n\t\treturn nil\n\t}\n\treturn nil\n}\n\nfunc other() {}\n\nconst q = `SELECT 1\n FROM facts WHERE id=$1 AND kind='STAGE_COMPLETED'\n`\n");
        write(&api, "internal/repository/projection_test.go", "package repository\n\nfunc TestIt() { deriveProjection(nil) }\n");
        write(&api, "migrations/1.sql", "CREATE TABLE IF NOT EXISTS stage_facts (\n  waiting_review bigint NOT NULL\n);\n");
        write(&api, "cmd/rebuild-all/main.go", "package main\n\nconst done = \"STAGE_COMPLETED\"\n");
        write(&api, ".env", "SECRET_TOKEN_NAME=abc\n");
        commit(&api);
        write(&api, "untracked.go", "func neverListed() {}\n");
        let web = root.join("projects/web");
        write(&web, "src/a.ts", "export function deriveProjection() {}\nexport class Kinds {}\n");
        commit(&web);
        root
    }

    fn at<'a>(refs: &'a Value, name: &str) -> Option<&'a Value> {
        refs["refs"].as_array().unwrap().iter().find(|r| r["name"] == name)
    }

    #[test]
    fn finds_files_directories_and_definitions() {
        let root = workspace("find");
        let names: Vec<String> = [
            "internal/repository/projection.go", "cmd/rebuild-all", "deriveProjection", "stageRank", "stage_facts", "waiting_review",
            "STAGE_COMPLETED", "neverListed", "SECRET_TOKEN_NAME", ".env", "entrada/saida", "../web/src/a.ts", "api/migrations/1.sql", "projection.go:4",
        ].map(String::from).to_vec();
        let refs = resolve_names(&root, &names);
        let place = |name: &str| {
            let p = &at(&refs, name).unwrap_or_else(|| panic!("{name} not found"))["at"];
            (p["kind"].as_str().unwrap().to_string(), p["repo"].as_str().unwrap().to_string(), p["path"].as_str().unwrap().to_string(), p["line"].as_u64())
        };
        let api = || "projects/api".to_string();
        assert_eq!(place("internal/repository/projection.go"), ("file".into(), api(), "internal/repository/projection.go".into(), None));
        assert_eq!(place("cmd/rebuild-all"), ("dir".into(), api(), "cmd/rebuild-all".into(), None));
        // two repositories define it: the one of the cited file wins, and the other stays as an alternative
        assert_eq!(place("deriveProjection"), ("symbol".into(), api(), "internal/repository/projection.go".into(), Some(3)));
        assert_eq!(at(&refs, "deriveProjection").unwrap()["others"][0]["repo"], "projects/web");
        assert_eq!(place("stageRank").3, Some(4));
        assert_eq!(place("stage_facts").2, "migrations/1.sql");
        assert_eq!(place("waiting_review").3, Some(2));
        assert_eq!(place("STAGE_COMPLETED").2, "cmd/rebuild-all/main.go");
        assert_eq!(place("api/migrations/1.sql").2, "migrations/1.sql");
        assert_eq!(place("projection.go:4").3, Some(4));
        for absent in ["neverListed", "SECRET_TOKEN_NAME", ".env", "entrada/saida", "../web/src/a.ts"] {
            assert!(at(&refs, absent).is_none(), "{absent}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn previews_only_tracked_files_and_lists_what_the_graph_knows() {
        let root = workspace("place");
        let store = baak_store::open("sqlite::memory:", Default::default()).await.unwrap();
        let baak = Baak::new(store);
        baak.create_project("p", Some(&root.display().to_string()), None).await.unwrap();
        let source: Source = serde_json::from_value(json!({"kind": "code", "repo": "projects/api", "path": "internal/repository/projection.go"})).unwrap();
        baak.add_node("p", NewNode { kind: "concept".into(), title: "Projeção".into(), summary: "Resumo da projeção.".into(), sources: vec![source], ..Default::default() },
            &WriteMeta { by: Some("test".into()), ..Default::default() }).await.unwrap();

        let place = baak.code_place("p", "projects/api", "internal/repository/projection.go", Some(3), true).await.unwrap();
        assert_eq!(place["lines"], json!([3, 9]));
        assert_eq!(place["excerpt"][2]["text"], "func deriveProjection(ctx context.Context) error {");
        assert_eq!(place["knowledge"][0]["title"], "Projeção");
        // without access to the sources the place and the knowledge stay, the text and the editor link do not
        let place = baak.code_place("p", "projects/api", "internal/repository/projection.go", Some(3), false).await.unwrap();
        assert!(place.get("excerpt").is_none() && place.get("editor").is_none());
        assert_eq!(place["knowledge"].as_array().unwrap().len(), 1);
        let dir = baak.code_place("p", "projects/api", "internal", None, false).await.unwrap();
        assert_eq!((dir["kind"].as_str(), dir["entries"].clone()), (Some("dir"), json!(["repository/"])));
        for path in [".env", "untracked.go", "../web/src/a.ts", "/etc/passwd", ""] {
            assert!(baak.code_place("p", "projects/api", path, None, true).await.is_err(), "{path}");
        }
        assert!(baak.code_place("p", "..", "etc", None, true).await.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

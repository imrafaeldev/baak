use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{OsStr, OsString};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::LazyLock;

use baak_core::{BaakError, secrets, sources};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Result, digest, invalid};

const MAX_PATCH: usize = 96 * 1024;
const MAX_NAMES: usize = 1024 * 1024;
const MAX_FILES: usize = 500;
const MAX_CONTENT: usize = 2 * 1024 * 1024;
const MAX_LINE: usize = 2048;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum TargetKind {
    WorkingTree,
    Staged,
    Branch,
    Range,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub(super) struct Refs {
    pub base: Option<String>,
    pub head: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Target {
    pub kind: TargetKind,
    #[serde(default)]
    pub repos: Vec<String>,
    pub base: Option<String>,
    pub head: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub refs: BTreeMap<String, Refs>,
}

impl Target {
    pub fn validate(&mut self) -> Result<()> {
        for name in self.repos.iter().chain(self.refs.keys()) {
            if name.is_empty()
                || Path::new(name).components().count() != 1
                || !matches!(
                    Path::new(name).components().next(),
                    Some(Component::Normal(_))
                )
                || name.contains(['/', '\\'])
                || sanitize_text(name) != *name
            {
                return Err(invalid(
                    "target.repos",
                    "repository names must be local names",
                ));
            }
        }
        self.repos.sort();
        self.repos.dedup();
        for reference in self.base.iter().chain(self.head.iter()).chain(
            self.refs
                .values()
                .flat_map(|entry| entry.base.iter().chain(entry.head.iter())),
        ) {
            if reference.is_empty()
                || reference.len() > 512
                || reference.starts_with('-')
                || reference.chars().any(char::is_whitespace)
                || (sanitize_text(reference) != *reference
                    && !(matches!(reference.len(), 40 | 64)
                        && reference.bytes().all(|byte| byte.is_ascii_hexdigit())))
            {
                return Err(invalid("target", "use a local commit or reference"));
            }
        }
        if matches!(self.kind, TargetKind::WorkingTree | TargetKind::Staged)
            && (self.head.is_some() || self.base.is_some() || !self.refs.is_empty())
        {
            return Err(invalid(
                "target",
                "working tree and staged comparisons use HEAD",
            ));
        }
        if matches!(self.kind, TargetKind::Branch | TargetKind::Range) {
            if self.repos.is_empty() {
                self.validate_refs(
                    self.base.as_deref(),
                    self.head.as_deref(),
                    self.refs.is_empty(),
                )?;
            }
            for repo in &self.repos {
                let (base, head) = self.references(repo);
                self.validate_refs(base, head, true)?;
            }
        }
        Ok(())
    }

    fn references(&self, repo: &str) -> (Option<&str>, Option<&str>) {
        let specific = self.refs.get(repo);
        (
            specific
                .and_then(|refs| refs.base.as_deref())
                .or(self.base.as_deref()),
            specific
                .and_then(|refs| refs.head.as_deref())
                .or(self.head.as_deref()),
        )
    }

    fn validate_refs(&self, base: Option<&str>, head: Option<&str>, required: bool) -> Result<()> {
        if required && base.is_none() {
            return Err(invalid("target.base", "a branch or range needs a base"));
        }
        if required && self.kind == TargetKind::Range && head.is_none() {
            return Err(invalid("target.head", "a range needs a head"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RepoSnapshot {
    pub repo: String,
    pub base: String,
    pub head: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct File {
    pub repo: String,
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub hash: String,
    pub omitted: Option<String>,
    pub redacted: bool,
    pub hunks: Vec<Hunk>,
    pub staged_hunks: Vec<Hunk>,
}

impl File {
    pub fn metadata(&self) -> Value {
        json!({
            "repo": self.repo, "path": self.path, "oldPath": self.old_path,
            "status": self.status, "hash": self.hash, "omitted": self.omitted,
            "redacted": self.redacted, "hunkCount": self.hunks.len(),
            "stagedHunkCount": self.staged_hunks.len()
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Hunk {
    pub header: String,
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub lines: Vec<Line>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Line {
    pub kind: String,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub text: String,
    pub redacted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Snapshot {
    pub hash: String,
    pub repositories: Vec<RepoSnapshot>,
    pub files: Vec<File>,
}

impl Snapshot {
    pub fn summary(&self, offset: usize, limit: usize) -> Value {
        json!({
            "hash": self.hash,
            "repositories": self.repositories,
            "files": self.files.iter().skip(offset).take(limit).map(File::metadata).collect::<Vec<_>>(),
            "totalFiles": self.files.len(),
            "nextOffset": (offset.saturating_add(limit) < self.files.len()).then(|| offset + limit)
        })
    }
}

fn git_error(operation: &str) -> BaakError {
    BaakError::new(
        "GIT_CAPTURE",
        format!("could not {operation} in the selected local repository"),
    )
}

struct Git {
    directory: PathBuf,
    filters: Vec<OsString>,
}

impl Git {
    fn command(&self) -> Command {
        let mut git = Command::new("git");
        git.current_dir(&self.directory);
        for variable in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_COMMON_DIR",
            "GIT_INDEX_FILE",
            "GIT_OBJECT_DIRECTORY",
            "GIT_ALTERNATE_OBJECT_DIRECTORIES",
            "GIT_NAMESPACE",
            "GIT_EXTERNAL_DIFF",
        ] {
            git.env_remove(variable);
        }
        git.env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("LC_ALL", "C")
            .args([
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.quotePath=false",
                "-c",
                "diff.ignoreSubmodules=all",
                "-c",
                "core.attributesFile=/dev/null",
                "--literal-pathspecs",
            ])
            .args(&self.filters)
            .stdin(Stdio::null())
            .stderr(Stdio::null());
        git
    }

    fn new(directory: PathBuf) -> Result<Self> {
        let mut git = Self {
            directory,
            filters: Vec::new(),
        };
        let options = git
            .command()
            .args([
                "config",
                "--name-only",
                "--get-regexp",
                r"^filter\..*\.(clean|smudge|process|required)$",
            ])
            .output()
            .map_err(|_| git_error("inspect local Git configuration"))?;
        for name in String::from_utf8_lossy(&options.stdout).lines() {
            let value = if name.ends_with(".required") {
                "false"
            } else {
                ""
            };
            git.filters
                .extend(["-c".into(), format!("{name}={value}").into()]);
        }
        let (_, prefix) = git.bytes(
            ["rev-parse", "--show-prefix"],
            false,
            4096,
            "locate Git root",
        )?;
        if !prefix.iter().all(u8::is_ascii_whitespace) {
            return Err(git_error("locate Git root"));
        }
        Ok(git)
    }

    fn bytes<I, S>(
        &self,
        args: I,
        allow_one: bool,
        limit: usize,
        op: &str,
    ) -> Result<(bool, Vec<u8>)>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let mut child = self
            .command()
            .args(args)
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| git_error(op))?;
        let mut stdout = child.stdout.take().ok_or_else(|| git_error(op))?;
        let mut bytes = Vec::new();
        let read = stdout
            .by_ref()
            .take((limit + 1) as u64)
            .read_to_end(&mut bytes);
        if read.is_err() || bytes.len() > limit {
            let _ = child.kill();
            let _ = child.wait();
            return read.map(|_| (true, Vec::new())).map_err(|_| git_error(op));
        }
        let status = child.wait().map_err(|_| git_error(op))?;
        if !status.success() && !(allow_one && status.code() == Some(1)) {
            return Err(git_error(op));
        }
        Ok((false, bytes))
    }

    fn rev(&self, reference: &str) -> Result<String> {
        let (_, bytes) = self.bytes(
            [
                "rev-parse",
                "--verify",
                "--end-of-options",
                &format!("{reference}^{{commit}}"),
            ],
            false,
            128,
            "resolve commit",
        )?;
        object_id(&bytes)
    }

    fn empty_tree(&self) -> Result<String> {
        let (_, bytes) = self.bytes(
            ["hash-object", "-t", "tree", "--stdin"],
            false,
            128,
            "resolve empty tree",
        )?;
        object_id(&bytes)
    }
}

fn object_id(bytes: &[u8]) -> Result<String> {
    let sha = String::from_utf8_lossy(bytes).trim().to_string();
    if matches!(sha.len(), 40 | 64) && sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(sha)
    } else {
        Err(git_error("resolve object"))
    }
}

fn repositories(root: &Path) -> Result<BTreeMap<String, PathBuf>> {
    let mut repos = BTreeMap::new();
    if root.join(".git").exists() {
        repos.insert("workspace".into(), root.to_path_buf());
    }
    let grouped = sources::repos_dir(root).map(|path| root.join(path));
    for parent in std::iter::once(root).chain(grouped.as_deref()) {
        let entries = match std::fs::read_dir(parent) {
            Ok(entries) => entries,
            Err(e) if parent != root && e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(git_error("read the repository directory")),
        };
        for entry in entries {
            let entry = entry.map_err(|_| git_error("read the repository directory"))?;
            if !entry.file_type().is_ok_and(|entry| entry.is_dir())
                || !entry.path().join(".git").exists()
            {
                continue;
            }
            if let Ok(name) = entry.file_name().into_string()
                && name != "workspace"
                && !name.starts_with('.')
                && sanitize_text(&name) == name
            {
                repos.insert(name, entry.path());
            }
        }
    }
    Ok(repos)
}

#[derive(Clone)]
struct PathEntry {
    path: String,
    old_path: Option<String>,
    status: String,
}

fn diff_args() -> Vec<String> {
    [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--submodule=short",
        "--ignore-submodules=dirty",
        "--find-renames",
        "--no-indent-heuristic",
        "--diff-algorithm=myers",
    ]
    .map(str::to_owned)
    .into()
}

fn names(git: &Git, refs: &[String], cached: bool) -> Result<BTreeMap<String, PathEntry>> {
    let mut args = diff_args();
    if cached {
        args.push("--cached".into());
    }
    args.extend(["--name-status".into(), "-z".into()]);
    args.extend_from_slice(refs);
    args.push("--".into());
    let (large, bytes) = git.bytes(args, false, MAX_NAMES, "list the changed files")?;
    if large {
        return Err(git_error("list the changed files within the capture limit"));
    }
    let mut entries = BTreeMap::new();
    let mut fields = bytes
        .split(|byte| *byte == 0)
        .filter(|field| !field.is_empty());
    while let Some(status) = fields.next() {
        let status = match status.first() {
            Some(b'A') => "added",
            Some(b'D') => "deleted",
            Some(b'R') => "renamed",
            Some(b'C') => "copied",
            Some(b'U') => "unmerged",
            Some(b'T') => "type_changed",
            _ => "modified",
        };
        let first = fields
            .next()
            .ok_or_else(|| git_error("parse changed paths"))?;
        let (old, path) = if matches!(status, "renamed" | "copied") {
            (
                Some(first),
                fields
                    .next()
                    .ok_or_else(|| git_error("parse renamed paths"))?,
            )
        } else {
            (None, first)
        };
        let path = git_path(path)?;
        let old_path = old.map(git_path).transpose()?;
        entries.insert(
            path.clone(),
            PathEntry {
                path,
                old_path,
                status: status.into(),
            },
        );
    }
    Ok(entries)
}

fn git_path(bytes: &[u8]) -> Result<String> {
    let path = std::str::from_utf8(bytes)
        .map_err(|_| git_error("capture a path with an unsupported encoding"))?;
    if path.is_empty()
        || !Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err(git_error("capture a path outside the repository"));
    }
    Ok(path.into())
}

fn git_patch(
    git: &Git,
    references: &[String],
    entry: &PathEntry,
    cached: bool,
) -> Result<(bool, Vec<u8>)> {
    let mut args = diff_args();
    if cached {
        args.push("--cached".into());
    }
    args.extend([
        "--unified=3".into(),
        "--no-function-context".into(),
        "--src-prefix=a/".into(),
        "--dst-prefix=b/".into(),
    ]);
    args.extend_from_slice(references);
    args.push("--".into());
    args.push(entry.path.clone());
    args.extend(entry.old_path.clone());
    git.bytes(args, false, MAX_PATCH, "read a changed file")
}

fn untracked_patch(git: &Git, path: &str) -> Result<(bool, Vec<u8>)> {
    let file = git.directory.join(path);
    let metadata =
        std::fs::symlink_metadata(&file).map_err(|_| git_error("inspect an untracked file"))?;
    if !metadata.is_file()
        || metadata.len() > MAX_PATCH as u64
        || !file
            .canonicalize()
            .is_ok_and(|path| path.starts_with(&git.directory))
    {
        return Ok((true, Vec::new()));
    }
    git.bytes(
        [
            "diff",
            "--no-index",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--",
            "/dev/null",
            path,
        ],
        true,
        MAX_PATCH,
        "read an untracked file",
    )
}

pub(super) fn sensitive_path(path: &str) -> bool {
    path.split('/').any(|part| {
        let part = part.to_ascii_lowercase();
        matches!(
            part.as_str(),
            ".env"
                | ".netrc"
                | ".npmrc"
                | ".pypirc"
                | ".git-credentials"
                | ".pgpass"
                | "id_rsa"
                | "id_ed25519"
                | "id_ecdsa"
                | "credentials"
                | "credentials.json"
                | "secrets"
                | ".secrets"
                | ".ssh"
                | "kubeconfig"
        ) || part.starts_with(".env.")
            || part.starts_with("secrets.")
            || [".key", ".pem", ".p12", ".pfx", ".jks"]
                .iter()
                .any(|suffix| part.ends_with(suffix))
    })
}

static CREDENTIAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"(?ix)
    \b(?:authorization\s*[:=]|bearer\s+|basic\s+[a-z0-9+=/]{8,}|[a-z][a-z0-9+.-]*://[^\s/@:]+:[^\s/@]+@)
    | \b(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|credentials|senha)
       ["']?\s*[:=]\s*(?:["'][^"'\r\n]+["']|[^\s<${\[;(][^\s;,]*)
    | (?m:^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:_KEY|_PASSWORD|_TOKEN|_SECRET|_CREDENTIALS|_URL)\s*=\s*[^\s]+)
    | ----- (?:BEGIN|END) [^\r\n]* PRIVATE\ KEY-----
    | (?m:^\s*[a-zA-Z0-9+/]{40,}={0,2}\s*$)
    "#,
).expect("credential pattern")
});

pub(super) fn sanitize_text(text: &str) -> String {
    if text
        .chars()
        .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
        || secrets::detect(text).is_some()
        || CREDENTIAL.is_match(text)
    {
        "[redacted]".into()
    } else {
        text.to_owned()
    }
}

pub(super) fn sanitize(value: &mut Value) {
    match value {
        Value::String(text) => *text = sanitize_text(text),
        Value::Array(values) => values.iter_mut().for_each(sanitize),
        Value::Object(map) => {
            map.retain(|key, _| sanitize_text(key) == *key);
            map.values_mut().for_each(sanitize);
        }
        _ => {}
    }
}

static HUNK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@").expect("hunk pattern")
});

fn parse_patch(raw: &[u8]) -> (Vec<Hunk>, bool, Option<&'static str>) {
    let Ok(patch) = std::str::from_utf8(raw) else {
        return (vec![], false, Some("binary"));
    };
    if patch
        .lines()
        .any(|line| line.starts_with("Binary files ") || line.starts_with("GIT binary patch"))
    {
        return (vec![], false, Some("binary"));
    }
    if patch
        .lines()
        .any(|line| line.contains("-----BEGIN ") && line.contains("PRIVATE KEY-----"))
    {
        return (vec![], true, Some("sensitive"));
    }
    let mut hunks = Vec::<Hunk>::new();
    let mut old = 0;
    let mut new = 0;
    let mut redacted = false;
    for line in patch.lines() {
        if let Some(captures) = HUNK.captures(line) {
            let number = |index, default| {
                captures
                    .get(index)
                    .and_then(|m| m.as_str().parse::<u32>().ok())
                    .unwrap_or(default)
            };
            old = number(1, 0);
            new = number(3, 0);
            hunks.push(Hunk {
                header: captures.get(0).expect("hunk match").as_str().into(),
                old_start: old,
                old_count: number(2, 1),
                new_start: new,
                new_count: number(4, 1),
                lines: Vec::new(),
            });
            continue;
        }
        let Some(hunk) = hunks.last_mut() else {
            continue;
        };
        if line.starts_with("diff --git ") {
            break;
        }
        let Some((kind, old_line, new_line)) = (match line.as_bytes().first() {
            Some(b' ') => {
                let previous = (old, new);
                old += 1;
                new += 1;
                Some(("context", Some(previous.0), Some(previous.1)))
            }
            Some(b'+') => {
                new += 1;
                Some(("add", None, Some(new - 1)))
            }
            Some(b'-') => {
                old += 1;
                Some(("remove", Some(old - 1), None))
            }
            Some(b'\\') => Some(("no_newline", None, None)),
            _ => None,
        }) else {
            continue;
        };
        let original = &line[1..];
        let text = if original.len() > MAX_LINE {
            "[line omitted]".into()
        } else {
            sanitize_text(original)
        };
        let masked = text != original;
        redacted |= masked;
        hunk.lines.push(Line {
            kind: kind.into(),
            old_line,
            new_line,
            text,
            redacted: masked,
        });
    }
    (hunks, redacted, None)
}

fn index_version(git: &Git, path: &str) -> Result<String> {
    let (_, bytes) = git.bytes(
        ["ls-files", "--stage", "-z", "--", path],
        false,
        16384,
        "check file version",
    )?;
    Ok(digest(&bytes))
}

fn file_stat(path: &Path) -> Option<(u64, u128)> {
    let metadata = path.symlink_metadata().ok()?;
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some((metadata.len(), modified.as_nanos()))
}

fn capture_repo(
    name: &str,
    git: &Git,
    target: &Target,
    files: &mut Vec<File>,
    budget: &mut usize,
) -> Result<RepoSnapshot> {
    let (requested_base, requested_head) = target.references(name);
    target.validate_refs(
        requested_base,
        requested_head,
        matches!(target.kind, TargetKind::Branch | TargetKind::Range),
    )?;
    let head = if matches!(target.kind, TargetKind::Branch | TargetKind::Range) {
        Some(git.rev(requested_head.unwrap_or("HEAD"))?)
    } else {
        git.rev("HEAD").ok()
    };
    let base = if let Some(base) = requested_base {
        let base = git.rev(base)?;
        if target.kind == TargetKind::Branch {
            let (_, output) = git.bytes(
                [
                    "merge-base",
                    &base,
                    head.as_deref().expect("resolved branch head"),
                ],
                false,
                128,
                "find merge base",
            )?;
            object_id(&output)?
        } else {
            base
        }
    } else {
        match &head {
            Some(sha) => sha.clone(),
            None => git.empty_tree()?,
        }
    };

    let mut refs = vec![base.clone()];
    if matches!(target.kind, TargetKind::Branch | TargetKind::Range) {
        refs.extend(head.clone());
    }
    let working = target.kind == TargetKind::WorkingTree;
    let mut primary = names(git, &refs, target.kind == TargetKind::Staged)?;
    let staged = if working {
        names(git, &refs, true)?
    } else {
        BTreeMap::new()
    };
    if working {
        let (large, new) = git.bytes(
            ["ls-files", "--others", "--exclude-standard", "-z", "--"],
            false,
            MAX_NAMES,
            "list untracked files",
        )?;
        if large {
            return Err(git_error("list untracked files within the capture limit"));
        }
        for path in new.split(|byte| *byte == 0).filter(|path| !path.is_empty()) {
            let path = git_path(path)?;
            if !primary.contains_key(&path) {
                primary.insert(
                    path.clone(),
                    PathEntry {
                        path,
                        old_path: None,
                        status: "untracked".into(),
                    },
                );
            }
        }
    }
    let paths: BTreeSet<_> = primary.keys().chain(staged.keys()).collect();
    if files.len() + paths.len() > MAX_FILES {
        return Err(BaakError::new(
            "GIT_CAPTURE_LIMIT",
            format!("review targets at most {MAX_FILES} changed files"),
        )
        .hint("review a smaller target or select its repositories"));
    }
    for path in paths {
        let primary_entry = primary.get(path);
        let staged_entry = staged.get(path);
        let entry = primary_entry.or(staged_entry).expect("changed path");
        let unsafe_name =
            |path: &str| path.contains(['\r', '\n', '\t']) || sanitize_text(path) != path;
        let sensitive = sensitive_path(path)
            || unsafe_name(path)
            || entry
                .old_path
                .as_ref()
                .is_some_and(|old| sensitive_path(old) || unsafe_name(old))
            || staged_entry
                .and_then(|entry| entry.old_path.as_ref())
                .is_some_and(|old| sensitive_path(old) || unsafe_name(old));
        let metadata = if working {
            file_stat(&git.directory.join(path))
        } else {
            None
        };
        let (hunks, staged_hunks, redacted, omitted, version) = if sensitive {
            let version = if working || target.kind == TargetKind::Staged {
                index_version(git, path)?
            } else {
                String::new()
            };
            (vec![], vec![], true, Some("sensitive"), version)
        } else {
            let (overflow, patch) = match primary_entry {
                Some(entry) if entry.status == "untracked" => untracked_patch(git, path)?,
                Some(entry) => git_patch(git, &refs, entry, target.kind == TargetKind::Staged)?,
                None => (false, Vec::new()),
            };
            let (staged_overflow, stage) = match staged_entry {
                Some(entry) => git_patch(git, &refs, entry, true)?,
                None => (false, Vec::new()),
            };
            let mut units = [parse_patch(&patch), parse_patch(&stage)];
            let [
                (mut hunks, masked, omission),
                (mut staged_hunks, staged_masked, staged_omission),
            ] = std::mem::take(&mut units);
            let bytes = patch.len() + stage.len();
            let omitted = if overflow || staged_overflow || bytes > *budget {
                hunks.clear();
                staged_hunks.clear();
                Some("capture_limit")
            } else {
                *budget -= bytes;
                omission.or(staged_omission)
            };
            let masked = masked || staged_masked;
            let version = if !masked && !overflow && !staged_overflow {
                // Include mode and object changes that have no text hunks.
                digest(
                    &serde_json::to_vec(&(digest(&patch), digest(&stage), omitted))
                        .unwrap_or_default(),
                )
            } else if working || target.kind == TargetKind::Staged {
                index_version(git, path)?
            } else {
                digest(&serde_json::to_vec(&(&hunks, &staged_hunks, omitted)).unwrap_or_default())
            };
            (hunks, staged_hunks, masked, omitted, version)
        };
        let path = if unsafe_name(path) {
            "[redacted path]".to_owned()
        } else {
            path.to_string()
        };
        let old_path = entry.old_path.as_ref().map(|old| {
            if unsafe_name(old) {
                "[redacted path]".into()
            } else {
                old.clone()
            }
        });
        let hash = digest(
            &serde_json::to_vec(&(
                &path,
                &old_path,
                &entry.status,
                version,
                redacted,
                omitted,
                (redacted || omitted.is_some()).then_some(metadata),
            ))
            .unwrap_or_default(),
        );
        files.push(File {
            repo: name.into(),
            path,
            old_path,
            status: entry.status.clone(),
            hash,
            omitted: omitted.map(str::to_owned),
            redacted,
            hunks,
            staged_hunks,
        });
    }
    Ok(RepoSnapshot {
        repo: name.into(),
        base,
        head,
    })
}

pub(super) fn capture(root: &Path, target: &Target, profile: &str) -> Result<Snapshot> {
    let selected = repositories(root)?;
    let names: Vec<_> = if target.repos.is_empty() {
        selected.keys().collect()
    } else {
        target.repos.iter().collect()
    };
    if names.is_empty() {
        return Err(git_error("discover any repositories"));
    }
    let mut files = Vec::new();
    let mut repositories = Vec::new();
    let mut budget = match profile {
        "quick" => MAX_CONTENT / 4,
        "deep" => MAX_CONTENT,
        _ => MAX_CONTENT / 2,
    };
    for name in names {
        let directory = selected.get(name).ok_or_else(|| {
            invalid(
                "target.repos",
                "selected repository is not registered locally",
            )
        })?;
        let directory = directory
            .canonicalize()
            .map_err(|_| git_error("resolve the repository"))?;
        let git = Git::new(directory)?;
        repositories.push(capture_repo(name, &git, target, &mut files, &mut budget)?);
    }
    let metadata = files
        .iter()
        .map(|file| (&file.repo, &file.path, &file.hash))
        .collect::<Vec<_>>();
    let hash = digest(&serde_json::to_vec(&(&repositories, metadata)).unwrap_or_default());
    Ok(Snapshot {
        hash,
        repositories,
        files,
    })
}

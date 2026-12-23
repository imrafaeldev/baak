//! Conformance by evidence (requirement/scenario → implementation → proof) and drift of the current specs
//! (port of `normas/conformidade.py`).
//!
//! No proof, no approval: a scenario without evidence is `nao-verificado`; evidence of another revision or from a
//! source that changed is `desatualizado` (unless a valid proof recorded later supersedes it); a manual exception
//! (with a justification and human approval) shows as an exception, never as proof. A test run in which the runner
//! says no test ran is `nao-executado`: it is recorded, replaces the earlier run of the same command and proves
//! nothing. Drift only reports.

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value, json};

use super::model::{applicable_scenarios, arr, err, requirement_ref, s, strs};
use crate::{Graph, BaakError, Result, Source, Status, lifecycle, secrets, sources, time::Timestamp};

pub const KINDS: &[&str] = &["teste", "inspecao", "excecao"];
pub const RESULTS: &[&str] = &["aprovado", "falhou", NOT_RUN];
/// Result of a test run in which no test ran.
pub const NOT_RUN: &str = "nao-executado";
pub const STATES: &[&str] = &["aprovado", "falhou", "nao-verificado", "desatualizado"];
pub const OUTPUT_MAX: usize = 4000;
const AGENTS: &[&str] = &[
    "claude",
    "codex",
    "opencode",
    "cursor",
    "orquestrador",
    "agente",
    "assistente",
    "ia",
    "baak",
    "llm",
    "bot",
];

fn require_no_secret(fields: &Value, what: &str) -> Result<()> {
    if let Some((path, kind)) = secrets::scan(fields).into_iter().next() {
        return Err(BaakError::new(
            "SEGREDO_DETECTADO",
            format!("{what}: possible secret ({kind})"),
        )
        .at(path)
        .hint(secrets::HINT));
    }
    Ok(())
}

/// Approval only counts with the person's name and their answer; the agent does not approve its own work.
pub fn human_approval(
    approved_by: Option<&str>,
    confirmation: Option<&str>,
    agent: &str,
    path: &str,
) -> Result<(String, String)> {
    let name = approved_by.unwrap_or("").trim().to_string();
    if name.is_empty() {
        return Err(err(
            "APROVACAO_HUMANA_AUSENTE",
            "say who approved (the person)",
            path,
            "Ask the user and record their name and answer",
        ));
    }
    let low = name.to_lowercase();
    if low == agent.trim().to_lowercase()
        || AGENTS.contains(&low.as_str())
        || ["baak-", "baak_", "gpt-", "claude-"]
            .iter()
            .any(|p| low.starts_with(p))
    {
        return Err(err(
            "APROVACAO_NAO_HUMANA",
            format!("'{name}' is an agent: the approval must come from a person"),
            path,
            "Show the revision to the user and ask for the decision; the orchestrator does not approve",
        ));
    }
    let phrase = confirmation.unwrap_or("").trim().to_string();
    if phrase.chars().count() < 2 {
        return Err(err(
            "APROVACAO_SEM_CONFIRMACAO",
            "record the person's answer in 'confirmacao'",
            "confirmacao",
            "Copy what the user answered when approving",
        ));
    }
    require_no_secret(&json!({"texto": phrase}), "confirmation")?;
    Ok((name, phrase.chars().take(1000).collect()))
}

/// Short notation; a plain path of an existing workspace file counts as `codigo:workspace:<path>`.
fn source_text(root: &Path, text: &str) -> Result<Source> {
    let kind = text.split(':').next().unwrap_or("");
    let known = [
        "codigo",
        "doc",
        "pesquisa",
        "conversa",
        "code",
        "research",
        "conversation",
    ];
    let mut t = text.to_string();
    if !known.contains(&kind) {
        let last = text.rsplit(':').next().unwrap_or("");
        let (path, lines) = if !last.is_empty()
            && last.replace('-', "").chars().all(|c| c.is_ascii_digit())
            && text.contains(':')
        {
            let (p, l) = text.rsplit_once(':').unwrap();
            (p.to_string(), l.to_string())
        } else {
            (text.to_string(), String::new())
        };
        let target = root.join(&path);
        let canon_root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
        if target.is_file()
            && target
                .canonicalize()
                .is_ok_and(|p| p.starts_with(&canon_root) && p != canon_root)
        {
            t = format!("codigo:workspace:{path}")
                + &if lines.is_empty() {
                    String::new()
                } else {
                    format!(":{lines}")
                };
        }
    }
    sources::parse_short(&t)
}

fn normalize_sources(root: &Path, list: &[Value], now: Timestamp) -> Result<Vec<Value>> {
    let mut out = Vec::new();
    for (i, f) in list.iter().enumerate() {
        let parsed = match f {
            Value::String(t) => source_text(root, t),
            Value::Object(o) => {
                let mut o = o.clone();
                for k in ["hash", "commit", "em"] {
                    o.remove(k);
                }
                sources::from_legacy(&Value::Object(o))
            }
            _ => Err(BaakError::invalid("invalid source")),
        };
        let normalized = parsed.and_then(|p| sources::normalize(root, &p, now)).map_err(|e| {
            err(
                "EVIDENCIA_FONTE_INVALIDA",
                e.message,
                &format!("fontes[{i}]"),
                "Cite an existing file: a path relative to the workspace, codigo:<repo>:<path>[:N-M] or doc:<path>",
            )
        })?;
        out.push(sources::to_legacy(&normalized));
    }
    Ok(out)
}

fn random_hex() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let seed = format!(
        "{:?}{}{}",
        std::time::SystemTime::now(),
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    );
    super::model::sha(&seed)[7..15].to_string()
}

/// Runs a test command (argument list, no shell) inside the workspace and returns
/// `{codigoSaida, saida, comando, resultado}`. The result is decided on the whole output (see [`no_test_ran`]);
/// only then the output keeps the last [`OUTPUT_MAX`] characters and is replaced when it looks like a secret.
pub fn run_command(
    root: &Path,
    command: &[String],
    dir: Option<&str>,
    timeout: std::time::Duration,
) -> Result<Value> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let Some((program, args)) = command.split_first() else {
        return Err(err(
            "EVIDENCIA_INCOMPLETA",
            "give the command after '--'",
            "comando",
            "",
        ));
    };
    let root =
        crate::platform::plain_path(&root.canonicalize().unwrap_or_else(|_| root.to_path_buf()));
    let cwd = match dir {
        Some(d) if !d.is_empty() => {
            let joined = root.join(d);
            // resolve `..` lexically when the directory does not exist (so it cannot be used to leave the workspace)
            joined
                .canonicalize()
                .map(|p| crate::platform::plain_path(&p))
                .unwrap_or_else(|_| {
                    let mut out = std::path::PathBuf::new();
                    for c in joined.components() {
                        match c {
                            std::path::Component::ParentDir => {
                                out.pop();
                            }
                            other => out.push(other),
                        }
                    }
                    out
                })
        }
        _ => root.clone(),
    };
    if !cwd.starts_with(&root) {
        return Err(err(
            "CAMINHO_INVALIDO",
            "the test directory must be inside the workspace",
            "dir",
            "",
        ));
    }
    let (code, mut out) = match Command::new(program)
        .args(args)
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Err(e) => (-1, format!("failed to run: {e}")),
        Ok(mut child) => {
            let read = |mut pipe: Box<dyn Read + Send>| {
                std::thread::spawn(move || {
                    let mut buf = Vec::new();
                    let _ = pipe.read_to_end(&mut buf);
                    String::from_utf8_lossy(&buf).into_owned()
                })
            };
            let stdout = read(Box::new(child.stdout.take().expect("piped")));
            let stderr = read(Box::new(child.stderr.take().expect("piped")));
            let started = std::time::Instant::now();
            let status = loop {
                match child.try_wait() {
                    Ok(Some(s)) => break Some(s),
                    Ok(None) if started.elapsed() >= timeout => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break None;
                    }
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(10)),
                    Err(_) => break None,
                }
            };
            let (o, e) = (
                stdout.join().unwrap_or_default(),
                stderr.join().unwrap_or_default(),
            );
            match status {
                Some(s) => (
                    s.code().unwrap_or(-1),
                    if e.is_empty() { o } else { format!("{o}\n{e}") },
                ),
                None => (-1, format!("timed out after {}s", timeout.as_secs())),
            }
        }
    };
    let result = if no_test_ran(command, &out, Some(code)) {
        NOT_RUN
    } else if code == 0 {
        "aprovado"
    } else {
        "falhou"
    };
    let n = out.chars().count();
    out = out.chars().skip(n.saturating_sub(OUTPUT_MAX)).collect();
    if !secrets::scan(&json!({"saida": out})).is_empty() {
        out = "(output omitted: it contains what looks like a secret)".into();
    }
    Ok(json!({
        "codigoSaida": code, "saida": out, "comando": command.join(" "), "resultado": result,
    }))
}

// ------------------------------------------------------------------ what a recorded output says

/// Counts a test runner printed. What it did not say stays out: `go test` without `-v` only has packages.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TestCounts {
    pub passed: u64,
    pub failed: u64,
    pub skipped: u64,
    pub packages: u64,
    pub seconds: Option<f64>,
}

static COUNTED: LazyLock<Regex> = LazyLock::new(|| pattern(r"(\d+) (passed|failed|skipped|ignored|deselected|todo|flaky|errors?)\b"));
static SUMMARY: LazyLock<Regex> = LazyLock::new(|| {
    // vitest, jest, cargo, pytest and playwright, in this order
    pattern(r"^\s*(?:Tests\s+.*\(\d+\)|Tests:\s+.*\d total|test result: .*|=*\s*(?:\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|warnings?|errors?|rerun)(?:, )?)+ in \d[\d.]*s.*|\d+ (?:passed|failed|flaky|skipped)(?: \([^)]*\))?)$")
});
static TIMED: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"^\s*(?:Duration\s+|Time:\s+|test result: .*finished in |=*\s*\d+ .* in |\d+ passed \(|Ran \d+ tests? in |(?:ℹ|#) duration_ms )(\d+(?:\.\d+)?)\s*(ms|s|m|min)?\b")
});
static GO_PACKAGE: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(ok|FAIL)\s+\S+\s+(?:(\d+(?:\.\d+)?)s|\(cached\)|\[)"));
static GO_TEST: LazyLock<Regex> = LazyLock::new(|| pattern(r"^--- (PASS|FAIL|SKIP): "));

/// The counts in `output`, or `None` when no known runner reported there.
pub fn test_counts(output: &str) -> Option<TestCounts> {
    let plain = ANSI.replace_all(output, "");
    let mut out = TestCounts::default();
    let mut found = false;
    let mut seconds: Option<f64> = None;
    let mut go = [0u64; 3];
    for line in plain.lines().map(str::trim_end) {
        if SUMMARY.is_match(line) {
            found = true;
            for counted in COUNTED.captures_iter(line) {
                let n = number(&counted[1]);
                match &counted[2] {
                    "passed" | "flaky" => out.passed += n,
                    "skipped" | "ignored" | "deselected" | "todo" => out.skipped += n,
                    _ => out.failed += n,
                }
            }
        }
        if let Some(counted) = NODE_COUNT.captures(line) {
            let n = number(&counted[2]);
            match &counted[1] {
                "pass" => (found, out.passed) = (true, out.passed + n),
                "fail" | "cancelled" => out.failed += n,
                "skipped" | "todo" => out.skipped += n,
                _ => {}
            }
        }
        if let Some(ran) = UNITTEST_RAN.captures(line) {
            (found, out.passed) = (true, out.passed + number(&ran[1]));
        }
        if let Some(status) = UNITTEST_STATUS.captures(line) {
            let skipped = UNITTEST_SKIPPED.captures(line).map_or(0, |c| number(&c[1]));
            let failed: u64 = UNITTEST_FAILED.captures_iter(&status[0]).map(|c| number(&c[1])).sum();
            out.skipped += skipped;
            out.failed += failed;
            out.passed = out.passed.saturating_sub(skipped + failed);
        }
        if let Some(package) = GO_PACKAGE.captures(line) {
            found = true;
            out.packages += 1;
            if let Some(time) = package.get(2) {
                *seconds.get_or_insert(0.0) += time.as_str().parse::<f64>().unwrap_or(0.0);
            }
        }
        if let Some(test) = GO_TEST.captures(line) {
            go[match &test[1] {
                "PASS" => 0,
                "FAIL" => 1,
                _ => 2,
            }] += 1;
        }
        if let Some(time) = TIMED.captures(line) {
            let value = time[1].parse::<f64>().unwrap_or(0.0);
            let unit = if line.contains("duration_ms") { "ms" } else { time.get(2).map_or("s", |u| u.as_str()) };
            *seconds.get_or_insert(0.0) += match unit {
                "ms" => value / 1000.0,
                "m" | "min" => value * 60.0,
                _ => value,
            };
        }
    }
    out.passed += go[0];
    out.failed += go[1];
    out.skipped += go[2];
    out.seconds = seconds;
    (found || go.iter().any(|n| *n > 0)).then_some(out)
}

// ------------------------------------------------------------------ did any test run?

/// Test runners whose report the baak reads; any other command is judged by its exit code alone.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Runner {
    Cargo,
    Pytest,
    Unittest,
    Go,
    Node,
    Vitest,
    Jest,
    Playwright,
}

/// Commands that run another one (scripts, shells, task runners): any runner's summary may show up.
const ANY_RUNNER: &[Runner] = &[
    Runner::Cargo,
    Runner::Pytest,
    Runner::Unittest,
    Runner::Go,
    Runner::Node,
    Runner::Vitest,
    Runner::Jest,
    Runner::Playwright,
];

/// What one runner's report in the output says.
#[derive(Default)]
struct Report {
    ran: bool,
    failed: bool,
    /// The report says nothing ran; these are the exit codes the runner ends with when that is all that happened.
    nothing: Option<&'static [i32]>,
}

/// True when a recognized test runner says in its output that no test ran. It needs both the command (what is being
/// run) and the runner's own summary (never a loose phrase), no runner showing a test that ran or failed, and, when
/// the exit code is known, one that the runner uses for this case: a real failure stays a failure.
pub fn no_test_ran(command: &[String], output: &str, exit_code: Option<i32>) -> bool {
    let runners = recognize(command);
    if runners.is_empty() {
        return false;
    }
    let plain = ANSI.replace_all(output, "");
    let lines: Vec<&str> = plain.lines().map(str::trim_end).collect();
    let reports: Vec<Report> = runners
        .iter()
        .map(|r| match r {
            Runner::Cargo => cargo_report(&lines),
            Runner::Pytest => pytest_report(&lines),
            Runner::Unittest => unittest_report(&lines),
            Runner::Go => go_report(&lines),
            Runner::Node => node_report(&lines, command),
            Runner::Vitest => vitest_report(&lines),
            Runner::Jest => jest_report(&lines),
            Runner::Playwright => playwright_report(&lines, command),
        })
        .collect();
    !reports.iter().any(|r| r.ran || r.failed)
        && reports.iter().any(|r| {
            r.nothing
                .is_some_and(|codes| exit_code.is_none_or(|c| codes.contains(&c)))
        })
}

/// The words of a declared command line (quotes honored, nothing expanded). A compound line is a shell's.
fn words(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut quote = None;
    let mut compound = false;
    for c in line.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => word.push(c),
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c.is_whitespace() || matches!(c, '&' | '|' | ';') => {
                compound |= matches!(c, '&' | '|' | ';' | '\n');
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
            }
            None => word.push(c),
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    if compound {
        out.insert(0, "sh".into());
    }
    out
}

fn program_name(word: &str) -> String {
    let name = word
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(word)
        .to_lowercase();
    [".exe", ".cmd", ".bat"]
        .iter()
        .find_map(|x| name.strip_suffix(x))
        .map(str::to_string)
        .unwrap_or(name)
}

/// The first argument that is not an option, skipping the value of the options in `valued`.
fn subcommand<'a>(args: &'a [String], valued: &[&str]) -> Option<&'a str> {
    let mut args = args.iter();
    while let Some(a) = args.next() {
        if valued.contains(&a.as_str()) {
            args.next();
        } else if !a.starts_with(['-', '+']) {
            return Some(a);
        }
    }
    None
}

fn recognize(command: &[String]) -> &'static [Runner] {
    let mut args = command;
    let mut launcher_options = false;
    // what only launches another program
    while let Some(first) = args.first() {
        let next = args.get(1).map(String::as_str).unwrap_or("");
        let skip = match program_name(first).as_str() {
            _ if first.contains('=') && !first.starts_with('-') => 1,
            "env" | "npx" | "bunx" => 1,
            "uv" | "poetry" | "pipenv" | "pdm" | "hatch" if next == "run" => 2,
            "npm" | "pnpm" | "yarn" if matches!(next, "exec" | "dlx") => 2,
            _ => break,
        };
        args = &args[skip..];
        while args.first().is_some_and(|a| a.starts_with('-')) {
            launcher_options = true;
            args = &args[1..];
        }
    }
    let Some((first, rest)) = args.split_first() else {
        return &[];
    };
    match program_name(first).as_str() {
        "cargo" => match subcommand(
            rest,
            &["--config", "--color", "--manifest-path", "-C", "-Z"],
        ) {
            Some("test" | "t") => &[Runner::Cargo],
            Some("make" | "xtask") => ANY_RUNNER,
            _ => &[],
        },
        "pytest" | "py.test" => &[Runner::Pytest],
        p if p.starts_with("python") || p.starts_with("pypy") || p == "py" => python_runners(rest),
        "go" if subcommand(rest, &["-C"]) == Some("test") => &[Runner::Go],
        "node" | "nodejs" => node_runners(rest),
        "vitest" | "vitest.mjs" => &[Runner::Vitest],
        "jest" | "jest.js" => &[Runner::Jest],
        "playwright" if subcommand(rest, &["-c", "--config"]) == Some("test") => {
            &[Runner::Playwright]
        }
        // bun's own runner is not one of the recognized ones
        "bun" if subcommand(rest, &[]) == Some("test") => &[],
        "npm" | "pnpm" | "yarn" | "bun" | "make" | "gmake" | "just" | "task" | "tox" | "nox"
        | "turbo" | "nx" | "coverage" | "sh" | "bash" | "zsh" | "dash" | "fish" | "cmd"
        | "powershell" | "pwsh" | "timeout" | "nice" | "cd" => ANY_RUNNER,
        p if p.ends_with(".sh") || p.ends_with(".ps1") => ANY_RUNNER,
        _ if launcher_options => ANY_RUNNER,
        _ => &[],
    }
}

fn python_runners(args: &[String]) -> &'static [Runner] {
    let mut args = args.iter();
    while let Some(a) = args.next() {
        if let Some(module) = a.strip_prefix("-m") {
            let module = if module.is_empty() {
                args.next().map(String::as_str).unwrap_or("")
            } else {
                module
            };
            return match module {
                "pytest" => &[Runner::Pytest],
                "unittest" => &[Runner::Unittest],
                "coverage" => ANY_RUNNER,
                _ => &[],
            };
        }
        if a == "-c" {
            break;
        }
        if a == "-W" || a == "-X" {
            args.next();
        } else if !a.starts_with('-') {
            // a script, such as one that calls unittest.main()
            return if a.ends_with(".py") { ANY_RUNNER } else { &[] };
        }
    }
    &[]
}

fn node_runners(args: &[String]) -> &'static [Runner] {
    if args.iter().any(|a| a == "--test") {
        return &[Runner::Node];
    }
    let Some(script) = subcommand(args, &["-r", "--require", "--import", "--loader"]) else {
        return &[];
    };
    match program_name(script).as_str() {
        "vitest" | "vitest.mjs" => &[Runner::Vitest],
        "jest" | "jest.js" => &[Runner::Jest],
        "cli.js" if script.contains("playwright") && args.iter().any(|a| a == "test") => {
            &[Runner::Playwright]
        }
        p if p.ends_with("js") || p.ends_with("ts") => ANY_RUNNER,
        _ => &[],
    }
}

fn pattern(text: &str) -> Regex {
    Regex::new(text).expect("valid pattern")
}

static ANSI: LazyLock<Regex> = LazyLock::new(|| pattern(r"\x1b\[[0-9;?]*[A-Za-z]"));
static CARGO_RESULT: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; \d+ ignored; (\d+) measured;")
});
static UNITTEST_RAN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^Ran (\d+) tests? in \d+\.\d+s$"));
static UNITTEST_STATUS: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(?:OK|FAILED) \(.*\)$"));
static UNITTEST_FAILED: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(?:failures|errors)=(\d+)"));
static UNITTEST_SKIPPED: LazyLock<Regex> = LazyLock::new(|| pattern(r"\bskipped=(\d+)"));
static NODE_COUNT: LazyLock<Regex> = LazyLock::new(|| {
    pattern(
        r"^(?:ℹ|#) (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+)(?:\.\d+)?$",
    )
});
static NODE_FILE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^(?:✔|ok \d+ -) .+\.[cm]?[jt]sx?(?: \(\d+(?:\.\d+)?ms\))?$"));
static VITEST_TESTS: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^\s*Tests\s+(?:no tests|(\d.*) \(\d+\))$"));
static VITEST_FILES: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^\s*Test Files\s+(\d.*) \(\d+\)$"));
static VITEST_ERRORS: LazyLock<Regex> = LazyLock::new(|| pattern(r"^\s*Errors\s+\d+ errors?$"));
static VITEST_NO_FILES: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^No test files found, exiting with code (\d)"));
static JEST_TESTS: LazyLock<Regex> = LazyLock::new(|| pattern(r"^Tests:\s+(.*\d) total$"));
static JEST_SUITES: LazyLock<Regex> = LazyLock::new(|| pattern(r"^Test Suites:\s+(.*\d) total$"));
static JEST_NO_FILES: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^No tests found, exiting with code (\d)"));
static PLAYWRIGHT_HEADER: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^Running \d+ tests? using \d+ workers?"));
static PLAYWRIGHT_COUNT: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"^  (\d+) (passed|failed|flaky|skipped|did not run|interrupted)(?: \([^)]*\))?$")
});
static PLAYWRIGHT_ERROR: LazyLock<Regex> = LazyLock::new(|| pattern(r"^[A-Za-z]*Error: "));

fn number(text: &str) -> u64 {
    text.parse().unwrap_or(0)
}

/// Sum of the `N <word>` terms of a summary whose word is one of `words`.
fn terms(summary: &str, separator: &str, words: &[&str]) -> u64 {
    summary
        .split(separator)
        .filter_map(|t| t.trim().split_once(' '))
        .filter(|(_, word)| words.contains(word))
        .map(|(n, _)| number(n))
        .sum()
}

/// The exit code a "exiting with code N" message announces.
fn announced(code: &str) -> &'static [i32] {
    if code == "0" { &[0] } else { &[1] }
}

/// One summary per test binary; nothing ran only when none of them ran a test.
fn cargo_report(lines: &[&str]) -> Report {
    let (mut summaries, mut binaries, mut ran, mut failed) = (0, 0, 0, false);
    for line in lines {
        let started = line.trim_start();
        if started.starts_with("Doc-tests ")
            || started.starts_with("Running ")
                && (started.contains("/deps/") || started.contains("\\deps\\"))
        {
            binaries += 1;
        }
        if let Some(c) = CARGO_RESULT.captures(line) {
            summaries += 1;
            ran += number(&c[2]) + number(&c[3]) + number(&c[4]);
            failed |= &c[1] == "FAILED";
        }
    }
    Report {
        // a binary without a summary (own harness) may have run something the baak cannot read
        ran: ran > 0 || binaries > summaries,
        failed,
        nothing: (summaries > 0).then_some(&[0]),
    }
}

/// The last line of a pytest session: `== 1 passed, 2 deselected in 0.01s ==` (no borders with `-q`).
fn pytest_report(lines: &[&str]) -> Report {
    const WORDS: &[&str] = &[
        "passed",
        "failed",
        "skipped",
        "deselected",
        "xfailed",
        "xpassed",
        "error",
        "errors",
        "warning",
        "warnings",
        "rerun",
    ];
    let mut report = Report::default();
    for line in lines {
        let bare = line.trim_matches(['=', ' ']);
        let Some((head, time)) = bare.rsplit_once(" in ") else {
            continue;
        };
        let seconds = time.split_once(' ').map_or(time, |(t, _)| t);
        if !seconds
            .strip_suffix('s')
            .is_some_and(|t| t.parse::<f64>().is_ok())
        {
            continue;
        }
        let parts: Vec<&str> = head.split(", ").collect();
        let is_summary = parts.iter().all(|p| {
            matches!(*p, "no tests ran" | "no tests collected")
                || p.split_once(' ').is_some_and(|(n, word)| {
                    n.parse::<u64>().is_ok()
                        && (WORDS.contains(&word) || word.starts_with("subtests "))
                })
        });
        if !is_summary {
            continue;
        }
        let failed = terms(head, ", ", &["failed", "error", "errors"]) > 0;
        let ran = terms(
            head,
            ", ",
            &["passed", "xfailed", "xpassed", "rerun", "subtests passed"],
        ) > 0;
        report.failed |= failed;
        report.ran |= ran;
        if !ran && !failed {
            report.nothing = Some(&[0, 5]);
        }
    }
    report
}

/// `Ran N tests in Xs` followed by `OK`, `OK (skipped=K)`, `NO TESTS RAN` or `FAILED (...)`.
fn unittest_report(lines: &[&str]) -> Report {
    let mut report = Report::default();
    for (i, line) in lines.iter().enumerate() {
        let Some(c) = UNITTEST_RAN.captures(line) else {
            continue;
        };
        let status = lines[i + 1..]
            .iter()
            .find(|l| !l.is_empty())
            .copied()
            .unwrap_or("");
        if status.starts_with("FAILED") {
            report.failed = true;
        } else if status == "NO TESTS RAN" || status == "OK" || status.starts_with("OK (") {
            let skipped = UNITTEST_SKIPPED
                .captures(status)
                .map_or(0, |s| number(&s[1]));
            if number(&c[1]) > skipped {
                report.ran = true;
            } else {
                report.nothing = Some(&[0, 5]);
            }
        }
    }
    report
}

/// One line per package (`ok`, `?`, `FAIL`) and, with `-v`, one per test; `-json` carries the same text.
fn go_report(lines: &[&str]) -> Report {
    let text: String = lines
        .iter()
        .map(|line| {
            let event = line
                .starts_with("{\"")
                .then(|| serde_json::from_str::<Value>(line).ok())
                .flatten()
                .filter(|e| e.get("Action").is_some());
            match event {
                Some(e) => s(&e, "Output").to_string(),
                None => format!("{line}\n"),
            }
        })
        .collect();
    let mut report = Report::default();
    let mut nothing = false;
    // tests of the package whose result line comes next (only `-v` lists them)
    let (mut passed, mut skipped) = (false, false);
    for line in text.lines() {
        let test = line.trim_start();
        if test.starts_with("--- PASS:") {
            passed = true;
            report.ran = true;
        } else if test.starts_with("--- SKIP:") {
            skipped = true;
        } else if test.starts_with("--- FAIL") || line == "FAIL" || line.starts_with("FAIL\t") {
            report.failed = true;
        } else if line.starts_with("Benchmark") && line.contains("ns/op") {
            report.ran = true;
        } else if line.starts_with("ok ") && line.contains('\t') {
            if line.contains("[no tests to run]") || skipped && !passed {
                nothing = true;
            } else {
                report.ran = true;
            }
            (passed, skipped) = (false, false);
        } else if line.starts_with("?  ") && line.contains("[no test files]")
            || line.starts_with('\t') && line.ends_with("coverage: 0.0% of statements")
        {
            nothing = true;
        }
    }
    report.nothing = nothing.then_some(&[0]);
    report
}

/// The command line a script runner printed before running it: npm writes `> cmd`, pnpm and yarn `$ cmd`, `sh -x`
/// `+ cmd` and make only `cmd`. `program` is the one looked for; a bare line has to start with it.
fn printed_command(line: &str, program: &[&str]) -> Option<Vec<String>> {
    let shown = ["> ", "$ ", "+ "].iter().find_map(|p| line.strip_prefix(p));
    let all = words(shown.unwrap_or(line));
    let is_program = |w: &String| program.contains(&program_name(w).as_str());
    let found = if shown.is_some() {
        all.iter().any(is_program)
    } else {
        all.first().is_some_and(is_program)
    };
    found.then_some(all)
}

/// The count block of `node --test` (spec and TAP reporters). With a name filter, a file where nothing matched is
/// still listed, and counted, as one passed "test" named after the file. The filter may be in the script that the
/// command runs: then every `node --test` the script runner printed needs one.
fn node_report(lines: &[&str], command: &[String]) -> Report {
    let has_filter = |args: &[String]| {
        args.iter().flat_map(|a| a.split_whitespace()).any(|a| {
            a.starts_with("--test-name-pattern")
                || a.starts_with("--test-skip-pattern")
                || a == "--test-only"
        })
    };
    let mut printed = lines
        .iter()
        .filter_map(|l| printed_command(l, &["node", "nodejs"]))
        .filter(|args| args.iter().any(|a| a == "--test"))
        .peekable();
    let filtered =
        has_filter(command) || (printed.peek().is_some() && printed.all(|args| has_filter(&args)));
    let mut counts = std::collections::HashMap::new();
    for line in lines {
        if let Some(c) = NODE_COUNT.captures(line) {
            *counts
                .entry(c.get(1).map_or("", |m| m.as_str()))
                .or_insert(0) += number(&c[2]);
        }
    }
    let complete = [
        "tests",
        "suites",
        "pass",
        "fail",
        "cancelled",
        "skipped",
        "todo",
        "duration_ms",
    ]
    .iter()
    .all(|k| counts.contains_key(k));
    if !complete {
        return Report::default();
    }
    let passed = counts["pass"];
    let files = lines.iter().filter(|l| NODE_FILE.is_match(l)).count() as u64;
    let only_files = filtered && counts["suites"] == 0 && passed == files;
    let ran = passed > 0 && !only_files;
    let failed = counts["fail"] + counts["cancelled"] > 0;
    Report {
        ran,
        failed,
        nothing: (!ran && !failed).then_some(&[0]),
    }
}

fn vitest_report(lines: &[&str]) -> Report {
    let mut report = Report::default();
    let (mut files, mut tests) = (false, false);
    for line in lines {
        if let Some(c) = VITEST_TESTS.captures(line) {
            tests = true;
            let summary = c.get(1).map_or("", |m| m.as_str());
            report.ran |= terms(summary, " | ", &["passed", "failed", "expected fail"]) > 0;
            report.failed |= terms(summary, " | ", &["failed"]) > 0;
        } else if let Some(c) = VITEST_FILES.captures(line) {
            files = true;
            report.failed |= terms(&c[1], " | ", &["failed"]) > 0;
        } else if VITEST_ERRORS.is_match(line) {
            report.failed = true;
        } else if let Some(c) = VITEST_NO_FILES.captures(line) {
            report.nothing = Some(announced(&c[1]));
        }
    }
    if files && tests && !report.ran {
        report.nothing = Some(&[0]);
    }
    report
}

fn jest_report(lines: &[&str]) -> Report {
    let mut report = Report::default();
    let (mut suites, mut tests) = (false, false);
    for line in lines {
        if let Some(c) = JEST_TESTS.captures(line) {
            tests = true;
            report.ran |= terms(&c[1], ", ", &["passed", "failed"]) > 0;
            report.failed |= terms(&c[1], ", ", &["failed"]) > 0;
        } else if let Some(c) = JEST_SUITES.captures(line) {
            suites = true;
            report.failed |= terms(&c[1], ", ", &["failed"]) > 0;
        } else if let Some(c) = JEST_NO_FILES.captures(line) {
            report.nothing = Some(announced(&c[1]));
        } else if line.starts_with("No tests found related to files changed") {
            report.nothing = Some(&[0]);
        }
    }
    if suites && tests && !report.ran {
        report.nothing = Some(&[0]);
    }
    report
}

/// With `--pass-with-no-tests` and nothing to run, playwright ends with 0 and prints nothing, while a run always
/// opens with a header. The silence counts only right after the command that has the option.
fn playwright_silent(lines: &[&str], command: &[String]) -> bool {
    let allows_none = |args: &[String]| {
        args.iter()
            .flat_map(|a| a.split_whitespace())
            .any(|a| a == "--pass-with-no-tests")
    };
    let printed = lines.iter().rposition(|l| {
        printed_command(l, &["playwright"]).is_some_and(|args| args.iter().any(|a| a == "test"))
    });
    let (allowed, rest) = match printed {
        Some(at) => (
            allows_none(command) || allows_none(&words(lines[at])),
            &lines[at + 1..],
        ),
        None => (
            allows_none(command) && recognize(command) == [Runner::Playwright],
            lines,
        ),
    };
    allowed && rest.iter().all(|l| l.trim().is_empty())
}

fn playwright_report(lines: &[&str], command: &[String]) -> Report {
    let mut report = Report::default();
    let (mut header, mut none_found, mut skipped, mut other_error) = (false, false, false, false);
    for line in lines {
        if let Some(c) = PLAYWRIGHT_COUNT.captures(line) {
            let some = number(&c[1]) > 0;
            match &c[2] {
                "passed" | "flaky" => report.ran |= some,
                "failed" | "interrupted" => report.failed |= some,
                _ => skipped |= some,
            }
        } else if PLAYWRIGHT_HEADER.is_match(line) {
            header = true;
        } else if line.starts_with("Error: No tests found") {
            none_found = true;
        } else if PLAYWRIGHT_ERROR.is_match(line) || line.contains("not a part of any test") {
            other_error = true;
        }
    }
    // a file that does not load also ends in "No tests found": the other error makes it a failure
    report.failed |= (header || none_found) && other_error;
    if none_found {
        report.nothing = Some(&[0, 1]);
    } else if (header && skipped && !report.ran) || (!header && playwright_silent(lines, command)) {
        report.nothing = Some(&[0]);
    }
    report
}

/// Output of a test command run by the CLI (`baak change evidence -- <cmd>`).
pub struct Executed {
    pub exit_code: i32,
}

/// A validated evidence stamped with the evaluated revision.
#[allow(clippy::too_many_arguments)]
pub fn build_evidence(
    root: &Path,
    contract: &Value,
    state: &Value,
    data: &Value,
    by: &str,
    session: &str,
    now: Timestamp,
    executed: Option<&Executed>,
) -> Result<Value> {
    let applicable: Vec<String> = applicable_scenarios(contract)
        .iter()
        .map(|c| s(c, "ref").to_string())
        .collect();
    let r = data.get("cenario").and_then(Value::as_str).unwrap_or("");
    if !applicable.iter().any(|a| a == r) {
        let mut sorted = applicable.clone();
        sorted.sort();
        return Err(err(
            "CENARIO_NAO_APLICAVEL",
            format!(
                "scenario outside this revision: {:?}",
                data.get("cenario").cloned().unwrap_or(Value::Null)
            ),
            "cenario",
            &format!(
                "Use one of: {}",
                sorted
                    .iter()
                    .take(10)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    let kind = data
        .get("tipo")
        .and_then(Value::as_str)
        .filter(|k| KINDS.contains(k));
    let Some(kind) = kind else {
        return Err(err(
            "EVIDENCIA_INVALIDA",
            format!(
                "invalid kind: {:?}",
                data.get("tipo").cloned().unwrap_or(Value::Null)
            ),
            "tipo",
            &format!("Use: {}", KINDS.join(", ")),
        ));
    };
    let task = data
        .get("tarefa")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty());
    if let Some(t) = task
        && !arr(contract, "tarefas").iter().any(|x| s(x, "id") == t)
    {
        return Err(err(
            "EVIDENCIA_INVALIDA",
            format!("unknown task: {t}"),
            "tarefa",
            "",
        ));
    }
    let mut ev = Map::new();
    ev.insert("id".into(), format!("ev-{}", random_hex()).into());
    ev.insert("cenario".into(), r.into());
    ev.insert("tipo".into(), kind.into());
    ev.insert("revisao".into(), state["revisao"].clone());
    ev.insert("hash".into(), state["hash"].clone());
    ev.insert("por".into(), by.into());
    ev.insert("sessao".into(), session.into());
    ev.insert("em".into(), crate::time::format(now).into());
    ev.insert(
        "origem".into(),
        if executed.is_some() {
            "executado"
        } else {
            "declarado"
        }
        .into(),
    );
    if let Some(t) = task {
        ev.insert("tarefa".into(), t.into());
    }
    let mut texts = Map::new();
    for k in ["ambiente", "comando", "saida", "justificativa", "commit"] {
        match data.get(k) {
            None | Some(Value::Null) => {}
            Some(Value::String(v)) if v.is_empty() => {}
            Some(Value::String(v)) => {
                texts.insert(k.into(), v.clone().into());
            }
            Some(v) if super::model::truthy(Some(v)) => {
                return Err(err(
                    "EVIDENCIA_INVALIDA",
                    format!("'{k}' must be text"),
                    k,
                    "",
                ));
            }
            _ => {}
        }
    }
    // read before the cut: the runner's summary may be far from the end
    let shows_no_test = executed.is_none()
        && kind == "teste"
        && match (texts.get("comando"), texts.get("saida")) {
            (Some(Value::String(command)), Some(Value::String(out))) => {
                no_test_ran(&words(command), out, None)
            }
            _ => false,
        };
    if let Some(Value::String(out)) = texts.get("saida") {
        let n = out.chars().count();
        let tail: String = out.chars().skip(n.saturating_sub(OUTPUT_MAX)).collect();
        texts.insert("saida".into(), tail.into());
    }
    require_no_secret(&Value::Object(texts.clone()), "evidence")?;
    for (k, v) in &texts {
        ev.insert(k.clone(), v.clone());
    }
    let has = |k: &str| texts.get(k).is_some();
    if kind == "excecao" {
        if !has("justificativa") {
            return Err(err(
                "EVIDENCIA_INCOMPLETA",
                "an exception needs a justification",
                "justificativa",
                "",
            ));
        }
        let (name, phrase) = human_approval(
            data.get("aprovadoPor").and_then(Value::as_str),
            data.get("confirmacao").and_then(Value::as_str),
            by,
            "aprovadoPor",
        )?;
        ev.insert("aprovadoPor".into(), name.into());
        ev.insert("confirmacao".into(), phrase.into());
        ev.insert("resultado".into(), "excecao".into());
        return Ok(Value::Object(ev));
    }
    let result = data
        .get("resultado")
        .and_then(Value::as_str)
        .filter(|r| RESULTS.contains(r));
    let Some(result) = result else {
        return Err(err(
            "EVIDENCIA_INVALIDA",
            format!(
                "invalid result: {:?}",
                data.get("resultado").cloned().unwrap_or(Value::Null)
            ),
            "resultado",
            &format!("Use: {}", RESULTS.join(", ")),
        ));
    };
    if result == "aprovado" && shows_no_test {
        return Err(err(
            "EVIDENCIA_SEM_TESTE",
            "the output shows that no test ran: it does not prove the scenario",
            "saida",
            "Fix the filter or path so that a test runs and send the whole output, or record the result as nao-executado",
        ));
    }
    ev.insert("resultado".into(), result.into());
    if !has("ambiente") {
        return Err(err(
            "EVIDENCIA_INCOMPLETA",
            "say which environment was evaluated",
            "ambiente",
            "E.g. local, ci",
        ));
    }
    let srcs = normalize_sources(root, arr(data, "fontes"), now)?;
    ev.insert("fontes".into(), srcs.clone().into());
    if kind == "teste" {
        if !has("comando") {
            return Err(err(
                "EVIDENCIA_INCOMPLETA",
                "a test evidence needs the command that ran",
                "comando",
                "",
            ));
        }
        if srcs.is_empty() && !has("commit") {
            return Err(err(
                "EVIDENCIA_INCOMPLETA",
                "cite the tested source (file/lines) or the commit",
                "fontes",
                "",
            ));
        }
    } else if !has("justificativa") || srcs.is_empty() {
        return Err(err(
            "EVIDENCIA_INCOMPLETA",
            "an inspection needs a justification and at least one source",
            if !has("justificativa") {
                "justificativa"
            } else {
                "fontes"
            },
            "",
        ));
    }
    if let Some(x) = executed {
        ev.insert("codigoSaida".into(), x.exit_code.into());
    }
    Ok(Value::Object(ev))
}

/// The evidences of a task; instead of stopping at the first error, returns all of them at once with the index.
#[allow(clippy::too_many_arguments)]
pub fn build_evidences(
    root: &Path,
    contract: &Value,
    state: &Value,
    list: &Value,
    task: &str,
    by: &str,
    session: &str,
    now: Timestamp,
) -> Result<Vec<Value>> {
    if !list.is_null() && !list.is_array() {
        return Err(err(
            "EVIDENCIA_INVALIDA",
            "evidencias must be a list",
            "evidencias",
            "",
        ));
    }
    let mut new = Vec::new();
    let mut errors = Vec::new();
    for (i, data) in list
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .enumerate()
    {
        let r = match data.as_object() {
            None => Err(err(
                "EVIDENCIA_INVALIDA",
                "each evidence is an object",
                "",
                "",
            )),
            Some(o) => {
                let mut o = o.clone();
                o.insert("tarefa".into(), task.into());
                build_evidence(
                    root,
                    contract,
                    state,
                    &Value::Object(o),
                    by,
                    session,
                    now,
                    None,
                )
            }
        };
        match r {
            Ok(ev) => new.push(ev),
            Err(e) => {
                let path = format!("evidencias[{i}]")
                    + &e.path
                        .as_deref()
                        .filter(|p| !p.is_empty())
                        .map(|p| format!(".{p}"))
                        .unwrap_or_default();
                errors.push(json!({"code": e.code, "message": e.message, "hint": e.hint.unwrap_or_default(), "path": path}));
            }
        }
    }
    super::model::refuse(&errors)?;
    Ok(new)
}

/// Why a source of the evidence no longer matches the disk, if it does not.
pub fn sources_changed(root: &Path, ev: &Value) -> Option<String> {
    for f in arr(ev, "fontes") {
        let Ok(src) = sources::from_legacy(f) else {
            continue;
        };
        if !src.is_local() {
            continue;
        }
        let state = match sources::verify(root, &src) {
            sources::SourceState::Changed => "alterada",
            sources::SourceState::Removed => "removida",
            sources::SourceState::Unavailable => "indisponivel",
            _ => continue,
        };
        let place = format!(
            "{}:{}",
            src.repo.as_deref().unwrap_or("workspace"),
            src.path.as_deref().unwrap_or("")
        );
        return Some(if crate::locale::english() {
            let state = match state {
                "alterada" => "changed",
                "removida" => "removed",
                _ => "unavailable",
            };
            format!("source {state}: {place}")
        } else {
            format!("fonte {state}: {place}")
        });
    }
    None
}

/// Traceability and conformance matrix of the current revision.
pub fn matrix(root: &Path, contract: &Value, state: &Value) -> Value {
    let mut rows = Vec::new();
    let evidences = arr(state, "evidencias");
    // approved scenarios, by where the proof comes from
    let (mut by_run, mut by_declaration) = (0, 0);
    for item in applicable_scenarios(contract) {
        let r = s(&item, "ref");
        let all: Vec<&Value> = evidences.iter().filter(|e| s(e, "cenario") == r).collect();
        let current: Vec<&Value> = all
            .iter()
            .copied()
            .filter(|e| e["revisao"] == state["revisao"] && e["hash"] == state["hash"])
            .collect();
        let mut latest: Vec<((String, Value, Value), &Value)> = Vec::new();
        for e in &current {
            if s(e, "tipo") != "excecao" {
                let k = (
                    s(e, "tipo").to_string(),
                    e.get("ambiente").cloned().unwrap_or(Value::Null),
                    e.get("comando").cloned().unwrap_or(Value::Null),
                );
                match latest.iter_mut().find(|(x, _)| *x == k) {
                    Some(slot) => slot.1 = e,
                    None => latest.push((k, e)),
                }
            }
        }
        // The latest run of a command may have run no test: it takes the place of the earlier one and proves nothing.
        let found = latest.len();
        latest.retain(|(_, e)| s(e, "resultado") != NOT_RUN);
        let not_run = latest.len() < found;
        let mut valid: Vec<&Value> = Vec::new();
        let mut stale: Vec<(&Value, String)> = Vec::new();
        for (_, e) in &latest {
            match sources_changed(root, e) {
                Some(why) => stale.push((e, why)),
                None => valid.push(e),
            }
        }
        // A proof whose source changed must be redone unless a valid proof of this revision was recorded after it.
        let superseded: Vec<String> = stale
            .iter()
            .filter(|(e, _)| valid.iter().any(|v| s(v, "em") > s(e, "em")))
            .map(|(e, _)| s(e, "id").to_string())
            .collect();
        stale.retain(|(e, _)| !superseded.iter().any(|x| x == s(e, "id")));
        let (status, reason): (&str, Option<String>) =
            if valid.iter().any(|e| s(e, "resultado") == "falhou") {
                (
                    "falhou",
                    Some(
                        crate::locale::l(
                            "há resultado de verificação com falha",
                            "a verification result failed",
                        )
                        .into(),
                    ),
                )
            } else if let Some((_, why)) = stale.first() {
                ("desatualizado", Some(why.clone()))
            } else if !valid.is_empty() {
                ("aprovado", None)
            } else if not_run {
                (
                    "nao-verificado",
                    Some(
                        crate::locale::l(
                            "o executor não rodou nenhum teste",
                            "the runner ran no test",
                        )
                        .into(),
                    ),
                )
            } else if all.iter().any(|e| s(e, "tipo") != "excecao") {
                (
                    "desatualizado",
                    Some(
                        crate::locale::l(
                            "as evidências são de outra revisão",
                            "the evidence is from another revision",
                        )
                        .into(),
                    ),
                )
            } else {
                (
                    "nao-verificado",
                    Some(crate::locale::l("sem evidência", "no evidence").into()),
                )
            };
        if status == "aprovado" {
            if valid.iter().any(|e| s(e, "origem") == "executado") {
                by_run += 1;
            } else {
                by_declaration += 1;
            }
        }
        let exception = current.iter().rev().find(|e| s(e, "tipo") == "excecao");
        let mut row = Map::new();
        row.insert("ref".into(), r.into());
        row.insert("requisito".into(), item["requisito"].clone());
        row.insert("delta".into(), item["delta"].clone());
        row.insert(
            "obrigatorio".into(),
            item["cenario"]
                .get("obrigatorio")
                .and_then(Value::as_bool)
                .unwrap_or(true)
                .into(),
        );
        row.insert("estado".into(), status.into());
        row.insert(
            "tarefas".into(),
            json!(
                arr(contract, "tarefas")
                    .iter()
                    .filter(|t| strs(t, "cenarios").iter().any(|c| c == r))
                    .map(|t| s(t, "id"))
                    .collect::<Vec<_>>()
            ),
        );
        let evs: Vec<Value> = all
            .iter()
            .map(|e| {
                let mut m = Map::new();
                for k in [
                    "id",
                    "tipo",
                    "resultado",
                    "por",
                    "em",
                    "revisao",
                    "origem",
                    "ambiente",
                    "comando",
                    "fontes",
                ] {
                    if let Some(v) = e.get(k) {
                        m.insert(k.into(), v.clone());
                    }
                }
                if superseded.iter().any(|x| x == s(e, "id")) {
                    m.insert("superada".into(), true.into());
                }
                if s(e, "tipo") == "teste"
                    && s(e, "origem") == "declarado"
                    && e.get("saida").is_none()
                {
                    m.insert("semSaida".into(), true.into());
                }
                Value::Object(m)
            })
            .collect();
        row.insert("evidencias".into(), evs.into());
        if let Some(why) = reason {
            row.insert("motivo".into(), why.into());
        }
        if let Some(x) = exception
            && matches!(status, "nao-verificado" | "desatualizado")
        {
            let mut m = Map::new();
            for k in ["id", "justificativa", "aprovadoPor", "confirmacao", "em"] {
                m.insert(k.into(), x.get(k).cloned().unwrap_or(Value::Null));
            }
            row.insert("excecao".into(), Value::Object(m));
        }
        rows.push(Value::Object(row));
    }
    let pending: Vec<&str> = arr(contract, "tarefas")
        .iter()
        .filter(|t| {
            t.get("obrigatoria")
                .and_then(Value::as_bool)
                .unwrap_or(true)
                && state["tarefas"].get(s(t, "id")).map(|x| s(x, "status")) != Some("concluida")
        })
        .map(|t| s(t, "id"))
        .collect();
    let no_proof: Vec<&str> = rows
        .iter()
        .filter(|x| {
            x["obrigatorio"] == true && s(x, "estado") != "aprovado" && x.get("excecao").is_none()
        })
        .map(|x| s(x, "ref"))
        .collect();
    let mut summary = Map::new();
    for st in STATES {
        summary.insert(
            (*st).into(),
            rows.iter().filter(|x| s(x, "estado") == *st).count().into(),
        );
    }
    summary.insert(
        "excecoes".into(),
        rows.iter()
            .filter(|x| x.get("excecao").is_some())
            .count()
            .into(),
    );
    summary.insert("comprovadosPorExecucao".into(), by_run.into());
    summary.insert("comprovadosSoPorDeclaracao".into(), by_declaration.into());
    let verifiable = pending.is_empty() && no_proof.is_empty();
    json!({
        "change": s(contract, "id"), "revisao": state["revisao"], "hash": state["hash"], "cenarios": rows, "resumo": summary,
        "tarefasPendentes": pending, "semProva": no_proof, "verificavel": verifiable,
    })
}

// ------------------------------------------------------------------ traceability and drift

/// `{requirement: {change, em, nos, fontes}}` recorded when archiving: what proved and implements each requirement.
pub fn consolidated_trace(
    root: &Path,
    contract: &Value,
    state: &Value,
    graph: &Graph,
    now: &str,
) -> Vec<(String, Value)> {
    let mut out = Vec::new();
    for d in arr(contract, "deltas") {
        if s(d, "operacao") == "remover" {
            continue;
        }
        let r = requirement_ref(s(d, "capacidade"), s(d, "requisito"));
        let content = d.get("conteudo").cloned().unwrap_or(json!({}));
        let mut all: Vec<Source> = Vec::new();
        for t in strs(&content, "fontes") {
            if let Ok(parsed) = sources::parse_short(&t) {
                // a future or missing source is recorded without a hash
                all.push(sources::normalize(root, &parsed, crate::time::now()).unwrap_or(parsed));
            }
        }
        for e in arr(state, "evidencias") {
            if s(e, "cenario").starts_with(&format!("{r}#"))
                && e["revisao"] == state["revisao"]
                && s(e, "tipo") != "excecao"
                && s(e, "resultado") != NOT_RUN
            {
                all.extend(
                    arr(e, "fontes")
                        .iter()
                        .filter_map(|f| sources::from_legacy(f).ok()),
                );
            }
        }
        for n in strs(&content, "nos") {
            if let Some(node) = graph.nodes.iter().find(|x| x.id == n) {
                all.extend(node.sources.iter().filter(|f| f.is_local()).cloned());
            }
        }
        let merged: Vec<Value> = sources::merge(&[], &all)
            .iter()
            .map(sources::to_legacy)
            .collect();
        out.push((r, json!({"change": s(contract, "id"), "em": now, "nos": strs(&content, "nos"), "fontes": merged})));
    }
    out
}

/// Divergences between the current specs and the sources linked to them. Reports only; never edits a requirement.
pub fn drift(
    root: &Path,
    specs: &super::model::Specs,
    trace: &Value,
    graph: &Graph,
    now: Timestamp,
) -> Value {
    let mut found = Vec::new();
    let mut caps: Vec<&String> = specs.keys().collect();
    caps.sort();
    for cap in caps {
        let spec = &specs[cap.as_str()];
        for r in arr(spec, "requisitos") {
            let rr = requirement_ref(cap, s(r, "id"));
            let trail = trace.get(&rr).cloned().unwrap_or(json!({}));
            let mut srcs: Vec<Source> = arr(&trail, "fontes")
                .iter()
                .filter_map(|f| sources::from_legacy(f).ok())
                .collect();
            let mut ids = strs(r, "nos");
            ids.extend(strs(&trail, "nos"));
            let mut seen_ids = std::collections::HashSet::new();
            ids.retain(|x| seen_ids.insert(x.clone()));
            for nid in ids {
                let Some(node) = graph.nodes.iter().find(|n| n.id == nid) else {
                    found.push(json!({"requisito": rr, "tipo": "divergencia", "contexto": crate::lf!("nó ligado removido: {nid}", "linked node removed: {nid}"), "acao": crate::locale::l("Religue o requisito por uma Change ou restaure o nó", "Relink the requirement through a Change or restore the node")}));
                    continue;
                };
                let st = lifecycle::effective_status(&node.cycle, now);
                if matches!(st, Status::Suspect | Status::Obsolete) {
                    found.push(json!({"requisito": rr, "tipo": "suspeita", "contexto": crate::lf!("nó ligado {nid} está {}", "linked node {nid} is {}", node.cycle.status.as_str()),
                        "acao": crate::locale::l("Confira a fonte do nó e revalide-o antes de confiar no requisito", "Check the node's source and revalidate it before relying on the requirement")}));
                }
                srcs.extend(node.sources.iter().cloned());
            }
            let mut seen = std::collections::HashSet::new();
            for f in srcs {
                if !f.is_local() || f.hash.is_none() {
                    continue;
                }
                let key = (
                    f.repo.clone(),
                    f.path.clone(),
                    format!("{:?}", f.lines),
                    f.hash.clone(),
                );
                if !seen.insert(key) {
                    continue;
                }
                let state = match sources::verify(root, &f) {
                    sources::SourceState::Changed => "alterada",
                    sources::SourceState::Removed => "removida",
                    sources::SourceState::Unavailable => "indisponivel",
                    _ => continue,
                };
                let by = trail
                    .get("change")
                    .and_then(Value::as_str)
                    .map(|c| format!(" (consolidado pela Change {c})"))
                    .unwrap_or_default();
                found.push(json!({
                    "requisito": rr, "nome": r["nome"], "revisao": r["revisao"],
                    "tipo": if state == "indisponivel" { "suspeita" } else { "divergencia" },
                    "fonte": format!("{}:{}", f.repo.as_deref().unwrap_or("workspace"), f.path.as_deref().unwrap_or("")), "linhas": f.lines, "situacao": state,
                    "contexto": format!("fonte ligada ao requisito está {state}{by}"),
                    "acao": crate::locale::l("Compare o código com o requisito: se o comportamento mudou de propósito, abra uma Change; se não, corrija o código. A spec não é reescrita automaticamente", "Compare the code with the requirement: if the behavior changed on purpose, open a Change; if not, fix the code. The spec is never rewritten automatically"),
                }));
            }
        }
    }
    let total: usize = specs.values().map(|sp| arr(sp, "requisitos").len()).sum();
    let mut untraced: Vec<String> = specs
        .iter()
        .flat_map(|(cap, sp)| arr(sp, "requisitos").iter().map(move |r| (cap, r)))
        .filter(|(cap, r)| {
            arr(r, "nos").is_empty()
                && trace
                    .get(requirement_ref(cap, s(r, "id")))
                    .map(|t| arr(t, "fontes").is_empty())
                    .unwrap_or(true)
        })
        .map(|(cap, r)| requirement_ref(cap, s(r, "id")))
        .collect();
    untraced.sort();
    json!({"achados": found, "requisitos": total, "semRastreio": untraced})
}

#[cfg(test)]
mod tests {
    //! The outputs below were captured from the real runners (cargo 1.x, pytest 9.1.1, Python 3.14 unittest,
    //! go 1.27.1, node 24.18.0, vitest 5.1.2, playwright 1.67 alpha), with paths shortened; only jest's follow its
    //! documented format.

    use super::*;

    fn argv(line: &str) -> Vec<String> {
        line.split(' ').map(str::to_string).collect()
    }

    #[track_caller]
    fn nothing_ran(command: &str, output: &str, code: i32) {
        assert!(
            no_test_ran(&argv(command), output, Some(code)),
            "{command} should be nao-executado:\n{output}"
        );
    }

    #[track_caller]
    fn by_exit_code(command: &str, output: &str, code: i32) {
        assert!(
            !no_test_ran(&argv(command), output, Some(code)),
            "{command} should follow the exit code:\n{output}"
        );
    }

    const CARGO_PASSED: &str = "
running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 2 tests
test lento ... ignored
test soma ... ok

test result: ok. 1 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.17s
     Running unittests src/lib.rs (target/debug/deps/demo-58d8079c34435dea)
     Running tests/it.rs (target/debug/deps/it-3bf7ef776d75a16e)
   Doc-tests demo
";
    const CARGO_FILTERED_OUT: &str = "
running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 2 filtered out; finished in 0.00s

    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.00s
     Running unittests src/lib.rs (target/debug/deps/demo-58d8079c34435dea)
     Running tests/it.rs (target/debug/deps/it-3bf7ef776d75a16e)
";
    const CARGO_IGNORED: &str = "
running 1 test
test lento ... ignored

test result: ok. 0 passed; 0 failed; 1 ignored; 0 measured; 1 filtered out; finished in 0.00s

     Running tests/it.rs (target/debug/deps/it-3bf7ef776d75a16e)
";
    const CARGO_FAILED: &str = "
running 1 test
test falha ... FAILED

test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

     Running tests/zz.rs (target/debug/deps/zz-37293850b4f76936)
error: test failed, to rerun pass `--test zz`
";
    const CARGO_BUILD_ERROR: &str = "
   Compiling demo v0.1.0 (/w/cargo)
error[E0425]: cannot find function `nao_existe` in this scope
error: could not compile `demo` (test \"zz\") due to 1 previous error
";

    #[test]
    fn cargo_test() {
        nothing_ran("cargo test nada_casa", CARGO_FILTERED_OUT, 0);
        nothing_ran("cargo +stable t --offline nada", CARGO_FILTERED_OUT, 0);
        nothing_ran("cargo test --test it lento", CARGO_IGNORED, 0);
        // one binary with no test beside one that passed
        by_exit_code("cargo test", CARGO_PASSED, 0);
        by_exit_code("cargo test", CARGO_FAILED, 101);
        by_exit_code("cargo test", CARGO_BUILD_ERROR, 101);
        // an empty report followed by a failure elsewhere stays a failure
        by_exit_code("cargo test", CARGO_FILTERED_OUT, 101);
        by_exit_code("cargo build", CARGO_FILTERED_OUT, 0);
        // a binary with its own harness may have run something that has no summary
        let own_harness = format!(
            "{CARGO_FILTERED_OUT}     Running tests/cucumber.rs (target/debug/deps/cucumber-1)\n"
        );
        by_exit_code("cargo test", &own_harness, 0);
    }

    const PYTEST_PASSED: &str =
        "============================= test session starts ==============================
collected 2 items

test_demo.py .s                                                          [100%]

========================= 1 passed, 1 skipped in 0.01s =========================
";
    const PYTEST_EMPTY: &str =
        "============================= test session starts ==============================
collected 0 items

============================ no tests ran in 0.00s =============================
";
    const PYTEST_DESELECTED: &str =
        "============================= test session starts ==============================
collected 2 items / 2 deselected / 0 selected

============================ 2 deselected in 0.00s =============================
";
    const PYTEST_SKIPPED: &str =
        "======================= 1 skipped, 1 deselected in 0.01s =======================\n";
    const PYTEST_COLLECTION_ERROR: &str = "collected 0 items / 1 error
ERROR test_err.py
!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!
=============================== 1 error in 0.45s ===============================
";

    #[test]
    fn pytest() {
        nothing_ran("pytest", PYTEST_EMPTY, 5);
        nothing_ran("pytest -k nada", PYTEST_DESELECTED, 5);
        nothing_ran(
            "python3 -m pytest -q -k nada",
            "\n2 deselected in 0.00s\n",
            5,
        );
        nothing_ran(".venv/bin/pytest -k pulado", PYTEST_SKIPPED, 0);
        nothing_ran("uv run pytest -k pulado", PYTEST_SKIPPED, 0);
        by_exit_code("pytest", PYTEST_PASSED, 0);
        by_exit_code(
            "pytest -q",
            ".s      [100%]\n1 passed, 1 skipped in 0.00s\n",
            0,
        );
        by_exit_code("pytest", PYTEST_COLLECTION_ERROR, 2);
        by_exit_code("pytest", PYTEST_EMPTY, 2);
    }

    const UNITTEST_PASSED: &str = ".s
----------------------------------------------------------------------
Ran 2 tests in 0.000s

OK (skipped=1)
";
    const UNITTEST_EMPTY: &str = "
----------------------------------------------------------------------
Ran 0 tests in 0.000s

NO TESTS RAN
";
    const UNITTEST_SKIPPED_ONLY: &str = "s
----------------------------------------------------------------------
Ran 1 test in 0.000s

OK (skipped=1)
";

    #[test]
    fn unittest() {
        nothing_ran("python3 -m unittest -k nada", UNITTEST_EMPTY, 5);
        nothing_ran("python -m unittest -k pulado", UNITTEST_SKIPPED_ONLY, 0);
        nothing_ran("python3 test_demo.py", UNITTEST_EMPTY, 5);
        by_exit_code("python3 -m unittest", UNITTEST_PASSED, 0);
        by_exit_code(
            "python3 -m unittest",
            "Ran 1 test in 0.000s\n\nFAILED (errors=1)\n",
            1,
        );
        by_exit_code("python3 -m http.server", UNITTEST_EMPTY, 0);
    }

    const GO_PASSED: &str = "ok  \texample.com/demo/a\t0.003s
?   \texample.com/demo/b\t[no test files]
ok  \texample.com/demo/c\t0.002s [no tests to run]
";
    const GO_NO_MATCH: &str = "ok  \texample.com/demo/a\t0.003s [no tests to run]
?   \texample.com/demo/b\t[no test files]
ok  \texample.com/demo/c\t0.003s [no tests to run]
";
    const GO_COVER: &str = "\texample.com/demo/b\t\tcoverage: 0.0% of statements
ok  \texample.com/demo/c\t0.003s\tcoverage: [no statements] [no tests to run]
";
    const GO_VERBOSE_SKIPPED: &str = "=== RUN   TestSkip
    a_test.go:4: x
--- SKIP: TestSkip (0.00s)
PASS
ok  \texample.com/demo/a\t0.001s
";
    const GO_JSON: &str = r#"{"Action":"start","Package":"example.com/demo/a"}
{"Action":"output","Package":"example.com/demo/a","Output":"testing: warning: no tests to run\n"}
{"Action":"output","Package":"example.com/demo/a","Output":"PASS\n","OutputType":"frame"}
{"Action":"output","Package":"example.com/demo/a","Output":"ok  \texample.com/demo/a\t0.001s [no tests to run]\n"}
{"Action":"pass","Package":"example.com/demo/a","Elapsed":0.001}
"#;

    #[test]
    fn go_test() {
        nothing_ran("go test -run Nada ./...", GO_NO_MATCH, 0);
        nothing_ran(
            "go test ./b",
            "?   \texample.com/demo/b\t[no test files]\n",
            0,
        );
        nothing_ran("go test -cover ./b ./c", GO_COVER, 0);
        nothing_ran("go test -v -run Skip ./a", GO_VERBOSE_SKIPPED, 0);
        nothing_ran("go test -json -run Nada ./a", GO_JSON, 0);
        by_exit_code("go test ./...", GO_PASSED, 0);
        by_exit_code(
            "go test -v ./a",
            &format!("=== RUN   TestA\n--- PASS: TestA (0.00s)\n{GO_VERBOSE_SKIPPED}"),
            0,
        );
        by_exit_code(
            "go test ./...",
            "?   \texample.com/demo/b\t[no test files]\nFAIL\texample.com/demo/c [build failed]\nFAIL\n",
            1,
        );
        by_exit_code("go build ./...", GO_NO_MATCH, 0);
    }

    fn node_summary(tests: u32, pass: u32, fail: u32, skipped: u32) -> String {
        format!(
            "ℹ tests {tests}\nℹ suites 0\nℹ pass {pass}\nℹ fail {fail}\nℹ cancelled 0\nℹ skipped {skipped}\nℹ todo 0\nℹ duration_ms 43.641658\n"
        )
    }

    #[test]
    fn node_test() {
        let empty = node_summary(0, 0, 0, 0);
        nothing_ran("node --test nada*.spec.js", &empty, 0);
        let skipped = format!(
            "﹣ pulado (0.667308ms) # SKIP\n{}",
            node_summary(1, 0, 0, 1)
        );
        nothing_ran(
            "node --test --test-name-pattern=pulado a.test.js",
            &skipped,
            0,
        );
        // a name filter that matches nothing: node counts each file as a passed test
        let files = format!(
            "✔ a.test.js (85.773937ms)\n✔ test/b.test.js (95.220146ms)\n{}",
            node_summary(2, 2, 0, 0)
        );
        nothing_ran("node --test --test-name-pattern=nada", &files, 0);
        let tap = "TAP version 13
1..0
# Subtest: a.test.js
ok 1 - a.test.js
  ---
  duration_ms: 75.87969
  type: 'test'
  ...
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 108.040292
";
        nothing_ran("node --test --test-name-pattern nada", tap, 0);
        // without a filter, a file without test() is what node says it is: a script that ran
        by_exit_code("node --test", &files, 0);
        let passed = format!(
            "✔ soma (2.565436ms)\n﹣ pulado (0.276494ms) # SKIP\n✔ vazio.test.js (45.34077ms)\n{}",
            node_summary(3, 2, 0, 1)
        );
        by_exit_code("node --test --test-name-pattern=. a.test.js", &passed, 0);
        let failed = format!("✖ a.test.js (45.05089ms)\n{}", node_summary(1, 0, 1, 0));
        by_exit_code("node --test --test-name-pattern=nada", &failed, 1);
        by_exit_code("node server.js", "ℹ tests 0\n", 0);
        // the filter is in the script: the script runner prints the command before running it
        let filtered = "node --test --test-name-pattern=nada";
        for (command, shown) in [
            ("npm test", format!("\n> app@1.0.0 test\n> {filtered}\n\n")),
            ("pnpm run test", format!("$ {filtered}\n")),
            ("make test", format!("{filtered}\n")),
        ] {
            nothing_ran(command, &format!("{shown}{files}"), 0);
            by_exit_code(command, &format!("{shown}{passed}"), 0);
        }
        by_exit_code("npm test", &format!("> node --test\n\n{files}"), 0);
        // one of the commands has no filter: its files are scripts that ran
        by_exit_code(
            "npm test",
            &format!("> {filtered}\n{files}> node --test\n{files}"),
            0,
        );
    }

    const VITEST_PASSED: &str = " RUN  v5.1.2 /w/vit

 Test Files  1 passed (1)
      Tests  1 passed | 1 skipped (2)
   Start at  07:49:50
";
    const VITEST_NO_MATCH: &str = " RUN  v5.1.2 /w/vit

 Test Files  1 skipped (1)
      Tests  2 skipped (2)
";
    const VITEST_NO_FILES: &str =
        " RUN  v5.1.2 /w/vit\n\nNo test files found, exiting with code 1\n\nfilter: nada\n";
    const VITEST_BROKEN_FILE: &str = " ❯ a.test.js (0 test)

 Test Files  1 failed (1)
      Tests  no tests

 FAIL  a.test.js [ a.test.js ]
Error: Cannot find module './nao-existe.js' imported from /w/a.test.js
";

    #[test]
    fn vitest() {
        nothing_ran("vitest run -t nada", VITEST_NO_MATCH, 0);
        nothing_ran("npx vitest run nada", VITEST_NO_FILES, 1);
        nothing_ran(
            "node node_modules/vitest/vitest.mjs run --passWithNoTests nada",
            "No test files found, exiting with code 0\n",
            0,
        );
        by_exit_code("vitest run", VITEST_PASSED, 0);
        by_exit_code("vitest run", VITEST_BROKEN_FILE, 1);
        by_exit_code("vitest run nada", VITEST_NO_FILES, 2);
    }

    const JEST_PASSED: &str = "Test Suites: 1 passed, 1 total
Tests:       1 skipped, 1 passed, 2 total
Snapshots:   0 total
";
    const JEST_NO_MATCH: &str = "Test Suites: 1 skipped, 0 of 1 total
Tests:       2 skipped, 2 total
Snapshots:   0 total
";
    const JEST_NO_FILES: &str =
        "No tests found, exiting with code 1\nRun with `--passWithNoTests` to exit with code 0\n";

    #[test]
    fn jest() {
        nothing_ran("jest -t nada", JEST_NO_MATCH, 0);
        nothing_ran("npx jest nada", JEST_NO_FILES, 1);
        nothing_ran(
            "jest --passWithNoTests nada",
            "No tests found, exiting with code 0\n",
            0,
        );
        by_exit_code("jest", JEST_PASSED, 0);
        by_exit_code(
            "jest",
            "Test Suites: 1 failed, 1 total\nTests:       0 total\n",
            1,
        );
    }

    const PLAYWRIGHT_PASSED: &str = "
Running 2 tests using 1 worker

  ✓  1 a.spec.js:2:1 › soma (1ms)
  -  2 a.spec.js:3:6 › pulado

  1 skipped
  1 passed (849ms)
";
    const PLAYWRIGHT_SKIPPED: &str = "
Running 1 test using 1 worker

  -  1 a.spec.js:3:6 › pulado

  1 skipped
";

    #[test]
    fn playwright() {
        nothing_ran("playwright test -g nada", "Error: No tests found\n\n", 1);
        nothing_ran("npx playwright test -g pulado", PLAYWRIGHT_SKIPPED, 0);
        by_exit_code("playwright test", PLAYWRIGHT_PASSED, 0);
        by_exit_code(
            "playwright test",
            "Running 1 test using 1 worker\n\n  1 failed\n    a.spec.js:2:1 › falha\n",
            1,
        );
        // a file that does not load ends the same way, after its own error
        by_exit_code(
            "playwright test",
            "SyntaxError: a.spec.js: Missing semicolon. (2:6)\n\n   at a.spec.js:2\n\nError: No tests found\n",
            1,
        );
        // --pass-with-no-tests prints nothing when there is nothing to run
        let allowed = "playwright test --pass-with-no-tests -g nada";
        nothing_ran(allowed, "\n", 0);
        nothing_ran("npm run e2e", &format!("\n> e2e\n> {allowed}\n\n\n"), 0);
        by_exit_code(allowed, PLAYWRIGHT_PASSED, 0);
        by_exit_code(
            "npm run e2e",
            &format!("> {allowed}\n{PLAYWRIGHT_PASSED}"),
            0,
        );
        by_exit_code(allowed, "\n", 1);
        by_exit_code("playwright test", "\n", 0);
        by_exit_code("npm run e2e", "\n> e2e\n> playwright test\n\n", 0);
        by_exit_code("npm run e2e -- --pass-with-no-tests", "\n", 0);
    }

    #[test]
    fn wrapped_commands_need_an_unmistakable_summary() {
        for command in [
            "npm test",
            "make test",
            "./scripts/test.sh",
            "pnpm run test",
        ] {
            nothing_ran(command, CARGO_FILTERED_OUT, 0);
            nothing_ran(command, VITEST_NO_MATCH, 0);
            by_exit_code(command, "running 0 tests\nno tests found\n0 passed\n", 0);
        }
        nothing_ran("sh -c cd app && pytest", PYTEST_EMPTY, 5);
        // one runner with nothing to run beside another that passed
        by_exit_code(
            "npm test",
            &format!("{CARGO_FILTERED_OUT}{VITEST_PASSED}"),
            0,
        );
        // make ends with its own code: the failure stands
        by_exit_code("make test", PYTEST_EMPTY, 2);
        // colors do not hide the summary
        nothing_ran(
            "npm test",
            "\u{1b}[2m Test Files \u{1b}[22m \u{1b}[33m1 skipped\u{1b}[39m (1)\n\u{1b}[2m      Tests \u{1b}[22m 2 skipped (2)\n",
            0,
        );
    }

    #[test]
    fn unknown_commands_follow_the_exit_code() {
        for command in [
            "true",
            "cat cargo.log",
            "./bin/check",
            "git log",
            "bun test",
        ] {
            by_exit_code(command, CARGO_FILTERED_OUT, 0);
            by_exit_code(command, PYTEST_EMPTY, 0);
        }
    }

    #[test]
    fn declared_command_lines_are_split_like_a_shell() {
        assert_eq!(words("pytest -k 'a b'"), ["pytest", "-k", "a b"]);
        assert_eq!(words("cd web && npm test")[..2], ["sh", "cd"]);
        assert!(no_test_ran(
            &words("cd api && cargo test nada"),
            CARGO_FILTERED_OUT,
            None
        ));
    }

    #[cfg(unix)]
    #[test]
    fn the_result_of_a_run_reads_the_whole_output() {
        let run = |script: &str| {
            let command = ["sh", "-c", script].map(str::to_string);
            run_command(
                &std::env::temp_dir(),
                &command,
                None,
                std::time::Duration::from_secs(30),
            )
            .unwrap()
        };
        let summary = "test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 3 filtered out; finished in 0.00s";
        // the summary stays out of the kept tail
        let ran = run(&format!(
            "echo '{summary}'; i=0; while [ $i -lt 200 ]; do echo 0123456789012345678901234567890; i=$((i+1)); done"
        ));
        assert_eq!(ran["resultado"], NOT_RUN);
        assert_eq!(ran["codigoSaida"], 0);
        assert!(!s(&ran, "saida").contains("test result"));
        assert_eq!(s(&ran, "saida").chars().count(), OUTPUT_MAX);
        // an output omitted for carrying a secret is read before being omitted
        let ran = run(&format!(
            "echo '{summary}'; echo \"token=ghp_$(printf 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8')\""
        ));
        assert!(s(&ran, "saida").starts_with("(output omitted"));
        assert_eq!(ran["resultado"], NOT_RUN);
        assert_eq!(run("echo nada")["resultado"], "aprovado");
        assert_eq!(run("echo nada; exit 3")["resultado"], "falhou");
    }

    fn contract() -> Value {
        json!({"id": "c", "tarefas": [], "deltas": [{"id": "d1", "capacidade": "a/b", "requisito": "r",
            "conteudo": {"cenarios": [{"id": "um"}, {"id": "dois"}]}}]})
    }

    fn state() -> Value {
        json!({"revisao": 1, "hash": "h", "evidencias": [], "tarefas": {}})
    }

    fn evidence(scenario: &str, extra: Value, executed: Option<i32>) -> Result<Value> {
        let mut data = json!({"cenario": format!("a/b#r#{scenario}"), "tipo": "teste", "resultado": "aprovado",
            "ambiente": "local", "comando": "cargo test", "commit": "0000000"});
        for (k, v) in extra.as_object().unwrap() {
            data[k] = v.clone();
        }
        build_evidence(
            &std::env::temp_dir(),
            &contract(),
            &state(),
            &data,
            "pessoa",
            "s",
            crate::time::now(),
            executed.map(|exit_code| Executed { exit_code }).as_ref(),
        )
    }

    #[test]
    fn declared_proof_showing_no_test_is_refused() {
        let e = evidence("um", json!({"saida": CARGO_FILTERED_OUT}), None).unwrap_err();
        assert_eq!(e.code, "EVIDENCIA_SEM_TESTE");
        assert!(e.hint.as_deref().is_some_and(|h| !h.is_empty()));
        // the whole output is read, not only the tail that is kept
        let long = format!("{CARGO_FILTERED_OUT}{}", "x\n".repeat(OUTPUT_MAX));
        assert_eq!(
            evidence("um", json!({"saida": long}), None)
                .unwrap_err()
                .code,
            "EVIDENCIA_SEM_TESTE"
        );
        let ok = evidence("um", json!({"saida": CARGO_PASSED}), None).unwrap();
        assert_eq!(ok["resultado"], "aprovado");
        assert!(evidence("um", json!({}), None).is_ok());
        let not_run = json!({"saida": CARGO_FILTERED_OUT, "resultado": NOT_RUN});
        assert_eq!(evidence("um", not_run, None).unwrap()["resultado"], NOT_RUN);
    }

    fn matrix_of(evidences: Vec<Value>) -> Value {
        let mut state = state();
        state["evidencias"] = evidences.into();
        matrix(&std::env::temp_dir(), &contract(), &state)
    }

    #[test]
    fn a_run_without_tests_replaces_the_earlier_one_and_proves_nothing() {
        let passed = evidence("um", json!({}), Some(0)).unwrap();
        let empty = evidence("um", json!({"resultado": NOT_RUN}), Some(0)).unwrap();
        assert_eq!(
            matrix_of(vec![passed.clone()])["cenarios"][0]["estado"],
            "aprovado"
        );
        let m = matrix_of(vec![passed.clone(), empty.clone()]);
        assert_eq!(m["cenarios"][0]["estado"], "nao-verificado");
        assert_eq!(
            m["cenarios"][0]["motivo"],
            "o executor não rodou nenhum teste"
        );
        assert_eq!(m["resumo"]["comprovadosPorExecucao"], 0);
        assert_eq!(m["verificavel"], false);
        // running it again with tests proves it again
        let m = matrix_of(vec![passed.clone(), empty.clone(), passed.clone()]);
        assert_eq!(m["cenarios"][0]["estado"], "aprovado");
        // the proof of another command is not touched
        let other = evidence("um", json!({"comando": "pytest"}), Some(0)).unwrap();
        let m = matrix_of(vec![other, empty]);
        assert_eq!(m["cenarios"][0]["estado"], "aprovado");
    }

    #[test]
    fn the_summary_counts_proofs_by_origin() {
        let executed = evidence("um", json!({"saida": CARGO_PASSED}), Some(0)).unwrap();
        let declared_too = evidence("um", json!({"ambiente": "ci"}), None).unwrap();
        let declared = evidence("dois", json!({}), None).unwrap();
        let m = matrix_of(vec![executed, declared_too, declared]);
        assert_eq!(m["resumo"]["aprovado"], 2);
        assert_eq!(m["resumo"]["comprovadosPorExecucao"], 1);
        assert_eq!(m["resumo"]["comprovadosSoPorDeclaracao"], 1);
        let proofs = &m["cenarios"][0]["evidencias"];
        assert_eq!(proofs[0]["origem"], "executado");
        assert!(proofs[0].get("semSaida").is_none());
        assert_eq!(proofs[1]["origem"], "declarado");
        assert_eq!(proofs[1]["semSaida"], true);
    }

    #[test]
    fn a_recorded_output_becomes_counts() {
        let counts = |passed, failed, skipped, packages, seconds| Some(TestCounts { passed, failed, skipped, packages, seconds });
        for (output, expected) in [
            (" Test Files  2 passed (2)\n      Tests  4 passed | 132 skipped (136)\n   Start at  08:58:40\n   Duration  1.58s (transform 894ms, tests 573ms)", counts(4, 0, 132, 0, Some(1.58))),
            ("Tests:       1 failed, 2 passed, 3 total\nTime:        0.9 s", counts(2, 1, 0, 0, Some(0.9))),
            ("test result: ok. 13 passed; 0 failed; 2 ignored; 0 measured; 5 filtered out; finished in 0.50s", counts(13, 0, 2, 0, Some(0.5))),
            ("===== 3 passed, 1 skipped, 2 warnings in 0.12s =====", counts(3, 0, 1, 0, Some(0.12))),
            ("Ran 8 tests in 0.010s\n\nFAILED (failures=1, skipped=2)", counts(5, 1, 2, 0, Some(0.01))),
            ("--- PASS: TestA (0.00s)\n--- SKIP: TestB (0.00s)\nPASS\nok  \tgithub.com/a/b\t0.250s", counts(1, 0, 1, 1, Some(0.25))),
            ("ok  \tgithub.com/a/b\t8.395s\nok  \tgithub.com/a/c\t(cached)", counts(0, 0, 0, 2, Some(8.395))),
            ("ℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ duration_ms 1500.5", counts(2, 1, 0, 0, Some(1.5005))),
            ("  4 passed (2.5s)", counts(4, 0, 0, 0, Some(2.5))),
            ("Coorte 30/100 = 30%; 4825 aprovados", None),
            ("", None),
        ] {
            assert_eq!(test_counts(output), expected, "{output}");
        }
    }
}

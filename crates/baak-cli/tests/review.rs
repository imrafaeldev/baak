//! `baak review` end to end with a scripted executor in place of the agent.
#![cfg(target_os = "linux")]

use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::{Value, json};

struct Sandbox(PathBuf);

impl Sandbox {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("baak-review-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_baak"));
        command
            .args([
                "--database-url",
                &format!("sqlite:{}/baak.db", self.0.display()),
            ])
            .args(args)
            .env("BAAK_CONFIG_DIR", self.0.join("config"))
            .env("XDG_CONFIG_HOME", self.0.join("xdg"))
            .env("BAAK_AGENT", "fixture");
        command
    }

    fn baak(&self, args: &[&str]) -> Value {
        let out = self.command(args).output().unwrap();
        assert!(
            out.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap_or(Value::Null)
    }

    /// A project with one suspect node; its root exists only when `online`.
    fn project(&self, name: &str, online: bool) {
        let root = self.0.join(name);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("rule.txt"), "three attempts\n").unwrap();
        self.baak(&["project", "create", name, "--root", root.to_str().unwrap()]);
        self.baak(&[
            "--project",
            name,
            "add-node",
            "--type",
            "business-rule",
            "--title",
            "Attempts",
            "--summary",
            "Three attempts",
            "--source",
            "doc:rule.txt",
        ]);
        std::fs::write(root.join("rule.txt"), "five attempts\n").unwrap();
        self.baak(&["--project", name, "verify-sources"]);
        if !online {
            std::fs::remove_dir_all(root).unwrap();
        }
    }

    /// An executor that decides every suspect node of its project, or runs `script` instead.
    fn configure(&self, script: Option<&str>) {
        let decide = format!(
            "'{}' revalidate business-rule:attempts --result changed >/dev/null",
            env!("CARGO_BIN_EXE_baak")
        );
        let command = json!(["sh", "-c", script.unwrap_or(&decide)]).to_string();
        self.baak(&[
            "review",
            "configure",
            "--executor",
            "command",
            "--command",
            &command,
            "--enable",
        ]);
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn review_periodic_autonomia() {
    let sandbox = Sandbox::new("autonomy");
    sandbox.project("first", true);
    // off until the person turns it on
    assert_eq!(sandbox.baak(&["review", "run"])["skipped"], "disabled");
    sandbox.configure(None);
    let out = sandbox.baak(&["review", "run"]);
    assert_eq!(out["projects"]["first"]["outcome"], "reviewed", "{out}");
    assert_eq!(
        out["projects"]["first"]["decided"],
        json!(["business-rule:attempts"])
    );
    let journal = sandbox.baak(&["--project", "first", "changes"]);
    assert!(journal.to_string().contains("review_run"), "{journal}");
    // a project registered later needs no setup
    sandbox.project("later", true);
    let out = sandbox.baak(&["review", "run"]);
    assert_eq!(out["projects"]["later"]["outcome"], "reviewed", "{out}");
    assert_eq!(out["projects"]["first"]["outcome"], "idle", "{out}");
}

#[test]
fn review_periodic_indisponivel() {
    let sandbox = Sandbox::new("unavailable");
    sandbox.project("gone", false);
    sandbox.project("here", true);
    sandbox.configure(Some("exit 3"));
    let out = sandbox.baak(&["review", "run"]);
    assert_eq!(out["projects"]["gone"]["outcome"], "offline", "{out}");
    assert_eq!(out["projects"]["here"]["outcome"], "failed", "{out}");
    assert!(out["projects"]["here"]["nextAttemptAt"].is_string());
    // spaced retries: neither is tried again at once
    let out = sandbox.baak(&["review", "run"]);
    assert_eq!(out["projects"]["here"]["skipped"], "waiting", "{out}");
    assert_eq!(
        sandbox.baak(&["review", "status"])["state"]["projects"]["gone"]["failures"],
        1
    );

    sandbox.project("new", true);
    sandbox.configure(None);
    sandbox.baak(&["review", "pause"]);
    assert_eq!(sandbox.baak(&["review", "run"])["skipped"], "paused");
    sandbox.baak(&["review", "resume"]);
    sandbox.baak(&["review", "configure", "--max-usd-day", "0"]);
    let out = sandbox.baak(&["review", "run"]);
    assert_eq!(out["projects"]["new"]["skipped"], "budget", "{out}");
}

#[test]
fn review_periodic_seguranca() {
    let sandbox = Sandbox::new("safety");
    sandbox.project("app", true);
    sandbox.configure(Some("sleep 3"));
    let units = sandbox.0.join("xdg/systemd/user");

    let preview = sandbox.baak(&["review", "schedule", "--dry-run"]);
    assert!(preview["service"].as_str().unwrap().contains("review run"));
    assert!(!units.exists());
    for _ in 0..2 {
        sandbox.baak(&["review", "schedule", "--no-activate"]);
    }
    assert_eq!(std::fs::read_dir(&units).unwrap().count(), 2);
    sandbox.baak(&["review", "schedule", "--remove", "--no-activate"]);
    assert_eq!(std::fs::read_dir(&units).unwrap().count(), 0);

    // a second run while one is working does nothing
    let mut first = sandbox
        .command(&["review", "run"])
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let lock = sandbox.0.join("config/review.lock");
    wait_for(&lock);
    std::thread::sleep(std::time::Duration::from_millis(500));
    assert_eq!(sandbox.baak(&["review", "run"])["skipped"], "already-running");
    assert!(first.wait().unwrap().success());
    // the project's files are untouched
    assert_eq!(
        std::fs::read_to_string(sandbox.0.join("app/rule.txt")).unwrap(),
        "five attempts\n"
    );
}

fn wait_for(path: &Path) {
    for _ in 0..100 {
        if path.exists() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("{} was not created", path.display());
}

/// Recovery drains a backlog larger than a batch, accounts for each initial id, and a repeated
/// run with nothing new changes no cycle; a new expiry is then investigated.
#[test]
fn review_recuperacao_regressao() {
    let sandbox = Sandbox::new("recovery");
    let root = sandbox.0.join("app");
    std::fs::create_dir_all(&root).unwrap();
    sandbox.baak(&["project", "create", "app", "--root", root.to_str().unwrap()]);
    let add = |title: &str| {
        sandbox.baak(&[
            "--project",
            "app",
            "add-node",
            "--type",
            "business-rule",
            "--title",
            title,
            "--summary",
            "A rule of the fixture",
            "--source",
            "conversation:fixture",
        ]);
    };
    let expire =
        |id: &str| sandbox.baak(&["--project", "app", "revalidate", id, "--result", "changed"]);
    for title in ["One", "Two", "Three", "Four", "Five"] {
        add(title);
    }
    add("Hub");
    for leaf in ["one", "two", "three", "four", "five"] {
        sandbox.baak(&[
            "--project",
            "app",
            "link",
            &format!("business-rule:{leaf}"),
            "depends-on",
            "business-rule:hub",
            "--description",
            "The rule reads the hub limit",
        ]);
    }
    expire("business-rule:hub");
    let script = "ids=$(printf %s \"$1\" | sed 's/.*nearly due items: //; s/\\. For each one.*//'); IFS=,; \
for id in $ids; do \"$Baak\" revalidate \"${id# }\" --result unchanged >/dev/null; done";
    let script = script.replace("$Baak", env!("CARGO_BIN_EXE_baak"));
    let command = json!(["sh", "-c", script, "sh", "{prompt}"]).to_string();
    sandbox.baak(&[
        "review",
        "configure",
        "--executor",
        "command",
        "--command",
        &command,
        "--batch",
        "3",
        "--enable",
    ]);

    let preview = sandbox.baak(&["review", "run", "--drain", "--dry-run"]);
    assert!(
        preview["projects"]["app"]["detail"]
            .as_str()
            .unwrap()
            .contains("4 batches"),
        "{preview}"
    );
    sandbox.baak(&["review", "run", "--drain"]);
    let report = sandbox.baak(&["review", "report"]);
    let totals = &report["projects"]["app"]["totals"];
    assert_eq!(report["projects"]["app"]["initial"], 10, "{report}");
    assert_eq!(totals["resolved"], 10, "{report}");
    assert_eq!(totals["remaining"], 0, "{report}");

    let history =
        || sandbox.baak(&["--project", "app", "show", "business-rule:one"])["cycle"].clone();
    let before = history();
    let again = sandbox.baak(&["review", "run", "--drain"]);
    assert_eq!(again["projects"]["app"]["outcome"], "idle", "{again}");
    assert_eq!(history(), before);

    add("Later");
    sandbox.baak(&[
        "--project",
        "app",
        "link",
        "business-rule:later",
        "depends-on",
        "business-rule:hub",
        "--description",
        "The rule reads the hub limit",
    ]);
    expire("business-rule:hub");
    let out = sandbox.baak(&["review", "run", "--drain"]);
    assert_eq!(out["projects"]["app"]["outcome"], "reviewed", "{out}");
    let report = sandbox.baak(&["review", "report"]);
    assert_eq!(report["projects"]["app"]["totals"]["new"], 0, "{report}");
    assert_eq!(report["projects"]["app"]["initial"], 10, "{report}");
}

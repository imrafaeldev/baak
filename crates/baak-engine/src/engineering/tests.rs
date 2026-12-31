use std::path::{Path, PathBuf};
use std::process::Command;

use baak_core::DocumentWrite;
use serde_json::{Value, json};

use crate::Baak;

use super::snapshot::{Target, capture};
use super::{REVIEW, identifier};

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        let path = std::env::temp_dir().join(identifier("baak-engineering-test"));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn repo(&self, name: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::create_dir_all(&path).unwrap();
        git(&path, &["init", "-q", "-b", "main"]);
        git(&path, &["config", "user.name", "Fixture"]);
        git(&path, &["config", "user.email", "fixture@example.invalid"]);
        git(&path, &["config", "core.hooksPath", "/dev/null"]);
        path
    }

    fn wallet(&self) -> PathBuf {
        let wallet = self.repo("wallet");
        write(&wallet, "orders.txt", "limit = 500\n");
        git(&wallet, &["add", "."]);
        git(&wallet, &["commit", "-qm", "Start order processing"]);
        wallet
    }

    async fn engine(&self) -> Baak {
        let baak = self.open().await;
        baak.create_project("shop", self.0.to_str(), None)
            .await
            .unwrap();
        baak
    }

    async fn open(&self) -> Baak {
        Baak::new(
            baak_store::open(
                &format!("sqlite:{}", self.0.join("project.db").display()),
                Default::default(),
            )
            .await
            .unwrap(),
        )
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn git(path: &Path, args: &[&str]) -> String {
    let command = Command::new("git")
        .current_dir(path)
        .args(args)
        .output()
        .unwrap();
    assert!(
        command.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&command.stderr)
    );
    String::from_utf8(command.stdout).unwrap().trim().into()
}

fn write(repo: &Path, path: &str, body: &str) {
    std::fs::write(repo.join(path), body).unwrap();
}

fn local(kind: &str) -> Target {
    serde_json::from_value(json!({"kind": kind, "repos": ["wallet"]})).unwrap()
}

async fn call(baak: &Baak, action: &str, input: Value) -> Value {
    baak.engineering_review("shop", action, &input)
        .await
        .unwrap()
}

#[test]
fn captures_stage_working_tree_untracked_renames_and_commit_targets() {
    let workspace = Workspace::new();
    let wallet = workspace.wallet();
    let initial = git(&wallet, &["rev-parse", "HEAD"]);
    let ledger = workspace.repo("ledger");
    write(&ledger, "balance.txt", "balance = 0\n");
    write(&wallet, "orders.txt", "limit = 750\n");
    git(&wallet, &["add", "orders.txt"]);
    write(&wallet, "orders.txt", "limit = 500\n");
    write(&wallet, "new.txt", "new rule\n");

    let target = serde_json::from_value(json!({"kind":"working_tree"})).unwrap();
    let snapshot = capture(&workspace.0, &target, "standard").unwrap();
    assert_eq!(snapshot.repositories.len(), 2);
    let order = snapshot
        .files
        .iter()
        .find(|file| file.path == "orders.txt")
        .unwrap();
    assert!(order.hunks.is_empty());
    assert_eq!(order.staged_hunks[0].lines[1].text, "limit = 750");
    let new = snapshot
        .files
        .iter()
        .find(|file| file.path == "new.txt")
        .unwrap();
    assert_eq!(new.hunks[0].lines[0].new_line, Some(1));
    assert_eq!(new.hunks[0].lines[0].text, "new rule");
    assert!(
        snapshot
            .files
            .iter()
            .any(|file| file.repo == "ledger" && file.path == "balance.txt")
    );

    let stage = capture(&workspace.0, &local("staged"), "standard").unwrap();
    assert_eq!(stage.files.len(), 1);
    assert_eq!(stage.files[0].hunks[0].lines[1].text, "limit = 750");

    git(&wallet, &["restore", "--staged", "orders.txt"]);
    git(&wallet, &["switch", "-qc", "feature"]);
    git(&wallet, &["mv", "orders.txt", "limits.txt"]);
    git(&wallet, &["commit", "-qm", "Rename order limits"]);
    let feature = git(&wallet, &["rev-parse", "HEAD"]);
    git(&wallet, &["switch", "-q", "main"]);
    write(&wallet, "main.txt", "only main\n");
    git(&wallet, &["add", "main.txt"]);
    git(&wallet, &["commit", "-qm", "Update main"]);

    let branch: Target = serde_json::from_value(json!({
        "kind":"branch", "base":"main", "head":"feature", "repos":["wallet"],
    }))
    .unwrap();
    let comparison = capture(&workspace.0, &branch, "standard").unwrap();
    assert_eq!(comparison.repositories[0].base, initial);
    assert_eq!(
        comparison.repositories[0].head.as_deref(),
        Some(feature.as_str())
    );
    assert_eq!(comparison.files.len(), 1);
    assert_eq!(comparison.files[0].status, "renamed");
    assert_eq!(comparison.files[0].old_path.as_deref(), Some("orders.txt"));
    assert_eq!(comparison.files[0].path, "limits.txt");

    let range: Target = serde_json::from_value(json!({
        "kind":"range", "base":initial, "head":feature, "repos":["wallet"],
    }))
    .unwrap();
    assert_eq!(
        comparison.hash,
        capture(&workspace.0, &range, "standard").unwrap().hash
    );
}

#[test]
fn retains_line_numbers_and_excludes_credentials_and_non_regular_untracked_files() {
    let workspace = Workspace::new();
    let wallet = workspace.wallet();
    write(&wallet, ".env", "SHOP_KEY=this-is-a-fixture-marker\n");
    write(
        &wallet,
        "orders.txt",
        "limit = 750\npassword = 'tiny'\nlimit = 1000\n",
    );
    write(&wallet, "outside.key", "private test fixture");
    #[cfg(unix)]
    std::os::unix::fs::symlink("/nonexistent/shop", wallet.join("linked.txt")).unwrap();
    let snapshot = capture(&workspace.0, &local("working_tree"), "standard").unwrap();
    let json = serde_json::to_string(&snapshot).unwrap();
    for forbidden in [
        "tiny",
        "this-is-a-fixture-marker",
        "private test fixture",
        "/nonexistent/shop",
    ] {
        assert!(!json.contains(forbidden));
    }
    let order = snapshot
        .files
        .iter()
        .find(|file| file.path == "orders.txt")
        .unwrap();
    let lines = &order.hunks[0].lines;
    assert!(lines[2].redacted);
    assert_eq!(lines[2].new_line, Some(2));
    assert_eq!(lines[3].new_line, Some(3));
    assert_eq!(lines[3].text, "limit = 1000");
    assert!(
        snapshot
            .files
            .iter()
            .find(|file| file.path == ".env")
            .unwrap()
            .redacted
    );
    #[cfg(unix)]
    assert!(
        snapshot
            .files
            .iter()
            .find(|file| file.path == "linked.txt")
            .unwrap()
            .omitted
            .is_some()
    );
}

#[tokio::test]
async fn validates_versions_and_keeps_historical_runs_through_failures_and_resolution() {
    let workspace = Workspace::new();
    let wallet = workspace.wallet();
    let baak = workspace.engine().await;
    write(&wallet, "orders.txt", "limit = 750\n");
    let review = call(&baak, "create", json!({"target": {"kind":"working_tree"}})).await;
    let id = review["id"].as_str().unwrap();
    let run_id = review["latestRunId"].as_str().unwrap();
    let single = json!({
        "title":"Exceeds order limit", "description":"A checkout can spend 750.",
        "repo":"wallet", "path":"orders.txt", "line":1, "solution":"Restore the checkout limit."
    });
    let request = json!({"id":id, "runId":run_id, "actor":"reader", "findings":[single.clone(),single.clone()]});
    let submitted = call(&baak, "submit", request.clone()).await;
    assert_eq!(submitted["findings"].as_array().unwrap().len(), 1);
    assert_eq!(submitted["findings"][0]["status"], "hypothesis");
    assert_eq!(
        submitted["revision"],
        call(&baak, "submit", request).await["revision"]
    );
    let finding_id = submitted["findings"][0]["id"].as_str().unwrap();
    let snapshot = json!({"kind":"snapshot","description":"The captured value is 750."});
    let mut proof = json!({
        "id":id, "runId":run_id, "findingId":finding_id, "actor":"reader",
        "decision":"confirmed", "refutation":"Looked for a lower second limit.",
        "evidence":[snapshot.clone(),{"kind":"independent","description":"Checked the checkout."}],
    });
    assert!(
        baak.engineering_review("shop", "validate", &proof)
            .await
            .is_err()
    );
    proof["actor"] = json!("verifier");
    proof["evidence"][1] = json!({
        "kind":"test","command":"cargo test unused_filter","outcome":"Ran 0 tests","description":"Nothing executed."
    });
    assert!(
        baak.engineering_review("shop", "validate", &proof)
            .await
            .is_err()
    );
    proof["evidence"][1] = json!({"kind":"independent","description":"Checked the checkout."});
    let checked = call(&baak, "validate", proof).await;
    assert_eq!(checked["findings"][0]["status"], "confirmed");
    assert_eq!(
        checked["findings"][0]["validations"][0]["evidence"][0]["excerpt"][0],
        "limit = 750"
    );
    let resumed = workspace.open().await;
    assert_eq!(
        call(&resumed, "get", json!({"id":id})).await["stale"],
        false
    );

    write(&wallet, "orders.txt", "limit = 500\n");
    assert_eq!(call(&resumed, "get", json!({"id":id})).await["stale"], true);
    assert!(
        resumed
            .engineering_review(
                "shop",
                "propose",
                &json!({
                    "id": id, "findings":[finding_id], "simulate": true
                })
            )
            .await
            .is_err()
    );
    let second = call(&resumed, "rerun", json!({"id":id})).await;
    let failed = call(&resumed, "submit", json!({
        "id": id, "runId":second["latestRunId"], "actor":"reader", "failure":"Analysis stopped before execution."
    })).await;
    assert_eq!(failed["runs"][1]["status"], "failed");
    let third = call(&resumed, "rerun", json!({"id":id})).await;
    let current = third["latestRunId"].as_str().unwrap();
    let missing = call(
        &resumed,
        "submit",
        json!({"id":id,"runId":current,"actor":"reader"}),
    )
    .await;
    assert_eq!(missing["runs"][0]["findings"][0]["status"], "confirmed");
    assert_eq!(missing["findings"][0]["status"], "pending_resolution");
    assert_eq!(
        missing["runs"][2]["comparison"]["pendingResolution"][0],
        finding_id
    );
    let mut proof = json!({
        "id":id,"runId":current,"findingId":finding_id,"actor":"person","decision":"resolved",
        "refutation":"The test exercises the old value.", "evidence":[{"kind":"human","description":"Reviewed the correction."}]
    });
    assert!(
        resumed
            .engineering_review("shop", "validate", &proof)
            .await
            .is_err()
    );
    proof["evidence"].as_array_mut().unwrap().push(json!({
        "kind":"test","command":"cargo test checkout_limit","outcome":"passed","description":"The checkout rejects 750."
    }));
    proof["evidence"][1]["outcome"] = json!("failed");
    assert!(
        resumed
            .engineering_review("shop", "validate", &proof)
            .await
            .is_err()
    );
    proof["evidence"][1]["outcome"] = json!("passed");
    let resolution = call(&resumed, "validate", proof).await;
    assert_eq!(resolution["findings"][0]["status"], "resolved");

    write(&wallet, "orders.txt", "limit = 750\n");
    let fourth = call(&resumed, "rerun", json!({"id":id})).await;
    let reappeared = call(
        &resumed,
        "submit",
        json!({
            "id":id,"runId":fourth["latestRunId"],"actor":"reader","findings":[single]
        }),
    )
    .await;
    assert_eq!(reappeared["findings"][0]["status"], "hypothesis");
    assert_eq!(reappeared["findings"][0]["id"], finding_id);
    assert_eq!(
        reappeared["runs"][3]["comparison"]["reopenedFindings"][0],
        finding_id
    );
}

#[tokio::test]
async fn document_cas_preserves_the_winner_and_its_immutable_attachment_across_connections() {
    let workspace = Workspace::new();
    let first = workspace.engine().await;
    let second = workspace.open().await;
    let make = |kind: &str, id: &str, body: &str| DocumentWrite {
        id: id.into(),
        body: body.into(),
        content_type: "application/json".into(),
        kind: kind.into(),
    };
    let current = make(REVIEW, "review", "1");
    assert!(
        first
            .store()
            .compare_document("shop", &current, None, &[])
            .await
            .unwrap()
    );
    let first_write = make(REVIEW, "review", "2");
    let second_write = make(REVIEW, "review", "3");
    let first_attachment = [make("attachment", "first", "{}")];
    let second_attachment = [make("attachment", "second", "{}")];
    let (a, b) = tokio::join!(
        first
            .store()
            .compare_document("shop", &first_write, Some("1"), &first_attachment),
        second
            .store()
            .compare_document("shop", &second_write, Some("1"), &second_attachment),
    );
    let winner = a.unwrap();
    assert_ne!(winner, b.unwrap());
    let stored = second
        .store()
        .get_document_primary("shop", REVIEW, "review")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stored.body, if winner { "2" } else { "3" });
    assert_eq!(
        first
            .store()
            .current_documents("shop", "attachment")
            .await
            .unwrap()[0]
            .meta
            .id,
        if winner { "first" } else { "second" }
    );
    assert_eq!(first.project("shop").await.unwrap().revision, 0);
}

#[tokio::test]
async fn captures_graph_paths_and_versioned_specs_and_filters_reviews_by_impact() {
    let workspace = Workspace::new();
    let wallet = workspace.wallet();
    let baak = workspace.engine().await;
    write(
        &workspace.0,
        "consumer.md",
        "The ledger posts accepted orders.",
    );
    let meta = crate::WriteMeta {
        by: Some("fixture".into()),
        ..Default::default()
    };
    for (id, title, summary, sources) in [
        (
            "service:wallet",
            "Wallet",
            "The Wallet enforces the order ceiling.",
            json!([{"kind":"code","repo":"wallet","path":"orders.txt"}]),
        ),
        (
            "service:ledger",
            "Ledger",
            "The ledger consumes accepted orders.",
            json!([{"kind":"doc","path":"consumer.md"}]),
        ),
    ] {
        let node = serde_json::from_value(json!({
            "id":id, "type":"service", "title":title, "summary":summary,"sources":sources,
        }))
        .unwrap();
        baak.add_node("shop", node, &meta).await.unwrap();
    }
    let edge = serde_json::from_value(json!({
        "from":"service:ledger","type":"depends-on","to":"service:wallet",
        "description":"Accepted orders feed the Ledger.","proximity":1.0,
    }))
    .unwrap();
    baak.link("shop", edge, &meta).await.unwrap();
    let spec = |wording: &str, revision: i64| {
        json!({
            "capacidade":"shop/orders", "revisao":revision, "requisitos":[{
                "id":"ceiling", "revisao":revision, "nome":"Order limit",
                "enunciado":wording, "nos":["service:wallet"], "fontes":[]
            }]
        })
    };
    let store = baak.store();
    let store_spec = |spec: Value| async move {
        store
            .put_document(
                "shop",
                "legacy/specs",
                "specs/shop/orders.toon",
                "text/x-toon",
                &baak_core::toon::encode(&spec).unwrap(),
            )
            .await
            .unwrap();
    };
    store_spec(spec("All orders MUST obey the ceiling.", 1)).await;
    write(&wallet, "orders.txt", "limit = 750\n");
    write(&wallet, "notes.txt", "nobody cites this\n");

    let impact = call(&baak, "impact", json!({"target": {"kind": "working_tree", "repos": ["wallet"]}})).await;
    assert_eq!(impact["check"], json!(["service:wallet"]), "{impact}");
    assert_eq!(impact["requirements"], json!(["shop/orders#ceiling"]));
    assert_eq!(impact["uncited"], json!(["wallet/notes.txt"]));
    let text = impact["markdown"].as_str().unwrap();
    assert!(text.contains("The Wallet enforces the order ceiling.") && !text.contains("ledger"), "{text}");
    assert_eq!(call(&baak, "list", json!({})).await["reviews"], json!([]), "nothing is saved");
    std::fs::remove_file(wallet.join("notes.txt")).unwrap();

    let review = call(
        &baak,
        "create",
        json!({"target":{"kind":"working_tree","repos":["wallet"]}}),
    )
    .await;
    let id = &review["id"];
    let result = call(
        &baak,
        "context",
        json!({"id":id,"repo":"wallet","path":"orders.txt"}),
    )
    .await;
    let impact = &result["files"][0]["impact"];
    let nodes = impact["nodes"].as_array().unwrap();
    let origin = nodes
        .iter()
        .find(|node| node["id"] == "service:wallet")
        .unwrap();
    assert_eq!(origin["sources"][0]["state"], "changed");
    assert_eq!(origin["uncertain"], true);
    let dependency = nodes
        .iter()
        .find(|node| node["id"] == "service:ledger")
        .unwrap();
    assert_eq!(
        dependency["path"],
        json!(["service:wallet", "service:ledger"])
    );
    assert_eq!(
        impact["specs"][0]["statement"],
        "All orders MUST obey the ceiling."
    );
    assert_eq!(impact["specs"][0]["revision"], 1);
    assert_eq!(result["stale"], false);
    assert_eq!(
        call(
            &baak,
            "list",
            json!({"spec":"shop/orders#ceiling","node":"service:ledger"})
        )
        .await["total"],
        1
    );
    assert_eq!(
        call(&baak, "list", json!({"node":"service:another"})).await["total"],
        0
    );

    write(&workspace.0, "unrelated.md", "Not consulted by the review.");
    assert_eq!(call(&baak, "get", json!({"id":id})).await["stale"], false);
    write(
        &workspace.0,
        "consumer.md",
        "A different file referenced by Ledger.",
    );
    assert_eq!(call(&baak, "get", json!({"id":id})).await["stale"], true);
    write(
        &workspace.0,
        "consumer.md",
        "The ledger posts accepted orders.",
    );
    assert_eq!(call(&baak, "get", json!({"id":id})).await["stale"], false);
    store_spec(spec("Every order MUST obey a single ceiling.", 2)).await;
    assert_eq!(call(&baak, "get", json!({"id":id})).await["stale"], true);
    let refreshed = call(&baak, "rerun", json!({"id":id})).await;
    assert_eq!(
        refreshed["runs"][0]["snapshot"]["hash"],
        refreshed["runs"][1]["snapshot"]["hash"]
    );
    assert_ne!(
        refreshed["runs"][0]["context"]["normativeHash"],
        refreshed["runs"][1]["context"]["normativeHash"]
    );
}

#[test]
fn test_count_uses_whole_numbers() {
    assert!(!super::findings::unexecuted_test("Ran 10 tests in 0.5s"));
    assert!(super::findings::unexecuted_test("Ran 0 tests in 0.5s"));
}

//! Canvas writes under concurrency: two (or more) `Baak` over the same SQLite file, as two agents would.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::{Baak, WriteMeta};

fn meta(by: &str) -> WriteMeta {
    WriteMeta {
        by: Some(by.into()),
        session: Some(format!("s-{by}")),
        ..Default::default()
    }
}

fn doc(title: &str) -> Value {
    json!({"versao": 1, "titulo": title, "blocos": [{"id": "intro", "tipo": "markdown", "texto": "Olá"}]})
}

/// `n` independent engines on one database file (the project is created through the first one).
async fn engines(n: usize) -> (Vec<Arc<Baak>>, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let url = format!("sqlite:{}", dir.path().join("baak.db").display());
    let mut out = Vec::new();
    for _ in 0..n {
        let store = baak_store::open(&url, Default::default()).await.unwrap();
        out.push(Arc::new(Baak::new(store)));
    }
    out[0]
        .create_project("demo", Some(dir.path().to_str().unwrap()), None)
        .await
        .unwrap();
    (out, dir)
}

#[tokio::test]
async fn canvas_reads_filter_tags_and_sections_in_document_order() {
    let (baaks, _dir) = engines(1).await;
    let node = baaks[0]
        .add_node(
            "demo",
            baak_core::ops::NewNode {
                kind: "concept".into(),
                title: "Filtro".into(),
                summary: "Nó citado.".into(),
                sources: vec![baak_core::sources::parse_short("conversa:teste").unwrap()],
                no_domain: true,
                ..Default::default()
            },
            &meta("a"),
        )
        .await
        .unwrap();
    let doc = json!({"versao": 1, "titulo": "Seções", "tags": ["alpha"], "nos": [node.id],
    "secoes": [
        {"id": "primeira", "titulo": "Primeira", "blocos": [{"id": "a", "tipo": "markdown", "texto": "A"}]},
        {"id": "segunda", "titulo": "Segunda", "blocos": [{"id": "b", "tipo": "markdown", "texto": "B"}]}
    ]});
    baaks[0]
        .canvas_create("demo", &doc, Some("secoes"), &meta("a"), false)
        .await
        .unwrap();
    let listed = baaks[0]
        .canvas_list("demo", None, &["alpha".into()])
        .await
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert!(
        baaks[0]
            .canvas_list("demo", None, &["beta".into()])
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        baaks[0]
            .canvas_list("demo", Some(&node.id), &["alpha".into()])
            .await
            .unwrap()
            .len(),
        1
    );
    assert!(
        baaks[0]
            .canvas_list("demo", Some("concept:ausente"), &[])
            .await
            .unwrap()
            .is_empty()
    );
    let selected = baaks[0]
        .canvas_get(
            "demo",
            "secoes",
            &["segunda".into(), "primeira".into(), "segunda".into()],
        )
        .await
        .unwrap();
    assert_eq!(selected["secoes"][0]["id"], "primeira");
    assert_eq!(selected["secoes"][1]["id"], "segunda");
    assert_eq!(selected["secoes"].as_array().unwrap().len(), 2);
    assert!(
        baaks[0]
            .canvas_get("demo", "secoes", &["inexistente".into()])
            .await
            .is_err()
    );
    baaks[0]
        .write("demo", &meta("a"), false, |graph, _| {
            let node = graph.node_mut(&node.id).unwrap();
            node.cycle.status = baak_core::Status::Suspect;
            node.cycle.divergences.push("fonte alterada".into());
            Ok(())
        })
        .await
        .unwrap();
    let selected = baaks[0]
        .canvas_get("demo", "secoes", &["primeira".into()])
        .await
        .unwrap();
    assert_eq!(selected["apoioSuspeito"][0]["id"], node.id);
    assert_eq!(
        selected["apoioSuspeito"][0]["divergencias"][0],
        "fonte alterada"
    );
}

#[tokio::test]
async fn canvas_export_returns_section_markdown_and_rejects_other_formats() {
    let (baaks, _dir) = engines(1).await;
    let doc = json!({"versao": 1, "titulo": "Teste", "secoes": [
        {"id": "one", "titulo": "Uma", "blocos": [{"id": "a", "tipo": "markdown", "texto": "Olá"}]}
    ]});
    baaks[0]
        .canvas_create("demo", &doc, Some("teste"), &meta("a"), false)
        .await
        .unwrap();
    let output = baaks[0]
        .canvas_export(
            "demo",
            "teste",
            "md",
            Some("one"),
            Some("https://baak.example/"),
        )
        .await
        .unwrap();
    assert!(output["markdown"].as_str().unwrap().starts_with("## Uma"));
    assert!(
        output["markdown"]
            .as_str()
            .unwrap()
            .contains("https://baak.example/index.html#c=teste&secao=one")
    );
    assert!(
        baaks[0]
            .canvas_export("demo", "teste", "pdf", None, None)
            .await
            .is_err()
    );
}

fn deep_fixture(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/canvas/deep")
        .join(format!("{name}.json"));
    // the fixtures use the legacy node types; the Rust graph names them in English
    let text = std::fs::read_to_string(path)
        .unwrap()
        .replace("servico:", "service:")
        .replace("regra-negocio:", "business-rule:");
    serde_json::from_str(&text).unwrap()
}

/// A deep collection from draft to reviewed, and back to stale when a page changes.
#[tokio::test]
async fn canvas_deep_reports_progress_and_effective_state() {
    let (baaks, dir) = engines(1).await;
    let baak = &baaks[0];
    for (id, title) in [
        ("service:shop-wallet", "Shop Wallet"),
        ("business-rule:saque-exige-kyc", "Saque exige KYC"),
    ] {
        let (kind, _) = id.split_once(':').unwrap();
        baak.add_node(
            "demo",
            baak_core::ops::NewNode {
                id: Some(id.into()),
                kind: kind.into(),
                title: title.into(),
                summary: "Nó citado.".into(),
                sources: vec![baak_core::sources::parse_short("conversa:teste").unwrap()],
                no_domain: true,
                ..Default::default()
            },
            &meta("a"),
        )
        .await
        .unwrap();
    }
    let docs = dir
        .path()
        .join("docs/documentacao-tecnica-da-plataforma-shop");
    std::fs::create_dir_all(&docs).unwrap();
    std::fs::write(docs.join("index.md"), "# Plataforma\n").unwrap();

    baak.canvas_create(
        "demo",
        &deep_fixture("indice"),
        Some("deep-indice"),
        &meta("a"),
        false,
    )
    .await
    .unwrap();
    let report = baak.canvas_deep("demo", "deep-indice").await.unwrap();
    assert_eq!(report["effectiveState"], "rascunho");
    assert_eq!(
        report["canReview"], false,
        "the pages do not exist yet: {report}"
    );
    assert_eq!(report["missingPages"].as_array().unwrap().len(), 3);

    for n in 1..=3 {
        baak.canvas_create(
            "demo",
            &deep_fixture(&format!("n{n}")),
            Some(&format!("deep-n{n}")),
            &meta("a"),
            false,
        )
        .await
        .unwrap();
    }
    let report = baak.canvas_deep("demo", "deep-indice").await.unwrap();
    assert_eq!(report["canReview"], true, "{report}");
    assert_eq!(report["byLevel"]["2"], json!(["n2"]));
    assert_eq!(report["claimsByNature"]["observada"], 2);
    assert_eq!(report["openFindings"][0]["id"], "ach1");

    let mut dd = baak.canvas("demo", "deep-indice").await.unwrap()["documentacao"].clone();
    dd["estado"] = json!("revisado");
    let written = baak
        .canvas_update(
            "demo",
            "deep-indice",
            &json!({"documentacao": dd}),
            Some(1),
            false,
            &meta("a"),
            false,
        )
        .await
        .unwrap();
    assert_eq!(
        written.canvas["documentacao"]["registro"]["revisaoIndice"],
        2
    );
    assert_eq!(
        baak.canvas_deep("demo", "deep-indice").await.unwrap()["effectiveState"],
        "revisado"
    );

    baak.canvas_update(
        "demo",
        "deep-n2",
        &json!({"descricao": "mudou"}),
        Some(1),
        false,
        &meta("a"),
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        baak.canvas_deep("demo", "deep-indice").await.unwrap()["effectiveState"],
        "revisao-desatualizada"
    );

    let not_index = baak.canvas_deep("demo", "deep-n1").await.unwrap_err();
    assert_eq!(not_index.code, "DEEP_NAO_E_INDICE");
    assert!(not_index.hint.unwrap().contains("deep-indice"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_task_links_preserve_both_canvas_tags() {
    for round in 0..24 {
        let (baaks, _dir) = engines(2).await;
        baaks[0]
            .canvas_create("demo", &doc("Base"), Some("alvo"), &meta("a"), false)
            .await
            .unwrap();
        let barrier = Arc::new(tokio::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for (i, baak) in baaks.iter().enumerate() {
            let baak = baak.clone();
            let barrier = barrier.clone();
            handles.push(tokio::spawn(async move {
                let request = baak_core::tasks::LinkRequest {
                    canvases: vec!["alvo".into()],
                    ..Default::default()
                };
                barrier.wait().await;
                baak.task_link("demo", &format!("t{i}"), &request, &meta("agent"), false)
                    .await
            }));
        }
        for handle in handles {
            handle.await.unwrap().unwrap().unwrap();
        }
        let canvas = baaks[0].canvas("demo", "alvo").await.unwrap();
        let tags = canvas["tags"].as_array().unwrap();
        for task in ["task-t0", "task-t1"] {
            assert!(
                tags.iter().any(|tag| tag == task),
                "round {round}: {canvas}"
            );
        }
        let (graph, _) = baaks[0].graph("demo").await.unwrap();
        assert!(graph.tasks.contains_key("t0") && graph.tasks.contains_key("t1"));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_updates_of_one_canvas_one_wins_the_other_conflicts() {
    for round in 0..8 {
        let (baaks, _dir) = engines(2).await;
        let created = baaks[0]
            .canvas_create("demo", &doc("Base"), Some("alvo"), &meta("a"), false)
            .await
            .unwrap();
        assert_eq!(created.canvas["revisao"], 1);
        let mut handles = Vec::new();
        for (i, baak) in baaks.iter().enumerate() {
            let baak = baak.clone();
            handles.push(tokio::spawn(async move {
                baak.canvas_update(
                    "demo",
                    "alvo",
                    &json!({"titulo": format!("Titulo {i}")}),
                    Some(1),
                    false,
                    &meta(&format!("agente{i}")),
                    false,
                )
                .await
            }));
        }
        let mut results = Vec::new();
        for h in handles {
            results.push(h.await.unwrap());
        }
        let ok: Vec<_> = results.iter().filter(|r| r.is_ok()).collect();
        let failed: Vec<_> = results.iter().filter_map(|r| r.as_ref().err()).collect();
        assert_eq!(
            ok.len(),
            1,
            "round {round}: exactly one write wins: {results:?}"
        );
        assert_eq!(failed.len(), 1, "round {round}");
        assert_eq!(failed[0].code, "CANVAS_REVISAO_CONFLITANTE");
        assert!(
            failed[0].message.contains("the current one is 2"),
            "{}",
            failed[0].message
        );
        let stored = baaks[0].canvas("demo", "alvo").await.unwrap();
        assert_eq!(stored["revisao"], 2);
        // the loser did not leave a trace: one snapshot (revision 1), one update in the history
        assert_eq!(
            baaks[0].canvas_snapshots("demo", "alvo").await.unwrap(),
            vec![1]
        );
        assert_eq!(stored["historico"].as_array().unwrap().len(), 2);
        let updates = baaks[0]
            .store()
            .journal("demo", 50)
            .await
            .unwrap()
            .into_iter()
            .filter(|j| j.operation == "update")
            .count();
        assert_eq!(updates, 1, "round {round}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_creates_of_different_canvases_all_land() {
    let (baaks, _dir) = engines(6).await;
    let mut handles = Vec::new();
    for (i, baak) in baaks.iter().enumerate() {
        let baak = baak.clone();
        handles.push(tokio::spawn(async move {
            baak.canvas_create(
                "demo",
                &doc(&format!("Canvas {i}")),
                Some(&format!("canvas-{i}")),
                &meta(&format!("agente{i}")),
                false,
            )
            .await
        }));
    }
    for h in handles {
        h.await.unwrap().unwrap();
    }
    assert_eq!(baaks[0].canvases("demo").await.unwrap().len(), 6);
    let creates = baaks[0]
        .store()
        .journal("demo", 50)
        .await
        .unwrap()
        .into_iter()
        .filter(|j| j.operation == "create")
        .count();
    assert_eq!(creates, 6);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_create_of_the_same_id_one_wins() {
    let (baaks, _dir) = engines(2).await;
    let mut handles = Vec::new();
    for (i, baak) in baaks.iter().enumerate() {
        let baak = baak.clone();
        handles.push(tokio::spawn(async move {
            baak.canvas_create(
                "demo",
                &doc(&format!("Canvas {i}")),
                Some("mesmo"),
                &meta(&format!("agente{i}")),
                false,
            )
            .await
        }));
    }
    let mut results = Vec::new();
    for h in handles {
        results.push(h.await.unwrap());
    }
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    let loser = results.iter().find_map(|r| r.as_ref().err()).unwrap();
    assert_eq!(loser.code, "CANVAS_JA_EXISTE");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn update_and_remove_race_does_not_resurrect_or_lose() {
    let (baaks, _dir) = engines(2).await;
    baaks[0]
        .canvas_create("demo", &doc("Base"), Some("alvo"), &meta("a"), false)
        .await
        .unwrap();
    let (a, b) = (baaks[0].clone(), baaks[1].clone());
    let upd = tokio::spawn(async move {
        a.canvas_update(
            "demo",
            "alvo",
            &json!({"descricao": "nova"}),
            Some(1),
            false,
            &meta("a"),
            false,
        )
        .await
        .map(|_| ())
    });
    let rem = tokio::spawn(async move {
        b.canvas_remove("demo", "alvo", Some(1), &meta("b"))
            .await
            .map(|_| ())
    });
    let (u, r) = (upd.await.unwrap(), rem.await.unwrap());
    assert!(u.is_ok() ^ r.is_ok(), "exactly one wins: {u:?} {r:?}");
    let exists = baaks[0].canvas("demo", "alvo").await.is_ok();
    assert_eq!(exists, u.is_ok());
    if r.is_ok() {
        assert!(
            baaks[0]
                .canvas_snapshots("demo", "alvo")
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(u.unwrap_err().code, "CANVAS_NAO_ENCONTRADO");
    } else {
        assert_eq!(r.unwrap_err().code, "CANVAS_REVISAO_CONFLITANTE");
    }
}

#[tokio::test]
async fn a_write_is_one_commit_with_snapshot_and_journal() {
    let (baaks, _dir) = engines(1).await;
    let baak = &baaks[0];
    let before = baak.project("demo").await.unwrap().revision;
    baak.canvas_create("demo", &doc("Base"), Some("alvo"), &meta("a"), false)
        .await
        .unwrap();
    assert_eq!(baak.project("demo").await.unwrap().revision, before + 1);
    baak.canvas_update(
        "demo",
        "alvo",
        &json!({"descricao": "x"}),
        Some(1),
        false,
        &meta("a"),
        false,
    )
    .await
    .unwrap();
    assert_eq!(baak.project("demo").await.unwrap().revision, before + 2);
    assert_eq!(baak.canvas_snapshots("demo", "alvo").await.unwrap(), vec![1]);
    let journal = baak.store().journal("demo", 5).await.unwrap();
    assert_eq!(journal[0].operation, "update");
    assert_eq!(journal[0].extra["fields"], json!(["descricao"]));
    // a no-op patch writes nothing and does not move the revision
    let same = baak
        .canvas_update(
            "demo",
            "alvo",
            &json!({"descricao": "x"}),
            Some(2),
            false,
            &meta("a"),
            false,
        )
        .await
        .unwrap();
    assert!(!same.changed);
    assert_eq!(baak.project("demo").await.unwrap().revision, before + 2);
}

#[tokio::test]
async fn snapshots_keep_the_ten_most_recent_and_remove_drops_them_all() {
    let (baaks, _dir) = engines(1).await;
    let baak = &baaks[0];
    baak.canvas_create("demo", &doc("Base"), Some("alvo"), &meta("a"), false)
        .await
        .unwrap();
    for rev in 1..=13u64 {
        baak.canvas_update(
            "demo",
            "alvo",
            &json!({"descricao": format!("d{rev}")}),
            Some(rev),
            false,
            &meta("a"),
            false,
        )
        .await
        .unwrap();
    }
    let mut snaps = baak.canvas_snapshots("demo", "alvo").await.unwrap();
    snaps.sort_unstable();
    assert_eq!(snaps, (4..=13).collect::<Vec<u64>>());
    // stale revision on remove: the same error as update, with the current revision
    let e = baak
        .canvas_remove("demo", "alvo", Some(3), &meta("a"))
        .await
        .unwrap_err();
    assert_eq!(e.code, "CANVAS_REVISAO_CONFLITANTE");
    assert!(e.message.contains("the current one is 14"), "{}", e.message);
    baak.canvas_remove("demo", "alvo", Some(14), &meta("a"))
        .await
        .unwrap();
    assert!(
        baak.canvas_snapshots("demo", "alvo")
            .await
            .unwrap()
            .is_empty()
    );
    assert!(baak.canvas("demo", "alvo").await.is_err());
}

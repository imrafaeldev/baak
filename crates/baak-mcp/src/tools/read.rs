//! Read tools: briefing, search, node/relations views, journal, health and measurement series.

use baak_core::BaakError;
use baak_engine::{NeighborOptions, PendingOptions, SearchOptions};
use baak_engine::response::ReadOptions;
use serde_json::{Value, json};

use crate::{Server, arg, conditional_props, economy_props, merge, page_props, required, strings, tool};

pub fn tools() -> Vec<Value> {
    vec![
        tool("baak_projects", "Projects and session default. linkedOnly returns names/revisions for default and allowed context peers.", json!({"linkedOnly":{"type":"boolean"}}), &[]),
        tool(
            "baak_context",
            "Active facts and edges, quarantine alerts, gaps. failedAttempts lists what already failed around the request: read it before repeating. Give query, files (checks hashes), task or group. task also returns work (the Work item: linked Changes, next step and blockers of the featured one, knowledge to review, latest sessions, viewer url), summarized before the nodes when the budget is short (truncated.work). Reuse etag via ifNoneMatch. delta on both calls uses prior zero-based array indexes. also reads authorized projects by query/group only. adaptive uses ratings. selection (1 to 5 node ids) returns instead the question package of the viewer: objects, recorded path, sources with state, revision, gaps, prompt and link; pass question, and since (consultedAt of an earlier package) to mark what changed. Local attention alerts include review evidence and revision. For more investigations, pass the same selectors to baak_review_queue. Acquire explicitly with baak_review_acquire.",
            json!({"query":{"type":"string"},"task":{"type":"string"},"files":{"type":"array","items":{"type":"string"}},"budget":{"type":"integer","minimum":500,"maximum":20000},"group":{"type":"string","description":"domain/tag or group from health"},"also":{"type":"array","items":{"type":"string"},"maxItems":3},"delta":{"type":"boolean"},"adaptive":{"type":"boolean"},"ifNoneMatch":{"type":"string"},"selection":{"type":"array","items":{"type":"string"},"minItems":1,"maxItems":5},"question":{"type":"string"},"since":{"type":"string"}}),
            &[],
        ),
        tool(
            "baak_review_queue",
            "Preview the project review queue with causes, sources, dependencies and revisions. Reuse the same filters with nextCursor. This tool does not acquire or renew reservations.",
            merge(json!({"query":{"type":"string"},"files":{"type":"array","items":{"type":"string"}},"task":{"type":"string"},"group":{"type":"string"},"windowDays":{"type":"integer","minimum":0,"maximum":365}}), page_props()),
            &[],
        ),
        tool(
            "baak_review_acquire",
            "Acquire an investigation for the id and revision returned by baak_context or baak_review_queue. Pass session or use BAAK_SESSION. If acquired is false, read the current queue before retrying.",
            json!({"id":{"type":"string"},"revision":{"type":"integer","minimum":0},"session":{"type":"string"}}),
            &["id", "revision"],
        ),
        tool(
            "baak_search",
            "Rank nodes and canvases (and, when natures lists them, Work items, Changes, requirements and evidence; an exact id comes first). Inactive hits expose only alerts unless statuses is explicit. Use fields and limit/cursor. Modes lexical, hybrid or auto. saved (a saved query id) re-runs it instead, with revision and calculadoEm; save ({id?, titulo}) stores this search as a saved query and runs it.",
            merge(
                merge(
                    json!({"query": {"type": "string"}, "types": {"type": "array", "items": {"type": "string"}}, "tags": {"type": "array", "items": {"type": "string"}}, "domains": {"type": "array", "items": {"type": "string"}}, "includeObsolete": {"type": "boolean"}, "mode": {"type": "string", "enum": ["lexical", "hybrid", "auto"]},
                           "natures": {"type": "array", "items": {"type": "string", "enum": ["node", "canvas", "task", "change", "requirement", "evidence"]}, "description": "default node and canvas; task (Work item), change, requirement and evidence only when listed"}, "repos": {"type": "array", "items": {"type": "string"}}, "statuses": {"type": "array", "items": {"type": "string", "enum": ["active", "expired", "suspect", "obsolete"]}}, "authors": {"type": "array", "items": {"type": "string"}}, "task": {"type": "string"},
                           "saved": {"type": "string"}, "save": {"type": "object", "properties": {"id": {"type": "string"}, "titulo": {"type": "string"}}, "required": ["titulo"]}}),
                    economy_props(),
                ),
                page_props(),
            ),
            &[],
        ),
        tool(
            "baak_show",
            "Nó ou aresta (id from|type|to) completo: fontes, ciclo, proveniência e, no nó, relações. Toda resposta traz o 'etag' do conteúdo gravado: guarde-o e passe em 'ifNoneMatch' ao reler (devolve só {unchanged: true, etag} se nada mudou). Leitura econômica: fields, format e maxChars.",
            merge(merge(json!({"id": {"type": "string"}}), economy_props()), conditional_props()),
            &["id"],
        ),
        tool(
            "baak_neighbors",
            "Active paths up to depth 3. Use includeObsolete for investigation including inactive paths. Page by node. With 'to': the recorded paths between id and to (up to 3 hops and 5 paths, each step with verb, sense and inverse reading), the verbs that may connect them and the gaps.",
            merge(merge(json!({"id": {"type": "string"}, "to": {"type": "string"}, "depth": {"type": "integer"}, "relation": {"type": "array", "items": {"type": "string"}, "description": "só arestas destes tipos"}, "minProximity": {"type": "number", "minimum": 0, "maximum": 1}, "includeObsolete": {"type": "boolean"}}), economy_props()), page_props()),
            &["id"],
        ),
        tool(
            "baak_references",
            "Who cites a node, canvas, Change, capability or capability#requirement: canvases, requirements, Changes, work items and evidence, each with the citing field (via). Graph edges stay in baak_neighbors.",
            json!({"id": {"type": "string"}, "kind": {"type": "string", "enum": ["node", "canvas", "change", "capability", "requirement"], "description": "only when the id matches more than one kind"}}),
            &["id"],
        ),
        tool(
            "baak_pending",
            "Itens a revisar (vencidos) ou suspeitos, suspeitos primeiro; sem filtros, inclui no fim o que Changes concluídas deixaram para revisar (nature review, origin.change, reason, file). Leitura econômica: fields, format e páginas por limit/cursor.",
            merge(merge(json!({"windowDays": {"type": "integer", "minimum": 0, "description": "inclui também os ativos que vencem em até N dias"}, "type": {"type": "array", "items": {"type": "string"}, "description": "tipos de nó ou de relação"}, "tag": {"type": "array", "items": {"type": "string"}}, "task": {"type": "string"}, "repo": {"type": "array", "items": {"type": "string"}}, "domain": {"type": "array", "items": {"type": "string"}}, "by": {"type": "array", "items": {"type": "string"}, "description": "só itens escritos por estes agentes"}}), economy_props()), page_props()),
            &[],
        ),
        tool("baak_stats", "Counts by type, status and domain.", json!({}), &[]),
        tool(
            "baak_journal",
            "Most recent writes. With 'object': only its events ('journal', newest first, 'followed' says which ids). A node id also brings its relations added, changed and removed between 'since' and 'until' (ISO or 7d/30d), its own events and the stretch the journal does not cover ('unrecorded'); an edge id (from|type|to) or a Change id, its own events; capability#requirement, the events of the Changes with a delta on it and of the nodes it cites.",
            json!({"limit": {"type": "integer"}, "object": {"type": "string"}, "since": {"type": "string"}, "until": {"type": "string"}}),
            &[],
        ),
        tool(
            "baak_about_file",
            "Nós, arestas e canvases que citam um arquivo ou diretório, com o estado atual de cada fonte (ok, moved, changed, removed, unavailable). 'path' é 'repo/caminho' ou relativo à raiz do projeto; 'lines' (ex.: '40-80') põe antes as citações desse trecho. Leitura pura.",
            json!({"path": {"type": "string"}, "repo": {"type": "string"}, "lines": {"type": "string", "description": "trecho, como '40-80'"}}),
            &["path"],
        ),
        tool(
            "baak_measurements",
            "Metric series per target. Active carriers by default. Conflicting observations are listed separately and excluded from aggregates.",
            json!({"metric": {"type": "string"}, "targets": {"type": "array", "items": {"type": "string"}}, "task": {"type": "string"}, "environments": {"type": "array", "items": {"type": "string"}}, "conditions": {"type": "object", "additionalProperties": {"type": "string"}}, "since": {"type": "string"}, "until": {"type": "string"}, "includeObsolete": {"type": "boolean"}}),
            &["metric"],
        ),
        tool(
            "baak_changes",
            "What changed in a period (default: last 7 days): counts by operation/type/domain and the items touched. Filters: domains, tasks, by, natures, operations.",
            json!({"since": {"type": "string", "description": "ISO date or 24h/7d/30d"}, "until": {"type": "string"},
                   "domains": {"type": "array", "items": {"type": "string"}}, "tasks": {"type": "array", "items": {"type": "string"}},
                   "by": {"type": "array", "items": {"type": "string"}}, "natures": {"type": "array", "items": {"type": "string"}},
                   "operations": {"type": "array", "items": {"type": "string"}}}),
            &[],
        ),
        tool("baak_session", "Auditoria do que uma sessão de agente escreveu (ou declarou como nada a registrar). Sem 'session', usa a sessão deste servidor ($BAAK_SESSION).", json!({"session": {"type": "string"}}), &[]),
        tool("baak_health", "Health, evidence, contradictions, emerging groups and review backlog.", json!({}), &[]),
    ]
}

/// Runs one of this area's tools; `None` when `name` is not one of them.
pub async fn call(server: &Server, p: &str, name: &str, args: &Value) -> Option<Result<Value, BaakError>> {
    let baak = &server.baak;
    let r = async {
        Ok::<Option<Value>, BaakError>(Some(match name {
                "baak_projects" => server.projects_overview(arg(args,"linkedOnly")?.unwrap_or(false)).await?,
            "baak_context" if args.get("selection").is_some_and(|v| !v.is_null()) => {
                    // agentes/delegacao#pacote-da-selecao: the same package as the viewer's "Ask an agent"
                    let selection: Vec<String> = required(args, "selection")?;
                    let since = match arg::<String>(args, "since")? {
                        None => None,
                        Some(v) => Some(baak_core::time::parse(v.trim()).map_err(|_| {
                            BaakError::invalid(format!("invalid instant: {v:?}")).at("since").hint("use the consultedAt of the earlier package")
                        })?),
                    };
                    baak.handoff(p, &selection, arg::<String>(args, "question")?.as_deref(), since).await?
                }
            "baak_context" => {
                    let query: String = arg(args, "query")?.unwrap_or_default();
                    let files: Vec<String> = arg(args, "files")?.unwrap_or_default();
                    let task: Option<String> = arg(args, "task")?;
                    let options = baak_engine::ContextOptions {
                        group: arg(args, "group")?,
                        also: arg(args, "also")?.unwrap_or_default(),
                        adaptive: arg(args, "adaptive")?.unwrap_or(false),
                        delta: arg(args, "delta")?.unwrap_or(false),
                        if_none_match: arg(args, "ifNoneMatch")?,
                    };
                    baak.read_context_with(p, &query, &files, task.as_deref(), arg(args, "budget")?.unwrap_or(3000), &options).await?
                }
                "baak_review_queue" => {
                    let query = arg::<String>(args, "query")?.unwrap_or_default();
                    let files = arg::<Vec<String>>(args, "files")?.unwrap_or_default();
                    let group = arg::<String>(args, "group")?;
                    let queue = baak_engine::ReviewQueueContext {
                        task: arg(args, "task")?,
                        window_days: arg::<u32>(args, "windowDays")?.unwrap_or(7).min(365),
                        ..Default::default()
                    };
                    baak.read_review_queue(p, &queue, &query, &files, group.as_deref(), &ReadOptions::from_args(args)?).await?
                }
                "baak_review_acquire" => {
                    let session = arg::<String>(args, "session")?.or_else(|| server.env.session.clone())
                        .ok_or_else(|| BaakError::invalid("pass session or set BAAK_SESSION").at("session"))?;
                    let lease = baak.acquire_review(p, &required::<String>(args, "id")?, required(args, "revision")?, &session).await?;
                    json!({"acquired": lease.is_some(), "lease": lease})
                }
                // grafo-conhecimento/consultas#consulta-salva: the same Baak::run_query as GET /queries/{id}/run and `baak query run`
                "baak_search" if args.get("saved").is_some_and(|v| !v.is_null()) => {
                    baak.run_query(p, &required::<String>(args, "saved")?).await?
                }
                "baak_search" if args.get("save").is_some_and(|v| !v.is_null()) => {
                    let save = &args["save"];
                    let pick = |k: &str| args.get(k).cloned().unwrap_or(Value::Null);
                    let body = json!({"id": save["id"], "titulo": save["titulo"], "termos": pick("query"), "naturezas": pick("natures"),
                        "filtros": {"types": pick("types"), "tags": pick("tags"), "domains": pick("domains"), "statuses": pick("statuses"),
                            "repos": pick("repos"), "authors": pick("authors"), "task": pick("task"), "obsolete": pick("includeObsolete"), "mode": pick("mode")}});
                    let body = strip_nulls(body);
                    let meta = server.meta(args)?;
                    let saved = baak.save_query(p, body, meta.by.as_deref()).await?;
                    baak.run_query(p, &saved.id).await?
                }
                "baak_search" => {
                    let query: String = required(args, "query")?;
                    let read = ReadOptions::from_args(args)?;
                    let options: SearchOptions = serde_json::from_value(args.clone())
                        .map_err(|e| BaakError::invalid(e.to_string()))?;
                    baak.read_search(p, &query, options, &read).await?
                }
                "baak_show" => {
                    let read = ReadOptions::from_args(args)?;
                    let id: String = required(args, "id")?;
                    baak.read_item(p, &id, &read, server.env.session.as_deref()).await?
                }
                "baak_references" => {
                    let kind: Option<String> = arg(args, "kind")?;
                    baak.references(p, &required::<String>(args, "id")?, kind.as_deref()).await?
                }
                "baak_neighbors" if args.get("to").is_some_and(|v| !v.is_null()) => {
                    // visualizador/selecao#caminho-entre-dois
                    baak.paths(p, &required::<String>(args, "id")?, &required::<String>(args, "to")?, arg(args, "depth")?).await?
                }
                "baak_neighbors" => {
                    let read = ReadOptions::from_args(args)?;
                    let options = NeighborOptions {
                        depth: arg(args, "depth")?.unwrap_or(1u32).min(3),
                        relations: strings(args, "relation")?,
                        min_proximity: arg(args, "minProximity")?.unwrap_or(0.0),
                        include_obsolete: arg(args, "includeObsolete")?.unwrap_or(false),
                    };
                    baak.read_neighbors(p, &required::<String>(args, "id")?, &options, &read).await?
                }
                "baak_pending" => {
                    let read = ReadOptions::from_args(args)?;
                    let options = PendingOptions {
                        window_days: arg(args, "windowDays")?.unwrap_or(0),
                        types: strings(args, "type")?,
                        tags: strings(args, "tag")?,
                        task: arg(args, "task")?,
                        repos: strings(args, "repo")?,
                        domains: strings(args, "domain")?,
                        by: strings(args, "by")?,
                    };
                    baak.read_pending(p, &options, &read).await?
                }
                "baak_stats" => json!(baak.stats(p).await?),
                "baak_journal" => match arg::<String>(args, "object")? {
                    // grafo-conhecimento/confianca#mudancas-no-periodo
                    Some(object) => {
                        let now = baak_core::time::now();
                        let bound = |k: &str| -> Result<Option<baak_core::time::Timestamp>, BaakError> {
                            match arg::<String>(args, k)? {
                                None => Ok(None),
                                Some(v) => baak_core::time::period_bound(&v, k == "until", now).map(Some).map_err(|e| e.at(k)),
                            }
                        };
                        let limit = arg(args, "limit")?.unwrap_or(500u32).min(5000) as usize;
                        baak.object_journal_view(p, &object, bound("since")?, bound("until")?, limit).await?
                    }
                    None => json!(baak.journal(p, arg(args, "limit")?.unwrap_or(30u32).min(500)).await?),
                },
                "baak_about_file" => {
                    let path: String = required(args, "path")?;
                    let repo: Option<String> = arg(args, "repo")?;
                    let lines: Option<String> = arg(args, "lines")?;
                    baak.about_file_report(p, repo.as_deref(), &path, lines.as_deref()).await?
                }
                "baak_measurements" => {
                    let query: baak_core::measurements::Query =
                        serde_json::from_value(args.clone()).map_err(|e| BaakError::invalid(e.to_string()))?;
                    json!(baak.measurements(p, &query).await?)
                }
                "baak_changes" => {
                    let now = baak_core::time::now();
                    let bound = |k: &str| -> Result<Option<baak_core::time::Timestamp>, BaakError> {
                        match arg::<String>(args, k)? {
                            None => Ok(None),
                            Some(v) => baak_core::time::period_bound(&v, k == "until", now).map(Some).map_err(|e| e.at(k)),
                        }
                    };
                    let list = |k: &str| -> Result<Vec<String>, BaakError> { Ok(arg(args, k)?.unwrap_or_default()) };
                    baak
                        .changes_summary(p, bound("since")?, bound("until")?, &list("domains")?, &list("tasks")?, &list("by")?, &list("natures")?, &list("operations")?)
                        .await?
                }
                "baak_session" => {
                    let session = arg::<String>(args, "session")?
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| server.env.session.clone())
                        .ok_or_else(|| {
                            BaakError::invalid("give the 'session' id: this server has no session of its own")
                                .at("session")
                                .hint("pass 'session' or set BAAK_SESSION on the server")
                        })?;
                    baak.session_audit(p, &session).await?
                }
                "baak_health" => baak.health(p).await?,
            _ => return Ok(None),
        }))
    }
    .await;
    r.transpose()
}

/// Drops null members (absent MCP arguments) so the saved query keeps its defaults.
fn strip_nulls(v: Value) -> Value {
    match v {
        Value::Object(o) => Value::Object(o.into_iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k, strip_nulls(v))).collect()),
        other => other,
    }
}

#[cfg(test)]
mod review_tests {
    use super::*;
    use baak_core::{Status, ops::NewNode, sources};
    use baak_engine::{Baak, WriteMeta};

    #[tokio::test]
    #[ignore = "requires the baak-store/turso feature for the SQLite fixture"]
    async fn review_consulta() {
        let server = review_server().await;
        for selector in [
            json!({"task": "triage"}),
            json!({"group": "network"}),
            json!({"query": "Router"}),
            json!({"files": ["private/review.rs"]}),
        ] {
            let mut args = selector.as_object().unwrap().clone();
            args.insert("budget".into(), json!(500));
            let context = server.call("baak_context", &json!(args)).await.unwrap();
            assert!(context.to_string().len() <= 2000);
            assert_eq!(context["reviewQueue"], "baak_review_queue");
            assert_eq!(context["nodes"], json!([]));
            assert_eq!(context["relations"], json!([]));
            assert!(!context.to_string().contains("assertion under review"));
            let first = &context["attention"][0];
            assert!(first["cause"].is_string(), "{context}");
            assert_eq!(first["evidence"][0]["path"], "private/review.rs");
            assert!(first["revision"].is_i64());
            assert!(
                first["nextAction"]
                    .as_str()
                    .unwrap()
                    .contains("baak_review_acquire")
            );
            assert_eq!(first["dependencies"], json!(["module:upstream"]));
        }

        let context = server
            .call("baak_context", &json!({"group": "network", "budget": 500}))
            .await
            .unwrap();
        assert!(context["truncated"]["attention"].as_u64().unwrap() > 0);
        let mut args = json!({"group": "network", "limit": 1});
        let mut ids = std::collections::HashSet::new();
        loop {
            let page = server.call("baak_review_queue", &args).await.unwrap();
            assert!(ids.insert(page["items"][0]["id"].as_str().unwrap().to_owned()));
            assert_eq!(page["total"], 8);
            let Some(cursor) = page.get("nextCursor") else {
                break;
            };
            args["cursor"] = cursor.clone();
        }
        assert_eq!(ids.len(), 8);
    }

    #[tokio::test]
    #[ignore = "requires the baak-store/turso feature for the SQLite fixture"]
    async fn review_cache() {
        let server = review_server().await;
        let args = json!({"group": "network", "delta": true});
        let before = server.call("baak_context", &args).await.unwrap();
        let mut conditional = args.clone();
        conditional["ifNoneMatch"] = before["etag"].clone();
        assert_eq!(
            server.call("baak_context", &conditional).await.unwrap(),
            json!({"unchanged":true,"etag":before["etag"]})
        );
        let queue = server.call("baak_review_queue", &args).await.unwrap();
        let first = &queue["items"][0];
        let acquire = json!({"id":first["id"], "revision":first["revision"]});
        let leased = server.call("baak_review_acquire", &acquire).await.unwrap();
        assert_eq!(leased["acquired"], true);
        assert_eq!(leased["lease"]["session"], "fixture-session");
        let rotation = server.baak.store().review_rotation("p").await.unwrap();
        assert_eq!(server.call("baak_review_queue", &args).await.unwrap(), queue);
        assert_eq!(
            server.call("baak_context", &conditional).await.unwrap(),
            json!({"unchanged":true,"etag":before["etag"]})
        );
        assert_eq!(
            server.baak.store().review_rotation("p").await.unwrap(),
            rotation
        );
        assert_eq!(
            server.call("baak_review_acquire", &acquire).await.unwrap()["acquired"],
            false
        );
        let mut other = acquire.clone();
        other["session"] = json!("other-agent");
        assert_eq!(
            server.call("baak_review_acquire", &other).await.unwrap()["acquired"],
            false
        );

        let delta_args =
            json!({"group":"network","delta":true,"budget":500,"ifNoneMatch":before["etag"]});
        let delta = server.call("baak_context", &delta_args).await.unwrap();
        assert_eq!(delta["deltaFrom"], before["etag"]);
        assert_eq!(delta["attention"][0], 0);

        let lease: baak_store::ReviewLease = serde_json::from_value(leased["lease"].clone()).unwrap();
        assert!(server.baak.store().release_review(&lease).await.unwrap());
        assert_eq!(
            server.call("baak_review_acquire", &other).await.unwrap()["acquired"],
            true
        );
    }

    async fn review_server() -> Server {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store);
        baak.create_project("p", None, None).await.unwrap();
        let meta = WriteMeta {
            by: Some("fixture".into()),
            ..Default::default()
        };
        for i in 0..8 {
            baak.add_node(
                "p",
                NewNode {
                    kind: "module".into(),
                    title: format!("Router {i}"),
                    summary: "assertion under review".into(),
                    sources: vec![sources::parse_short("conversation:fixture").unwrap()],
                    tags: vec!["network".into(), "task-triage".into()],
                    ..Default::default()
                },
                &meta,
            )
            .await
            .unwrap();
        }
        baak.write("p", &meta, false, |g, _| {
            for n in &mut g.nodes {
                n.sources = vec![sources::parse_short("code:workspace:private/review.rs").unwrap()];
                n.cycle.status = Status::Suspect;
                n.cycle
                    .divergences
                    .push("dependency: module:upstream".into());
            }
            Ok(())
        })
        .await
        .unwrap();
        Server::with_env(
            baak,
            std::env::current_dir().unwrap(),
            crate::Env {
                project: Some("p".into()),
                session: Some("fixture-session".into()),
                ..Default::default()
            },
        )
    }
}

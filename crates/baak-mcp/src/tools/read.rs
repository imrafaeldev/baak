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
            "Active facts and edges, quarantine alerts, gaps. Give query, files (checks hashes), task or group. task also returns work (the Work item: linked Changes, next step and blockers of the featured one, knowledge to review, latest sessions, viewer url), summarized before the nodes when the budget is short (truncated.work). Reuse etag via ifNoneMatch. delta on both calls uses prior zero-based array indexes. also reads authorized projects by query/group only. adaptive uses ratings. selection (1 to 5 node ids) returns instead the question package of the viewer: objects, recorded path, sources with state, revision, gaps, prompt and link; pass question, and since (consultedAt of an earlier package) to mark what changed.",
            json!({"query":{"type":"string"},"task":{"type":"string"},"files":{"type":"array","items":{"type":"string"}},"budget":{"type":"integer","minimum":500,"maximum":20000},"group":{"type":"string","description":"domain/tag or group from health"},"also":{"type":"array","items":{"type":"string"},"maxItems":3},"delta":{"type":"boolean"},"adaptive":{"type":"boolean"},"ifNoneMatch":{"type":"string"},"selection":{"type":"array","items":{"type":"string"},"minItems":1,"maxItems":5},"question":{"type":"string"},"since":{"type":"string"}}),
            &[],
        ),
        tool(
            "baak_search",
            "Rank nodes and canvases (and, when natures lists them, Work items, Changes, requirements and evidence; an exact id comes first). Inactive hits expose only alerts unless statuses is explicit. Use fields and limit/cursor. Modes lexical, hybrid or auto.",
            merge(
                merge(
                    json!({"query": {"type": "string"}, "types": {"type": "array", "items": {"type": "string"}}, "tags": {"type": "array", "items": {"type": "string"}}, "domains": {"type": "array", "items": {"type": "string"}}, "includeObsolete": {"type": "boolean"}, "mode": {"type": "string", "enum": ["lexical", "hybrid", "auto"]},
                           "natures": {"type": "array", "items": {"type": "string", "enum": ["node", "canvas", "task", "change", "requirement", "evidence"]}, "description": "default node and canvas; task (Work item), change, requirement and evidence only when listed"}, "repos": {"type": "array", "items": {"type": "string"}}, "statuses": {"type": "array", "items": {"type": "string", "enum": ["active", "expired", "suspect", "obsolete"]}}, "authors": {"type": "array", "items": {"type": "string"}}, "task": {"type": "string"}}),
                    economy_props(),
                ),
                page_props(),
            ),
            &["query"],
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
            "Most recent writes. With 'object' (a node id): its relations added, changed and removed between 'since' and 'until' (ISO or 7d/30d), its own events and the stretch the journal does not cover ('unrecorded').",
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
                        baak.timeline(p, &object, bound("since")?, bound("until")?).await?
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

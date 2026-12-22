//! Reads of the graph: `search`, `show`, `neighbors`, `context`, `pending`, `health`, `validate`,
//! `session`, `changes`, `measurements`, `semantics` and `stats`.

use anyhow::Result;
use clap::{Args, Subcommand};
use baak_core::BaakError;
use baak_engine::{NeighborOptions, PendingOptions, SearchMode, SearchNature, SearchOptions};

use super::{AuthorArgs, Ctx, ReadArgs, failed, key_values, print, split_list};

#[derive(Subcommand)]
pub enum Cmd {
    /// Search nodes and canvases (stems, typo tolerance, synonyms, aliases, highlighted snippet).
    #[command(alias = "buscar")]
    Search(SearchArgs),
    /// A node or an edge (`from|type|to`) in full: sources, cycle, provenance and relations.
    #[command(alias = "mostrar")]
    Show {
        id: String,
        #[command(flatten)]
        read: ReadArgs,
    },
    /// Nodes and edges within a few hops of a node.
    #[command(alias = "vizinhos")]
    Neighbors(NeighborsArgs),
    /// Who cites a node, canvas, Change, capability or capability#requirement (canvases, requirements, Changes, work items, evidence).
    #[command(alias = "referencias")]
    References {
        id: String,
        /// node, canvas, change, capability or requirement, when the id matches more than one.
        #[arg(long, alias = "tipo")]
        kind: Option<String>,
    },
    /// Briefing to start a task in one call: nodes, relations, attention and gaps.
    #[command(alias = "contexto")]
    Context(ContextArgs),
    /// Expired and suspect items (suspect first).
    #[command(alias = "pendentes")]
    Pending(PendingArgs),
    /// Graph health: authorship, review backlog, never-reviewed items, hubs and usage.
    #[command(alias = "saude")]
    Health,
    /// Checks the integrity of the graph (exits 1 on errors).
    #[command(alias = "validar")]
    Validate,
    /// Rates an item you read: useful, useless or misleading.
    #[command(alias = "util")]
    Useful(UsefulArgs),
    /// What a session wrote (or declared as nothing to record).
    #[command(alias = "sessao")]
    Session {
        /// Session id (default: $BAAK_SESSION).
        id: Option<String>,
    },
    /// What changed in a period: counts by operation, type and domain, and the items touched.
    #[command(alias = "mudancas")]
    Changes(ChangesArgs),
    /// Series of one metric over the graph, by target.
    #[command(alias = "medicoes")]
    Measurements(MeasurementsArgs),
    /// Inspect or precompute the optional embeddings cache.
    #[command(alias = "semantica")]
    Semantics {
        #[command(subcommand)]
        action: SemanticsAction,
    },
    /// Counts by type, status and domain.
    Stats,
    /// Saved queries: a search with its filters, reopened by id and computed on demand.
    #[command(alias = "consulta")]
    Query {
        #[command(subcommand)]
        action: QueryAction,
    },
    /// What a removal or a change of a node would reach, without writing anything.
    #[command(name = "what-if", alias = "e-se")]
    WhatIf(WhatIfArgs),
}

#[derive(Subcommand)]
pub enum QueryAction {
    /// Saved queries of the project.
    #[command(alias = "listar")]
    List,
    /// One saved query.
    #[command(alias = "mostrar")]
    Show { id: String },
    /// Saves a query (same id replaces it, keeping its creator).
    #[command(alias = "salvar")]
    Save(SaveQueryArgs),
    /// Computes a saved query against the current graph.
    #[command(alias = "rodar")]
    Run { id: String },
    /// Removes a saved query.
    #[command(alias = "remover")]
    Remove { id: String },
}

#[derive(Args)]
pub struct SaveQueryArgs {
    /// Title of the query.
    #[arg(long, alias = "titulo")]
    title: String,
    /// Terms of the query.
    terms: Vec<String>,
    /// Id (default: derived from the title).
    #[arg(long)]
    id: Option<String>,
    /// Only these node types (repeatable or comma separated).
    #[arg(long = "type", alias = "tipo")]
    types: Vec<String>,
    /// Domains (`no-domain`: nodes without domain).
    #[arg(long = "domain", alias = "dominio")]
    domains: Vec<String>,
    #[arg(long)]
    tag: Vec<String>,
    /// active, expired, suspect or obsolete.
    #[arg(long)]
    status: Vec<String>,
    /// node, canvas, task (Work item), change, requirement or evidence (repeatable): restricts the kind of result; without it, nodes and canvases.
    #[arg(long = "nature", alias = "natureza")]
    natures: Vec<String>,
    /// Starting node: only results within the depth of it.
    #[arg(long, alias = "partida")]
    from: Option<String>,
    /// Hops from the starting node (1 to 3).
    #[arg(long, alias = "profundidade")]
    depth: Option<u32>,
    /// Maximum of results (up to 200).
    #[arg(long, alias = "limite")]
    limit: Option<u32>,
    #[command(flatten)]
    author: AuthorArgs,
}

#[derive(Args)]
pub struct WhatIfArgs {
    /// Node to simulate.
    id: String,
    /// remove or change.
    #[arg(long, alias = "operacao", default_value = "remove")]
    operation: String,
    /// Changed fields, for a change (repeatable or comma separated).
    #[arg(long = "field", alias = "campo")]
    fields: Vec<String>,
    /// Also builds the proposal draft and validates it, still without writing.
    #[arg(long, alias = "rascunho")]
    draft: bool,
    #[command(flatten)]
    author: AuthorArgs,
}

#[derive(Args)]
pub struct SearchArgs {
    /// Terms of the query.
    #[arg(required = true)]
    terms: Vec<String>,
    /// Only these node types (repeatable or comma separated).
    #[arg(long = "type", alias = "tipo")]
    types: Vec<String>,
    #[arg(long)]
    tag: Vec<String>,
    /// Task: its tag joins the tags (an item matches a tag OR the task).
    #[arg(long, alias = "tarefa")]
    task: Option<String>,
    /// Repositories of the sources.
    #[arg(long)]
    repo: Vec<String>,
    /// Domains (`no-domain`: nodes without domain).
    #[arg(long = "domain", alias = "dominio")]
    domains: Vec<String>,
    /// active, expired, suspect or obsolete.
    #[arg(long)]
    status: Vec<String>,
    #[arg(long, alias = "incluir-obsoletos")]
    include_obsolete: bool,
    /// node, canvas, task (Work item), change, requirement or evidence (repeatable): restricts the kind of result; without it, nodes and canvases.
    #[arg(long = "nature", alias = "natureza")]
    natures: Vec<String>,
    /// Only items written by these agents.
    #[arg(long = "by", alias = "por")]
    authors: Vec<String>,
    /// lexical, hybrid or auto.
    #[arg(long, alias = "modo", default_value = "lexical")]
    mode: String,
    #[command(flatten)]
    read: ReadArgs,
}

#[derive(Args)]
pub struct NeighborsArgs {
    id: String,
    /// Hops from the node (1 to 3).
    #[arg(long, alias = "profundidade", default_value_t = 1)]
    depth: u32,
    /// Only edges of these types.
    #[arg(long = "relation", alias = "relacao")]
    relations: Vec<String>,
    /// Only edges at least this close (0 to 1).
    #[arg(long, alias = "proximidade-min", default_value_t = 0.0)]
    min_proximity: f64,
    #[arg(long, alias = "incluir-obsoletos")]
    include_obsolete: bool,
    /// Explain the recorded paths up to this node instead (up to 3 hops, 5 paths).
    #[arg(long, alias = "ate")]
    to: Option<String>,
    #[command(flatten)]
    read: ReadArgs,
}

#[derive(Args)]
pub struct ContextArgs {
    /// Text of the task (the query).
    terms: Vec<String>,
    /// Alternative to the positional terms.
    #[arg(long, alias = "consulta")]
    query: Option<String>,
    /// File you will touch: `repo/path` or a path (repeatable).
    #[arg(long = "file", alias = "arquivo")]
    files: Vec<String>,
    /// Task id: the nodes tagged task-<id> join the briefing, plus `work` (linked Changes, next step and blockers, knowledge to review, recent sessions).
    #[arg(long, alias = "tarefa")]
    task: Option<String>,
    /// Restrict to a domain or tag, optionally narrowed by /tag.
    #[arg(long)]
    group: Option<String>,
    /// Reuse the previous briefing if its etag still matches.
    #[arg(long)]
    if_none_match: Option<String>,
    /// Additional project for an authorized combined query (repeatable).
    #[arg(long)]
    also: Vec<String>,
    /// Reuse entries from this complete context JSON file.
    #[arg(long, conflicts_with_all=["if_none_match","also"])]
    previous: Option<std::path::PathBuf>,
    /// Break lexical ties using recent ratings.
    #[arg(long)]
    adaptive: bool,
    /// Estimated tokens (500 to 20000).
    #[arg(long, alias = "orcamento", default_value_t = 3000)]
    budget: usize,
}

#[derive(Args)]
pub struct PendingArgs {
    /// Also lists the active items whose review falls within N days.
    #[arg(long, alias = "janela-dias", default_value_t = 0)]
    window_days: u32,
    /// Node types or edge relations.
    #[arg(long = "type", alias = "tipo")]
    types: Vec<String>,
    #[arg(long)]
    tag: Vec<String>,
    #[arg(long, alias = "tarefa")]
    task: Option<String>,
    #[arg(long)]
    repo: Vec<String>,
    #[arg(long = "domain", alias = "dominio")]
    domains: Vec<String>,
    /// Only items written by these agents.
    #[arg(long = "by", alias = "por")]
    by: Vec<String>,
    #[command(flatten)]
    read: ReadArgs,
}

#[derive(Args)]
pub struct UsefulArgs {
    /// Node, edge or canvas read.
    id: String,
    /// useful, useless or misleading (legacy: util, inutil, enganoso).
    rating: String,
    /// Why, up to 280 characters.
    #[arg(long, alias = "motivo")]
    reason: String,
    #[command(flatten)]
    author: AuthorArgs,
}

#[derive(Args)]
pub struct ChangesArgs {
    /// Duration (24h, 7d, 2w) or ISO date (default 7d).
    #[arg(long, alias = "desde")]
    since: Option<String>,
    /// ISO date (a date without time counts to the end of the day) or duration.
    #[arg(long, alias = "ate")]
    until: Option<String>,
    #[arg(long = "domain", alias = "dominio")]
    domains: Vec<String>,
    #[arg(long = "task", alias = "tarefa")]
    tasks: Vec<String>,
    #[arg(long = "by", alias = "por")]
    by: Vec<String>,
    /// node, edge or canvas.
    #[arg(long = "nature", alias = "natureza")]
    natures: Vec<String>,
    #[arg(long = "operation", alias = "operacao")]
    operations: Vec<String>,
}

#[derive(Args)]
pub struct MeasurementsArgs {
    /// Metric id of the catalog.
    metric: String,
    /// Only these targets.
    #[arg(long = "target", alias = "alvo")]
    targets: Vec<String>,
    #[arg(long = "environment", alias = "ambiente")]
    environments: Vec<String>,
    /// Required condition `key=value` (repeatable).
    #[arg(long = "condition", alias = "condicao")]
    conditions: Vec<String>,
    /// Only measurements carried by nodes of this task.
    #[arg(long, alias = "tarefa")]
    task: Option<String>,
    /// First ISO date (inclusive).
    #[arg(long, alias = "desde")]
    since: Option<String>,
    /// Last ISO date (inclusive).
    #[arg(long, alias = "ate")]
    until: Option<String>,
    #[arg(long, alias = "incluir-obsoletos")]
    include_obsolete: bool,
}

#[derive(Subcommand)]
pub enum SemanticsAction {
    /// Situation of the semantic layer.
    #[command(alias = "situacao")]
    Status,
    /// Precomputes the vectors of the documents.
    #[command(alias = "aquecer")]
    Warm,
}

pub async fn run(ctx: &Ctx, cmd: Cmd) -> Result<()> {
    let baak = &ctx.baak;
    let p = ctx.project().await?;
    let p = p.as_str();
    match cmd {
        Cmd::Search(a) => {
            let mode = a
                .mode
                .parse::<SearchMode>()
                .map_err(|e| BaakError::invalid(e).at("mode"))?;
            let natures = split_list(&a.natures)
                .iter()
                .map(|n| {
                    n.parse::<SearchNature>()
                        .map_err(|e| BaakError::invalid(e).at("nature"))
                })
                .collect::<Result<Vec<_>, _>>()?;
            let options = SearchOptions {
                types: split_list(&a.types),
                tags: split_list(&a.tag),
                domains: split_list(&a.domains),
                include_obsolete: a.include_obsolete,
                mode,
                natures,
                repos: split_list(&a.repo),
                statuses: split_list(&a.status),
                authors: split_list(&a.authors),
                task: a.task,
                ..Default::default()
            };
            print(
                baak.read_search(p, &a.terms.join(" "), options, &a.read.options()?)
                    .await?,
            )?
        }
        Cmd::Query { action } => match action {
            QueryAction::List => print(baak.queries(p).await?)?,
            QueryAction::Show { id } => print(baak.query(p, &id).await?)?,
            QueryAction::Run { id } => print(baak.run_query(p, &id).await?)?,
            QueryAction::Remove { id } => {
                print(serde_json::json!({"removed": baak.delete_query(p, &id).await?}))?
            }
            QueryAction::Save(a) => {
                let meta = ctx.author_meta(&a.author)?;
                let mut filters = serde_json::Map::new();
                for (key, values) in [
                    ("types", &a.types),
                    ("domains", &a.domains),
                    ("tags", &a.tag),
                    ("statuses", &a.status),
                ] {
                    let list = split_list(values);
                    if !list.is_empty() {
                        filters.insert(key.into(), serde_json::json!(list));
                    }
                }
                let mut body = serde_json::json!({
                    "titulo": a.title,
                    "termos": a.terms.join(" "),
                    "naturezas": split_list(&a.natures),
                    "filtros": filters,
                });
                for (key, value) in [
                    ("id", a.id.map(serde_json::Value::from)),
                    ("partida", a.from.map(serde_json::Value::from)),
                    ("profundidade", a.depth.map(serde_json::Value::from)),
                    ("limite", a.limit.map(serde_json::Value::from)),
                ] {
                    if let Some(v) = value {
                        body[key] = v;
                    }
                }
                let saved = baak.save_query(p, body, meta.by.as_deref()).await?;
                print(saved)?
            }
        },
        Cmd::WhatIf(a) => {
            let operation = match a.operation.as_str() {
                "remove" | "remover" => "remover",
                "change" | "alterar" => "alterar",
                other => other,
            };
            let fields = split_list(&a.fields);
            if a.draft {
                let meta = ctx.author_meta(&a.author)?;
                print(baak.what_if_draft(p, &a.id, operation, &fields, &meta).await?)?
            } else {
                print(baak.what_if(p, &a.id, operation, &fields).await?)?
            }
        }
        Cmd::Show { id, read } => print(
            baak.read_item(p, &id, &read.options()?, session().as_deref())
                .await?,
        )?,
        Cmd::References { id, kind } => print(baak.references(p, &id, kind.as_deref()).await?)?,
        Cmd::Neighbors(a) if a.to.is_some() => {
            // visualizador/selecao#caminho-entre-dois: the same Baak::paths as GET /paths and baak_neighbors with `to`
            let hops = (a.depth > 1).then_some(a.depth);
            print(baak.paths(p, &a.id, a.to.as_deref().unwrap_or_default(), hops).await?)?
        }
        Cmd::Neighbors(a) => {
            let options = NeighborOptions {
                depth: a.depth.clamp(1, 3),
                relations: split_list(&a.relations),
                min_proximity: a.min_proximity,
                include_obsolete: a.include_obsolete,
            };
            print(
                baak.read_neighbors(p, &a.id, &options, &a.read.options()?)
                    .await?,
            )?
        }
        Cmd::Context(a) => {
            let mut query = a.terms.join(" ");
            if let Some(q) = a.query {
                query = format!("{query} {q}").trim().to_string();
            }
            let mut options = baak_engine::ContextOptions {
                group: a.group,
                if_none_match: a.if_none_match,
                also: a.also,
                adaptive: a.adaptive,
                delta: a.previous.is_some(),
            };
            if let Some(path) = a.previous {
                let previous = serde_json::from_reader(std::fs::File::open(path)?)?;
                options.if_none_match = Some(baak.remember_context(p, &previous)?);
            }
            print(
                baak.read_context_with(
                    p,
                    &query,
                    &split_list(&a.files),
                    a.task.as_deref(),
                    a.budget,
                    &options,
                )
                .await?,
            )?
        }
        Cmd::Pending(a) => {
            let options = PendingOptions {
                window_days: a.window_days,
                types: split_list(&a.types),
                tags: split_list(&a.tag),
                task: a.task,
                repos: split_list(&a.repo),
                domains: split_list(&a.domains),
                by: split_list(&a.by),
            };
            print(baak.read_pending(p, &options, &a.read.options()?).await?)?
        }
        Cmd::Health => print(baak.health(p).await?)?,
        Cmd::Validate => {
            let report = baak.validate(p).await?;
            let valid = report["valid"].as_bool().unwrap_or(false);
            print(report)?;
            if !valid {
                return failed();
            }
        }
        Cmd::Useful(a) => {
            let rating = match a.rating.as_str() {
                "util" => "useful",
                "inutil" => "useless",
                "enganoso" => "misleading",
                other => other,
            };
            let meta = ctx.author_meta(&a.author)?;
            print(baak.rate_item(p, &a.id, rating, &a.reason, &meta).await?)?
        }
        Cmd::Session { id } => {
            let id = id
                .filter(|s| !s.trim().is_empty())
                .or_else(session)
                .ok_or_else(|| {
                    BaakError::invalid("informe o id da sessão: não há uma em $BAAK_SESSION")
                        .at("id")
                        .hint("passe o id ou defina BAAK_SESSION")
                })?;
            print(baak.session_audit(p, &id).await?)?
        }
        Cmd::Changes(a) => {
            let now = baak_core::time::now();
            let bound = |value: &Option<String>, end: bool| -> Result<_, BaakError> {
                value
                    .as_deref()
                    .map(|v| baak_core::time::period_bound(v, end, now))
                    .transpose()
                    .map_err(|e| e.at(if end { "until" } else { "since" }))
            };
            let since = bound(&a.since, false)?;
            let until = bound(&a.until, true)?;
            print(
                baak.changes_summary(
                    p,
                    since,
                    until,
                    &split_list(&a.domains),
                    &split_list(&a.tasks),
                    &split_list(&a.by),
                    &split_list(&a.natures),
                    &split_list(&a.operations),
                )
                .await?,
            )?
        }
        Cmd::Measurements(a) => {
            let query = baak_core::measurements::Query {
                metric: a.metric,
                targets: split_list(&a.targets),
                task: a.task,
                environments: split_list(&a.environments),
                conditions: key_values(&a.conditions),
                since: a.since,
                until: a.until,
                include_obsolete: a.include_obsolete,
            };
            print(baak.measurements(p, &query).await?)?
        }
        Cmd::Semantics { action } => match action {
            SemanticsAction::Status => print(baak.semantic_status(p).await?)?,
            SemanticsAction::Warm => print(baak.warm_semantics(p).await?)?,
        },
        Cmd::Stats => print(baak.stats(p).await?)?,
    }
    Ok(())
}

fn session() -> Option<String> {
    std::env::var("BAAK_SESSION").ok().filter(|s| !s.is_empty())
}

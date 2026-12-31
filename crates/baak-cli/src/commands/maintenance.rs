//! Upkeep of the graph: `verify-sources`, `maintenance` and `extract`.

use anyhow::Result;
use clap::{Args, Subcommand};
use baak_engine::WriteMeta;
use serde_json::json;

use super::{AuthorArgs, Ctx, failed, print, split_list};

#[derive(Subcommand)]
pub enum Cmd {
    /// Marks as suspect what has a changed source, relocates moved lines and propagates the suspicion.
    #[command(alias = "verificar-fontes")]
    VerifySources {
        #[command(flatten)]
        author: AuthorArgs,
    },
    /// Upkeep: expired items, sources and validation (exits 1 on validation errors).
    #[command(alias = "manutencao")]
    Maintenance(MaintenanceArgs),
    /// Runs the structural extraction configured in the schema (endpoints, tables and events).
    #[command(alias = "extrair")]
    Extract {
        /// Only these repositories of extraction.repos (repeatable or comma separated).
        #[arg(long)]
        repo: Vec<String>,
        /// Reports without writing (needs no author).
        #[arg(long, alias = "simular")]
        dry_run: bool,
        #[command(flatten)]
        author: AuthorArgs,
    },
    /// Suggests first facts from the decision records in the repository, as a batch for `baak record`. Writes nothing.
    Suggest,
    /// Creates the anchor nodes of the services and of the documentation (idempotent).
    #[command(alias = "semear")]
    Seed {
        /// Reports without writing (needs no author).
        #[arg(long, alias = "simular")]
        dry_run: bool,
        #[command(flatten)]
        author: AuthorArgs,
    },
}

#[derive(Args)]
pub struct MaintenanceArgs {
    /// Infers the domain of the nodes without one.
    #[arg(long, alias = "inferir-dominios")]
    infer_domains: bool,
    /// Infers the phase of the Changes from the explicit `(F<n> <name>)` mention.
    #[arg(long, alias = "inferir-fases")]
    infer_phases: bool,
    /// With --infer-phases: writes (the default is to simulate).
    #[arg(long, alias = "aplicar")]
    apply: bool,
    /// Lists the likely duplicate pairs, most similar first.
    #[arg(long, alias = "duplicatas")]
    duplicates: bool,
    /// Suggests synonym groups mined from the aliases (nothing is applied).
    #[arg(long, alias = "sinonimos")]
    synonyms: bool,
    /// Minimum similarity of the pairs (default 0.75).
    #[arg(long, alias = "limiar")]
    threshold: Option<f64>,
    /// Reports without writing.
    #[arg(long, alias = "simular")]
    dry_run: bool,
    #[command(flatten)]
    author: AuthorArgs,
}

/// Who writes the upkeep: the options, else the environment; the engine fills in the rest.
fn upkeep_meta(author: &AuthorArgs) -> WriteMeta {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    WriteMeta {
        by: author.by.clone().or_else(|| env("BAAK_AGENT")).or_else(|| env("BAAK_AGENTE")),
        session: author.session.clone().or_else(|| env("BAAK_SESSION")).or_else(|| env("BAAK_SESSAO")),
        ..Default::default()
    }
}

pub async fn run(ctx: &Ctx, cmd: Cmd) -> Result<()> {
    let baak = &ctx.baak;
    let p = ctx.project().await?;
    let p = p.as_str();
    match cmd {
        Cmd::VerifySources { author } => {
            let report = baak.maintenance(p, upkeep_meta(&author).by, false).await?;
            print(report)?
        }
        Cmd::Maintenance(a) => {
            let meta = upkeep_meta(&a.author);
            if a.synonyms {
                return print(json!({"suggestedSynonyms": baak.mine_synonyms(p).await?}));
            }
            if a.infer_phases {
                let meta = WriteMeta { by: meta.by.or_else(|| Some("baak-maintenance".into())), ..meta };
                return print(baak.infer_phases(p, &meta, a.apply).await?);
            }
            if a.infer_domains {
                return print(baak.infer_domains(p, meta.by, a.dry_run).await?);
            }
            let mut report = baak.maintenance(p, meta.by.clone(), a.dry_run).await?;
            if a.duplicates {
                let threshold = a.threshold.unwrap_or(baak_core::similarity::READ_THRESHOLD);
                report["duplicates"] = json!(baak.duplicate_pairs_at(p, threshold).await?);
            }
            report["canvases"] = baak.canvas_verify(p, meta.by, a.dry_run).await?;
            let failing = report["validationErrors"].as_array().is_some_and(|e| !e.is_empty());
            print(report)?;
            if failing {
                return failed();
            }
        }
        Cmd::Extract { repo, dry_run, author } => {
            print(baak.extract(p, &split_list(&repo), dry_run, &upkeep_meta(&author)).await?)?
        }
        Cmd::Suggest => print(baak.suggest(p).await?)?,
        Cmd::Seed { dry_run, author } => {
            let meta = if dry_run { upkeep_meta(&author) } else { ctx.author_meta(&author)? };
            print(baak.seed(p, &meta, dry_run).await?)?
        }
    }
    Ok(())
}

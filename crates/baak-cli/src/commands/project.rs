//! `project list|create|add|set-root`.

use std::path::PathBuf;

use anyhow::Result;
use clap::Subcommand;

use super::{Ctx, abs, print};

#[derive(Subcommand)]
pub enum Cmd {
    /// Projects.
    #[command(alias = "projetos")]
    Project {
        #[command(subcommand)]
        command: ProjectCommand,
    },
}

#[derive(Subcommand)]
pub enum ProjectCommand {
    #[command(alias = "listar")]
    List,
    #[command(alias = "criar")]
    Create {
        name: String,
        /// Directory that local sources resolve against on this machine.
        #[arg(long, alias = "raiz")]
        root: Option<PathBuf>,
    },
    /// Registers a folder as a project named after it.
    #[command(alias = "adicionar")]
    Add { folder: PathBuf },
    #[command(alias = "raiz")]
    SetRoot {
        name: String,
        root: Option<PathBuf>,
    },
}

pub async fn run(ctx: &Ctx, cmd: Cmd) -> Result<()> {
    let Cmd::Project { command } = cmd;
    let baak = &ctx.baak;
    match command {
        ProjectCommand::List => print(baak.projects().await?)?,
        ProjectCommand::Create { name, root } => print(
            baak.create_project(&name, root.as_deref().map(abs).as_deref(), None)
                .await?,
        )?,
        ProjectCommand::Add { folder } => print(baak.add_folder(&folder).await?)?,
        ProjectCommand::SetRoot { name, root } => {
            baak.project(&name).await?;
            ctx.store
                .set_root(&name, root.as_deref().map(abs).as_deref())
                .await?;
            print(baak.project(&name).await?)?
        }
    }
    Ok(())
}

use anyhow::{Context, Result};
use clap::Parser;
use baak_engine::Baak;
use baak_store::OpenOptions;

mod commands;
mod install;

use commands::{Command, Ctx};

#[derive(Parser)]
#[command(
    name = "baak",
    version,
    about = "Knowledge graph for agents: MCP server, HTTP API and tools"
)]
struct Cli {
    /// Database URL: sqlite:<path>, libsql://<db>.turso.io (token in BAAK_DATABASE_TOKEN), postgres://…
    #[arg(long, env = "BAAK_DATABASE_URL", global = true)]
    database_url: Option<String>,
    /// Project to act on (default: the one of the working directory, as the hooks decide).
    #[arg(long, alias = "projeto", global = true)]
    project: Option<String>,
    /// Accepted and ignored: the output is JSON (indented) unless the command's product is text.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Command,
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    match run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            if let Some(exit) = e.downcast_ref::<commands::Exit>() {
                return std::process::ExitCode::from(exit.0 as u8);
            }
            // an engine error keeps its code, path and hint: agents read it as JSON
            match e.downcast_ref::<baak_core::BaakError>() {
                Some(baak) => eprintln!("{}", serde_json::to_string(baak).unwrap_or_else(|_| baak.to_string())),
                None => eprintln!("baak: {e:#}"),
            }
            std::process::ExitCode::from(1)
        }
    }
}

async fn run() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("BAAK_LOG")
                .unwrap_or_else(|_| "warn,baak=info".into()),
        )
        // stdout belongs to the MCP protocol
        .with_writer(std::io::stderr)
        .init();
    let cli = Cli::parse();
    if let Command::Setup(cmd) = &cli.command {
        return commands::setup::run(cmd, cli.database_url.clone(), cli.project.clone());
    }
    let url = cli
        .database_url
        .clone()
        .unwrap_or_else(baak_store::default_url);
    // hooks never break the agent session: a missing database yields the neutral output
    let neutral = cli.command.neutral_output();
    let store = match baak_store::open(&url, OpenOptions::from_env()).await {
        Ok(s) => s,
        Err(e) => {
            if let Some(neutral) = neutral {
                if std::env::var("BAAK_DEBUG").is_ok() {
                    eprintln!("baak: opening {url}: {e}");
                }
                print!("{neutral}");
                return Ok(());
            }
            return Err(e).with_context(|| format!("opening {url}"));
        }
    };
    let ctx = Ctx {
        baak: Baak::new(store.clone()).with_env(),
        store,
        url,
        project: cli.project.clone(),
    };
    commands::run(&ctx, cli.command).await
}

#[cfg(test)]
mod tests {
    use clap::{CommandFactory, Parser};

    use super::*;

    #[test]
    fn command_tree_is_valid_and_areas_do_not_collide() {
        Cli::command().debug_assert();
    }

    #[test]
    fn every_area_parses() {
        for args in [
            &["baak", "serve", "--addr", "127.0.0.1:0"][..],
            &["baak", "mcp"],
            &["baak", "migrate"],
            &["baak", "project", "list"],
            &["baak", "import", "data", "--dry-run"],
            &["baak", "export", "out"],
            &["baak", "search", "q", "--mode", "hybrid"],
            &["baak", "semantics", "status"],
            &["baak", "--project", "p", "pending"],
            &["baak", "hook", "start", "--host", "claude"],
            &["baak", "about", "--hook"],
            &["baak", "nothing-to-record", "--reason", "typo"],
            &["baak", "install", "--dry-run", "--targets", "claude,codex"],
            &["baak", "doctor"],
        ] {
            Cli::try_parse_from(args).unwrap_or_else(|e| panic!("{args:?}: {e}"));
        }
    }

    #[test]
    fn only_hooks_have_a_neutral_output() {
        let neutral = |args: &[&str]| Cli::try_parse_from(args).unwrap().command.neutral_output();
        assert_eq!(neutral(&["baak", "about", "--hook"]), Some(String::new()));
        assert!(neutral(&["baak", "hook", "start", "--host", "claude"]).is_some());
        assert!(neutral(&["baak", "pending"]).is_none());
        assert!(neutral(&["baak", "about", "x.rs"]).is_none());
    }
}

//! `serve`, `mcp` and `migrate`: the long-running surfaces and the schema upkeep.

use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::Result;
use clap::Subcommand;

use super::{Ctx, print};

#[derive(Subcommand)]
pub enum Cmd {
    /// Serves the HTTP API and, when built, the PWA.
    #[command(alias = "servir")]
    Serve {
        #[arg(long, env = "BAAK_ADDR", default_value = "127.0.0.1:7420")]
        addr: SocketAddr,
        /// Directory with the built PWA (default: apps/web/dist, else the installed one).
        #[arg(long, env = "BAAK_WEB_DIR")]
        web: Option<PathBuf>,
        /// Original viewer assets for the read-only imported snapshot.
        #[arg(
            long,
            env = "BAAK_SNAPSHOT_VIEWER_DIR",
            default_value = "knowledge/viewer"
        )]
        snapshot_viewer: PathBuf,
    },
    /// MCP server over stdio (configure it in the agent harness).
    Mcp,
    /// Applies pending migrations and prints the backend.
    Migrate,
}

/// The PWA to serve: the one asked for, else the build of this checkout, else the one installed with the binary.
pub fn web_dir(asked: Option<PathBuf>) -> PathBuf {
    asked.unwrap_or_else(|| {
        let checkout = PathBuf::from("apps/web/dist");
        if checkout.join("index.html").is_file() {
            return checkout;
        }
        baak_core::platform::packaged_web_dir().unwrap_or(checkout)
    })
}

/// With `BAAK_EXIT_WITH_PARENT=1` the server ends when its stdin closes: the desktop app holds the other end, so no
/// server is left behind however the app ends.
pub fn exit_with_parent() {
    if std::env::var("BAAK_EXIT_WITH_PARENT").as_deref() != Ok("1") {
        return;
    }
    std::thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
        std::process::exit(0);
    });
}

pub async fn run(ctx: &Ctx, cmd: Cmd) -> Result<()> {
    match cmd {
        Cmd::Serve {
            addr,
            web,
            snapshot_viewer,
        } => {
            let example = if let Some(catalog) = ctx.store.catalog() {
                match super::examples::provision(catalog, &baak_store::local_default_url()).await {
                    Ok(project) => Some(project),
                    Err(error) => {
                        tracing::warn!(%error, "could not provision the first steps project");
                        None
                    }
                }
            } else {
                None
            };
            baak_server::serve_with_example(
                ctx.baak.clone(), addr, Some(web_dir(web)), Some(snapshot_viewer), example,
                |a| eprintln!("baak: http://{a} ({})", ctx.store.backend()),
            )
            .await?;
        }
        Cmd::Mcp => {
            let mut env = baak_mcp::Env::from_process();
            env.project = ctx.project.clone().or(env.project);
            baak_mcp::Server::with_env(ctx.baak.clone(), std::env::current_dir()?, env)
                .run_stdio()
                .await?
        }
        Cmd::Migrate => print(
            serde_json::json!({"backend": ctx.store.backend(), "url": "[redacted]", "migrated": true}),
        )?,
    }
    Ok(())
}

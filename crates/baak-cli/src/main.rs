use anyhow::{Context, Result};
use clap::{CommandFactory, FromArgMatches, Parser};
use baak_engine::Baak;
use baak_engine::harness::{
    HarnessEnv,
    setup::{SetupStore, StoredDatabase},
};
use baak_store::OpenOptions;
use std::{io::IsTerminal, path::Path};

mod commands;
mod help_locale;
mod install;
mod wizard;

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
                Some(baak) => {
                    let mut body = serde_json::to_value(baak).unwrap_or_default();
                    baak_core::messages::localize(&mut body);
                    eprintln!("{}", serde_json::to_string(&body).unwrap_or_else(|_| baak.to_string()))
                }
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
    let locale = baak_engine::harness::setup::install_locale();
    let matches = help_locale::localize(Cli::command(), locale).get_matches();
    let cli = Cli::from_arg_matches(&matches).unwrap_or_else(|e| e.exit());
    let setup_store = SetupStore::new(HarnessEnv::from_process());
    setup_store.recover()?;
    if let Command::Setup(commands::setup::Cmd::Wizard { web: false }) = &cli.command {
        return wizard::run(cli.database_url.as_deref()).await;
    }
    if let Command::Setup(commands::setup::Cmd::Wizard { web: true }) = &cli.command {
        return wizard::web(cli.project.clone()).await;
    }
    if let Command::Setup(cmd) = &cli.command {
        commands::setup::run(cmd, cli.database_url.clone(), cli.project.clone())?;
        if cmd.starts_wizard()
            && std::io::stdin().is_terminal()
            && std::io::stderr().is_terminal()
            && setup_store.read()?.is_none_or(|setup| !setup.complete)
        {
            wizard::run(cli.database_url.as_deref()).await?;
        }
        return Ok(());
    }
    if matches!(cli.command, Command::Serve(commands::serve::Cmd::Serve { .. })) {
        commands::serve::exit_with_parent();
    }
    let mut setup = if cli.database_url.is_none() {
        setup_store.read()?
    } else {
        None
    };
    let default_url = baak_store::default_url();
    let mut preopened = None;
    if let Command::Serve(commands::serve::Cmd::Serve { addr, web, .. }) = &cli.command
        && cli.database_url.is_none()
    {
        let first_use = if let Some(setup) = &setup {
            !setup.complete
        } else if std::env::var("BAAK_DEFAULT_DATABASE").as_deref() == Ok("1") {
            // the desktop app starts on the default database without asking; `baak wizard` still changes it
            false
        } else if let Some(path) = default_url.strip_prefix("sqlite:") {
            if Path::new(path).exists() {
                let store = baak_store::open(&default_url, OpenOptions::from_env())
                    .await
                    .context(help_locale::tr("abrindo o banco", "opening database"))?;
                // A migration or a previous CLI command may have created the default file.
                let empty = store
                    .list_projects()
                    .await
                    .context(help_locale::tr("listando os projetos", "listing projects"))?
                    .is_empty();
                if !empty {
                    preopened = Some(store);
                }
                empty
            } else {
                true
            }
        } else {
            false
        };
        if first_use {
            wizard::bootstrap(
                cli.project.clone(),
                *addr,
                commands::serve::web_dir(web.clone()),
            )
            .await?;
            setup = Some(
                setup_store
                    .read()?
                    .filter(|s| s.complete)
                    .context(baak_core::locale::scoped(locale, || {
                        baak_core::locale::l(
                            "configuração inicial ainda não concluída",
                            "initial setup not finished yet",
                        )
                    }))?,
            );
        }
    }
    let saved = setup.and_then(|setup| {
        if setup.complete {
            Some(StoredDatabase {
                url: setup.database_url,
                token: setup.database_token,
            })
        } else {
            setup.active_database
        }
    });
    let mut options = OpenOptions::from_env();
    let url = if let Some(saved) = saved {
        options.auth_token = options.auth_token.or(saved.token);
        saved.url
    } else {
        cli.database_url.clone().unwrap_or(default_url)
    };
    // hooks never break the agent session: a missing database yields the neutral output
    let neutral = cli.command.neutral_output();
    let catalog_mode = matches.value_source("database_url") != Some(clap::parser::ValueSource::CommandLine);
    let keep_running = matches!(cli.command, Command::Serve(commands::serve::Cmd::Serve { .. } | commands::serve::Cmd::Mcp));
    let opened = match preopened {
        Some(store) => Ok(store),
        None => baak_store::open(&url, options.clone()).await,
    };
    let store = match opened {
        Ok(s) => Some(s),
        Err(_) if catalog_mode && keep_running => None,
        Err(e) => {
            if let Some(neutral) = neutral {
                if std::env::var("BAAK_DEBUG").is_ok() {
                    eprintln!("baak: {}: {e}", help_locale::tr("abrindo o banco", "opening database"));
                }
                print!("{neutral}");
                return Ok(());
            }
            return Err(e).context(help_locale::tr("abrindo o banco", "opening database"));
        }
    };
    let store = if catalog_mode {
        let setup_file = setup_store.path();
        let directory = setup_file.parent().context("missing configuration directory")?;
        baak_store::catalog::Catalog::wrap(directory, url, options, store).await?
    } else {
        store.context("database unavailable")?
    };
    let ctx = Ctx {
        baak: Baak::new(store.clone()).with_env(),
        store,
        project: cli.project.clone(),
        database_url: cli.database_url.clone(),
    };
    commands::run(&ctx, cli.command).await
}

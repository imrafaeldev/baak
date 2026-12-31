//! `install`, `uninstall` and `doctor`: they run before the store is opened (the doctor reports
//! whether the core answers, so it must work without it).

use std::path::PathBuf;

use anyhow::Result;
use baak_server::accounts::{AccountFile, Role};
use clap::Subcommand;
use serde_json::json;

use super::print;
use crate::install;

#[derive(Subcommand)]
pub enum Cmd {
    /// Registers the MCP server, skill, session hooks and opencode plugin in the agent hosts (with backups).
    #[command(alias = "instalar")]
    Install(Args),
    /// Removes what `baak install` added, keeping user and third-party entries.
    #[command(alias = "desinstalar")]
    Uninstall(Args),
    /// Checks the installation in every host and whether the core answers.
    #[command(alias = "doutor")]
    Doctor(Args),
    /// Configure the database and agent profiles without opening an existing store.
    Wizard {
        /// Open the protected local configuration panel.
        #[arg(long)]
        web: bool,
    },
    /// People who may sign in to the viewer: readers, writers and admins.
    #[command(alias = "contas")]
    Accounts {
        #[command(subcommand)]
        command: AccountsCommand,
    },
}

#[derive(Subcommand)]
pub enum AccountsCommand {
    /// Lists the accounts and their roles.
    #[command(alias = "listar")]
    List,
    /// Adds a person and prints a generated password, shown only once.
    #[command(alias = "adicionar")]
    Add {
        user: String,
        /// reader (reads), writer (also changes projects) or admin (also manages accounts).
        #[arg(long, alias = "papel", default_value = "reader")]
        role: String,
        /// Reads the password from stdin instead of generating one.
        #[arg(long, alias = "senha-stdin")]
        password_stdin: bool,
    },
    /// Changes what a person may do. It takes effect at once.
    #[command(alias = "papel")]
    Role { user: String, role: String },
    /// Sets another password and ends the open sessions of the account.
    #[command(alias = "senha")]
    Password {
        user: String,
        /// Reads the password from stdin instead of generating one.
        #[arg(long, alias = "senha-stdin")]
        password_stdin: bool,
    },
    /// Removes a person, who loses access at once.
    #[command(alias = "remover")]
    Remove { user: String },
}

/// The first line of stdin: a password never goes in the arguments, where other processes could read it.
fn typed_password(asked: bool) -> Result<Option<String>> {
    if !asked {
        return Ok(None);
    }
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    Ok(Some(line.trim_end_matches(['\r', '\n']).to_owned()))
}

fn accounts(command: &AccountsCommand) -> Result<()> {
    let file = AccountFile::from_process();
    match command {
        AccountsCommand::List => print(file.list()?),
        AccountsCommand::Add { user, role, password_stdin } => {
            let role = Role::parse(role)?;
            let typed = typed_password(*password_stdin)?;
            let password = file.add(user, role, typed.as_deref())?;
            let mut out = json!({"user": user.trim(), "role": role});
            if typed.is_none() {
                out["password"] = json!(password);
            }
            print(out)
        }
        AccountsCommand::Role { user, role } => {
            let role = Role::parse(role)?;
            file.set_role(user, role)?;
            print(json!({"user": user, "role": role}))
        }
        AccountsCommand::Password { user, password_stdin } => {
            let typed = typed_password(*password_stdin)?;
            let password = file.reset_password(user, typed.as_deref())?;
            let mut out = json!({"user": user});
            if typed.is_none() {
                out["password"] = json!(password);
            }
            print(out)
        }
        AccountsCommand::Remove { user } => {
            file.remove(user)?;
            print(json!({"user": user, "removed": true}))
        }
    }
}

#[derive(clap::Args)]
pub struct Args {
    /// Hosts, comma separated (claude, codex, cursor, opencode); default: the detected ones.
    #[arg(long, alias = "alvos", value_delimiter = ',')]
    targets: Vec<String>,
    /// Project directory: Claude's .mcp.json and project-level hooks instead of the user's.
    #[arg(long, alias = "projeto-dir")]
    project_dir: Option<PathBuf>,
    /// Replaces 'baak' entries and skills that belong to the user.
    #[arg(long, alias = "forcar")]
    force: bool,
    /// Reports without writing.
    #[arg(long, alias = "simular")]
    dry_run: bool,
}

impl Cmd {
    pub fn starts_wizard(&self) -> bool {
        matches!(self, Cmd::Install(args) if !args.dry_run)
    }
}

/// `project` is the global `--project`: the data project the MCP server serves (BAAK_PROJECT);
/// default: decided by the directory the agent runs in.
pub fn run(cmd: &Cmd, database_url: Option<String>, project: Option<String>) -> Result<()> {
    if let Cmd::Accounts { command } = cmd {
        return accounts(command);
    }
    let (Cmd::Install(a) | Cmd::Uninstall(a) | Cmd::Doctor(a)) = cmd else {
        unreachable!("wizard runs asynchronously before setup commands");
    };
    let options = install::Options {
        targets: a.targets.clone(),
        project_dir: a.project_dir.clone(),
        project,
        database_url,
        force: a.force,
        dry_run: a.dry_run,
        binary: baak_core::platform::plain_path(&std::env::current_exe()?.canonicalize()?),
        dirs: None,
        hooks_off: std::env::var("BAAK_HOOKS").as_deref() == Ok("0"),
    };
    print(match cmd {
        Cmd::Install(_) => install::install(&options)?,
        Cmd::Uninstall(_) => install::uninstall(&options)?,
        Cmd::Doctor(_) => install::doctor(&options)?,
        Cmd::Wizard { .. } | Cmd::Accounts { .. } => unreachable!(),
    })
}

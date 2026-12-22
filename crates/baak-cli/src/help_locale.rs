//! Help of the CLI in the installation language. The English text written in the `clap` derives is the key; the
//! Portuguese comes from `help_pt.tsv` (`english<TAB>portuguese`, one entry per line, `\n` for a line break).
//! Command, option and value names never change: only the text meant for people does.

use std::collections::HashMap;
use std::sync::LazyLock;

use clap::{Arg, ArgAction, Command};
use baak_core::locale::Locale;

const CATALOG: &str = include_str!("help_pt.tsv");

static PORTUGUESE: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    CATALOG
        .lines()
        .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
        .filter_map(|line| line.split_once('\t'))
        .map(|(en, pt)| (en.replace("\\n", "\n"), pt.replace("\\n", "\n")))
        .collect()
});

/// Every text of `cmd` (and of its subcommands) shown by `--help`, in the source language.
#[cfg(test)]
pub fn texts(cmd: &Command) -> Vec<String> {
    let mut out = Vec::new();
    collect(cmd, &mut out);
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
fn collect(cmd: &Command, out: &mut Vec<String>) {
    for text in [cmd.get_about(), cmd.get_long_about()].into_iter().flatten() {
        out.push(text.to_string());
    }
    for arg in cmd.get_arguments() {
        for text in [arg.get_help(), arg.get_long_help()].into_iter().flatten() {
            out.push(text.to_string());
        }
    }
    for sub in cmd.get_subcommands() {
        collect(sub, out);
    }
}

static ENGLISH: LazyLock<bool> =
    LazyLock::new(|| baak_engine::harness::setup::presentation_locale() == Locale::English);

/// A message of the CLI in the installation language (`BAAK_LANG`, else the setup language, else Portuguese).
pub fn tr(pt: &'static str, en: &'static str) -> &'static str {
    if *ENGLISH { en } else { pt }
}

/// `format!` in the installation language; both templates see the same arguments.
#[macro_export]
macro_rules! trf {
    ($pt:literal, $en:literal $(, $a:expr)* $(,)?) => {
        if $crate::help_locale::tr("pt", "en") == "en" { format!($en $(, $a)*) } else { format!($pt $(, $a)*) }
    };
}

fn pt(text: &str) -> String {
    PORTUGUESE.get(text).cloned().unwrap_or_else(|| text.to_string())
}

/// `cmd` with its help in `locale`; English returns it untouched.
pub fn localize(cmd: Command, locale: Locale) -> Command {
    if locale == Locale::English {
        return cmd;
    }
    portuguese(cmd, true)
}

fn portuguese(mut cmd: Command, root: bool) -> Command {
    if let Some(about) = cmd.get_about().map(|a| pt(&a.to_string())) {
        cmd = cmd.about(about);
    }
    if let Some(long) = cmd.get_long_about().map(|a| pt(&a.to_string())) {
        cmd = cmd.long_about(long);
    }
    let ids: Vec<String> = cmd
        .get_arguments()
        .map(|a| a.get_id().to_string())
        .collect();
    for id in ids {
        cmd = cmd.mut_arg(id, |arg: Arg| {
            let help = arg.get_help().map(|h| pt(&h.to_string()));
            let long = arg.get_long_help().map(|h| pt(&h.to_string()));
            let heading = if arg.is_positional() { "Argumentos" } else { "Opções" };
            let arg = if arg.get_help_heading().is_none() { arg.help_heading(heading) } else { arg };
            let arg = match help {
                Some(h) => arg.help(h),
                None => arg,
            };
            match long {
                Some(h) => arg.long_help(h),
                None => arg,
            }
        });
    }
    let names: Vec<String> = cmd
        .get_subcommands()
        .map(|s| s.get_name().to_string())
        .collect();
    for name in names {
        cmd = cmd.mut_subcommand(name, |sub| portuguese(sub, false));
    }
    let has_version = root && cmd.get_version().is_some();
    cmd = cmd
        .help_template("{about-with-newline}\nUso: {usage}\n\n{all-args}{after-help}")
        .subcommand_help_heading("Comandos")
        .subcommand_value_name("COMANDO")
        .disable_help_flag(true)
        .arg(
            Arg::new("help")
                .short('h')
                .long("help")
                .action(ArgAction::Help)
                .global(root)
                .help_heading("Opções")
                .help("Mostra a ajuda"),
        );
    if has_version {
        cmd = cmd.disable_version_flag(true).arg(
            Arg::new("version")
                .short('V')
                .long("version")
                .action(ArgAction::Version)
                .help_heading("Opções")
                .help("Mostra a versão"),
        );
    }
    if root {
        // the `help` subcommands exist only once clap builds the tree
        cmd.build();
        cmd = help_subcommands(cmd);
    }
    cmd
}

fn help_subcommands(mut cmd: Command) -> Command {
    let names: Vec<String> = cmd
        .get_subcommands()
        .map(|s| s.get_name().to_string())
        .collect();
    for name in names {
        cmd = if name == "help" {
            cmd.mut_subcommand(name, |help| {
                help.about("Mostra esta mensagem ou a ajuda dos subcomandos indicados")
            })
        } else {
            cmd.mut_subcommand(name, help_subcommands)
        };
    }
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn every_help_text_has_portuguese() {
        let missing: Vec<String> = texts(&crate::Cli::command())
            .into_iter()
            .filter(|t| !PORTUGUESE.contains_key(t))
            .collect();
        if let Ok(path) = std::env::var("BAAK_HELP_MISSING") {
            let body: Vec<String> = missing.iter().map(|t| t.replace('\n', "\\n")).collect();
            std::fs::write(path, body.join("\n")).unwrap();
        }
        assert!(missing.is_empty(), "{} help texts without Portuguese: {:?}", missing.len(), &missing[..missing.len().min(5)]);
    }

    #[test]
    fn names_stay_and_text_follows_the_locale() {
        let mut pt = localize(crate::Cli::command(), Locale::Portuguese);
        let help = pt.render_help().to_string();
        assert!(help.contains("Comandos"), "{help}");
        assert!(help.contains("serve"));
        assert!(help.contains("--database-url"));
        assert!(!help.contains("Print help"));
        let mut en = localize(crate::Cli::command(), Locale::English);
        let help = en.render_help().to_string();
        assert!(help.contains("Commands:") && help.contains("Serves the HTTP API"), "{help}");
        // the same arguments parse in both languages
        for cmd in [localize(crate::Cli::command(), Locale::Portuguese), crate::Cli::command()] {
            cmd.try_get_matches_from(["baak", "--project", "x", "search", "retry"]).unwrap();
        }
    }
}

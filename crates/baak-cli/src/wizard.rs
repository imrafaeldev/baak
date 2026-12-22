use std::io::{self, IsTerminal, Write};

use anyhow::{Context, Result, bail};
use baak_engine::harness::{
    HARNESSES, HarnessEnv, ROLES,
    config::ConfigStore,
    setup::{Setup, SetupStore},
};
use serde_json::{Map, Value, json};

pub async fn web(project: Option<String>) -> Result<()> {
    let directory = std::env::current_dir()?;
    let project = project.unwrap_or_else(|| {
        directory
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    });
    let adapters = baak_engine::harness::adapters::Adapters::new(
        HarnessEnv::from_process(),
        baak_engine::harness::texts::Texts::bundled(),
    );
    let panel = baak_server::config_panel::bind(
        std::sync::Arc::new(adapters),
        baak_server::config_panel::PanelOptions::new(project, directory),
    )
    .await?;
    eprintln!(
        "baak: http://127.0.0.1:{}/#t={}&wizard=1",
        panel.port(),
        panel.token()
    );
    panel
        .run(false, std::sync::Arc::new(tokio::sync::Notify::new()))
        .await?;
    Ok(())
}

pub async fn bootstrap(
    project: Option<String>,
    addr: std::net::SocketAddr,
    web: std::path::PathBuf,
) -> Result<()> {
    if !addr.ip().is_loopback() {
        bail!(crate::help_locale::tr("a configuração inicial exige um endereço loopback; use --addr 127.0.0.1:7420", "the initial setup needs a loopback address; use --addr 127.0.0.1:7420"));
    }
    if addr.port() == 0 {
        bail!(crate::help_locale::tr("a configuração inicial exige uma porta fixa para retomar a aplicação", "the initial setup needs a fixed port to resume the application"));
    }
    if !web.join("index.html").is_file() {
        bail!(crate::help_locale::tr("interface web não encontrada; execute npm --prefix apps/web ci e npm --prefix apps/web run build", "web interface not found; run npm --prefix apps/web ci and npm --prefix apps/web run build"));
    }
    let directory = std::env::current_dir()?;
    let project = project.unwrap_or_else(|| directory.file_name().unwrap_or_default().to_string_lossy().into_owned());
    let adapters = baak_engine::harness::adapters::Adapters::new(HarnessEnv::from_process(), baak_engine::harness::texts::Texts::bundled());
    let mut options = baak_server::config_panel::PanelOptions::new(project, directory);
    options.host = addr.ip().to_string();
    options.port = addr.port();
    options.bootstrap_web = Some(web);
    let panel = baak_server::config_panel::bind(std::sync::Arc::new(adapters), options).await?;
    eprintln!("baak: {} http://{}:{}", crate::help_locale::tr("configuração inicial em", "initial setup at"), addr.ip(), panel.port());
    panel.run(false, std::sync::Arc::new(tokio::sync::Notify::new())).await?;
    Ok(())
}

fn prompt(label: &str, locale: baak_core::locale::Locale) -> Result<String> {
    eprint!("{label}");
    io::stderr().flush()?;
    let mut value = String::new();
    if io::stdin().read_line(&mut value)? == 0 {
        bail!(if locale == baak_core::locale::Locale::English { "setup cancelled" } else { "configuração cancelada" });
    }
    Ok(value.trim().to_string())
}

pub async fn run(existing_url: Option<&str>) -> Result<()> {
    let env = HarnessEnv::from_process();
    let setup_store = SetupStore::new(env.clone());
    let config = ConfigStore::new(env);
    let previous = setup_store.read()?;
    let language = std::env::var("BAAK_LANG").ok();
    let locale = baak_core::locale::Locale::resolve(None, language.as_deref(), previous.as_ref().and_then(|s| s.language.as_deref()));
    let tr = |pt: &'static str, en: &'static str| if locale == baak_core::locale::Locale::English { en } else { pt };
    if !io::stdin().is_terminal() || !io::stderr().is_terminal() {
        bail!(tr("o wizard precisa de um terminal interativo; use --web para o painel local", "the wizard requires an interactive terminal; use --web for the local panel"));
    }
    let revision = previous.as_ref().map_or(0, |s| s.revision);
    let profile_revision = config.read()?.revision;
    let directory = std::env::current_dir()?;
    eprintln!("{}", tr("Configuração inicial do Baak. Nada será salvo até a confirmação.", "Baak initial setup. Nothing will be saved until confirmation."));
    if previous.is_none() {
        eprintln!(
            "{}", tr("Instalações anteriores podem ter um banco configurado no host; confira-o antes de continuar.", "Earlier installations may already have a database configured on this host; check before continuing.")
        );
    }
    eprintln!(
        "{} {} (0600).", tr("Credenciais são armazenadas em", "Credentials are stored privately in"),
        setup_store.path().display()
    );
    eprintln!(
        "{}", tr("Não há migração automática de dados. Variáveis de ambiente e argumentos explícitos têm precedência.", "Data is not migrated automatically. Environment variables and explicit arguments take precedence.")
    );
    eprintln!("{}", tr("Para aplicar um harness, os cinco papéis precisam ter perfis válidos.", "All five roles need valid profiles to apply a harness."));
    eprintln!(
        "{}", tr("Para Turso ou PostgreSQL, informe a URL em BAAK_SETUP_DATABASE_URL e, para Turso, o token em BAAK_SETUP_DATABASE_TOKEN.", "For Turso or PostgreSQL, set BAAK_SETUP_DATABASE_URL and, for Turso, BAAK_SETUP_DATABASE_TOKEN.")
    );
    eprintln!("{}", tr("Etapa 1 de 3 — Banco de dados", "Step 1 of 3 — Database"));
    let kind = prompt(tr("Banco [manter/sqlite/turso/postgres/neon/supabase]: ", "Database [keep/sqlite/turso/postgres/neon/supabase]: "), locale)?;
    let kind = if kind == "keep" { "manter".to_string() } else { kind };
    let (url, token) = match kind.as_str() {
        "manter" if previous.is_some() || existing_url.is_some() => (
            existing_url
                .map(str::to_string)
                .or_else(|| previous.as_ref().map(|s| s.database_url.clone()))
                .unwrap_or_else(baak_store::default_url),
            previous.as_ref().and_then(|s| s.database_token.clone()),
        ),
        "" | "manter" => {
            bail!(tr("escolha um banco; configuração anterior não pôde ser identificada com segurança", "choose a database; the previous configuration could not be identified safely"))
        }
        "sqlite" => {
            let path = prompt(tr("Caminho SQLite: ", "SQLite path: "), locale)?;
            if path.is_empty() {
                bail!(tr("informe o caminho SQLite", "enter the SQLite path"));
            }
            (format!("sqlite:{path}"), None)
        }
        "turso" | "postgres" | "neon" | "supabase" => {
            let url = std::env::var("BAAK_SETUP_DATABASE_URL")
                .context(tr("defina BAAK_SETUP_DATABASE_URL sem expor o valor no comando", "set BAAK_SETUP_DATABASE_URL without exposing the value on the command line"))?;
            let valid = if kind == "turso" {
                ["libsql://", "turso://", "https://"]
                    .iter()
                    .any(|prefix| url.starts_with(prefix))
            } else {
                url.starts_with("postgres://") || url.starts_with("postgresql://")
            };
            if !valid {
                bail!(tr("a URL não corresponde ao tipo de banco escolhido", "the URL does not match the selected database type"));
            }
            if matches!(kind.as_str(), "neon" | "supabase")
                && !baak_store::postgres_tls_required(&url)
            {
                bail!(tr("Neon e Supabase exigem sslmode=require, verify-ca ou verify-full na URL", "Neon and Supabase require sslmode=require, verify-ca, or verify-full in the URL"));
            }
            (
                url,
                std::env::var("BAAK_SETUP_DATABASE_TOKEN")
                    .ok()
                    .filter(|s| !s.is_empty()),
            )
        }
        _ => bail!(tr("tipo de banco desconhecido", "unknown database type")),
    };
    baak_store::test_connection(
        &url,
        baak_store::OpenOptions {
            auth_token: token.clone(),
            replica_path: None,
        },
    )
    .await
    .map_err(|error| {
        let message = match error {
            baak_store::StoreError::Connection(message) => message,
            _ => tr("teste de banco falhou; confira endereço, credenciais, TLS e rede", "database test failed; check the address, credentials, TLS, and network"),
        };
        anyhow::anyhow!(message)
    })?;
    eprintln!(
        "{}", tr("Teste de banco concluído. Para SQLite novo, a pasta foi verificada; o arquivo será criado no próximo uso.", "Database test complete. For a new SQLite database, the directory was checked and the file will be created on first use.")
    );
    eprintln!("{}", tr("Etapa 2 de 3 — Perfis dos agentes", "Step 2 of 3 — Agent profiles"));
    let mut profiles = Map::new();
    for harness in HARNESSES {
        let answer = prompt(&format!("{} {harness}? {}", tr("Configurar perfis de", "Configure profiles for"), tr("[s/N] ", "[y/N] ")), locale)?.to_lowercase();
        if answer != "s" && !(locale == baak_core::locale::Locale::English && answer == "y") {
            continue;
        }
        let mut roles = Map::new();
        for role in ROLES {
            let model = prompt(&format!(
                "  {role}: {}", tr("provedor/modelo (vazio mantém o atual): ", "provider/model (leave empty to keep the current value): ")
            ), locale)?;
            if model.is_empty() {
                continue;
            }
            let Some((provider, model)) = model.split_once('/') else {
                bail!(tr("use provedor/modelo", "use provider/model"));
            };
            let effort = prompt(tr("  esforço/variante (vazio se não aplicável): ", "  effort/variant (leave empty if not applicable): "), locale)?;
            roles.insert(
                role.into(),
                json!({"provedor": provider, "modelo": model, "esforco": effort}),
            );
        }
        if !roles.is_empty() {
            profiles.insert(harness.into(), Value::Object(roles));
        }
    }
    let reports = setup_store.validate_profiles(&profiles, &directory)?;
    for (harness, report) in &reports {
        if report["valido"] != true {
            bail!("{} {harness}: {}", tr("perfil inválido para", "invalid profile for"), report["problemas"]);
        }
        if let Some(warnings) = report["avisos"].as_array() {
            for warning in warnings {
                eprintln!(
                    "{harness}: {}",
                    warning.as_str().unwrap_or(crate::help_locale::tr("aviso de validação", "validation warning"))
                );
            }
        }
    }
    let backend = if url.starts_with("postgres://") || url.starts_with("postgresql://") {
        "PostgreSQL"
    } else if ["libsql://", "turso://", "https://"]
        .iter()
        .any(|prefix| url.starts_with(prefix))
    {
        "Turso"
    } else {
        "SQLite"
    };
    eprintln!("{}", tr("Etapa 3 de 3 — Revisão e conclusão", "Step 3 of 3 — Review and finish"));
    eprintln!(
        "{} {backend}. {} {} {}",
        tr("Banco selecionado:", "Selected database:"),
        profiles.len(),
        tr("perfil(is) serão atualizados;", "profile(s) will be updated;"),
        tr("os dados não serão migrados.", "data will not be migrated.")
    );
    for (harness, roles) in &profiles {
        if let Some(roles) = roles.as_object() {
            for (role, entry) in roles {
                eprintln!(
                    "  {harness}/{role}: {}/{} ({})",
                    entry["provedor"].as_str().unwrap_or_default(),
                    entry["modelo"].as_str().unwrap_or_default(),
                    entry["esforco"].as_str().unwrap_or_default(),
                );
            }
        }
    }
    if url == ":memory:" || url == "sqlite::memory:" {
        eprintln!("{}", tr("Atenção: o banco em memória é temporário e seus dados serão perdidos ao sair.", "The in-memory database is temporary and its data will be lost on exit."));
    }
    let answer = prompt(tr("Confirmar? [s/N] ", "Confirm? [y/N] "), locale)?.to_lowercase();
    if answer != "s" && !(locale == baak_core::locale::Locale::English && answer == "y") {
        eprintln!("{}", tr("Configuração cancelada.", "Setup cancelled."));
        return Ok(());
    }
    setup_store.commit(
        revision,
        profile_revision,
        Setup {
            revision,
            complete: false,
            database_url: url,
            database_token: token,
            pending_harnesses: Vec::new(),
            active_database: None,
            language: Some(locale.tag().to_string()),
        },
        &profiles,
        &directory,
    )?;
    let state = setup_store.read()?.expect("setup was saved");
    if state.complete {
        eprintln!("{}", tr("Configuração concluída.", "Setup complete."));
    } else {
        use baak_engine::harness::adapters::{Adapters, Scope};
        use baak_engine::harness::texts::Texts;
        let adapters = Adapters::new(HarnessEnv::from_process(), Texts::bundled());
        for harness in &state.pending_harnesses {
            match adapters.preview(harness, None, Scope::User, Some(&directory)) {
                Ok(plan) => {
                    eprintln!("{harness}: {} {}", tr("destino", "destination"), plan.destination);
                    for file in &plan.files {
                        eprintln!("  {} {}", file.action, file.file);
                        if !file.diff.is_empty() {
                            eprintln!("{}", file.diff);
                        }
                    }
                    if !plan.conflicts.is_empty() {
                        eprintln!("{}", tr("Conflitos não serão substituídos; revise-os pelo painel.", "Conflicts will not be overwritten; review them in the panel."));
                        continue;
                    }
                    let answer = prompt(tr("Aplicar este plano? [s/N] ", "Apply this plan? [y/N] "), locale)?.to_lowercase();
                    if answer == "s" || (locale == baak_core::locale::Locale::English && answer == "y") {
                        if let Err(error) = adapters.apply(
                            harness,
                            None,
                            Scope::User,
                            Some(&directory),
                            Some(&plan.plan),
                            false,
                        ) {
                            eprintln!("{} {harness}: {error}", tr("Não foi possível aplicar", "Could not apply"));
                        }
                    }
                }
                Err(error) => eprintln!("{harness}: {error}"),
            }
        }
        match setup_store.finish(&adapters, &directory) {
            Ok(()) => eprintln!("{}", tr("Configuração concluída.", "Setup complete.")),
            Err(_) => eprintln!(
                "{} {}.", tr("Setup pendente. Reabra `baak wizard --web` para completar e aplicar os perfis:", "Setup is pending. Reopen `baak wizard --web` to complete and apply the profiles:"),
                state.pending_harnesses.join(", ")
            ),
        }
    }
    Ok(())
}

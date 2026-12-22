//! Local bootstrap state, shared by the CLI and the protected configuration panel.

use serde::{Deserialize, Serialize};

use super::{HarnessEnv, Result, config::ConfigStore, harness_error, write_private};
use serde_json::{Map, Value};

#[derive(Serialize, Deserialize)]
struct Journal {
    config: Option<String>,
    setup: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct Setup {
    pub revision: u64,
    pub complete: bool,
    pub database_url: String,
    #[serde(default)]
    pub database_token: Option<String>,
    #[serde(default)]
    pub pending_harnesses: Vec<String>,
    #[serde(default)]
    pub active_database: Option<StoredDatabase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct StoredDatabase {
    pub url: String,
    pub token: Option<String>,
}

pub struct SetupStore {
    config: ConfigStore,
}

/// Locale for texts a terminal or MCP process writes for people: `BAAK_LANG`, then the installation
/// preference, then pt-BR. Identifiers, JSON keys and codes never depend on it.
pub fn presentation_locale() -> baak_core::locale::Locale {
    let environment = std::env::var("BAAK_LANG").ok();
    let installation = || {
        SetupStore::new(HarnessEnv::from_process())
            .read()
            .ok()
            .flatten()
            .and_then(|setup| setup.language)
    };
    match environment {
        Some(language) => baak_core::locale::Locale::resolve(None, Some(&language), None),
        None => baak_core::locale::Locale::resolve(None, None, installation().as_deref()),
    }
}

tokio::task_local! {
    /// Locale asked by the current HTTP request (`X-Baak-Locale`), set by the server around each request.
    static REQUEST_LOCALE: baak_core::locale::Locale;
}

/// Runs `f` with `locale` as the locale of the request being served.
pub async fn with_request_locale<F: std::future::Future>(
    locale: baak_core::locale::Locale,
    f: F,
) -> F::Output {
    REQUEST_LOCALE.scope(locale, f).await
}

/// Makes the generated text of this process follow the installation language and, while a request is served,
/// the language that request asked for (see `with_request_locale`).
pub fn install_locale() -> baak_core::locale::Locale {
    let locale = presentation_locale();
    baak_core::locale::set_default(locale);
    baak_core::locale::set_resolver(|| REQUEST_LOCALE.try_with(|locale| *locale).ok());
    locale
}

/// Locale of the request being served, else the installation presentation locale.
pub fn request_locale() -> baak_core::locale::Locale {
    REQUEST_LOCALE
        .try_with(|locale| *locale)
        .unwrap_or_else(|_| presentation_locale())
}

impl SetupStore {
    pub fn new(env: HarnessEnv) -> Self {
        Self {
            config: ConfigStore::new(env),
        }
    }

    pub fn path(&self) -> std::path::PathBuf {
        self.config.dir().join("setup.json")
    }

    fn check_private_dir(&self) -> Result<()> {
        if self
            .config
            .dir()
            .ancestors()
            .any(|dir| dir.join(".git").exists())
        {
            return Err(harness_error(
                "SETUP_RECUSADO",
                baak_core::locale::l("não é permitido salvar credenciais no diretório de um repositório", "saving credentials in a repository directory is not allowed"),
                "BAAK_CONFIG_DIR",
                baak_core::locale::l("use um diretório privado fora do repositório", "use a private directory outside the repository"),
            ));
        }
        Ok(())
    }

    fn journal_path(&self) -> std::path::PathBuf {
        self.config.dir().join(".setup-journal.json")
    }

    fn snapshot(path: &std::path::Path) -> Result<Option<String>> {
        match std::fs::read_to_string(path) {
            Ok(text) => Ok(Some(text)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(harness_error(
                "SETUP_INDISPONIVEL",
                baak_core::locale::l("não foi possível ler a configuração anterior", "could not read the previous configuration"),
                "",
                "",
            )),
        }
    }

    fn restore(path: &std::path::Path, text: &Option<String>) -> Result<()> {
        if let Some(text) = text {
            write_private(path, text)
        } else {
            match std::fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(_) => Err(harness_error(
                    "SETUP_INDISPONIVEL",
                    baak_core::locale::l("não foi possível restaurar a configuração", "could not restore the configuration"),
                    "",
                    "",
                )),
            }
        }
    }

    fn recover_locked(&self) -> Result<()> {
        let Some(text) = Self::snapshot(&self.journal_path())? else {
            return Ok(());
        };
        let journal: Journal = serde_json::from_str(&text).map_err(|_| {
            harness_error("SETUP_INVALIDO", baak_core::locale::l("registro de recuperação inválido", "invalid recovery record"), "", "")
        })?;
        Self::restore(&self.config.path(), &journal.config)?;
        Self::restore(&self.path(), &journal.setup)?;
        std::fs::remove_file(self.journal_path()).map_err(|_| {
            harness_error(
                "SETUP_INDISPONIVEL",
                baak_core::locale::l("não foi possível finalizar a recuperação", "could not finish the recovery"),
                "",
                "",
            )
        })
    }

    /// Recovers an interrupted multi-file application before reading either configuration.
    pub fn recover(&self) -> Result<()> {
        if !self.journal_path().exists() {
            return Ok(());
        }
        let _lock = self.config.lock()?;
        self.recover_locked()
    }

    /// Applies all chosen profiles and the database selection as one recoverable operation.
    pub fn commit(
        &self,
        expected_setup: u64,
        expected_profiles: i64,
        mut setup: Setup,
        profiles: &Map<String, Value>,
        directory: &std::path::Path,
    ) -> Result<()> {
        self.check_private_dir()?;
        for (harness, roles) in profiles {
            let report = self.config.validate_json(harness, roles, Some(directory))?;
            if !report.valid {
                return Err(harness_error(
                    "CONFIG_INVALIDA",
                    "perfil inválido",
                    "perfis",
                    "valide os perfis antes de confirmar",
                )
                .with_errors(
                    report
                        .problems
                        .iter()
                        .map(|p| serde_json::to_value(p).expect("problem serializes"))
                        .collect(),
                ));
            }
        }
        if setup.database_url.trim().is_empty() {
            return Err(harness_error(
                "CONFIG_INVALIDA",
                "informe a URL do banco",
                "database_url",
                "",
            ));
        }
        let _lock = self.config.lock()?;
        self.recover_locked()?;
        let previous = self.read_locked()?;
        if setup.language.is_none() {
            setup.language = previous.as_ref().and_then(|old| old.language.clone());
        }
        let current_setup = previous.as_ref().map_or(0, |s| s.revision);
        let mut data = self.config.read()?;
        if current_setup != expected_setup || data.revision != expected_profiles {
            return Err(harness_error(
                "CONFIG_CONFLITANTE",
                baak_core::locale::l("a configuração mudou", "the configuration changed"),
                "revisao",
                "recarregue e revise novamente",
            ));
        }
        let before = data.clone();
        for (harness, roles) in profiles {
            let changes = ConfigStore::check_roles(roles)?;
            let profile = data.profiles.entry(harness.clone()).or_default();
            for (role, entry) in changes {
                if let Some(entry) = entry {
                    profile.roles.insert(role, entry);
                } else {
                    profile.roles.remove(&role);
                }
            }
            if profile.roles.is_empty() {
                data.profiles.remove(harness);
            }
        }
        if data != before {
            data.revision += 1;
        }
        setup.active_database = previous.as_ref().and_then(|s| {
            if s.complete {
                Some(StoredDatabase {
                    url: s.database_url.clone(),
                    token: s.database_token.clone(),
                })
            } else {
                s.active_database.clone()
            }
        });
        setup.pending_harnesses = previous.map_or_else(Vec::new, |s| s.pending_harnesses);
        for harness in profiles.keys() {
            if !setup.pending_harnesses.contains(harness) {
                setup.pending_harnesses.push(harness.clone());
            }
        }
        setup.complete = setup.pending_harnesses.is_empty();
        if setup.complete {
            setup.active_database = None;
        }
        setup.revision = current_setup
            .checked_add(1)
            .ok_or_else(|| harness_error("CONFIG_INVALIDA", baak_core::locale::l("revisão esgotada", "revision exhausted"), "revisao", ""))?;
        let journal = Journal {
            config: Self::snapshot(&self.config.path())?,
            setup: Self::snapshot(&self.path())?,
        };
        let serialized = serde_json::to_string(&journal).expect("journal serializes");
        write_private(&self.journal_path(), &serialized)?;
        let result = (|| {
            if data != before {
                self.config.write(&data)?;
            }
            let text = serde_json::to_string(&setup).expect("setup serializes");
            write_private(&self.path(), &text)?;
            std::fs::remove_file(self.journal_path()).map_err(|_| {
                harness_error(
                    "SETUP_INDISPONIVEL",
                    baak_core::locale::l("não foi possível concluir a configuração", "could not finish the configuration"),
                    "",
                    "",
                )
            })
        })();
        if let Err(error) = result {
            self.recover_locked()?;
            return Err(error);
        }
        Ok(())
    }

    /// Uses the same validation as the existing model configuration panel.
    pub fn validate_profiles(
        &self,
        profiles: &Map<String, Value>,
        directory: &std::path::Path,
    ) -> Result<Map<String, Value>> {
        let mut result = Map::new();
        for (harness, roles) in profiles {
            let report = self.config.validate_json(harness, roles, Some(directory))?;
            result.insert(
                harness.clone(),
                serde_json::to_value(report).expect("validation serializes"),
            );
        }
        Ok(result)
    }

    /// Marks setup complete only after each selected harness has the saved profile applied.
    pub fn finish(
        &self,
        adapters: &super::adapters::Adapters,
        directory: &std::path::Path,
    ) -> Result<()> {
        let Some(mut setup) = self.read()? else {
            return Err(harness_error(
                "SETUP_AUSENTE",
                "configure o banco primeiro",
                "",
                "",
            ));
        };
        let profile_revision = self.config.read()?.revision;
        for harness in &setup.pending_harnesses {
            let status =
                adapters.status(harness, super::adapters::Scope::User, Some(directory), None)?;
            if status.state != "ok" {
                return Err(harness_error(
                    "PERFIL_NAO_APLICADO",
                    format!("aplique o perfil de {harness} no harness antes de concluir"),
                    "perfis",
                    baak_core::locale::l("complete os cinco papéis e use preview e aplicar", "complete the five roles and use preview and apply"),
                ));
            }
        }
        let _lock = self.config.lock()?;
        self.recover_locked()?;
        if self.config.read()?.revision != profile_revision
            || self.read_locked()?.as_ref().map(|s| s.revision) != Some(setup.revision)
        {
            return Err(harness_error(
                "CONFIG_CONFLITANTE",
                baak_core::locale::l("a configuração mudou", "the configuration changed"),
                "revisao",
                "recarregue e revise novamente",
            ));
        }
        setup.pending_harnesses.clear();
        setup.complete = true;
        setup.active_database = None;
        setup.revision += 1;
        write_private(
            &self.path(),
            &serde_json::to_string(&setup).expect("setup serializes"),
        )
    }

    pub fn read(&self) -> Result<Option<Setup>> {
        if !self.config.dir().exists() {
            return Ok(None);
        }
        let _lock = self.config.lock()?;
        self.recover_locked()?;
        self.read_locked()
    }

    fn read_locked(&self) -> Result<Option<Setup>> {
        match std::fs::read(self.path()) {
            Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|_| {
                harness_error("SETUP_INVALIDO", baak_core::locale::l("configuração inicial inválida", "invalid initial configuration"), "", "")
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(harness_error(
                "SETUP_INDISPONIVEL",
                baak_core::locale::l("não foi possível ler a configuração inicial", "could not read the initial configuration"),
                "",
                "",
            )),
        }
    }

    /// Compare-and-swap under the existing configuration lock; never return credential contents.
    pub fn save(&self, revision: u64, mut setup: Setup) -> Result<u64> {
        self.check_private_dir()?;
        let _lock = self.config.lock()?;
        self.recover_locked()?;
        let current = self.read_locked()?.map_or(0, |s| s.revision);
        if current != revision {
            return Err(harness_error(
                "CONFIG_CONFLITANTE",
                baak_core::locale::l("a configuração inicial mudou", "the initial configuration changed"),
                "revisao",
                "recarregue antes de confirmar",
            ));
        }
        if setup.database_url.trim().is_empty() {
            return Err(harness_error(
                "CONFIG_INVALIDA",
                "informe a URL do banco",
                "database_url",
                "",
            ));
        }
        setup.revision = current
            .checked_add(1)
            .ok_or_else(|| harness_error("CONFIG_INVALIDA", baak_core::locale::l("revisão esgotada", "revision exhausted"), "revisao", ""))?;
        let text = serde_json::to_string(&setup)
            .map_err(|_| harness_error("CONFIG_INVALIDA", baak_core::locale::l("configuração inválida", "invalid configuration"), "", ""))?;
        write_private(&self.path(), &text)?;
        Ok(setup.revision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn private_atomic_state_and_stale_revision() {
        let path = std::env::temp_dir().join(format!(
            "baak-setup-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let setup = || Setup {
            revision: 0,
            complete: true,
            database_url: "postgres://u:secret@example.test/db".into(),
            database_token: None,
            pending_harnesses: Vec::new(),
            active_database: None,
            language: None,
        };
        assert!(store.read().unwrap().is_none());
        assert_eq!(store.save(0, setup()).unwrap(), 1);
        assert_eq!(
            std::fs::metadata(store.path())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(
            store.save(0, setup()).unwrap_err().code,
            "CONFIG_CONFLITANTE"
        );
        assert_eq!(store.read().unwrap().unwrap().revision, 1);
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn concurrent_writers_cannot_both_commit_the_same_revision() {
        let path = std::env::temp_dir().join(format!(
            "baak-setup-race-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let env = HarnessEnv::isolated(&path);
        let writers: Vec<_> = (0..2)
            .map(|_| {
                let env = env.clone();
                std::thread::spawn(move || {
                    SetupStore::new(env).save(
                        0,
                        Setup {
                            revision: 0,
                            complete: true,
                            database_url: "sqlite::memory:".into(),
                            database_token: None,
                            pending_harnesses: Vec::new(),
                            active_database: None,
                            language: None,
                        },
                    )
                })
            })
            .collect();
        let results: Vec<_> = writers.into_iter().map(|t| t.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(results.iter().filter(|r| r.is_err()).count(), 1);
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn profile_validation_rejects_unknown_harness_without_writing() {
        let path = std::env::temp_dir().join(format!("baak-setup-invalid-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let mut profiles = Map::new();
        profiles.insert(
            "unknown".into(),
            serde_json::json!({
                "alto": {"provedor": "example", "modelo": "example", "esforco": ""}
            }),
        );
        assert_eq!(
            store.validate_profiles(&profiles, &path).unwrap_err().code,
            "HARNESS_DESCONHECIDO"
        );
        assert!(!store.path().exists());
    }

    #[test]
    fn interrupted_commit_restores_both_files() {
        let path = std::env::temp_dir().join(format!("baak-setup-recovery-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let previous = Setup {
            revision: 0,
            complete: true,
            database_url: "sqlite::memory:".into(),
            database_token: None,
            pending_harnesses: Vec::new(),
            active_database: None,
            language: None,
        };
        store.save(0, previous).unwrap();
        let before = std::fs::read_to_string(store.path()).unwrap();
        let journal = Journal {
            config: None,
            setup: Some(before.clone()),
        };
        write_private(
            &store.journal_path(),
            &serde_json::to_string(&journal).unwrap(),
        )
        .unwrap();
        write_private(&store.path(), "partial").unwrap();
        write_private(&store.config.path(), "partial").unwrap();
        store.recover().unwrap();
        assert_eq!(std::fs::read_to_string(store.path()).unwrap(), before);
        assert!(!store.config.path().exists());
        assert!(!store.journal_path().exists());
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn commit_is_private_and_detects_stale_setup_and_profiles() {
        let path = std::env::temp_dir().join(format!("baak-setup-commit-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let setup = || Setup {
            revision: 0,
            complete: false,
            database_url: "sqlite::memory:".into(),
            database_token: None,
            pending_harnesses: Vec::new(),
            active_database: None,
            language: None,
        };
        store.commit(0, 0, setup(), &Map::new(), &path).unwrap();
        assert!(store.read().unwrap().unwrap().complete);
        assert_eq!(
            store
                .commit(0, 0, setup(), &Map::new(), &path)
                .unwrap_err()
                .code,
            "CONFIG_CONFLITANTE"
        );
        assert_eq!(
            store
                .commit(1, 1, setup(), &Map::new(), &path)
                .unwrap_err()
                .code,
            "CONFIG_CONFLITANTE"
        );
        assert!(!store.journal_path().exists());
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn refuses_credentials_in_repository() {
        let path = std::env::temp_dir().join(format!("baak-setup-repo-{}", std::process::id()));
        std::fs::create_dir_all(path.join(".git")).unwrap();
        let mut env = HarnessEnv::isolated(&path);
        env.baak_config_dir = Some(path.join("config"));
        let store = SetupStore::new(env);
        let error = store
            .save(
                0,
                Setup {
                    revision: 0,
                    complete: true,
                    database_url: "postgres://user:secret@example.test/db".into(),
                    database_token: None,
                    pending_harnesses: Vec::new(),
                    active_database: None,
                    language: None,
                },
            )
            .unwrap_err();
        assert_eq!(error.code, "SETUP_RECUSADO");
        assert!(!store.path().exists());
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn commit_rejects_invalid_profiles_without_changing_setup() {
        let path = std::env::temp_dir().join(format!("baak-setup-profiles-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let setup = Setup {
            revision: 0,
            complete: false,
            database_url: "sqlite::memory:".into(),
            database_token: None,
            pending_harnesses: Vec::new(),
            active_database: None,
            language: None,
        };
        let mut profiles = Map::new();
        profiles.insert(
            "unknown".into(),
            serde_json::json!({
                "alto": {"provedor": "example", "modelo": "example", "esforco": ""}
            }),
        );
        assert!(store.commit(0, 0, setup, &profiles, &path).is_err());
        assert!(!store.path().exists());
        assert!(!store.config.path().exists());
    }

    #[test]
    fn commit_saves_selected_profile_and_database_together() {
        let path = std::env::temp_dir().join(format!("baak-setup-roles-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        let mut profiles = Map::new();
        profiles.insert(
            "claude".into(),
            serde_json::json!({
                "alto": {"provedor": "anthropic", "modelo": "sonnet", "esforco": "high"}
            }),
        );
        store
            .commit(
                0,
                0,
                Setup {
                    revision: 0,
                    complete: false,
                    database_url: "sqlite::memory:".into(),
                    database_token: None,
                    pending_harnesses: Vec::new(),
                    active_database: None,
                    language: None,
                },
                &profiles,
                &path,
            )
            .unwrap();
        assert!(!store.read().unwrap().unwrap().complete);
        let adapters = super::super::adapters::Adapters::new(
            HarnessEnv::isolated(&path),
            super::super::texts::Texts::bundled(),
        );
        assert_eq!(
            store.finish(&adapters, &path).unwrap_err().code,
            "PERFIL_NAO_APLICADO"
        );
        assert!(!store.read().unwrap().unwrap().complete);
        let config = store.config.read().unwrap();
        assert_eq!(config.profiles["claude"].roles["alto"].model, "sonnet");
        assert_eq!(config.revision, 1);
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn reconfiguration_keeps_previous_database_until_profiles_are_applied() {
        let path = std::env::temp_dir().join(format!("baak-setup-active-{}", std::process::id()));
        let store = SetupStore::new(HarnessEnv::isolated(&path));
        store
            .save(
                0,
                Setup {
                    revision: 0,
                    complete: true,
                    database_url: "sqlite:old.db".into(),
                    database_token: None,
                    pending_harnesses: Vec::new(),
                    active_database: None,
                    language: None,
                },
            )
            .unwrap();
        let mut profiles = Map::new();
        profiles.insert(
            "claude".into(),
            serde_json::json!({
                "alto": {"provedor": "anthropic", "modelo": "sonnet", "esforco": "high"}
            }),
        );
        store
            .commit(
                1,
                0,
                Setup {
                    revision: 0,
                    complete: false,
                    database_url: "sqlite:new.db".into(),
                    database_token: None,
                    pending_harnesses: Vec::new(),
                    active_database: None,
                    language: None,
                },
                &profiles,
                &path,
            )
            .unwrap();
        let setup = store.read().unwrap().unwrap();
        assert!(!setup.complete);
        assert_eq!(setup.active_database.unwrap().url, "sqlite:old.db");
        std::fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn setup_finishes_only_after_harness_files_are_applied() {
        use crate::harness::adapters::{Adapters, Scope};
        use crate::harness::texts::Texts;
        let path = std::env::temp_dir().join(format!("baak-setup-applied-{}", std::process::id()));
        let env = HarnessEnv::isolated(&path);
        let store = SetupStore::new(env.clone());
        let adapters = Adapters::new(env, Texts::bundled());
        let roles: Map<String, Value> = super::super::ROLES.iter().map(|role| (
            (*role).to_string(),
            serde_json::json!({"provedor": "anthropic", "modelo": "sonnet", "esforco": "high"}),
        )).collect();
        let mut profiles = Map::new();
        profiles.insert("claude".into(), Value::Object(roles));
        store
            .commit(
                0,
                0,
                Setup {
                    revision: 0,
                    complete: false,
                    database_url: "sqlite:new.db".into(),
                    database_token: None,
                    pending_harnesses: Vec::new(),
                    active_database: None,
                    language: None,
                },
                &profiles,
                &path,
            )
            .unwrap();
        assert!(!store.read().unwrap().unwrap().complete);
        let preview = adapters
            .preview("claude", None, Scope::User, Some(&path))
            .unwrap();
        adapters
            .apply(
                "claude",
                None,
                Scope::User,
                Some(&path),
                Some(&preview.plan),
                false,
            )
            .unwrap();
        store.finish(&adapters, &path).unwrap();
        assert!(store.read().unwrap().unwrap().complete);
        std::fs::remove_dir_all(path).unwrap();
    }
}

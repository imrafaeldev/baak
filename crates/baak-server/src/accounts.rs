//! Who may sign in to the viewer and what each one may do.
//!
//! One file holds the account created first, the owner, and the people the owner added (`members`). It is read on
//! every request, so removing someone, changing a role or resetting a password takes effect at once, in every server
//! that shares the configuration directory. Roles only govern the viewer: whoever has the database credentials, such
//! as an agent through MCP or the CLI, writes without them.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use baak_core::{BaakError, locale::l};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

pub const FILE: &str = "viewer-auth.json";
const MAX_MEMBERS: usize = 100;
pub(crate) const MAX_USER: usize = 128;
pub(crate) const MAX_PASSWORD: usize = 1024;

/// What an account may do in the viewer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Reads everything, changes nothing.
    #[default]
    Reader,
    /// Also changes the projects.
    Writer,
    /// Also manages the accounts and the connections of this server.
    Admin,
}

impl Role {
    pub fn parse(text: &str) -> Result<Self, BaakError> {
        match text.trim() {
            "reader" | "leitor" => Ok(Self::Reader),
            "writer" | "escritor" => Ok(Self::Writer),
            "admin" => Ok(Self::Admin),
            _ => Err(BaakError::invalid(l(
                "papel desconhecido: use reader, writer ou admin",
                "unknown role: use reader, writer or admin",
            ))
            .at("role")),
        }
    }

    pub fn can_write(self) -> bool {
        self != Self::Reader
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Account {
    pub user: String,
    password_hash: String,
    /// Signs the cookies of this account only: a new key ends its sessions.
    session_key: [u8; 32],
    #[serde(default)]
    pub role: Role,
}

/// The owner as the file always had it, so an older Baak still opens a file with members.
#[derive(Clone, Deserialize, Serialize)]
struct Owner {
    user: String,
    password_hash: String,
    session_key: [u8; 32],
}

#[derive(Deserialize, Serialize)]
struct Stored {
    #[serde(flatten)]
    owner: Owner,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    members: Vec<Account>,
}

/// Every account; the first is the owner.
#[derive(Clone)]
pub(crate) struct Accounts(Vec<Account>);

/// An account without its secrets.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AccountInfo {
    pub user: String,
    pub role: Role,
    /// The first account: always an admin, cannot be removed.
    pub owner: bool,
}

impl Account {
    pub fn new(user: String, password: &str, role: Role) -> io::Result<Self> {
        Ok(Self { user, password_hash: hash(password)?, session_key: random()?, role })
    }

    pub fn valid_password(&self, password: &str) -> bool {
        PasswordHash::new(&self.password_hash)
            .is_ok_and(|hash| Argon2::default().verify_password(password.as_bytes(), &hash).is_ok())
    }

    /// Replaces the password and ends the sessions opened with the previous one.
    fn set_password(&mut self, password: &str) -> io::Result<()> {
        self.password_hash = hash(password)?;
        self.session_key = random()?;
        Ok(())
    }

    /// `<expiry>.<remember>.<HMAC>`, signed with the key of this account.
    pub fn token(&self, expires: u64, remember: bool) -> String {
        let claims = format!("{expires}.{}", u8::from(remember));
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.session_key).expect("HMAC accepts keys of any length");
        mac.update(self.user.as_bytes());
        mac.update(&[0]);
        mac.update(claims.as_bytes());
        format!("{claims}.{:x}", mac.finalize().into_bytes())
    }
}

impl Accounts {
    pub fn new(owner: Account) -> Self {
        Self(vec![Account { role: Role::Admin, ..owner }])
    }

    pub fn iter(&self) -> impl Iterator<Item = &Account> {
        self.0.iter()
    }

    pub fn owner(&self) -> &Account {
        &self.0[0]
    }

    /// The account of these credentials. An unknown name costs as much as a wrong password.
    pub fn sign_in(&self, user: &str, password: &str) -> Option<&Account> {
        let known = self.0.iter().find(|a| a.user == user);
        let valid = known.unwrap_or(self.owner()).valid_password(password);
        known.filter(|_| valid)
    }

    pub fn read(path: &Path) -> io::Result<Option<Self>> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let stored: Stored = serde_json::from_slice(&bytes)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid viewer authentication file"))?;
        let Owner { user, password_hash, session_key } = stored.owner;
        let mut all = vec![Account { user, password_hash, session_key, role: Role::Admin }];
        all.extend(stored.members);
        Ok(Some(Self(all)))
    }

    /// The finished file, private to this user, ready to take its place.
    fn staged(&self, path: &Path) -> io::Result<tempfile::NamedTempFile> {
        let parent = path.parent().expect("authentication file has a parent");
        std::fs::create_dir_all(parent)?;
        let owner = self.owner().clone();
        let stored = Stored {
            owner: Owner { user: owner.user, password_hash: owner.password_hash, session_key: owner.session_key },
            members: self.0[1..].to_vec(),
        };
        let mut file = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut file, &stored)?;
        file.flush()?;
        file.as_file().sync_all()?;
        Ok(file)
    }

    /// Writes the first account, failing when another one already exists.
    pub fn create(&self, path: &Path) -> io::Result<()> {
        self.staged(path)?.persist_noclobber(path).map_err(|e| e.error)?;
        Ok(())
    }
}

fn hash(password: &str) -> io::Result<String> {
    let salt = SaltString::encode_b64(&random::<16>()?).map_err(io::Error::other)?;
    Ok(Argon2::default().hash_password(password.as_bytes(), &salt).map_err(io::Error::other)?.to_string())
}

pub(crate) fn random<const N: usize>() -> io::Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    Ok(bytes)
}

pub(crate) fn valid_user(user: &str) -> bool {
    !user.is_empty() && user.len() <= MAX_USER && !user.chars().any(char::is_control)
}

pub(crate) fn valid_new_password(password: &str) -> bool {
    !password.trim().is_empty() && password.chars().count() >= 8 && password.len() <= MAX_PASSWORD
}

fn storage(error: io::Error) -> BaakError {
    BaakError::new("AUTH_STORAGE", format!("{}: {error}", l("não foi possível gravar as contas", "could not write the accounts")))
}

fn not_found(user: &str) -> BaakError {
    BaakError::not_found(baak_core::lf!("não há conta com o nome {user:?}", "there is no account named {user:?}")).at("user")
}

/// The accounts file of this machine, for the API and for `baak accounts`.
#[derive(Clone, Debug)]
pub struct AccountFile(PathBuf);

impl AccountFile {
    pub fn from_process() -> Self {
        let env = baak_engine::harness::HarnessEnv::from_process();
        Self(baak_engine::harness::config::ConfigStore::new(env).dir().join(FILE))
    }

    #[cfg(test)]
    pub(crate) fn at(path: PathBuf) -> Self {
        Self(path)
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }

    /// Changes the accounts under a lock, so two servers or a server and the CLI never lose each other's change.
    fn update<T>(&self, change: impl FnOnce(&mut Vec<Account>) -> Result<T, BaakError>) -> Result<T, BaakError> {
        let missing = || {
            BaakError::new("AUTH_SETUP_REQUIRED", l(
                "abra o visualizador e crie a primeira conta antes de adicionar outras",
                "open the viewer and create the first account before adding others",
            ))
        };
        if !self.0.is_file() {
            return Err(missing());
        }
        let lock = std::fs::File::create(self.0.with_extension("lock")).map_err(storage)?;
        lock.lock().map_err(storage)?;
        let mut accounts = Accounts::read(&self.0).map_err(storage)?.ok_or_else(missing)?;
        let out = change(&mut accounts.0)?;
        accounts.staged(&self.0).map_err(storage)?.persist(&self.0).map_err(|e| storage(e.error))?;
        Ok(out)
    }

    pub fn list(&self) -> Result<Vec<AccountInfo>, BaakError> {
        let accounts = Accounts::read(&self.0).map_err(storage)?;
        Ok(accounts
            .iter()
            .flat_map(Accounts::iter)
            .enumerate()
            .map(|(i, a)| AccountInfo { user: a.user.clone(), role: a.role, owner: i == 0 })
            .collect())
    }

    /// Adds an account. Without `password` one is generated; it is returned here and never again.
    pub fn add(&self, user: &str, role: Role, password: Option<&str>) -> Result<String, BaakError> {
        let user = user.trim();
        if !valid_user(user) {
            return Err(BaakError::invalid(l("informe um nome de usuário válido", "give a valid username")).at("user"));
        }
        let password = chosen(password)?;
        let account = Account::new(user.into(), &password, role).map_err(storage)?;
        self.update(|all| {
            // names that differ only in case would be easy to mistake for each other
            if all.iter().any(|a| a.user.to_lowercase() == user.to_lowercase()) {
                return Err(BaakError::new("ACCOUNT_EXISTS", l("já existe uma conta com esse nome", "an account with this name already exists")).at("user"));
            }
            if all.len() > MAX_MEMBERS {
                return Err(BaakError::invalid(l("limite de contas atingido", "too many accounts")));
            }
            all.push(account);
            Ok(())
        })?;
        Ok(password)
    }

    pub fn set_role(&self, user: &str, role: Role) -> Result<(), BaakError> {
        self.member(user, |all, i| {
            all[i].role = role;
            Ok(())
        })
    }

    pub fn remove(&self, user: &str) -> Result<(), BaakError> {
        self.member(user, |all, i| {
            all.remove(i);
            Ok(())
        })
    }

    fn member(&self, user: &str, change: impl FnOnce(&mut Vec<Account>, usize) -> Result<(), BaakError>) -> Result<(), BaakError> {
        self.update(|all| match all.iter().position(|a| a.user == user) {
            Some(0) => Err(BaakError::new("ACCOUNT_OWNER", l(
                "a primeira conta é sempre administradora e não pode ser removida",
                "the first account is always an admin and cannot be removed",
            ))
            .at("user")),
            Some(i) => change(all, i),
            None => Err(not_found(user)),
        })
    }

    /// Sets a password, generated when `password` is absent, and ends the sessions of the account.
    pub fn reset_password(&self, user: &str, password: Option<&str>) -> Result<String, BaakError> {
        let password = chosen(password)?;
        self.update(|all| {
            let account = all.iter_mut().find(|a| a.user == user).ok_or_else(|| not_found(user))?;
            account.set_password(&password).map_err(storage)
        })?;
        Ok(password)
    }
}

fn chosen(password: Option<&str>) -> Result<String, BaakError> {
    match password {
        Some(password) if valid_new_password(password) => Ok(password.into()),
        Some(_) => Err(BaakError::invalid(l(
            "a senha precisa de pelo menos 8 caracteres",
            "the password needs at least 8 characters",
        ))
        .at("password")),
        None => {
            // 20 characters out of 32 unambiguous ones: 100 bits
            const LETTERS: &[u8; 32] = b"abcdefghjkmnpqrstuvwxyz23456789Z";
            let bytes = random::<20>().map_err(storage)?;
            Ok(bytes.iter().map(|b| LETTERS[usize::from(b % 32)] as char).collect())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file() -> (tempfile::TempDir, AccountFile) {
        let dir = tempfile::tempdir().unwrap();
        let file = AccountFile::at(dir.path().join(FILE));
        Accounts::new(Account::new("ana".into(), "correct-horse", Role::Admin).unwrap()).create(file.path()).unwrap();
        (dir, file)
    }

    #[test]
    fn a_file_with_one_account_keeps_working_and_stays_readable_by_older_versions() {
        let (_dir, file) = file();
        let raw: serde_json::Value = serde_json::from_slice(&std::fs::read(file.path()).unwrap()).unwrap();
        let keys: Vec<_> = raw.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["user", "password_hash", "session_key"]);
        assert_eq!(file.list().unwrap(), [AccountInfo { user: "ana".into(), role: Role::Admin, owner: true }]);
        file.add("bia", Role::Reader, None).unwrap();
        let raw: serde_json::Value = serde_json::from_slice(&std::fs::read(file.path()).unwrap()).unwrap();
        assert_eq!(raw["user"], "ana");
        assert_eq!(raw["members"][0]["role"], "reader");
    }

    #[test]
    fn accounts_are_added_changed_and_removed() {
        let (_dir, file) = file();
        let password = file.add(" bia ", Role::Reader, None).unwrap();
        assert_eq!(password.len(), 20);
        let sign_in = |user: &str, password: &str| {
            Accounts::read(file.path()).unwrap().unwrap().sign_in(user, password).map(|a| a.role)
        };
        assert_eq!(sign_in("bia", &password), Some(Role::Reader));
        assert_eq!(sign_in("bia", "correct-horse"), None);
        assert_eq!(sign_in("nobody", "correct-horse"), None, "the owner's password opens no other name");
        assert_eq!(file.add("BIA", Role::Writer, None).unwrap_err().code, "ACCOUNT_EXISTS");
        assert_eq!(file.add("ANA", Role::Writer, None).unwrap_err().code, "ACCOUNT_EXISTS");
        assert!(file.add("caio", Role::Writer, Some("short")).is_err());

        file.set_role("bia", Role::Writer).unwrap();
        assert_eq!(sign_in("bia", &password), Some(Role::Writer));
        let token = |user: &str| {
            Accounts::read(file.path()).unwrap().unwrap().iter().find(|a| a.user == user).unwrap().token(1, true)
        };
        let before = token("bia");
        file.reset_password("bia", Some("another-one")).unwrap();
        assert_ne!(before, token("bia"), "a new password ends the open sessions");
        assert_eq!(sign_in("bia", &password), None);

        assert_eq!(file.remove("ana").unwrap_err().code, "ACCOUNT_OWNER");
        assert_eq!(file.set_role("ana", Role::Reader).unwrap_err().code, "ACCOUNT_OWNER");
        file.remove("bia").unwrap();
        assert!(file.remove("bia").is_err());
        assert_eq!(file.list().unwrap().len(), 1);
    }

    #[test]
    fn concurrent_changes_do_not_lose_each_other() {
        let (_dir, file) = file();
        std::thread::scope(|scope| {
            for i in 0..4 {
                let file = file.clone();
                scope.spawn(move || file.add(&format!("person-{i}"), Role::Reader, None).unwrap());
            }
        });
        assert_eq!(file.list().unwrap().len(), 5);
    }

    #[test]
    fn nothing_is_added_before_the_first_account() {
        let dir = tempfile::tempdir().unwrap();
        let file = AccountFile::at(dir.path().join(FILE));
        assert_eq!(file.add("bia", Role::Reader, None).unwrap_err().code, "AUTH_SETUP_REQUIRED");
        assert!(file.list().unwrap().is_empty());
        assert!(!file.path().exists());
    }
}

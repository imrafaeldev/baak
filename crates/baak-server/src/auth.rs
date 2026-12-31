use std::io;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{ConnectInfo, DefaultBodyLimit, Path as RoutePath, Request};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router};
use baak_core::BaakError;
use baak_engine::Baak;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::accounts::{Account, AccountFile, Accounts, MAX_PASSWORD, MAX_USER, Role, random, valid_new_password, valid_user};

const COOKIE: &str = "baak_auth";
/// How long a sign-in lasts without being used.
const LIFETIME: u64 = 7 * 24 * 60 * 60;
/// A sign-in in use gets a new cookie once its current one is this old, so not every response carries one.
const RENEW_AFTER: u64 = 24 * 60 * 60;

/// The `Set-Cookie` of a sign-in starting now. Without `remember` the browser drops it when it closes.
fn cookie(account: &Account, now: u64, remember: bool) -> HeaderValue {
    let max_age = if remember {
        format!("; Max-Age={LIFETIME}")
    } else {
        String::new()
    };
    HeaderValue::from_str(&format!(
        "{COOKIE}={}; HttpOnly; SameSite=Strict; Path=/{max_age}",
        account.token(now + LIFETIME, remember)
    ))
    .expect("authentication cookie is valid")
}

/// The account that signed the request's cookie, its expiry and `remember`, while it is still valid.
fn session_of<'a>(accounts: &'a Accounts, request: &Request, now: u64) -> Option<(&'a Account, u64, bool)> {
    let value = request
        .headers()
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|part| part.trim().strip_prefix(&format!("{COOKIE}=")))?;
    let mut claims = value.split('.');
    let expires = claims.next()?.parse::<u64>().ok()?;
    let remember = claims.next()? == "1";
    if now >= expires {
        return None;
    }
    accounts
        .iter()
        .find(|a| same_secret(value, &a.token(expires, remember)))
        .map(|a| (a, expires, remember))
}

/// The replacement for a valid cookie that is old enough to be renewed.
fn renewal(session: Option<(&Account, u64, bool)>, now: u64) -> Option<HeaderValue> {
    let (account, expires, remember) = session?;
    (expires < now + LIFETIME - RENEW_AFTER).then(|| cookie(account, now, remember))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

fn same_secret(given: &str, expected: &str) -> bool {
    let (a, b) = (given.as_bytes(), expected.as_bytes());
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= (*a.get(i).unwrap_or(&0) ^ *b.get(i).unwrap_or(&0)) as usize;
    }
    diff == 0
}

#[derive(Clone, Default)]
pub(crate) struct Auth(Option<Arc<AccountStore>>);

struct AccountStore {
    file: AccountFile,
    setup_code: Option<String>,
    password_checks: Arc<Semaphore>,
}

impl Auth {
    pub(crate) fn preference_dir(&self) -> Option<&Path> {
        self.0.as_ref().and_then(|account| account.file.path().parent())
    }

    pub(crate) fn from_process(exposed: bool) -> io::Result<Self> {
        if std::env::var("BAAK_AUTH_MODE").as_deref() == Ok("off") {
            return if exposed {
                Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "BAAK_AUTH_MODE=off requires a loopback listener and no BAAK_ALLOWED_HOSTS",
                ))
            } else {
                Ok(Self::default())
            };
        }
        Self::open(AccountFile::from_process(), exposed)
    }

    fn open(file: AccountFile, exposed: bool) -> io::Result<Self> {
        let accounts = Accounts::read(file.path())?;
        let setup_code = if accounts.is_none() && exposed {
            let code: String = random::<24>()?.iter().map(|b| format!("{b:02x}")).collect();
            eprintln!(
                "baak: {} {code}",
                baak_core::locale::l(
                    "código de configuração do visualizador",
                    "viewer setup code"
                )
            );
            Some(code)
        } else {
            None
        };
        Ok(Self(Some(Arc::new(AccountStore {
            file,
            setup_code,
            password_checks: Arc::new(Semaphore::new(2)),
        }))))
    }
}

impl AccountStore {
    /// Read again on every call: another process may have created or changed the accounts.
    fn current(&self) -> io::Result<Option<Accounts>> {
        Accounts::read(self.file.path())
    }
}

#[derive(Clone)]
pub(crate) struct ViewerActor(pub String);

pub(crate) fn router() -> Router<Baak> {
    Router::new()
        .route("/api/auth/session", get(session))
        .route("/api/auth/login", post(sign_in))
        .route("/api/auth/setup", post(setup))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/password", post(change_password))
        .route("/api/auth/accounts", get(accounts).post(add_account))
        .route("/api/auth/accounts/{user}", put(change_account).delete(remove_account))
        .layer(DefaultBodyLimit::max(8 * 1024))
}

/// What `role` may not do with this request, decided in one place so a new route is closed to readers by default.
fn refusal(role: Role, method: &Method, path: &str) -> Option<Response> {
    if (path.starts_with("/api/auth/accounts") || path.starts_with("/api/catalog")) && role != Role::Admin {
        return Some(auth_error(
            StatusCode::FORBIDDEN,
            "ADMIN_REQUIRED",
            "só uma conta de administração pode fazer isso",
            "only an admin account can do this",
        ));
    }
    let reading = matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS)
        // its own session and password, the tutorials it has seen and how far its offline copy got
        || path.starts_with("/api/auth/")
        || path.starts_with("/api/viewer/tours/")
        || (path.starts_with("/api/projects/") && path.ends_with("/sync/ack"));
    (!role.can_write() && !reading).then(|| {
        auth_error(
            StatusCode::FORBIDDEN,
            "ROLE_READ_ONLY",
            "esta conta só pode ler: peça acesso de escrita a quem administra o Baak",
            "this account can only read: ask whoever manages Baak for write access",
        )
    })
}

pub(crate) async fn guard(auth: Auth, mut request: Request, next: Next) -> Response {
    let Some(store) = auth.0 else {
        // No accounts: only this computer reaches the server, and it may do everything.
        request.extensions_mut().insert(ViewerActor("pwa".into()));
        return next.run(request).await;
    };
    let path = request.uri().path();
    let auth_route = path.starts_with("/api/auth/");
    let public = matches!(
        path,
        "/api/auth/login" | "/api/auth/session" | "/api/auth/setup" | "/api/health" | "/api/locale"
    ) || (!path.starts_with("/api/")
        && !path.starts_with("/live/")
        && !path.starts_with("/snapshot/")
        && path != "/projetos.json");
    let accounts = match store.current() {
        Ok(accounts) => accounts,
        Err(error) => return storage_error(error),
    };
    let session = accounts.as_ref().and_then(|a| session_of(a, &request, now()));
    if !public && session.is_none() {
        return auth_error(
            StatusCode::UNAUTHORIZED,
            "AUTH_REQUIRED",
            "autenticação necessária",
            "authentication required",
        );
    }
    let renewal = renewal(session, now());
    if let Some((account, ..)) = session {
        if let Some(refused) = refusal(account.role, request.method(), path) {
            return refused;
        }
        let actor = ViewerActor(account.user.clone());
        request.extensions_mut().insert(actor);
    }
    let mut response = next.run(request).await;
    // Sign-in and sign-out set their own cookie.
    if let Some(cookie) = renewal
        && !response.headers().contains_key(header::SET_COOKIE)
    {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    if auth_route {
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

#[derive(Deserialize)]
struct Credentials {
    user: String,
    password: String,
    #[serde(default)]
    remember: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Setup {
    #[serde(flatten)]
    credentials: Credentials,
    setup_code: Option<String>,
}

async fn session(Extension(auth): Extension<Auth>, request: Request) -> Response {
    let Some(store) = auth.0 else {
        return Json(json!({"authenticated": true, "account": null, "role": Role::Admin})).into_response();
    };
    match store.current() {
        Ok(Some(accounts)) => {
            let account = session_of(&accounts, &request, now()).map(|(account, ..)| account);
            Json(json!({
                "authenticated": account.is_some(), "account": account.map(|a| &a.user), "role": account.map(|a| a.role),
            }))
            .into_response()
        }
        Ok(None) => Json(json!({
            "authenticated": false, "account": null, "setupRequired": true,
            "setupCodeRequired": store.setup_code.is_some(),
        }))
        .into_response(),
        Err(e) => storage_error(e),
    }
}

async fn sign_in(Extension(auth): Extension<Auth>, Json(input): Json<Credentials>) -> Response {
    let Some(store) = auth.0 else {
        return setup_unavailable();
    };
    let remember = input.remember;
    let Ok(permit) = store.password_checks.clone().try_acquire_owned() else {
        return auth_busy();
    };
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match store.current() {
            Ok(Some(accounts)) => {
                let account = (input.user.len() <= MAX_USER && input.password.len() <= MAX_PASSWORD)
                    .then(|| accounts.sign_in(input.user.trim(), &input.password))
                    .flatten();
                if let Some(account) = account {
                    login(account, remember)
                } else {
                    auth_error(
                        StatusCode::UNAUTHORIZED,
                        "AUTH_INVALID",
                        "usuário ou senha inválidos",
                        "invalid username or password",
                    )
                }
            }
            Ok(None) => auth_error(
                StatusCode::CONFLICT,
                "AUTH_SETUP_REQUIRED",
                "crie a conta primeiro",
                "create the account first",
            ),
            Err(e) => storage_error(e),
        }
    })
    .await
    {
        Ok(response) => response,
        Err(e) => storage_error(e),
    }
}

async fn setup(
    Extension(auth): Extension<Auth>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(input): Json<Setup>,
) -> Response {
    let Some(store) = auth.0 else {
        return setup_unavailable();
    };
    let local_peer = peer.is_some_and(|Extension(ConnectInfo(addr))| addr.ip().is_loopback());
    let direct_local = local_peer
        && headers
            .get(header::HOST)
            .and_then(|h| h.to_str().ok())
            .is_some_and(|host| crate::security::Policy::default().allows_host(host))
        && ![
            "forwarded",
            "x-forwarded-for",
            "x-forwarded-host",
            "x-forwarded-proto",
        ]
        .iter()
        .any(|name| headers.contains_key(*name));
    match store.current() {
        Ok(Some(_)) => return setup_unavailable(),
        Ok(None) => {}
        Err(e) => return storage_error(e),
    }
    if !setup_origin_allowed(&headers, direct_local)
        || (store.setup_code.is_none() && !direct_local)
        || store.setup_code.as_deref().is_some_and(|required| {
            !same_secret(
                input.setup_code.as_deref().unwrap_or_default().trim(),
                required,
            )
        })
    {
        return auth_error(
            StatusCode::FORBIDDEN,
            "AUTH_SETUP_FORBIDDEN",
            "configuração não autorizada",
            "setup is not authorized",
        );
    }
    let Credentials {
        user,
        password,
        remember,
    } = input.credentials;
    let user = user.trim();
    if !valid_user(user) || !valid_new_password(&password) {
        return auth_error(
            StatusCode::BAD_REQUEST,
            "AUTH_SETUP_INVALID",
            "informe um usuário válido e uma senha de pelo menos 8 caracteres",
            "enter a valid username and a password of at least 8 characters",
        );
    }
    let user = user.to_owned();
    let Ok(permit) = store.password_checks.clone().try_acquire_owned() else {
        return auth_busy();
    };
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match store.current() {
            Ok(None) => {}
            Ok(Some(_)) => return setup_unavailable(),
            Err(e) => return storage_error(e),
        }
        let accounts = match Account::new(user, &password, Role::Admin) {
            Ok(owner) => Accounts::new(owner),
            Err(e) => return storage_error(e),
        };
        match accounts.create(store.file.path()) {
            Ok(()) => login(accounts.owner(), remember),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => setup_unavailable(),
            Err(e) => storage_error(e),
        }
    })
    .await
    {
        Ok(response) => response,
        Err(e) => storage_error(e),
    }
}

/// Runs a change to the accounts off the async threads, one password check at a time.
async fn on_accounts(
    auth: Auth,
    headers: &HeaderMap,
    change: impl FnOnce(&AccountStore) -> Result<Response, BaakError> + Send + 'static,
) -> Response {
    let Some(store) = auth.0 else {
        return auth_error(
            StatusCode::CONFLICT,
            "ACCOUNTS_DISABLED",
            "este servidor não usa contas",
            "this server does not use accounts",
        );
    };
    if !crate::routes::sync::allowed(headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(permit) = store.password_checks.clone().try_acquire_owned() else {
        return auth_busy();
    };
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        change(&store)
    })
    .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => {
            let status = match error.code.as_str() {
                "NOT_FOUND" => StatusCode::NOT_FOUND,
                "ACCOUNT_EXISTS" | "ACCOUNT_OWNER" => StatusCode::CONFLICT,
                "AUTH_STORAGE" => return storage_error(error),
                "AUTH_INVALID" => StatusCode::FORBIDDEN,
                _ => StatusCode::BAD_REQUEST,
            };
            (status, Json(json!({"error": error}))).into_response()
        }
        Err(e) => storage_error(e),
    }
}

async fn accounts(Extension(auth): Extension<Auth>) -> Response {
    let Some(store) = auth.0 else {
        return Json(json!({"accounts": []})).into_response();
    };
    match store.file.list() {
        Ok(accounts) => Json(json!({"accounts": accounts})).into_response(),
        Err(e) => storage_error(e),
    }
}

#[derive(Deserialize)]
struct NewAccount {
    user: String,
    role: Role,
}

/// The generated password is in this answer and nowhere else.
async fn add_account(Extension(auth): Extension<Auth>, headers: HeaderMap, Json(input): Json<NewAccount>) -> Response {
    on_accounts(auth, &headers, move |store| {
        let password = store.file.add(&input.user, input.role, None)?;
        Ok(Json(json!({"user": input.user.trim(), "role": input.role, "password": password})).into_response())
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountChange {
    role: Option<Role>,
    #[serde(default)]
    reset_password: bool,
}

async fn change_account(
    Extension(auth): Extension<Auth>,
    RoutePath(user): RoutePath<String>,
    headers: HeaderMap,
    Json(input): Json<AccountChange>,
) -> Response {
    on_accounts(auth, &headers, move |store| {
        if let Some(role) = input.role {
            store.file.set_role(&user, role)?;
        }
        let password = input.reset_password.then(|| store.file.reset_password(&user, None)).transpose()?;
        Ok(Json(json!({"user": user, "password": password})).into_response())
    })
    .await
}

async fn remove_account(
    Extension(auth): Extension<Auth>,
    RoutePath(user): RoutePath<String>,
    headers: HeaderMap,
) -> Response {
    on_accounts(auth, &headers, move |store| {
        store.file.remove(&user)?;
        Ok(StatusCode::NO_CONTENT.into_response())
    })
    .await
}

#[derive(Deserialize)]
struct PasswordChange {
    current: String,
    password: String,
}

/// The person's own password. Every other session of the account ends; this one goes on with a new cookie.
async fn change_password(
    Extension(auth): Extension<Auth>,
    Extension(ViewerActor(user)): Extension<ViewerActor>,
    headers: HeaderMap,
    Json(input): Json<PasswordChange>,
) -> Response {
    on_accounts(auth, &headers, move |store| {
        let read = || store.current().ok().flatten().ok_or_else(|| BaakError::new("AUTH_STORAGE", "accounts unavailable"));
        if input.current.len() > MAX_PASSWORD || read()?.sign_in(&user, &input.current).is_none() {
            return Err(BaakError::new("AUTH_INVALID", baak_core::locale::l("a senha atual não confere", "the current password is wrong")).at("current"));
        }
        store.file.reset_password(&user, Some(&input.password))?;
        let accounts = read()?;
        let account = accounts.iter().find(|a| a.user == user).ok_or_else(|| BaakError::not_found("account removed"))?;
        // the browser keeps it only until it closes, as in a sign-in that is not remembered
        Ok(login(account, false))
    })
    .await
}

fn setup_origin_allowed(headers: &HeaderMap, direct_local: bool) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|h| h.to_str().ok()) else {
        return false;
    };
    let Some(origin) = headers.get(header::ORIGIN).and_then(|h| h.to_str().ok()) else {
        return false;
    };
    origin == format!("https://{host}") || (direct_local && origin == format!("http://{host}"))
}

fn auth_error(status: StatusCode, code: &str, pt: &'static str, en: &'static str) -> Response {
    (
        status,
        Json(json!({"error": {"code": code, "message": baak_core::locale::l(pt, en)}})),
    )
        .into_response()
}

fn setup_unavailable() -> Response {
    auth_error(
        StatusCode::CONFLICT,
        "AUTH_SETUP_UNAVAILABLE",
        "cadastro inicial indisponível",
        "initial setup unavailable",
    )
}

fn storage_error(error: impl std::fmt::Display) -> Response {
    tracing::error!(%error, "viewer authentication storage error");
    auth_error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "AUTH_STORAGE",
        "não foi possível acessar a conta",
        "could not access the account",
    )
}

fn auth_busy() -> Response {
    auth_error(
        StatusCode::TOO_MANY_REQUESTS,
        "AUTH_BUSY",
        "tente novamente em instantes",
        "try again in a moment",
    )
}

fn login(account: &Account, remember: bool) -> Response {
    let mut response =
        axum::Json(json!({"authenticated": true, "account": account.user, "role": account.role})).into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, cookie(account, now(), remember));
    response
}

async fn logout() -> Response {
    let mut response = axum::Json(json!({"authenticated": false})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_static("baak_auth=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::{Body, to_bytes};
    use serde_json::Value;
    use tower::ServiceExt;

    fn accounts(password: &str) -> Accounts {
        Accounts::new(Account::new("ana".into(), password, Role::Admin).unwrap())
    }

    fn with_cookie(set_cookie: &HeaderValue) -> Request {
        let pair = set_cookie.to_str().unwrap().split(';').next().unwrap();
        Request::builder()
            .header(header::COOKIE, pair)
            .body(Body::empty())
            .unwrap()
    }

    fn request(path: &str, host: &str, origin: &str, body: Option<Value>) -> Request {
        Request::builder()
            .method(if body.is_some() { "POST" } else { "GET" })
            .uri(path)
            .header(header::HOST, host)
            .header(header::ORIGIN, origin)
            .header(header::CONTENT_TYPE, "application/json")
            .extension(ConnectInfo(
                "127.0.0.1:55100".parse::<SocketAddr>().unwrap(),
            ))
            .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
            .unwrap()
    }

    async fn body(response: Response) -> Value {
        let bytes = to_bytes(response.into_body(), 8192).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    async fn engine() -> Baak {
        Baak::new(
            baak_store::open("sqlite::memory:", Default::default())
                .await
                .unwrap(),
        )
    }

    #[tokio::test]
    async fn first_account_is_created_once_and_survives_restart() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("viewer-auth.json");
        let baak = engine().await;
        let start = || {
            crate::router_with_source_access(
                baak.clone(),
                None,
                None,
                crate::Policy::default(),
                false,
                Auth::open(AccountFile::at(path.clone()), false).unwrap(),
            )
        };
        let app = start();
        let other = start();
        let local = |path, input| request(path, "localhost:7420", "http://localhost:7420", input);
        let projects = app
            .clone()
            .oneshot(local("/api/projects", None))
            .await
            .unwrap();
        assert_eq!(projects.status(), StatusCode::UNAUTHORIZED);
        let initial = app
            .clone()
            .oneshot(local("/api/auth/session", None))
            .await
            .unwrap();
        assert_eq!(initial.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(body(initial).await["setupRequired"], true);
        let credentials = json!({"user": "shop", "password": "test-password", "remember": true});
        let cross_origin = request(
            "/api/auth/setup",
            "localhost:7420",
            "http://other.example",
            Some(credentials.clone()),
        );
        assert_eq!(
            app.clone().oneshot(cross_origin).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        let invalid = local(
            "/api/auth/setup",
            Some(json!({"user": " ", "password": "short"})),
        );
        assert_eq!(
            app.clone().oneshot(invalid).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        let (first, second) = tokio::join!(
            app.oneshot(local("/api/auth/setup", Some(credentials.clone()))),
            other.oneshot(local("/api/auth/setup", Some(credentials.clone()))),
        );
        let (first, second) = (first.unwrap(), second.unwrap());
        let (created, duplicate) = if first.status() == StatusCode::OK {
            (first, second)
        } else {
            (second, first)
        };
        assert_eq!(created.status(), StatusCode::OK);
        assert_eq!(duplicate.status(), StatusCode::CONFLICT);
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(saved.contains("$argon2id$"));
        assert!(!saved.contains("test-password"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }

        let app = start();
        let mut projects = with_cookie(&created.headers()[header::SET_COOKIE]);
        *projects.uri_mut() = "/api/projects".parse().unwrap();
        assert_eq!(
            app.clone().oneshot(projects).await.unwrap().status(),
            StatusCode::OK
        );
        let login = app
            .oneshot(local(
                "/api/auth/login",
                Some(json!({
                    "user": " shop ",
                    "password": "test-password",
                })),
            ))
            .await
            .unwrap();
        assert_eq!(
            body(login).await,
            json!({"authenticated": true, "account": "shop", "role": "admin"})
        );
    }

    #[tokio::test]
    async fn network_setup_requires_the_code_and_https() {
        let temp = tempfile::tempdir().unwrap();
        let auth = Auth::open(AccountFile::at(temp.path().join("viewer-auth.json")), true).unwrap();
        let code = auth.0.as_ref().unwrap().setup_code.clone().unwrap();
        let app = crate::router_with_source_access(
            engine().await,
            None,
            None,
            crate::Policy::from_list("viewer.example"),
            false,
            auth,
        );
        let remote = |origin, code| {
            request(
                "/api/auth/setup",
                "viewer.example",
                origin,
                Some(json!({"user": "shop", "password": "test-password", "setupCode": code})),
            )
        };
        for (origin, code) in [
            ("https://viewer.example", ""),
            ("http://viewer.example", code.as_str()),
        ] {
            let response = app.clone().oneshot(remote(origin, code)).await.unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
        let response = app
            .oneshot(remote("https://viewer.example", &code))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[test]
    fn validates_credentials_without_putting_password_in_cookie() {
        let accounts = accounts("correct-horse");
        assert!(accounts.sign_in("ana", "correct-horse").is_some());
        assert!(accounts.sign_in("ana", "wrong").is_none());
        assert!(!accounts.owner().token(1, true).contains("correct-horse"));
    }

    #[test]
    fn only_a_remembered_sign_in_outlives_the_browser() {
        let accounts = accounts("correct-horse");
        let kept = cookie(accounts.owner(), 0, true);
        assert!(kept.to_str().unwrap().ends_with("; Max-Age=604800"));
        assert!(!cookie(accounts.owner(), 0, false).to_str().unwrap().contains("Max-Age"));
    }

    #[test]
    fn expires_after_seven_days_and_rejects_tampering() {
        let mine = accounts("correct-horse");
        let request = with_cookie(&cookie(mine.owner(), 1_000, true));
        let found = |accounts: &Accounts, request: &Request, at: u64| {
            session_of(accounts, request, at).map(|(a, expires, remember)| (a.user.clone(), expires, remember))
        };
        assert_eq!(found(&mine, &request, 1_000 + LIFETIME - 1), Some(("ana".into(), 1_000 + LIFETIME, true)));
        assert_eq!(found(&mine, &request, 1_000 + LIFETIME), None);
        assert_eq!(found(&accounts("changed"), &request, 1_000), None);

        let forged = mine.owner().token(1_000 + LIFETIME, true).replacen(
            &(1_000 + LIFETIME).to_string(),
            &(1_000 + 2 * LIFETIME).to_string(),
            1,
        );
        let forged = HeaderValue::from_str(&format!("{COOKIE}={forged}")).unwrap();
        assert_eq!(found(&mine, &with_cookie(&forged), 1_000), None);
    }

    #[test]
    fn use_renews_for_another_seven_days_keeping_the_choice() {
        let accounts = accounts("correct-horse");
        for remember in [true, false] {
            let request = with_cookie(&cookie(accounts.owner(), 0, remember));
            let renewed = |at| renewal(session_of(&accounts, &request, at), at);
            assert!(renewed(RENEW_AFTER).is_none());
            assert_eq!(renewed(RENEW_AFTER + 1), Some(cookie(accounts.owner(), RENEW_AFTER + 1, remember)));
            assert!(renewed(LIFETIME).is_none());
        }
    }

    /// A server with the owner `ana` and one member per role, and the cookies of each.
    struct Team {
        app: Router,
        file: AccountFile,
        _dir: tempfile::TempDir,
    }

    impl Team {
        async fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let file = AccountFile::at(dir.path().join("viewer-auth.json"));
            accounts("correct-horse").create(file.path()).unwrap();
            for (user, role) in [("rita", Role::Reader), ("wanda", Role::Writer), ("alice", Role::Admin)] {
                file.add(user, role, Some("team-password")).unwrap();
            }
            let baak = engine().await;
            baak.create_project("p", None, None).await.unwrap();
            let auth = Auth::open(file.clone(), false).unwrap();
            let app = crate::router_with_source_access(baak, None, None, crate::Policy::default(), false, auth);
            Self { app, file, _dir: dir }
        }

        fn cookie(&self, user: &str) -> HeaderValue {
            let accounts = Accounts::read(self.file.path()).unwrap().unwrap();
            cookie(accounts.iter().find(|a| a.user == user).unwrap(), now(), false)
        }

        async fn send(&self, cookie: &HeaderValue, method: &str, path: &str, body: Value) -> Response {
            let mut request = request(path, "localhost:7420", "http://localhost:7420", Some(body));
            *request.method_mut() = method.parse().unwrap();
            let pair = cookie.to_str().unwrap().split(';').next().unwrap();
            request.headers_mut().insert(header::COOKIE, HeaderValue::from_str(pair).unwrap());
            request.headers_mut().insert("x-baak-sync", HeaderValue::from_static("1"));
            self.app.clone().oneshot(request).await.unwrap()
        }

        async fn code(&self, user: &str, method: &str, path: &str) -> Option<String> {
            let response = self.send(&self.cookie(user), method, path, json!({})).await;
            if response.status() != StatusCode::FORBIDDEN {
                return None;
            }
            Some(body(response).await["error"]["code"].as_str().unwrap_or_default().to_owned())
        }
    }

    #[tokio::test]
    async fn a_reader_reads_everything_and_writes_nothing() {
        let team = Team::new().await;
        let writes = [
            ("POST", "/api/projects/p/sync/push"),
            ("POST", "/api/projects/p/review"),
            ("POST", "/api/projects/p/queries"),
            ("DELETE", "/api/projects/p/queries/q"),
            ("PUT", "/api/projects/p/daily-report"),
            ("POST", "/api/projects/p/engineering-reviews/r/propose"),
            // a route that does not exist yet is closed too
            ("PATCH", "/api/projects/p/anything-new"),
        ];
        for (method, path) in writes {
            assert_eq!(team.code("rita", method, path).await.as_deref(), Some("ROLE_READ_ONLY"), "{method} {path}");
            for user in ["wanda", "alice", "ana"] {
                assert_eq!(team.code(user, method, path).await, None, "{user} {method} {path}");
            }
        }
        for path in ["/api/projects", "/api/projects/p", "/api/projects/p/graph", "/api/projects/p/offline"] {
            let response = team.send(&team.cookie("rita"), "GET", path, json!({})).await;
            assert_eq!(response.status(), StatusCode::OK, "{path}");
        }
        assert_eq!(team.code("rita", "POST", "/api/viewer/tours/graph/claim").await, None);
        assert_eq!(team.code("rita", "POST", "/api/projects/p/sync/ack").await, None);
    }

    #[tokio::test]
    async fn only_an_admin_manages_accounts_and_changes_apply_at_once() {
        let team = Team::new().await;
        for user in ["rita", "wanda"] {
            for (method, path) in [
                ("GET", "/api/auth/accounts"),
                ("POST", "/api/auth/accounts"),
                ("PUT", "/api/auth/accounts/rita"),
                ("DELETE", "/api/auth/accounts/alice"),
                ("GET", "/api/catalog"),
                ("POST", "/api/catalog/connections"),
            ] {
                assert_eq!(team.code(user, method, path).await.as_deref(), Some("ADMIN_REQUIRED"), "{user} {method} {path}");
            }
        }
        let alice = team.cookie("alice");
        let rita = team.cookie("rita");
        let listed = body(team.send(&alice, "GET", "/api/auth/accounts", json!({})).await).await;
        assert_eq!(listed["accounts"][0], json!({"user": "ana", "role": "admin", "owner": true}));
        assert_eq!(listed["accounts"].as_array().unwrap().len(), 4);
        assert!(!listed.to_string().contains("argon2"));

        // promoted and demoted without signing in again
        let role = |role: &'static str| team.send(&alice, "PUT", "/api/auth/accounts/rita", json!({"role": role}));
        assert_eq!(role("writer").await.status(), StatusCode::OK);
        assert_eq!(team.code("rita", "POST", "/api/projects/p/sync/push").await, None);
        assert_eq!(role("reader").await.status(), StatusCode::OK);
        assert!(team.code("rita", "POST", "/api/projects/p/sync/push").await.is_some());

        let created = team.send(&alice, "POST", "/api/auth/accounts", json!({"user": "novo", "role": "reader"})).await;
        let created = body(created).await;
        assert!(team.file.list().unwrap().iter().any(|a| a.user == "novo"));
        let login = team
            .send(&HeaderValue::from_static("x=1"), "POST", "/api/auth/login", json!({"user": "novo", "password": created["password"]}))
            .await;
        assert_eq!(body(login).await["role"], "reader");

        // a removed person is out on the next request
        assert_eq!(team.send(&alice, "DELETE", "/api/auth/accounts/rita", json!({})).await.status(), StatusCode::NO_CONTENT);
        assert_eq!(team.send(&rita, "GET", "/api/projects", json!({})).await.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(team.send(&alice, "DELETE", "/api/auth/accounts/ana", json!({})).await.status(), StatusCode::CONFLICT);
        assert_eq!(team.send(&alice, "DELETE", "/api/auth/accounts/rita", json!({})).await.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn each_person_changes_their_own_password() {
        let team = Team::new().await;
        let before = team.cookie("rita");
        let wrong = team.send(&before, "POST", "/api/auth/password", json!({"current": "nope", "password": "a-new-password"})).await;
        assert_eq!(wrong.status(), StatusCode::FORBIDDEN);
        let short = team.send(&before, "POST", "/api/auth/password", json!({"current": "team-password", "password": "short"})).await;
        assert_eq!(short.status(), StatusCode::BAD_REQUEST);
        let changed = team
            .send(&before, "POST", "/api/auth/password", json!({"current": "team-password", "password": "a-new-password"}))
            .await;
        assert_eq!(changed.status(), StatusCode::OK);
        let after = changed.headers()[header::SET_COOKIE].clone();
        assert_eq!(team.send(&before, "GET", "/api/projects", json!({})).await.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(team.send(&after, "GET", "/api/projects", json!({})).await.status(), StatusCode::OK);
        let anonymous = team.send(&HeaderValue::from_static("x=1"), "POST", "/api/auth/password", json!({"current": "a", "password": "b"})).await;
        assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn an_account_change_from_another_site_is_refused() {
        let team = Team::new().await;
        let mut request = request("/api/auth/accounts", "localhost:7420", "http://other.example", Some(json!({"user": "x", "role": "admin"})));
        let pair = team.cookie("ana").to_str().unwrap().split(';').next().unwrap().to_owned();
        request.headers_mut().insert(header::COOKIE, HeaderValue::from_str(&pair).unwrap());
        request.headers_mut().insert("x-baak-sync", HeaderValue::from_static("1"));
        assert_eq!(team.app.clone().oneshot(request).await.unwrap().status(), StatusCode::FORBIDDEN);
        assert_eq!(team.file.list().unwrap().len(), 4);
    }
}

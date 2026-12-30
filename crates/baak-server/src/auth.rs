use std::io::{self, Write};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use axum::extract::{ConnectInfo, DefaultBodyLimit, Request};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use baak_engine::Baak;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;
use tokio::sync::Semaphore;

const COOKIE: &str = "baak_auth";
/// How long a sign-in lasts without being used.
const LIFETIME: u64 = 7 * 24 * 60 * 60;
/// A sign-in in use gets a new cookie once its current one is this old, so not every response carries one.
const RENEW_AFTER: u64 = 24 * 60 * 60;

#[derive(Deserialize, Serialize)]
struct Config {
    user: String,
    password_hash: String,
    session_key: [u8; 32],
}

impl Config {
    fn new(user: String, password: &str) -> io::Result<Self> {
        let salt = SaltString::encode_b64(&random::<16>()?).map_err(io::Error::other)?;
        let password_hash = Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map_err(io::Error::other)?
            .to_string();
        Ok(Self {
            user,
            password_hash,
            session_key: random()?,
        })
    }

    fn read(path: &Path) -> io::Result<Option<Self>> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        serde_json::from_slice(&bytes).map(Some).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "invalid viewer authentication file",
            )
        })
    }

    fn persist(&self, path: &Path) -> io::Result<()> {
        let parent = path.parent().expect("authentication file has a parent");
        std::fs::create_dir_all(parent)?;
        let mut file = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut file, self)?;
        file.flush()?;
        file.as_file().sync_all()?;
        file.persist_noclobber(path).map_err(|e| e.error)?;
        Ok(())
    }

    fn valid_credentials(&self, user: &str, password: &str) -> bool {
        let valid_password = PasswordHash::new(&self.password_hash).is_ok_and(|hash| {
            Argon2::default()
                .verify_password(password.as_bytes(), &hash)
                .is_ok()
        });
        valid_password && same_secret(user, &self.user)
    }

    /// `<expiry>.<remember>.<HMAC>`, signed with the key generated when the account was created.
    fn token(&self, expires: u64, remember: bool) -> String {
        let claims = format!("{expires}.{}", u8::from(remember));
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.session_key)
            .expect("HMAC accepts keys of any length");
        mac.update(self.user.as_bytes());
        mac.update(&[0]);
        mac.update(claims.as_bytes());
        format!("{claims}.{:x}", mac.finalize().into_bytes())
    }

    /// The `Set-Cookie` of a sign-in starting now. Without `remember` the browser drops it when it closes.
    fn cookie(&self, now: u64, remember: bool) -> HeaderValue {
        let max_age = if remember {
            format!("; Max-Age={LIFETIME}")
        } else {
            String::new()
        };
        HeaderValue::from_str(&format!(
            "{COOKIE}={}; HttpOnly; SameSite=Strict; Path=/{max_age}",
            self.token(now + LIFETIME, remember)
        ))
        .expect("authentication cookie is valid")
    }

    /// The expiry and `remember` of the request's cookie, when it is one of ours and still valid.
    fn session(&self, request: &Request, now: u64) -> Option<(u64, bool)> {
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
        (same_secret(value, &self.token(expires, remember)) && now < expires)
            .then_some((expires, remember))
    }

    fn valid_cookie(&self, request: &Request) -> bool {
        self.session(request, now()).is_some()
    }

    /// The replacement for a valid cookie that is old enough to be renewed.
    fn renewal(&self, request: &Request, now: u64) -> Option<HeaderValue> {
        let (expires, remember) = self.session(request, now)?;
        (expires < now + LIFETIME - RENEW_AFTER).then(|| self.cookie(now, remember))
    }
}

fn random<const N: usize>() -> io::Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    Ok(bytes)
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
    path: PathBuf,
    config: OnceLock<Config>,
    setup_code: Option<String>,
    password_checks: Arc<Semaphore>,
}

impl Auth {
    pub(crate) fn preference_dir(&self) -> Option<&Path> {
        self.0.as_ref().and_then(|account| account.path.parent())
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
        let env = baak_engine::harness::HarnessEnv::from_process();
        let dir = baak_engine::harness::config::ConfigStore::new(env).dir();
        Self::open(dir.join("viewer-auth.json"), exposed)
    }

    fn open(path: PathBuf, exposed: bool) -> io::Result<Self> {
        let config = Config::read(&path)?;
        let setup_code = if config.is_none() && exposed {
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
            path,
            config: config.map(OnceLock::from).unwrap_or_default(),
            setup_code,
            password_checks: Arc::new(Semaphore::new(2)),
        }))))
    }
}

impl AccountStore {
    fn current(&self) -> io::Result<Option<&Config>> {
        if self.config.get().is_none()
            && let Some(config) = Config::read(&self.path)?
        {
            // Another process using the same configuration directory may have created the account.
            let _ = self.config.set(config);
        }
        Ok(self.config.get())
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
        .layer(DefaultBodyLimit::max(8 * 1024))
}

pub(crate) async fn guard(auth: Auth, mut request: Request, next: Next) -> Response {
    let Some(store) = auth.0 else {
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
    let config = match store.current() {
        Ok(config) => config,
        Err(error) => return storage_error(error),
    };
    let session = config.and_then(|c| c.session(&request, now()));
    if !public && session.is_none() {
        return auth_error(
            StatusCode::UNAUTHORIZED,
            "AUTH_REQUIRED",
            "autenticação necessária",
            "authentication required",
        );
    }
    if let Some(config) = config.filter(|_| session.is_some()) {
        request
            .extensions_mut()
            .insert(ViewerActor(config.user.clone()));
    }
    let renewal = config.and_then(|c| c.renewal(&request, now()));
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
        return Json(json!({"authenticated": true, "account": null})).into_response();
    };
    match store.current() {
        Ok(Some(config)) => {
            let authenticated = config.valid_cookie(&request);
            let account = authenticated.then_some(&config.user);
            Json(json!({"authenticated": authenticated, "account": account})).into_response()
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
            Ok(Some(config)) => {
                if input.user.len() <= 128
                    && input.password.len() <= 1024
                    && config.valid_credentials(input.user.trim(), &input.password)
                {
                    login(config, remember)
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
    if user.is_empty()
        || user.len() > 128
        || user.chars().any(char::is_control)
        || password.trim().is_empty()
        || password.chars().count() < 8
        || password.len() > 1024
    {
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
        let config = match Config::new(user, &password) {
            Ok(config) => config,
            Err(e) => return storage_error(e),
        };
        match config.persist(&store.path) {
            Ok(()) => {
                let response = login(&config, remember);
                let _ = store.config.set(config);
                response
            }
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

fn login(config: &Config, remember: bool) -> Response {
    let mut response =
        axum::Json(json!({"authenticated": true, "account": config.user})).into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, config.cookie(now(), remember));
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

    fn config(password: &str) -> Config {
        Config::new("ana".into(), password).unwrap()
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
                Auth::open(path.clone(), false).unwrap(),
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
            json!({"authenticated": true, "account": "shop"})
        );
    }

    #[tokio::test]
    async fn network_setup_requires_the_code_and_https() {
        let temp = tempfile::tempdir().unwrap();
        let auth = Auth::open(temp.path().join("viewer-auth.json"), true).unwrap();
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
        let config = config("correct-horse");
        assert!(config.valid_credentials("ana", "correct-horse"));
        assert!(!config.valid_credentials("ana", "wrong"));
        assert!(!config.token(1, true).contains("correct-horse"));
    }

    #[test]
    fn only_a_remembered_sign_in_outlives_the_browser() {
        let config = config("correct-horse");
        let kept = config.cookie(0, true);
        assert!(kept.to_str().unwrap().ends_with("; Max-Age=604800"));
        assert!(
            !config
                .cookie(0, false)
                .to_str()
                .unwrap()
                .contains("Max-Age")
        );
    }

    #[test]
    fn expires_after_seven_days_and_rejects_tampering() {
        let config_a = config("correct-horse");
        let request = with_cookie(&config_a.cookie(1_000, true));
        assert_eq!(
            config_a.session(&request, 1_000 + LIFETIME - 1),
            Some((1_000 + LIFETIME, true))
        );
        assert_eq!(config_a.session(&request, 1_000 + LIFETIME), None);
        assert_eq!(config("changed").session(&request, 1_000), None);

        let forged = config_a.token(1_000 + LIFETIME, true).replacen(
            &(1_000 + LIFETIME).to_string(),
            &(1_000 + 2 * LIFETIME).to_string(),
            1,
        );
        let forged = HeaderValue::from_str(&format!("{COOKIE}={forged}")).unwrap();
        assert_eq!(config_a.session(&with_cookie(&forged), 1_000), None);
    }

    #[test]
    fn use_renews_for_another_seven_days_keeping_the_choice() {
        let config = config("correct-horse");
        for remember in [true, false] {
            let request = with_cookie(&config.cookie(0, remember));
            assert!(config.renewal(&request, RENEW_AFTER).is_none());
            assert_eq!(
                config.renewal(&request, RENEW_AFTER + 1),
                Some(config.cookie(RENEW_AFTER + 1, remember))
            );
            assert!(config.renewal(&request, LIFETIME).is_none());
        }
    }
}

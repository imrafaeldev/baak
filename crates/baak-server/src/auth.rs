use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hmac::{Hmac, Mac};
use serde_json::json;
use sha2::Sha256;

const COOKIE: &str = "baak_auth";
/// How long a sign-in lasts without being used.
const LIFETIME: u64 = 7 * 24 * 60 * 60;
/// A sign-in in use gets a new cookie once its current one is this old, so not every response carries one.
const RENEW_AFTER: u64 = 24 * 60 * 60;

#[derive(Clone)]
pub(crate) struct Config {
    pub(crate) user: String,
    password: String,
}

impl Config {
    pub(crate) fn from_env() -> Option<Self> {
        let user = std::env::var("BAAK_AUTH_USER")
            .ok()
            .filter(|v| !v.is_empty())?;
        let password = std::env::var("BAAK_AUTH_PASSWORD")
            .ok()
            .filter(|v| !v.is_empty())?;
        Some(Self { user, password })
    }

    pub(crate) fn valid_credentials(&self, user: &str, password: &str) -> bool {
        same_secret(user, &self.user) && same_secret(password, &self.password)
    }

    /// `<expiry>.<remember>.<HMAC>`, keyed by the password: changing it ends every sign-in.
    fn token(&self, expires: u64, remember: bool) -> String {
        let claims = format!("{expires}.{}", u8::from(remember));
        let mut mac = Hmac::<Sha256>::new_from_slice(self.password.as_bytes())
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

    pub(crate) fn valid_cookie(&self, request: &Request) -> bool {
        self.session(request, now()).is_some()
    }

    /// The replacement for a valid cookie that is old enough to be renewed.
    fn renewal(&self, request: &Request, now: u64) -> Option<HeaderValue> {
        let (expires, remember) = self.session(request, now)?;
        (expires < now + LIFETIME - RENEW_AFTER).then(|| self.cookie(now, remember))
    }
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

pub(crate) async fn guard(config: Option<Config>, request: Request, next: Next) -> Response {
    let Some(config) = config else {
        return next.run(request).await;
    };
    let path = request.uri().path();
    let public = matches!(
        path,
        "/api/auth/login" | "/api/auth/session" | "/api/health" | "/api/locale"
    ) || (!path.starts_with("/api/")
        && !path.starts_with("/live/")
        && !path.starts_with("/snapshot/")
        && path != "/projetos.json");
    if public || config.valid_cookie(&request) {
        let renewal = config.renewal(&request, now());
        let mut response = next.run(request).await;
        // sign-in and sign-out set their own cookie, which a renewal must not override
        if let Some(cookie) = renewal
            && !response.headers().contains_key(header::SET_COOKIE)
        {
            response.headers_mut().append(header::SET_COOKIE, cookie);
        }
        response
    } else {
        (
            StatusCode::UNAUTHORIZED,
            [(header::CONTENT_TYPE, "application/json")],
            Body::from(
                json!({"error": {"code": "AUTH_REQUIRED", "message": baak_core::locale::l("autenticação necessária", "authentication required")}})
                    .to_string(),
            ),
        )
            .into_response()
    }
}

pub(crate) fn login(config: &Config, remember: bool) -> Response {
    let mut response =
        axum::Json(json!({"authenticated": true, "account": config.user})).into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, config.cookie(now(), remember));
    response
}

pub(crate) fn logout() -> Response {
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

    fn config(password: &str) -> Config {
        Config {
            user: "ana".into(),
            password: password.into(),
        }
    }

    fn with_cookie(set_cookie: &HeaderValue) -> Request {
        let pair = set_cookie.to_str().unwrap().split(';').next().unwrap();
        Request::builder()
            .header(header::COOKIE, pair)
            .body(Body::empty())
            .unwrap()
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

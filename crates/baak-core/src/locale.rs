//! Locale selection shared by interactive Baak entry points.

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Locale {
    #[default]
    Portuguese,
    English,
}

impl Locale {
    /// Resolve the first specified preference, falling back to Portuguese.
    pub fn resolve(
        explicit: Option<&str>,
        environment: Option<&str>,
        installation: Option<&str>,
    ) -> Self {
        let preference = explicit.or(environment).or(installation).unwrap_or("pt-BR");
        let language = preference
            .trim()
            .split(['-', '_', '.'])
            .next()
            .unwrap_or("");
        if language.eq_ignore_ascii_case("en") {
            Self::English
        } else {
            Self::Portuguese
        }
    }

    pub fn tag(self) -> &'static str {
        match self {
            Self::Portuguese => "pt-BR",
            Self::English => "en-US",
        }
    }
}

thread_local! {
    /// Locale scoped on this thread by `scoped` (Markdown export, Change presentation); `None` outside a scope.
    static CURRENT: std::cell::Cell<Option<Locale>> = const { std::cell::Cell::new(None) };
}

/// Process default (`set_default`): the installation language of the CLI, MCP or server process.
static DEFAULT_ENGLISH: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Locale of the unit of work being served (an HTTP request), installed by the engine (`set_resolver`).
static RESOLVER: std::sync::OnceLock<fn() -> Option<Locale>> = std::sync::OnceLock::new();

/// Sets the process default locale (Portuguese until a process sets it).
pub fn set_default(locale: Locale) {
    DEFAULT_ENGLISH.store(locale == Locale::English, std::sync::atomic::Ordering::Relaxed);
}

/// Installs the lookup of the locale of the unit of work being served; the first one installed wins.
pub fn set_resolver(resolver: fn() -> Option<Locale>) {
    let _ = RESOLVER.set(resolver);
}

/// The locale of the text being produced: the thread scope, else the request being served, else the process
/// default.
pub fn current() -> Locale {
    CURRENT
        .with(std::cell::Cell::get)
        .or_else(|| RESOLVER.get().and_then(|resolve| resolve()))
        .unwrap_or(
            if DEFAULT_ENGLISH.load(std::sync::atomic::Ordering::Relaxed) {
                Locale::English
            } else {
                Locale::Portuguese
            },
        )
}

/// Runs `f` with `locale` as the current presentation locale and restores the previous one, even on panic.
/// The generators are synchronous, so the scope never crosses an `.await`.
pub fn scoped<R>(locale: Locale, f: impl FnOnce() -> R) -> R {
    struct Restore(Option<Locale>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(self.0));
        }
    }
    let _restore = Restore(CURRENT.with(|c| c.replace(Some(locale))));
    f()
}

/// Sets `locale` on this thread until the guard drops: for code on a single-thread runtime (tests, a
/// `current_thread` task) where the scope has to span `.await`s.
pub fn enter(locale: Locale) -> impl Drop {
    struct Restore(Option<Locale>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(self.0));
        }
    }
    Restore(CURRENT.with(|c| c.replace(Some(locale))))
}

/// Whether the current presentation is in English.
pub fn english() -> bool {
    current() == Locale::English
}

/// A generated label in the current presentation locale.
pub fn l(pt: &'static str, en: &'static str) -> &'static str {
    if english() { en } else { pt }
}

/// `format!` with a Portuguese and an English template, picked by the current locale. Both see the same arguments.
#[macro_export]
macro_rules! lf {
    ($pt:literal, $en:literal $(, $a:expr)* $(,)?) => {
        if $crate::locale::english() { format!($en $(, $a)*) } else { format!($pt $(, $a)*) }
    };
}

#[cfg(test)]
mod tests {
    use super::{Locale, current, l, scoped};

    #[test]
    fn scoped_locale_is_restored() {
        assert_eq!(l("sim", "yes"), "sim");
        let inner = scoped(Locale::English, || {
            (
                l("sim", "yes"),
                scoped(Locale::Portuguese, || l("sim", "yes")),
                l("sim", "yes"),
            )
        });
        assert_eq!(inner, ("yes", "sim", "yes"));
        assert_eq!(current(), Locale::Portuguese);
        let _ = std::panic::catch_unwind(|| scoped(Locale::English, || panic!("boom")));
        assert_eq!(current(), Locale::Portuguese);
    }

    #[test]
    fn resolves_preferences_in_order() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../apps/web/src/i18n/locale-cases.json"))
                .unwrap();
        for item in cases {
            let result = Locale::resolve(
                item["explicit"].as_str(),
                item["environment"].as_str(),
                item["installation"].as_str(),
            );
            assert_eq!(result.tag(), item["expected"].as_str().unwrap(), "{item}");
        }
    }
}

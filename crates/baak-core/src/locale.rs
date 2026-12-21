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

#[cfg(test)]
mod tests {
    use super::Locale;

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

//! The texts the generated agents and commands carry: the contract every role shares, the instructions of the
//! executor and of the orchestrator, and the flows (`baak:config`, `explore`, `propose`, `apply`, `review`, `verify`,
//! `archive`).
//!
//! The adapters receive a [`Texts`] by parameter. [`Texts::bundled`] embeds the CLI's skill assets so generated
//! agents and commands use the same MCP interface as the installed skill.

use std::collections::BTreeMap;

/// The flows, in the order they are generated.
pub const FLOWS: [&str; 7] = ["config", "explore", "propose", "apply", "review", "verify", "archive"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Texts {
    /// Contract shared by every role (`comum.md`).
    pub common: String,
    /// Instructions of the four executor levels, with `{{papel}}` standing for the level (`executor.md`).
    pub executor: String,
    /// Instructions of the orchestrator (`orquestrador.md`).
    pub orchestrator: String,
    /// Body of each flow command, by name, with `{{harness}}` standing for the harness (`fluxos/<name>.md`).
    pub flows: BTreeMap<String, String>,
}

impl Texts {
    /// The CLI skill texts, embedded in the binary, in the installation language.
    pub fn bundled() -> Self {
        Self::bundled_in(super::setup::presentation_locale())
    }

    /// The CLI skill texts in `locale` (the English ones live in `assets/skill/en`).
    pub fn bundled_in(locale: baak_core::locale::Locale) -> Self {
        if locale == baak_core::locale::Locale::English {
            return Self::english();
        }
        let flows = [
            (
                "config",
                include_str!("../../../baak-cli/assets/skill/fluxos/config.md"),
            ),
            (
                "explore",
                include_str!("../../../baak-cli/assets/skill/fluxos/explore.md"),
            ),
            (
                "propose",
                include_str!("../../../baak-cli/assets/skill/fluxos/propose.md"),
            ),
            (
                "apply",
                include_str!("../../../baak-cli/assets/skill/fluxos/apply.md"),
            ),
            (
                "review",
                include_str!("../../../baak-cli/assets/skill/fluxos/review.md"),
            ),
            (
                "verify",
                include_str!("../../../baak-cli/assets/skill/fluxos/verify.md"),
            ),
            (
                "archive",
                include_str!("../../../baak-cli/assets/skill/fluxos/archive.md"),
            ),
        ];
        Self {
            common: include_str!("../../../baak-cli/assets/skill/papeis/comum.md").into(),
            executor: include_str!("../../../baak-cli/assets/skill/papeis/executor.md").into(),
            orchestrator: include_str!("../../../baak-cli/assets/skill/papeis/orquestrador.md").into(),
            flows: flows
                .into_iter()
                .map(|(name, text)| (name.to_string(), text.to_string()))
                .collect(),
        }
    }

    fn english() -> Self {
        let flows = [
            ("config", include_str!("../../../baak-cli/assets/skill/en/fluxos/config.md")),
            ("explore", include_str!("../../../baak-cli/assets/skill/en/fluxos/explore.md")),
            ("propose", include_str!("../../../baak-cli/assets/skill/en/fluxos/propose.md")),
            ("apply", include_str!("../../../baak-cli/assets/skill/en/fluxos/apply.md")),
            ("review", include_str!("../../../baak-cli/assets/skill/en/fluxos/review.md")),
            ("verify", include_str!("../../../baak-cli/assets/skill/en/fluxos/verify.md")),
            ("archive", include_str!("../../../baak-cli/assets/skill/en/fluxos/archive.md")),
        ];
        Self {
            common: include_str!("../../../baak-cli/assets/skill/en/papeis/comum.md").into(),
            executor: include_str!("../../../baak-cli/assets/skill/en/papeis/executor.md").into(),
            orchestrator: include_str!("../../../baak-cli/assets/skill/en/papeis/orquestrador.md").into(),
            flows: flows
                .into_iter()
                .map(|(name, text)| (name.to_string(), text.to_string()))
                .collect(),
        }
    }

    /// Instructions of a role: its own text, then the shared contract.
    pub fn role_instructions(&self, role: &str) -> String {
        let own = if role == "orquestrador" {
            &self.orchestrator
        } else {
            &self.executor
        };
        format!(
            "{}\n\n{}",
            own.replace("{{papel}}", role).trim_end_matches('\n'),
            self.common
        )
    }

    pub fn flow(&self, name: &str) -> &str {
        self.flows.get(name).map(String::as_str).unwrap_or("")
    }
}

#[cfg(test)]
mod tests {
    use super::Texts;

    #[test]
    fn both_languages_carry_the_same_flows_and_names() {
        use baak_core::locale::Locale;
        let (pt, en) = (Texts::bundled_in(Locale::Portuguese), Texts::bundled_in(Locale::English));
        assert_eq!(pt.flows.keys().collect::<Vec<_>>(), en.flows.keys().collect::<Vec<_>>());
        for name in super::FLOWS {
            assert!(!pt.flow(name).is_empty() && !en.flow(name).is_empty(), "{name}");
            let tools = |text: &str| -> Vec<String> {
                let mut found: Vec<String> = text
                    .split('`')
                    .filter(|t| t.starts_with("baak_") || t.starts_with("canvas_"))
                    .map(|t| t.split_whitespace().next().unwrap_or("").to_string())
                    .collect();
                found.sort();
                found.dedup();
                found
            };
            assert_eq!(tools(pt.flow(name)), tools(en.flow(name)), "tools of flow {name}");
            assert_eq!(pt.flow(name).contains("{{harness}}"), en.flow(name).contains("{{harness}}"));
        }
        assert!(en.executor.contains("{{papel}}") && pt.executor.contains("{{papel}}"));
        assert!(en.flow("apply").starts_with("# baak:apply — implement"));
    }

    #[test]
    fn bundled_texts_use_rust_mcp_names() {
        let texts = Texts::bundled_in(baak_core::locale::Locale::Portuguese);
        assert!(texts.flow("explore").contains("baak_context`"));
        assert!(texts.flow("apply").contains("baak_orchestrate_plan`"));
        assert!(texts.common.contains("baak_about_file`"));
        assert!(texts.orchestrator.contains("baak_orchestrate_plan`"));
    }
}

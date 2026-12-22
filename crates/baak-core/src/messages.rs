//! Messages meant for people (error messages and hints) in the language of whoever reads them. The code keeps
//! one source text per message; `messages.tsv` pairs each template with its Portuguese and English versions, and
//! the boundaries (HTTP, MCP, CLI) translate the message at the end. `{}` in a template stands for a value and
//! is carried over in order. Codes, paths and every other field stay as they are.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

use crate::locale::Locale;

const CATALOG: &str = include_str!("messages.tsv");

struct Template {
    pattern: Regex,
    portuguese: String,
    english: String,
}

/// The Rust escapes of a source literal, as the running program sees them.
fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n') => out.push('\n'),
            Some('t') => out.push('\t'),
            Some('r') => out.push('\r'),
            Some(other) => out.push(other),
            None => out.push('\\'),
        }
    }
    out
}

static TEMPLATES: LazyLock<Vec<Template>> = LazyLock::new(|| {
    let mut templates: Vec<(usize, Template)> = CATALOG
        .lines()
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let (source, portuguese, english) = (parts.next()?, parts.next()?, parts.next()?);
            let source = unescape(source);
            let pieces: Vec<String> = source.split("{}").map(regex::escape).collect();
            let literal = pieces.iter().map(String::len).sum::<usize>();
            let pattern = Regex::new(&format!("(?s)^{}$", pieces.join("(.*?)"))).ok()?;
            Some((
                literal,
                Template {
                    pattern,
                    portuguese: unescape(portuguese),
                    english: unescape(english),
                },
            ))
        })
        .collect();
    // the most specific template wins when two match
    templates.sort_by(|a, b| b.0.cmp(&a.0));
    templates.into_iter().map(|(_, t)| t).collect()
});

fn fill(template: &str, values: &[&str]) -> String {
    let mut out = String::new();
    let mut rest = values.iter();
    for (i, piece) in template.split("{}").enumerate() {
        if i > 0 {
            out.push_str(rest.next().copied().unwrap_or(""));
        }
        out.push_str(piece);
    }
    out
}

/// `text` in `locale` when it is a known message; `None` when it is not (it stays as it is).
pub fn translate(text: &str, locale: Locale) -> Option<String> {
    let template = TEMPLATES.iter().find(|t| t.pattern.is_match(text))?;
    let captures = template.pattern.captures(text)?;
    let values: Vec<&str> = captures
        .iter()
        .skip(1)
        .map(|m| m.map_or("", |m| m.as_str()))
        .collect();
    let target = match locale {
        Locale::English => &template.english,
        Locale::Portuguese => &template.portuguese,
    };
    let out = fill(target, &values);
    (out != text).then_some(out)
}

/// Translates, in the current locale, the human fields of an error body (`message`, `hint`, `mensagem`, `dica`),
/// including the ones of the nested `errors` and `error`.
pub fn localize(value: &mut Value) {
    localize_in(value, crate::locale::current());
}

fn localize_in(value: &mut Value, locale: Locale) {
    match value {
        Value::Object(map) => {
            for (key, child) in map.iter_mut() {
                match (key.as_str(), child) {
                    ("message" | "hint" | "mensagem" | "dica", Value::String(text)) => {
                        if let Some(translated) = translate(text, locale) {
                            *text = translated;
                        }
                    }
                    ("errors" | "erros" | "error", child) => localize_in(child, locale),
                    _ => {}
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|item| localize_in(item, locale)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_carried_over_in_order() {
        assert_eq!(
            translate("node not found: concept:x", Locale::Portuguese).as_deref(),
            Some("nó não encontrado: concept:x")
        );
        assert_eq!(
            translate("revision 3 is stale: the current one is 4", Locale::Portuguese).as_deref(),
            Some("a revisão 3 está vencida: a atual é a 4")
        );
        assert_eq!(
            translate("formato de exportação desconhecido: pdf; use: md", Locale::English).as_deref(),
            Some("unknown export format: pdf; use: md")
        );
        // already in the asked language, or unknown: unchanged
        assert_eq!(translate("node not found: x", Locale::English), None);
        assert_eq!(translate("something nobody wrote", Locale::Portuguese), None);
    }

    #[test]
    fn only_human_fields_change() {
        let mut body = serde_json::json!({"error": {"code": "NOT_FOUND", "message": "node not found: a", "path": "node not found: a",
            "hint": "check the id with baak_search", "errors": [{"codigo": "X", "mensagem": "unknown domain: d"}]}});
        localize_in(&mut body, Locale::Portuguese);
        assert_eq!(body["error"]["code"], "NOT_FOUND");
        assert_eq!(body["error"]["message"], "nó não encontrado: a");
        assert_eq!(body["error"]["path"], "node not found: a");
        assert_eq!(body["error"]["hint"], "confira o id com baak_search");
        assert_eq!(body["error"]["errors"][0]["mensagem"], "domínio desconhecido: d");
    }

    #[test]
    fn every_template_has_both_languages_with_the_same_values() {
        for line in CATALOG.lines().filter(|l| !l.is_empty() && !l.starts_with('#')) {
            let parts: Vec<&str> = line.split('\t').collect();
            assert_eq!(parts.len(), 3, "{line}");
            let count = parts[0].matches("{}").count();
            assert!(parts.iter().all(|p| p.matches("{}").count() == count && !p.trim().is_empty()), "{line}");
        }
        assert_eq!(TEMPLATES.len(), CATALOG.lines().filter(|l| !l.is_empty() && !l.starts_with('#')).count());
    }
}

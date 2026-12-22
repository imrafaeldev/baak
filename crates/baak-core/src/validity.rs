//! When a statement holds (grafo-conhecimento/confianca#validade).
//!
//! A node or an edge may carry `validade` in its extra fields: `{desde?, ate?, condicao?}` (RFC 3339 instants and a
//! free-text condition). It bounds the period the statement is known to hold without deleting it: an item whose
//! `ate` is past still reads normally, says "held until", and leaves the current impact. An item without `validade`
//! has an unknown period — never "always held".

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::time::{self, Timestamp};
use crate::{BaakError, Result};

/// The key of the validity in the extra fields of a node or edge.
pub const KEY: &str = "validade";

/// Validity as written by a client (`validity` in update_node and link).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ValidityInput {
    #[serde(default)]
    pub since: Option<String>,
    #[serde(default)]
    pub until: Option<String>,
    #[serde(default)]
    pub condition: Option<String>,
}

/// Validity as read from an item.
#[derive(Debug, Clone, PartialEq)]
pub struct Validity {
    pub since: Option<Timestamp>,
    pub until: Option<Timestamp>,
    pub condition: Option<String>,
}

/// Parses and checks a client validity into the stored value; `note` must explain the bound. `path` prefixes the
/// field paths of the errors.
pub fn stored(input: &ValidityInput, note: Option<&str>, path: &str) -> Result<Value> {
    let parse = |v: &Option<String>, field: &str| -> Result<Option<Timestamp>> {
        match v.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            None => Ok(None),
            Some(s) => time::parse(s).map(Some).map_err(|_| {
                BaakError::invalid(format!("invalid instant in validity: {s:?}"))
                    .at(format!("{path}.{field}"))
                    .hint("use an ISO date, like 2026-12-22 or 2026-12-22T10:00:00Z")
            }),
        }
    };
    let since = parse(&input.since, "since")?;
    let until = parse(&input.until, "until")?;
    let condition = input
        .condition
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if since.is_none() && until.is_none() && condition.is_none() {
        return Err(BaakError::invalid("validity needs since, until or condition").at(path));
    }
    if let (Some(a), Some(b)) = (since, until)
        && a > b
    {
        return Err(BaakError::invalid("validity: 'since' must not be after 'until'").at(format!("{path}.since")));
    }
    if note.map(str::trim).is_none_or(str::is_empty) {
        return Err(BaakError::new(
            "VALIDADE_SEM_NOTA",
            "bounding the validity requires a note explaining why",
        )
        .at("note"));
    }
    let mut out = serde_json::Map::new();
    if let Some(t) = since {
        out.insert("desde".into(), json!(time::format(t)));
    }
    if let Some(t) = until {
        out.insert("ate".into(), json!(time::format(t)));
    }
    if let Some(c) = condition {
        out.insert("condicao".into(), json!(c));
    }
    Ok(Value::Object(out))
}

/// The validity recorded in `extra`, if any (malformed instants are ignored).
pub fn of(extra: &BTreeMap<String, Value>) -> Option<Validity> {
    let v = extra.get(KEY)?.as_object()?;
    let at = |k: &str| v.get(k).and_then(Value::as_str).and_then(|s| time::parse(s).ok());
    Some(Validity {
        since: at("desde"),
        until: at("ate"),
        condition: v.get("condicao").and_then(Value::as_str).map(str::to_string),
    })
}

/// Whether the statement is known to have stopped holding before `now`.
pub fn ended(extra: &BTreeMap<String, Value>, now: Timestamp) -> bool {
    of(extra).and_then(|v| v.until).is_some_and(|until| until < now)
}

/// How a reader should describe the period: `ended`, `bounded` (has a bound, still holds), or `unknown`.
pub fn reading(extra: &BTreeMap<String, Value>, now: Timestamp) -> &'static str {
    match of(extra) {
        None => "unknown",
        Some(v) if v.until.is_some_and(|u| u < now) => "ended",
        Some(_) => "bounded",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(since: Option<&str>, until: Option<&str>) -> ValidityInput {
        ValidityInput {
            since: since.map(str::to_string),
            until: until.map(str::to_string),
            condition: None,
        }
    }

    #[test]
    fn a_bound_needs_a_note_and_ordered_instants() {
        let ok = stored(&input(Some("2026-01-01"), Some("2026-06-01")), Some("search changed"), "validity").unwrap();
        assert_eq!(ok["desde"], "2026-01-01T00:00:00Z");
        assert_eq!(ok["ate"], "2026-06-01T00:00:00Z");
        let no_note = stored(&input(None, Some("2026-06-01")), Some("  "), "validity").unwrap_err();
        assert_eq!(no_note.code, "VALIDADE_SEM_NOTA");
        assert_eq!(no_note.path.as_deref(), Some("note"));
        let backwards = stored(&input(Some("2026-06-01"), Some("2026-01-01")), Some("n"), "validity").unwrap_err();
        assert_eq!(backwards.path.as_deref(), Some("validity.since"));
        let bad = stored(&input(None, Some("ontem")), Some("n"), "validity").unwrap_err();
        assert_eq!(bad.path.as_deref(), Some("validity.until"));
        let empty = stored(&input(None, None), Some("n"), "validity").unwrap_err();
        assert_eq!(empty.path.as_deref(), Some("validity"));
    }

    #[test]
    fn readings_distinguish_ended_bounded_and_unknown() {
        let now = time::parse("2026-12-22T00:00:00Z").unwrap();
        let mut extra = BTreeMap::new();
        assert_eq!(reading(&extra, now), "unknown");
        extra.insert(KEY.into(), json!({"ate": "2026-06-01T00:00:00Z"}));
        assert_eq!(reading(&extra, now), "ended");
        assert!(ended(&extra, now));
        extra.insert(KEY.into(), json!({"desde": "2026-06-01T00:00:00Z", "condicao": "local"}));
        assert_eq!(reading(&extra, now), "bounded");
        assert!(!ended(&extra, now));
    }
}

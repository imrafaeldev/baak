//! Relation vocabulary: what each relation type means beyond its name (grafo-conhecimento/ontologia).
//!
//! Every relation type of a project gets a minimal contract: the id of its inverse (how the edge reads from the
//! target), the node types expected at each end and whether it passes suspicion on. The defaults cover
//! [`crate::schema::DEFAULT_RELATION_TYPES`]; a project may override them in its schema under
//! `ontologia.relacoes.<type>` (`inversa`, `de`, `para`). Propagation is not configured here: it is read from
//! `lifecycle.propagation`, so there is a single source for it.
//!
//! The expected types only produce warnings: an edge outside them is still written, read and revalidated.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::Value;

use crate::schema::{Direction, NON_PROPAGATING, Schema};
use crate::{BaakError, lf};

/// Structural node types that act (call, publish, persist, expose, implement).
const ACTORS: &[&str] = &["service", "module", "file", "flow", "endpoint"];

/// Default contract of each built-in relation type: (id, inverse, expected source types, expected target types).
/// An empty list accepts any type.
const DEFAULTS: &[(&str, &str, &[&str], &[&str])] = &[
    ("depends-on", "dependency-of", &[], &[]),
    ("calls", "called-by", ACTORS, &["service", "module", "endpoint", "flow"]),
    ("publishes", "published-by", ACTORS, &["event"]),
    ("consumes", "consumed-by", ACTORS, &["event", "endpoint", "service", "module", "table"]),
    ("persists-to", "persisted-by", ACTORS, &["table"]),
    ("implements", "implemented-by", ACTORS, &[]),
    ("applies-rule", "rule-applied-by", &[], &["business-rule", "concept", "decision"]),
    ("documented-in", "documents", &[], &["runbook", "research", "decision", "concept", "file"]),
    ("part-of", "has-part", &[], &[]),
    ("exposes", "exposed-by", &["service", "module", "file", "flow"], &["endpoint", "event", "flow"]),
    ("decided-by", "decides", &[], &["decision"]),
    ("replaces", "replaced-by", &[], &[]),
    ("related-to", "related-to", &[], &[]),
];

/// Where a relation's contract comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    /// The built-in catalog.
    Default,
    /// Overridden (or declared) by the project's schema.
    Schema,
    /// A project relation type with no contract: only its name is known.
    Unknown,
}

/// The contract of one relation type.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationSpec {
    pub id: String,
    /// Id of the inverse reading (`consumes` → `consumed-by`); `None` when the project did not declare one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inverse: Option<String>,
    /// Expected source node types; empty accepts any.
    pub from: Vec<String>,
    /// Expected target node types; empty accepts any.
    pub to: Vec<String>,
    /// Reads the same in both directions.
    pub symmetric: bool,
    /// Passes suspicion on to a neighbouring node (`lifecycle.propagation`).
    pub propagates: bool,
    /// Which end becomes suspect when the other changes, when it propagates.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direction: Option<Direction>,
    pub origin: Origin,
}

impl RelationSpec {
    pub fn accepts_from(&self, node_type: &str) -> bool {
        self.from.is_empty() || self.from.iter().any(|t| t == node_type)
    }

    pub fn accepts_to(&self, node_type: &str) -> bool {
        self.to.is_empty() || self.to.iter().any(|t| t == node_type)
    }
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// The override block `ontologia.relacoes` of a schema, when it is an object.
fn overrides(schema: &Schema) -> Option<&serde_json::Map<String, Value>> {
    schema
        .extra
        .get("ontologia")
        .and_then(|o| o.get("relacoes"))
        .and_then(Value::as_object)
}

/// The resolved catalog of `schema`: one entry per relation type, in the schema's order.
pub fn catalog(schema: &Schema) -> Vec<RelationSpec> {
    schema
        .relation_types
        .iter()
        .map(|id| spec_for(schema, id))
        .collect()
}

/// The catalog as a map by relation type.
pub fn catalog_map(schema: &Schema) -> BTreeMap<String, RelationSpec> {
    catalog(schema).into_iter().map(|s| (s.id.clone(), s)).collect()
}

/// The contract of one relation type of `schema` (an unknown type gets an [`Origin::Unknown`] contract).
pub fn spec_for(schema: &Schema, id: &str) -> RelationSpec {
    let known = |types: &[&str]| -> Vec<String> {
        types
            .iter()
            .filter(|t| schema.node_types.iter().any(|n| n == *t))
            .map(|t| t.to_string())
            .collect()
    };
    let direction = schema.lifecycle.propagation.get(id).copied();
    let propagates = direction.is_some() && !NON_PROPAGATING.contains(&id);
    let mut spec = match DEFAULTS.iter().find(|(t, ..)| *t == id) {
        Some((_, inverse, from, to)) => {
            // a default restricted to types the project does not have accepts any type rather than none
            let (from_known, to_known) = (known(from), known(to));
            RelationSpec {
                id: id.to_string(),
                inverse: Some(inverse.to_string()),
                from: if from.is_empty() || from_known.is_empty() { vec![] } else { from_known },
                to: if to.is_empty() || to_known.is_empty() { vec![] } else { to_known },
                symmetric: id == *inverse,
                propagates,
                direction: direction.filter(|_| propagates),
                origin: Origin::Default,
            }
        }
        None => RelationSpec {
            id: id.to_string(),
            inverse: None,
            from: vec![],
            to: vec![],
            symmetric: false,
            propagates,
            direction: direction.filter(|_| propagates),
            origin: Origin::Unknown,
        },
    };
    if let Some(o) = overrides(schema).and_then(|m| m.get(id)).and_then(Value::as_object) {
        if let Some(inverse) = o.get("inversa").and_then(Value::as_str) {
            spec.inverse = Some(inverse.to_string());
            spec.symmetric = inverse == id;
        }
        if o.contains_key("de") {
            spec.from = strings(o.get("de"));
        }
        if o.contains_key("para") {
            spec.to = strings(o.get("para"));
        }
        spec.origin = Origin::Schema;
    }
    spec
}

/// Problems of the `ontologia` block of a schema, each with the path of the field.
pub fn errors(schema: &Schema) -> Vec<BaakError> {
    let mut out = Vec::new();
    let Some(onto) = schema.extra.get("ontologia") else {
        return out;
    };
    let Some(onto) = onto.as_object() else {
        out.push(BaakError::invalid("schema: 'ontologia' must be an object").at("ontologia"));
        return out;
    };
    let Some(relations) = onto.get("relacoes") else {
        return out;
    };
    let Some(relations) = relations.as_object() else {
        out.push(
            BaakError::invalid("schema: 'ontologia.relacoes' must be an object").at("ontologia.relacoes"),
        );
        return out;
    };
    let id_re = regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("regex");
    for (kind, spec) in relations {
        let base = format!("ontologia.relacoes.{kind}");
        if !schema.relation_types.contains(kind) {
            out.push(
                BaakError::invalid(format!("schema: unknown relation type in ontologia: {kind:?}"))
                    .at(&base)
                    .hint(format!("valid: {}", schema.relation_types.join(", "))),
            );
            continue;
        }
        let Some(spec) = spec.as_object() else {
            out.push(BaakError::invalid("schema: a relation contract must be an object").at(&base));
            continue;
        };
        for key in spec.keys() {
            if !["inversa", "de", "para"].contains(&key.as_str()) {
                out.push(
                    BaakError::invalid(format!("schema: unknown field in a relation contract: {key:?}"))
                        .at(format!("{base}.{key}"))
                        .hint("use inversa, de and para"),
                );
            }
        }
        if let Some(inverse) = spec.get("inversa")
            && !inverse.as_str().is_some_and(|s| id_re.is_match(s))
        {
            out.push(
                BaakError::invalid("schema: 'inversa' must be a kebab-case id").at(format!("{base}.inversa")),
            );
        }
        for end in ["de", "para"] {
            let Some(list) = spec.get(end) else { continue };
            let Some(list) = list.as_array() else {
                out.push(
                    BaakError::invalid(format!("schema: '{end}' must be a list of node types"))
                        .at(format!("{base}.{end}")),
                );
                continue;
            };
            for (i, t) in list.iter().enumerate() {
                if !t.as_str().is_some_and(|t| schema.node_types.iter().any(|n| n == t)) {
                    out.push(
                        BaakError::invalid(format!("schema: unknown node type in ontologia: {t}"))
                            .at(format!("{base}.{end}[{i}]"))
                            .hint(format!("valid: {}", schema.node_types.join(", "))),
                    );
                }
            }
        }
    }
    out
}

/// Warning for an edge whose source or target type falls outside what its relation type expects (never an error).
pub fn type_warning(schema: &Schema, kind: &str, from_type: &str, to_type: &str) -> Option<String> {
    let spec = spec_for(schema, kind);
    let from_ok = spec.accepts_from(from_type);
    let to_ok = spec.accepts_to(to_type);
    if from_ok && to_ok {
        return None;
    }
    let mut parts = Vec::new();
    if !from_ok {
        parts.push(lf!(
            "origem '{}' fora do esperado ({})",
            "source '{}' outside the expected ({})",
            from_type,
            spec.from.join(", ")
        ));
    }
    if !to_ok {
        parts.push(lf!(
            "destino '{}' fora do esperado ({})",
            "target '{}' outside the expected ({})",
            to_type,
            spec.to.join(", ")
        ));
    }
    Some(lf!(
        "'{}': {}. A relação foi gravada; confira o tipo ou ajuste ontologia.relacoes no schema",
        "'{}': {}. The relation was written; check the type or adjust ontologia.relacoes in the schema",
        kind,
        parts.join("; ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn with(onto: Value) -> Schema {
        let mut s = Schema::default();
        s.extra.insert("ontologia".into(), onto);
        s
    }

    #[test]
    fn default_catalog_covers_every_relation_type() {
        let s = Schema::default();
        let cat = catalog(&s);
        assert_eq!(cat.len(), s.relation_types.len());
        for spec in &cat {
            assert_eq!(spec.origin, Origin::Default, "{}", spec.id);
            assert!(spec.inverse.is_some(), "{} has an inverse", spec.id);
            // propagation mirrors lifecycle.propagation
            assert_eq!(spec.propagates, s.lifecycle.propagation.contains_key(&spec.id), "{}", spec.id);
        }
        let consumes = spec_for(&s, "consumes");
        assert_eq!(consumes.inverse.as_deref(), Some("consumed-by"));
        assert!(consumes.to.contains(&"event".to_string()));
        assert_eq!(consumes.direction, Some(Direction::Source));
        let related = spec_for(&s, "related-to");
        assert!(related.symmetric && !related.propagates);
        assert!(related.from.is_empty() && related.to.is_empty());
    }

    #[test]
    fn schema_overrides_a_relation() {
        let s = with(json!({"relacoes": {"calls": {"inversa": "is-called-by", "de": ["service"], "para": ["endpoint"]}}}));
        assert!(errors(&s).is_empty());
        let calls = spec_for(&s, "calls");
        assert_eq!(calls.origin, Origin::Schema);
        assert_eq!(calls.inverse.as_deref(), Some("is-called-by"));
        assert_eq!(calls.from, vec!["service"]);
        assert_eq!(calls.to, vec!["endpoint"]);
    }

    #[test]
    fn unknown_types_are_refused_with_the_field_path() {
        let s = with(json!({"relacoes": {
            "invents": {"inversa": "invented-by"},
            "calls": {"de": ["planet"], "para": "endpoint", "inversa": "Called By", "extra": 1}
        }}));
        let paths: Vec<String> = errors(&s).iter().map(|e| e.path.clone().unwrap_or_default()).collect();
        assert!(paths.contains(&"ontologia.relacoes.invents".to_string()), "{paths:?}");
        assert!(paths.contains(&"ontologia.relacoes.calls.de[0]".to_string()), "{paths:?}");
        assert!(paths.contains(&"ontologia.relacoes.calls.para".to_string()), "{paths:?}");
        assert!(paths.contains(&"ontologia.relacoes.calls.inversa".to_string()), "{paths:?}");
        assert!(paths.contains(&"ontologia.relacoes.calls.extra".to_string()), "{paths:?}");
        assert!(s.validate().is_err(), "schema validation includes the ontology");
        let bad = with(json!([]));
        assert_eq!(errors(&bad)[0].path.as_deref(), Some("ontologia"));
    }

    #[test]
    fn project_relation_types_without_contract_are_unknown() {
        let mut s = Schema::default();
        s.relation_types.push("settles".into());
        let spec = spec_for(&s, "settles");
        assert_eq!(spec.origin, Origin::Unknown);
        assert!(spec.inverse.is_none());
        assert!(type_warning(&s, "settles", "service", "table").is_none());
    }

    #[test]
    fn defaults_limited_to_missing_node_types_accept_any() {
        let mut s = Schema::default();
        s.node_types.retain(|t| t != "table");
        // persists-to expects only tables; without tables in the project it accepts any target
        assert!(spec_for(&s, "persists-to").to.is_empty());
    }

    #[test]
    fn warning_only_outside_the_expected_types() {
        let s = Schema::default();
        assert!(type_warning(&s, "persists-to", "service", "table").is_none());
        assert!(type_warning(&s, "related-to", "decision", "table").is_none());
        let w = crate::locale::scoped(crate::locale::Locale::English, || {
            type_warning(&s, "persists-to", "decision", "concept")
        })
        .expect("warning");
        assert!(w.contains("source 'decision'") && w.contains("target 'concept'"), "{w}");
        let w = crate::locale::scoped(crate::locale::Locale::Portuguese, || {
            type_warning(&s, "decided-by", "service", "concept")
        })
        .expect("aviso");
        assert!(w.contains("destino 'concept'") && !w.contains("origem"), "{w}");
    }
}

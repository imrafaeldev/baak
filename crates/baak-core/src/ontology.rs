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
    /// A verb a domain added to the catalog, equivalent to a common verb (`domains[].verbos`).
    Domain,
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
    /// For a domain verb: the common verb it is equivalent to (impact and propagation read it as that verb).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub equivalent: Option<String>,
    /// For a domain verb: the domain that declared it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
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
        .chain(domain_verbs(schema).iter().map(|v| domain_spec(schema, v)))
        .collect()
}

// ------------------------------------------------------------------ domain vocabulary (grafo-conhecimento/ontologia#vocabulario-de-dominio)

/// Key, on an edge written with a domain verb, of the common verb it is equivalent to. Stored on the edge so that
/// impact, propagation and readers that do not know the domain still read it as the common verb.
pub const EQUIVALENT_KEY: &str = "equivale";

/// A verb declared by a domain in `domains[].verbos`: `{id, equivale, de?, para?}`.
#[derive(Debug, Clone, PartialEq)]
pub struct DomainVerb {
    pub id: String,
    pub equivalent: String,
    pub domain: String,
    pub from: Option<Vec<String>>,
    pub to: Option<Vec<String>>,
}

/// The verbs the domains of `schema` add to the catalog (well-formed entries only; `errors` reports the rest).
pub fn domain_verbs(schema: &Schema) -> Vec<DomainVerb> {
    let mut out: Vec<DomainVerb> = Vec::new();
    for d in &schema.domains {
        for v in d.extra.get("verbos").and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(eq)) = (v.get("id").and_then(Value::as_str), v.get("equivale").and_then(Value::as_str)) else {
                continue;
            };
            if schema.relation_types.iter().any(|t| t == id) || out.iter().any(|x| x.id == id) {
                continue;
            }
            out.push(DomainVerb {
                id: id.to_string(),
                equivalent: eq.to_string(),
                domain: d.id.clone(),
                from: v.get("de").map(|x| strings(Some(x))),
                to: v.get("para").map(|x| strings(Some(x))),
            });
        }
    }
    out
}

/// The domain verb `id`, when a domain declares it.
pub fn domain_verb(schema: &Schema, id: &str) -> Option<DomainVerb> {
    domain_verbs(schema).into_iter().find(|v| v.id == id)
}

/// Whether `kind` can be written: a relation type of the schema or a domain verb.
pub fn knows(schema: &Schema, kind: &str) -> bool {
    schema.relation_types.iter().any(|t| t == kind) || domain_verb(schema, kind).is_some()
}

/// The common verb `kind` stands for: itself, or the verb a domain verb is equivalent to.
pub fn canonical(schema: &Schema, kind: &str) -> String {
    domain_verb(schema, kind).map(|v| v.equivalent).unwrap_or_else(|| kind.to_string())
}

/// The relation type an edge is read as by impact and propagation: its stored equivalence, or its own type.
pub fn edge_kind(edge: &crate::Edge) -> &str {
    edge.extra.get(EQUIVALENT_KEY).and_then(Value::as_str).unwrap_or(&edge.kind)
}

fn domain_spec(schema: &Schema, v: &DomainVerb) -> RelationSpec {
    let base = spec_for(schema, &v.equivalent);
    RelationSpec {
        id: v.id.clone(),
        inverse: None,
        from: v.from.clone().unwrap_or(base.from),
        to: v.to.clone().unwrap_or(base.to),
        symmetric: false,
        propagates: base.propagates,
        direction: base.direction,
        origin: Origin::Domain,
        equivalent: Some(v.equivalent.clone()),
        domain: Some(v.domain.clone()),
    }
}

/// The catalog as a map by relation type.
pub fn catalog_map(schema: &Schema) -> BTreeMap<String, RelationSpec> {
    catalog(schema).into_iter().map(|s| (s.id.clone(), s)).collect()
}

/// The contract of one relation type of `schema` (an unknown type gets an [`Origin::Unknown`] contract).
pub fn spec_for(schema: &Schema, id: &str) -> RelationSpec {
    if !schema.relation_types.iter().any(|t| t == id)
        && let Some(v) = domain_verb(schema, id)
    {
        return domain_spec(schema, &v);
    }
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
                equivalent: None,
                domain: None,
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
            equivalent: None,
            domain: None,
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
    let mut out = domain_errors(schema);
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

/// Problems of the domain verbs (`domains[i].verbos[j]`): a domain adds verbs, it never redefines a shared one.
fn domain_errors(schema: &Schema) -> Vec<BaakError> {
    let mut out = Vec::new();
    let id_re = regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("regex");
    let shared = |id: &str| {
        schema.relation_types.iter().any(|t| t == id) || crate::schema::DEFAULT_RELATION_TYPES.contains(&id)
    };
    let mut seen: Vec<(String, String)> = Vec::new();
    for (i, d) in schema.domains.iter().enumerate() {
        let Some(verbs) = d.extra.get("verbos") else { continue };
        let base = format!("domains[{i}].verbos");
        let Some(verbs) = verbs.as_array() else {
            out.push(BaakError::invalid("schema: 'verbos' must be a list").at(&base));
            continue;
        };
        for (j, v) in verbs.iter().enumerate() {
            let path = format!("{base}[{j}]");
            let Some(v) = v.as_object() else {
                out.push(BaakError::invalid("schema: a domain verb must be an object").at(&path));
                continue;
            };
            for key in v.keys() {
                if !["id", "equivale", "de", "para"].contains(&key.as_str()) {
                    out.push(
                        BaakError::invalid(format!("schema: unknown field in a domain verb: {key:?}"))
                            .at(format!("{path}.{key}"))
                            .hint("use id, equivale, de and para"),
                    );
                }
            }
            match v.get("id").and_then(Value::as_str) {
                Some(id) if shared(id) => out.push(
                    BaakError::invalid(format!("schema: the domain {:?} cannot redefine the shared verb {id:?}", d.id))
                        .at(format!("{path}.id"))
                        .hint("choose another id and point 'equivale' to the shared verb"),
                ),
                Some(id) if !id_re.is_match(id) => {
                    out.push(BaakError::invalid("schema: a domain verb id must be kebab-case").at(format!("{path}.id")))
                }
                Some(id) => {
                    if let Some((other, _)) = seen.iter().find(|(x, _)| x == id) {
                        out.push(
                            BaakError::invalid(format!("schema: domain verb {other:?} declared twice"))
                                .at(format!("{path}.id")),
                        );
                    }
                    seen.push((id.to_string(), d.id.clone()));
                }
                None => out.push(BaakError::invalid("schema: a domain verb needs an 'id'").at(format!("{path}.id"))),
            }
            match v.get("equivale").and_then(Value::as_str) {
                Some(eq) if schema.relation_types.iter().any(|t| t == eq) => {}
                other => out.push(
                    BaakError::invalid(format!(
                        "schema: 'equivale' must be a shared relation type, got {}",
                        other.map(|s| format!("{s:?}")).unwrap_or_else(|| "nothing".into())
                    ))
                    .at(format!("{path}.equivale"))
                    .hint(format!("valid: {}", schema.relation_types.join(", "))),
                ),
            }
            for end in ["de", "para"] {
                let Some(list) = v.get(end) else { continue };
                let Some(list) = list.as_array() else {
                    out.push(BaakError::invalid(format!("schema: '{end}' must be a list of node types")).at(format!("{path}.{end}")));
                    continue;
                };
                for (k, t) in list.iter().enumerate() {
                    if !t.as_str().is_some_and(|t| schema.node_types.iter().any(|n| n == t)) {
                        out.push(
                            BaakError::invalid(format!("schema: unknown node type in a domain verb: {t}"))
                                .at(format!("{path}.{end}[{k}]"))
                                .hint(format!("valid: {}", schema.node_types.join(", "))),
                        );
                    }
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

#[cfg(test)]
mod domain_verb_tests {
    use super::*;
    use serde_json::json;

    fn with_verbs(verbs: Value) -> Schema {
        let mut s = Schema::default();
        let mut d: crate::schema::Domain =
            serde_json::from_value(json!({"id": "pagamentos", "name": "Pagamentos"})).unwrap();
        d.extra.insert("verbos".into(), verbs);
        s.domains.push(d);
        s
    }

    #[test]
    fn a_domain_verb_joins_the_catalog_as_its_common_verb() {
        let s = with_verbs(json!([{"id": "liquida", "equivale": "calls"}]));
        assert!(s.errors().is_empty(), "{:?}", s.errors());
        assert!(knows(&s, "liquida") && !knows(&s, "estorna"));
        assert_eq!(canonical(&s, "liquida"), "calls");
        let spec = spec_for(&s, "liquida");
        assert_eq!(spec.origin, Origin::Domain);
        assert_eq!(spec.equivalent.as_deref(), Some("calls"));
        assert_eq!(spec.domain.as_deref(), Some("pagamentos"));
        assert_eq!(spec.propagates, spec_for(&s, "calls").propagates);
        assert!(catalog(&s).iter().any(|r| r.id == "liquida"));
        // the shared verb keeps its meaning
        assert_eq!(spec_for(&s, "calls").origin, Origin::Default);
    }

    #[test]
    fn redefining_a_shared_verb_is_refused_with_the_field_path() {
        let s = with_verbs(json!([{"id": "calls", "equivale": "calls"}]));
        let err = s.validate().unwrap_err();
        assert_eq!(err.path.as_deref(), Some("domains[0].verbos[0].id"));
        let s = with_verbs(json!([{"id": "liquida", "equivale": "pays"}]));
        assert_eq!(s.validate().unwrap_err().path.as_deref(), Some("domains[0].verbos[0].equivale"));
        let s = with_verbs(json!([{"id": "liquida", "equivale": "calls", "de": ["planeta"]}]));
        assert_eq!(s.validate().unwrap_err().path.as_deref(), Some("domains[0].verbos[0].de[0]"));
    }
}

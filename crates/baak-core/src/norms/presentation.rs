//! Human representation of a Change: a derived `canvas.json` bound to revision/hash and referencing the normative
//! items (port of `normas/apresentacao.py`).
//!
//! The canvas is never normative. `norma` blocks cite items by id (`delta:`, `requisito:`, `cenario:`, `tarefa:`,
//! `decisao:`, `no:`) and what is shown is always resolved from the contract, the state and the specs at read time.
//! The narrative (ordinary blocks) is free to explain but creates no requirement.

use crate::locale::{english, l};
use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};

use super::conformance::test_counts;
use super::model::{
    DECISION_OPEN, Specs, applicable_scenarios, arr, decision_origin, has_normative_word,
    normative_items, requirement_of, s, strs,
};
use crate::canvas_dsl;

const ITEMS_PER_BLOCK: usize = 150;

fn at(path: &str, k: impl std::fmt::Display) -> String {
    let k = k.to_string();
    if k.chars().all(|c| c.is_ascii_digit()) {
        format!("{path}[{k}]")
    } else if path.is_empty() {
        k
    } else {
        format!("{path}.{k}")
    }
}

/// Every `norma` block at any depth, with its path.
pub fn norm_blocks(doc: &Value) -> Vec<(String, Value)> {
    fn visit(v: &Value, path: String, out: &mut Vec<(String, Value)>) {
        match v {
            Value::Object(o) => {
                if o.get("tipo").and_then(Value::as_str) == Some("norma") {
                    out.push((path, v.clone()));
                    return;
                }
                for (k, x) in o {
                    visit(x, at(&path, k), out);
                }
            }
            Value::Array(a) => {
                for (i, x) in a.iter().enumerate() {
                    visit(x, at(&path, i), out);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    for k in ["blocos", "secoes"] {
        if let Some(v) = doc.get(k) {
            visit(v, k.to_string(), &mut out);
        }
    }
    out
}

fn norm_group(prefix: &str, view: &str, items: &[String]) -> Vec<Value> {
    let parts: Vec<&[String]> = if items.is_empty() {
        vec![&[]]
    } else {
        items.chunks(ITEMS_PER_BLOCK).collect()
    };
    parts
        .iter()
        .enumerate()
        .map(|(i, p)| json!({"id": if i > 0 { format!("{prefix}-{}", i + 1) } else { prefix.to_string() }, "tipo": "norma", "visao": view, "itens": p}))
        .collect()
}

fn dedup(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter(|x| seen.insert(x.clone()))
        .collect()
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// Default, deterministic canvas: references only. `narrative` (ordinary blocks) gets its own section.
pub fn generate(
    contract: &Value,
    revision: i64,
    hash: &str,
    graph_nodes: &HashSet<String>,
    narrative: Option<&Value>,
) -> Value {
    let deltas: Vec<String> = arr(contract, "deltas")
        .iter()
        .map(|d| format!("delta:{}", s(d, "id")))
        .collect();
    let reqs = dedup(
        arr(contract, "deltas")
            .iter()
            .map(|d| format!("requisito:{}#{}", s(d, "capacidade"), s(d, "requisito")))
            .collect(),
    );
    let scenarios: Vec<String> = applicable_scenarios(contract)
        .iter()
        .map(|c| format!("cenario:{}", s(c, "ref")))
        .collect();
    let decisions: Vec<String> = arr(contract, "decisoes")
        .iter()
        .map(|d| format!("decisao:{}", s(d, "id")))
        .collect();
    let tasks: Vec<String> = arr(contract, "tarefas")
        .iter()
        .map(|t| format!("tarefa:{}", s(t, "id")))
        .collect();
    let cited: Vec<String> = dedup(
        arr(contract, "deltas")
            .iter()
            .flat_map(|d| {
                d.get("conteudo")
                    .map(|c| strs(c, "nos"))
                    .unwrap_or_default()
            })
            .filter(|n| graph_nodes.contains(n))
            .collect(),
    )
    .into_iter()
    .take(60)
    .collect();
    let mut sections = vec![
        json!({"id": "visao-geral", "titulo": "Objetivo e escopo", "blocos": norm_group("escopo", "escopo", &[])}),
    ];
    if let Some(n) =
        narrative.filter(|n| !n.is_null() && n.as_array().is_none_or(|a| !a.is_empty()))
    {
        sections.push(json!({"id": "narrativa", "titulo": "Explicação", "blocos": n}));
    }
    if !deltas.is_empty() {
        sections.push(json!({"id": "mudancas", "titulo": "Antes e depois", "blocos": norm_group("deltas", "comparacao", &deltas)}));
    }
    if !reqs.is_empty() || !scenarios.is_empty() {
        let all: Vec<String> = reqs.iter().chain(scenarios.iter()).cloned().collect();
        sections.push(json!({"id": "requisitos", "titulo": "Requisitos e cenários", "blocos": norm_group("reqs", "requisitos", &all)}));
    }
    if !decisions.is_empty() {
        sections.push(json!({"id": "decisoes", "titulo": "Decisões", "blocos": norm_group("dec", "decisoes", &decisions)}));
    }
    if !tasks.is_empty() {
        let mut blocks = norm_group("tarefas", "tarefas", &tasks);
        blocks.push(json!({"id": "fluxo", "tipo": "norma", "visao": "fluxo", "itens": tasks.iter().take(60).collect::<Vec<_>>()}));
        sections.push(json!({"id": "tarefas", "titulo": "Tarefas e fluxo", "blocos": blocks}));
    }
    sections.push(json!({"id": "progresso", "titulo": "Progresso", "blocos": norm_group("progresso", "progresso", &[])}));
    let mut impact = norm_group("impacto", "impacto", &[]);
    if !cited.is_empty() {
        impact.push(json!({"id": "nos", "tipo": "norma", "visao": "grafo", "itens": cited.iter().take(40).map(|n| format!("no:{n}")).collect::<Vec<_>>()}));
    }
    sections.push(json!({"id": "impacto", "titulo": "Impacto e conflitos", "blocos": impact}));
    sections.push(json!({"id": "conformidade", "titulo": "Evidências e conformidade", "blocos": norm_group("conformidade", "conformidade", &[])}));
    let mut doc = json!({
        "versao": 1, "titulo": truncate(s(contract, "titulo"), 200), "descricao": truncate(s(contract, "objetivo"), 600),
        "mudanca": {"id": s(contract, "id"), "revisao": revision, "hash": hash}, "secoes": sections,
    });
    if !cited.is_empty() {
        doc["nos"] = json!(cited.iter().take(64).collect::<Vec<_>>());
    }
    doc
}

/// Regenerates the canvas for a revision, keeping the narrative (`narrativa` section) of the previous presentation.
pub fn update(
    canvas: Option<&Value>,
    contract: &Value,
    revision: i64,
    hash: &str,
    graph_nodes: &HashSet<String>,
) -> Value {
    let narrative = canvas.and_then(|c| {
        arr(c, "secoes")
            .iter()
            .find(|x| s(x, "id") == "narrativa")
            .and_then(|x| x.get("blocos"))
            .cloned()
    });
    generate(contract, revision, hash, graph_nodes, narrative.as_ref())
}

/// `atual`, `desatualizada` or `ausente` (only the bound revision/hash; coverage is checked by `validate`).
pub fn situation(canvas: Option<&Value>, revision: i64, hash: &str) -> &'static str {
    let Some(c) = canvas.filter(|c| !c.is_null()) else {
        return "ausente";
    };
    let m = c.get("mudanca").cloned().unwrap_or(json!({}));
    if m.get("revisao").and_then(Value::as_i64) == Some(revision)
        && m.get("hash").and_then(Value::as_str) == Some(hash)
    {
        "atual"
    } else {
        "desatualizada"
    }
}

/// What resolution needs: contract, state, specs, graph nodes and, optionally, the reports.
pub struct Context<'a> {
    pub contract: &'a Value,
    pub state: &'a Value,
    pub revision: i64,
    pub hash: &'a str,
    pub specs: &'a Specs,
    pub nodes: &'a HashSet<String>,
    pub impact: Option<Value>,
    pub conflicts: Option<Vec<Value>>,
    pub conformance: Option<Value>,
}

fn problem(code: &str, path: &str, message: impl Into<String>, hint: &str) -> Value {
    let mut p = json!({"code": code, "path": path, "message": message.into()});
    if !hint.is_empty() {
        p["hint"] = hint.into();
    }
    p
}

/// Problems that keep `canvas` from being published as the full presentation of the revision, and warnings.
pub fn validate(canvas: &Value, ctx: &Context) -> (Vec<Value>, Vec<Value>) {
    let mut problems = Vec::new();
    let mut warnings = Vec::new();
    if !canvas.is_object() {
        return (
            vec![problem(
                "APRESENTACAO_INVALIDA",
                "",
                "the canvas must be a JSON object",
                "",
            )],
            vec![],
        );
    }
    let cid = s(ctx.contract, "id");
    match canvas.get("mudanca") {
        Some(m) if m.is_object() && s(m, "id") == cid => {
            if m.get("revisao").and_then(Value::as_i64) != Some(ctx.revision)
                || s(m, "hash") != ctx.hash
            {
                problems.push(problem(
                    "APRESENTACAO_DESATUALIZADA",
                    "mudanca",
                    format!("the canvas cites revision {} and the current one is {}", m.get("revisao").cloned().unwrap_or(Value::Null), ctx.revision),
                    "Regenerate the presentation for the current revision (baak_change_publish_canvas without a canvas)",
                ));
            }
        }
        _ => problems.push(problem(
            "APRESENTACAO_INVALIDA",
            "mudanca",
            "the canvas must declare the Change in 'mudanca' {id, revisao, hash}",
            "",
        )),
    }
    let known = normative_items(ctx.contract);
    let mut cited = HashSet::new();
    for (path, block) in norm_blocks(canvas) {
        for (i, r) in arr(&block, "itens").iter().enumerate() {
            let Some(r) = r.as_str() else { continue };
            if let Some(n) = r.strip_prefix("no:") {
                if !ctx.nodes.contains(n) {
                    problems.push(problem(
                        "REFERENCIA_NORMATIVA_INVALIDA",
                        &format!("{path}.itens[{i}]"),
                        format!("missing node: {n}"),
                        "",
                    ));
                }
            } else if !known.iter().any(|(k, _, _)| k == r) {
                problems.push(problem(
                    "REFERENCIA_NORMATIVA_INVALIDA",
                    &format!("{path}.itens[{i}]"),
                    format!("missing item or one from another revision: {r}"),
                    "",
                ));
            }
            cited.insert(r.to_string());
        }
    }
    let missing: Vec<&String> = known
        .iter()
        .filter(|(k, _, req)| *req && !cited.contains(k))
        .map(|(k, _, _)| k)
        .collect();
    if !missing.is_empty() {
        let shown: Vec<&str> = missing.iter().take(20).map(|x| x.as_str()).collect();
        let mut p = problem(
            "COBERTURA_INCOMPLETA",
            "secoes",
            format!(
                "{} normative item(s) without a reference in the canvas: {}",
                missing.len(),
                shown.join(", ")
            ),
            "Cite each id in a 'norma' block",
        );
        p["items"] = json!(missing);
        problems.push(p);
    }
    for (path, text) in narrative(canvas) {
        if has_normative_word(&text) {
            warnings.push(json!({"path": path, "message": "narrative with a normative word: requirements only come from the contract (change.toon); free text creates no obligation"}));
        }
    }
    let options = canvas_dsl::Options {
        nodes: Some(ctx.nodes.clone()),
        ..Default::default()
    };
    if let Err(e) = canvas_dsl::validate(canvas, &options) {
        problems.push(problem(
            &e.code,
            e.path.as_deref().unwrap_or(""),
            e.message,
            e.hint.as_deref().unwrap_or(""),
        ));
    }
    if problems.is_empty() {
        // the contract already passed the secret check when it was written
        let options = canvas_dsl::Options {
            nodes: Some(ctx.nodes.clone()),
            secret_confirmed: true,
            ..Default::default()
        };
        if let Err(e) = canvas_dsl::validate(&resolve(canvas, ctx), &options) {
            if e.code == "DSL_LIMITE_EXCEDIDO" {
                warnings.push(json!({"path": e.path, "message": format!("large resolved view: {}", e.message)}));
            } else {
                problems.push(problem(
                    &e.code,
                    e.path.as_deref().unwrap_or(""),
                    e.message,
                    e.hint.as_deref().unwrap_or(""),
                ));
            }
        }
    }
    (problems, warnings)
}

fn narrative(canvas: &Value) -> Vec<(String, String)> {
    fn visit(v: &Value, path: String, out: &mut Vec<(String, String)>) {
        match v {
            Value::Object(o) => {
                if o.get("tipo").and_then(Value::as_str) == Some("norma") {
                    return;
                }
                for (k, x) in o {
                    if !["id", "tipo", "no", "mudanca", "nos", "fontes"].contains(&k.as_str()) {
                        visit(x, at(&path, k), out);
                    }
                }
            }
            Value::Array(a) => {
                for (i, x) in a.iter().enumerate() {
                    visit(x, at(&path, i), out);
                }
            }
            Value::String(t) => out.push((path, t.clone())),
            _ => {}
        }
    }
    let mut out = Vec::new();
    for k in ["blocos", "secoes"] {
        if let Some(v) = canvas.get(k) {
            visit(v, k.to_string(), &mut out);
        }
    }
    out
}

// ------------------------------------------------------------------ resolution (data from the canonical source)

fn clip(t: &Value, max: usize) -> String {
    let raw = match t {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let t = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = if t.is_empty() { "—".to_string() } else { t };
    if t.chars().count() <= max {
        t
    } else {
        t.chars().take(max - 1).collect::<String>() + "…"
    }
}

fn c(t: impl Into<Value>) -> String {
    clip(&t.into(), 1000)
}

fn md(bid: &str, text: &str) -> Vec<Value> {
    let text = text.replace("[[preencher:", "[ [preencher:");
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let mut n = 0;
    loop {
        let chunk: String = chars[i..(i + 19000).min(chars.len())].iter().collect();
        out.push(json!({"id": if n > 0 { format!("{bid}-{n}") } else { bid.to_string() }, "tipo": "markdown", "texto": chunk}));
        i += 19000;
        n += 1;
        if i >= chars.len() {
            break;
        }
    }
    out
}

fn empty(bid: &str, text: &str) -> Vec<Value> {
    vec![json!({"id": bid, "tipo": "aviso", "variante": "info", "texto": text})]
}

fn table(bid: &str, columns: &[&str], rows: Vec<Vec<Value>>, none: &str) -> Vec<Value> {
    if rows.is_empty() {
        return empty(bid, none);
    }
    rows.chunks(100)
        .enumerate()
        .map(|(i, chunk)| {
            json!({"id": if i > 0 { format!("{bid}-{}", i) } else { bid.to_string() }, "tipo": "tabela", "colunas": columns,
                "linhas": chunk.iter().map(|r| r.iter().map(|x| c(x.clone())).collect::<Vec<_>>()).collect::<Vec<_>>()})
        })
        .collect()
}

/// "Scenario: name", without the name when it only repeats the requirement's.
fn scenario_title(scenario: &Value, requirement: &str) -> String {
    let word = l("Cenário", "Scenario");
    let name = s(scenario, "nome");
    if name.is_empty() || name.trim() == requirement.trim() {
        word.to_string()
    } else {
        format!("{word}: {name}")
    }
}

fn requirement_md(name: &str, content: &Value) -> String {
    let mut parts = vec![format!("**{name}**"), s(content, "enunciado").to_string()];
    for sc in arr(content, "cenarios") {
        let steps: Vec<String> = strs(sc, "passos")
            .iter()
            .map(|p| format!("- {p}"))
            .collect();
        parts.push(format!(
            "*{}*\n{}",
            scenario_title(sc, name),
            steps.join("\n")
        ));
    }
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn label(state: &str) -> String {
    if state == "nao-executado" {
        return l("não executado", "not run").to_string();
    }
    if english() {
        return match state {
            "em-andamento" => "in progress",
            "concluida" => "concluded",
            "nao-verificado" => "not verified",
            "medio" => "medium",
            "em-implementacao" => "in implementation",
            "pendente" => "pending",
            "proposta" => "proposed",
            "cancelada" => "cancelled",
            "bloqueada" => "blocked",
            "falhou" => "failed",
            "aprovado" => "approved",
            "desatualizado" => "outdated",
            "simples" => "simple",
            "alto" => "high",
            "complexo" => "complex",
            other => other,
        }
        .to_string();
    }
    match state {
        "em-andamento" => "em andamento",
        "concluida" => "concluída",
        "nao-verificado" => "não verificado",
        "medio" => "médio",
        "em-implementacao" => "em implementação",
        other => other,
    }
    .to_string()
}

fn operation_label(op: &str) -> &str {
    match op {
        "adicionar" => l("Novo requisito", "New requirement"),
        "modificar" => l("Requisito alterado", "Changed requirement"),
        "renomear" => l("Requisito renomeado", "Renamed requirement"),
        "remover" => l("Requisito removido", "Removed requirement"),
        other => other,
    }
}

/// Requirement the delta starts from: the one kept at consolidation (none if it was added) or the current one.
fn before(ctx: &Context, delta: &Value) -> (Option<Value>, bool) {
    if let Some(cons) = ctx.state.get("consolidacao").filter(|c| !c.is_null()) {
        // after archiving, the current spec is already the "after": never the "before"
        return (
            cons.get("antes")
                .and_then(|a| a.get(s(delta, "id")))
                .filter(|x| !x.is_null())
                .cloned(),
            false,
        );
    }
    let current =
        requirement_of(ctx.specs.get(s(delta, "capacidade")), s(delta, "requisito")).cloned();
    let divergent = current.as_ref().is_some_and(|cur| {
        delta
            .get("base")
            .filter(|b| !b.is_null())
            .is_some_and(|b| cur.get("hash") != b.get("hash"))
    });
    (current, divergent)
}

fn grid(bid: &str, blocks: Vec<Value>) -> Vec<Value> {
    blocks.chunks(12).enumerate().map(|(i, ch)| json!({"id": if i > 0 { format!("{bid}-{}", i) } else { bid.to_string() }, "tipo": "grade", "blocos": ch})).collect()
}

fn metric(bid: &str, label: &str, value: impl Into<Value>, context: Option<String>) -> Value {
    let mut m =
        json!({"id": bid, "tipo": "metrica", "rotulo": label, "valor": clip(&value.into(), 60)});
    if let Some(cx) = context.filter(|x| !x.is_empty()) {
        m["contexto"] = clip(&Value::String(cx), 300).into();
    }
    m
}

fn v_scope(bid: &str, ctx: &Context) -> Vec<Value> {
    let k = ctx.contract;
    let mut out = md(
        bid,
        &format!("**{}.** {}", l("Objetivo", "Goal"), s(k, "objetivo")),
    );
    let motivation = s(k, "motivacao");
    // imported Changes repeat the goal as motivation: showing it twice only tires the reader
    if !motivation.is_empty()
        && clip(&json!(motivation), 1_000_000) != clip(&json!(s(k, "objetivo")), 1_000_000)
    {
        out.extend(md(
            &format!("{bid}-motivacao"),
            &format!("**{}.** {motivation}", l("Motivação", "Motivation")),
        ));
    }
    let list = |xs: Vec<String>, none: &str| {
        if xs.is_empty() {
            none.to_string()
        } else {
            xs.iter()
                .map(|x| format!("- {x}"))
                .collect::<Vec<_>>()
                .join("\n")
        }
    };
    let scope = strs(k, "escopo");
    let non = strs(k, "naoObjetivos");
    let limits = vec![
        json!({"id": format!("{bid}-dentro"), "tipo": "markdown", "titulo": format!("{} ({})", l("No escopo", "In scope"), scope.len()), "texto": truncate(&list(scope, l("_Nada declarado._", "_Nothing declared._")), 20000)}),
        json!({"id": format!("{bid}-fora"), "tipo": "markdown", "titulo": format!("{} ({})", l("Fora do escopo", "Out of scope"), non.len()), "texto": truncate(&list(non, l("_Nenhum não objetivo declarado._", "_No non-goal declared._")), 20000)}),
    ];
    out.extend(grid(&format!("{bid}-limites"), limits));
    if !s(k, "design").is_empty() {
        out.push(json!({"id": format!("{bid}-design-t"), "tipo": "cabecalho", "texto": "Design", "nivel": 3}));
        out.extend(md(&format!("{bid}-design"), s(k, "design")));
    }
    let deps = strs(k, "dependencias");
    if !deps.is_empty() {
        out.extend(md(
            &format!("{bid}-depende"),
            &format!(
                "**{}:** {}",
                l("Depende de", "Depends on"),
                deps.iter()
                    .map(|d| format!("`{d}`"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    let correction = &k["correcao"];
    let citations: Vec<String> = arr(correction, "specs")
        .iter()
        .map(|r| {
            format!(
                "- `{}` · r{} · `{}`",
                s(r, "ref"),
                r["revisao"],
                s(r, "hash")
            )
        })
        .chain(correction.get("change").map(|r| {
            format!(
                "- Change `{}` · r{} · `{}`",
                s(r, "id"),
                r["revisao"],
                s(r, "hash")
            )
        }))
        .collect();
    if !citations.is_empty() {
        out.extend(md(
            &format!("{bid}-referencias"),
            &format!(
                "**{}**\n\n{}",
                l("Referências versionadas", "Versioned references"),
                citations.join("\n")
            ),
        ));
    }
    let review = s(correction, "revisao");
    if !review.is_empty() {
        out.extend(md(
            &format!("{bid}-revisao"),
            &format!("**{}** `{review}`", l("Revisão de origem", "Source review")),
        ));
    }
    for (index, finding) in arr(correction, "achados").iter().enumerate() {
        let location = &finding["local"];
        let mut parts = vec![format!(
            "**{} `{}`** · `{}`\n\n{}",
            l("Evidência do achado em", "Finding evidence for"),
            s(finding, "tarefa"),
            [s(location, "repo"), s(location, "path")].join("/"),
            s(finding, "descricao")
        )];
        parts.extend(arr(finding, "evidencias").iter().filter_map(|evidence| {
            let description = s(evidence, "description");
            (!description.is_empty()).then(|| format!("- {description}"))
        }));
        out.extend(md(&format!("{bid}-achado-{index}"), &parts.join("\n")));
    }
    out
}

fn v_comparison(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let mut out = Vec::new();
    let deltas = arr(ctx.contract, "deltas");
    for (n, r) in items
        .iter()
        .filter_map(|r| r.strip_prefix("delta:"))
        .enumerate()
    {
        let Some(d) = deltas.iter().find(|d| s(d, "id") == r) else {
            continue;
        };
        let (mut prev, divergent) = before(ctx, d);
        let op = s(d, "operacao");
        let name = [
            s(d, "novoNome"),
            s(d, "nome"),
            prev.as_ref().map(|p| s(p, "nome")).unwrap_or(""),
        ]
        .into_iter()
        .find(|x| !x.is_empty())
        .unwrap_or(s(d, "requisito"))
        .to_string();
        out.push(json!({"id": format!("{bid}-t{n}"), "tipo": "cabecalho", "texto": clip(&json!(format!("{} · {name} · {}", operation_label(op), s(d, "capacidade"))), 200), "nivel": 3}));
        if divergent {
            out.push(json!({"id": format!("{bid}-d{n}"), "tipo": "aviso", "variante": "atencao", "texto": l("A baseline mudou depois que este delta foi escrito: exige rebase explícito.", "The baseline changed after this delta was written: it needs an explicit rebase.")}));
        }
        let mut text_before = prev
            .as_ref()
            .map(|p| requirement_md(s(p, "nome"), p))
            .unwrap_or(
                l(
                    "_Não existe na especificação vigente._",
                    "_Does not exist in the current specification._",
                )
                .into(),
            );
        if super::model::canonical_state(s(ctx.state, "estado")) == "concluida"
            && ctx.state.get("consolidacao").is_none_or(Value::is_null)
        {
            prev = None;
            text_before = l(
                "_Mudança concluída importada: a versão anterior não está disponível no baak._",
                "_Imported concluded change: the previous version is not available in baak._",
            )
            .into();
        }
        let after = match op {
            "adicionar" => requirement_md(s(d, "nome"), &d["conteudo"]),
            "modificar" => {
                let rename = deltas
                    .iter()
                    .find(|x| {
                        s(x, "operacao") == "renomear"
                            && s(x, "capacidade") == s(d, "capacidade")
                            && s(x, "requisito") == s(d, "requisito")
                    })
                    .map(|x| s(x, "novoNome").to_string());
                let nm = rename
                    .or_else(|| {
                        prev.as_ref()
                            .map(|p| s(p, "nome").to_string())
                            .filter(|x| !x.is_empty())
                    })
                    .unwrap_or(s(d, "requisito").into());
                let mut t = requirement_md(&nm, &d["conteudo"]);
                let removed = strs(d, "cenariosRemovidos");
                if !removed.is_empty() {
                    t.push_str(&format!(
                        "\n\n{}: {}",
                        l("Cenários removidos", "Removed scenarios"),
                        removed.join(", ")
                    ));
                }
                t
            }
            "renomear" => {
                if let Some(p) = &prev {
                    text_before = format!("**{}**", s(p, "nome"));
                }
                if english() {
                    format!(
                        "**{}**\n\nSame identity (`{}`), history kept.",
                        s(d, "novoNome"),
                        s(d, "requisito")
                    )
                } else {
                    format!(
                        "**{}**\n\nMesma identidade (`{}`), histórico preservado.",
                        s(d, "novoNome"),
                        s(d, "requisito")
                    )
                }
            }
            _ => format!(
                "_{}._\n\n{}: {}",
                l("Removido", "Removed"),
                l("Motivo", "Reason"),
                s(d, "motivo")
            ),
        };
        if text_before.chars().count() <= 1900 && after.chars().count() <= 1900 {
            out.push(json!({"id": format!("{bid}-c{n}"), "tipo": "comparacao", "colunas": [{"titulo": l("Antes", "Before"), "texto": text_before}, {"titulo": l("Depois", "After"), "texto": after, "destaque": true}]}));
        } else {
            out.extend(md(
                &format!("{bid}-a{n}"),
                &format!("### {}\n\n{text_before}", l("Antes", "Before")),
            ));
            out.extend(md(
                &format!("{bid}-p{n}"),
                &format!("### {}\n\n{after}", l("Depois", "After")),
            ));
        }
    }
    if out.is_empty() {
        empty(bid, l("Nenhum delta.", "No delta."))
    } else {
        out
    }
}

/// `N file(s)` by repository, each with its paths.
fn sources_md(cited: &[String]) -> String {
    let mut groups: Vec<(String, Vec<String>)> = Vec::new();
    for source in cited {
        let (group, item) = match source.strip_prefix("codigo:").and_then(|rest| rest.split_once(':')) {
            Some((repo, path)) => (repo.to_string(), format!("`{path}`")),
            None => (l("Outras fontes", "Other sources").to_string(), source.clone()),
        };
        match groups.iter_mut().find(|(name, _)| *name == group) {
            Some((_, items)) => items.push(item),
            None => groups.push((group, vec![item])),
        }
    }
    groups
        .iter()
        .map(|(name, items)| {
            format!(
                "**{name}** ({})\n\n{}",
                items.len(),
                items.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Sources of the requirements: the ones every requirement cites appear once, and equal lists share an entry.
fn v_sources(bid: &str, mut cited: Vec<(String, Vec<String>)>) -> Vec<Value> {
    let common: Vec<String> = match cited.as_slice() {
        [(_, first), rest @ ..] if !rest.is_empty() => {
            first.iter().filter(|x| rest.iter().all(|(_, other)| other.contains(x))).cloned().collect()
        }
        _ => Vec::new(),
    };
    for (_, list) in &mut cited {
        list.retain(|x| !common.contains(x));
    }
    let mut entries: Vec<(Vec<String>, Vec<String>)> = Vec::new();
    for (name, list) in cited.into_iter().filter(|(_, list)| !list.is_empty()) {
        match entries.iter_mut().find(|(_, other)| *other == list) {
            Some((names, _)) => names.push(name),
            None => entries.push((vec![name], list)),
        }
    }
    let mut items = Vec::new();
    if !common.is_empty() {
        items.push((format!("{} ({})", l("Fontes de todos os requisitos", "Sources of every requirement"), common.len()), common));
    }
    for (names, list) in entries {
        items.push((clip(&json!(format!("{} ({}): {}", l("Fontes", "Sources"), list.len(), names.join("; "))), 200), list));
    }
    items
        .chunks(24)
        .enumerate()
        .map(|(i, chunk)| {
            let id = if i > 0 { format!("{bid}-{i}") } else { bid.to_string() };
            json!({"id": id, "tipo": "sanfona", "itens": chunk.iter().enumerate().map(|(n, (title, list))| {
                json!({"id": format!("f{n}"), "titulo": title, "blocos": md(&format!("{id}-f{n}"), &truncate(&sources_md(list), 19000))})
            }).collect::<Vec<_>>()})
        })
        .collect()
}

fn v_requirements(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let scen = applicable_scenarios(ctx.contract);
    let mut reqs: Vec<(String, Vec<Value>)> = Vec::new();
    for r in items {
        if let Some(x) = r.strip_prefix("requisito:") {
            if !reqs.iter().any(|(k, _)| k == x) {
                reqs.push((x.into(), vec![]));
            }
        } else if let Some(x) = r.strip_prefix("cenario:")
            && let Some(sc) = scen.iter().find(|c| s(c, "ref") == x)
        {
            let req = s(sc, "requisito").to_string();
            match reqs.iter_mut().find(|(k, _)| *k == req) {
                Some((_, v)) => v.push(sc["cenario"].clone()),
                None => reqs.push((req, vec![sc["cenario"].clone()])),
            }
        }
    }
    let mut out = Vec::new();
    let mut sources: Vec<(String, Vec<String>)> = Vec::new();
    for (n, (r, scenarios)) in reqs.iter().enumerate() {
        if r.is_empty() {
            for (i, sc) in scenarios.iter().enumerate() {
                let steps = strs(sc, "passos")
                    .iter()
                    .map(|p| format!("- {p}"))
                    .collect::<Vec<_>>();
                out.extend(md(
                    &format!("{bid}-r{n}-regressao-{i}"),
                    &format!(
                        "### {}\n\n`{}`\n\n{}",
                        scenario_title(sc, ""),
                        super::model::regression_ref(s(sc, "id")),
                        steps.join("\n")
                    ),
                ));
            }
            continue;
        }
        let (cap, rid) = r.split_once('#').unwrap_or((r, ""));
        let deltas: Vec<&Value> = arr(ctx.contract, "deltas")
            .iter()
            .filter(|d| s(d, "capacidade") == cap && s(d, "requisito") == rid)
            .collect();
        let content = deltas
            .iter()
            .find_map(|d| d.get("conteudo").filter(|c| !c.is_null()));
        let current = requirement_of(ctx.specs.get(cap), rid);
        let name = deltas
            .iter()
            .find_map(|d| {
                [s(d, "novoNome"), s(d, "nome")]
                    .into_iter()
                    .find(|x| !x.is_empty())
            })
            .or_else(|| current.map(|c| s(c, "nome")).filter(|x| !x.is_empty()))
            .unwrap_or(rid);
        let statement = content
            .or(current)
            .map(|c| s(c, "enunciado"))
            .filter(|x| !x.is_empty())
            .unwrap_or(l(
                "_Requisito removido por esta Change._",
                "_Requirement removed by this Change._",
            ));
        let mut parts = vec![
            format!("### {name}"),
            format!("`{r}`"),
            statement.to_string(),
        ];
        for sc in scenarios {
            let steps: Vec<String> = strs(sc, "passos")
                .iter()
                .map(|p| format!("- {p}"))
                .collect();
            parts.push(format!(
                "**{}** (`{}`)\n{}",
                scenario_title(sc, name),
                s(sc, "id"),
                steps.join("\n")
            ));
        }
        out.extend(md(&format!("{bid}-r{n}"), &parts.join("\n\n")));
        let cited = content.or(current).map(|c| strs(c, "fontes")).unwrap_or_default();
        if !cited.is_empty() {
            sources.push((name.to_string(), cited));
        }
    }
    out.extend(v_sources(&format!("{bid}-fontes"), sources));
    if out.is_empty() {
        empty(bid, l("Nenhum requisito.", "No requirement."))
    } else {
        out
    }
}

/// The card text of a decision: its own text plus who decided it, what is still open and the scenarios it cites.
/// Everything is read at presentation time, so published canvases show it without changing.
fn decision_body(d: &Value, ctx: &Context) -> String {
    let one_line = |t: &str| clip(&json!(t), 2000);
    let mut lines = Vec::new();
    // `revise` drops the confirmations that no longer hold: presence is enough. The person's answer is not shown.
    let origin = decision_origin(d);
    let confirmed = ctx
        .state
        .get("decisoesConfirmadas")
        .and_then(|all| all.get(s(d, "id")))
        .filter(|_| origin == "suposicao");
    let origin_text = match (origin, confirmed) {
        ("pessoa", _) => l("da pessoa", "from the person").to_string(),
        ("delegada", _) => l("delegada ao agente", "delegated to the agent").to_string(),
        ("spec", _) => l("de uma spec", "from a spec").to_string(),
        ("suposicao", Some(by)) => format!(
            "{} {}{}",
            l("suposição confirmada por", "assumption confirmed by"),
            one_line(s(by, "por")),
            match s(by, "em").get(..10) {
                Some(day) => format!(" ({day})"),
                None => String::new(),
            }
        ),
        ("suposicao", None) => l(
            "suposição, ainda não confirmada",
            "assumption, not confirmed yet",
        )
        .to_string(),
        _ => l("origem não informada", "origin not informed").to_string(),
    };
    lines.push(format!("- **{}:** {origin_text}", l("Origem", "Origin")));
    let by = s(d, "por");
    if !by.is_empty() {
        let role = match origin {
            "delegada" => l("Delegada por", "Delegated by"),
            "suposicao" => l("Assumida por", "Assumed by"),
            _ => l("Decidido por", "Decided by"),
        };
        lines.push(format!("- **{role}:** {}", one_line(by)));
    }
    let requirement = s(d, "requisito");
    if !requirement.is_empty() {
        let (cap, rid) = requirement.split_once('#').unwrap_or((requirement, ""));
        let name = requirement_of(ctx.specs.get(cap), rid)
            .map(|r| s(r, "nome"))
            .filter(|n| !n.is_empty())
            .map(|n| format!("{} ", one_line(n)))
            .unwrap_or_default();
        lines.push(format!(
            "- **{}:** {name}(`{requirement}`)",
            l("Requisito citado", "Cited requirement")
        ));
    }
    let cited = strs(d, "cenarios");
    if !cited.is_empty() {
        let scenarios = applicable_scenarios(ctx.contract);
        lines.push(format!("- **{}:**", l("Cenários", "Scenarios")));
        for r in cited {
            let name = scenarios
                .iter()
                .find(|c| s(c, "ref") == r)
                .map(|c| s(&c["cenario"], "nome"))
                .filter(|n| !n.is_empty());
            lines.push(match name {
                Some(name) => format!("    - {} (`{r}`)", one_line(name)),
                None => format!("    - `{r}`"),
            });
        }
    }
    let mut parts = Vec::new();
    if s(d, "situacao") == DECISION_OPEN {
        parts.push(format!(
            "**{}:** {}",
            l("Dúvida em aberto", "Open question"),
            one_line(s(d, "pergunta"))
        ));
    }
    parts.push(s(d, "texto").to_string());
    parts.push(lines.join("\n"));
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
        .replace("[[preencher:", "[ [preencher:")
}

fn v_decisions(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let all = arr(ctx.contract, "decisoes");
    let cited: Vec<(&Value, String)> = items
        .iter()
        .filter_map(|r| r.strip_prefix("decisao:"))
        .filter_map(|id| all.iter().find(|d| s(d, "id") == id))
        .map(|d| (d, decision_body(d, ctx)))
        .collect();
    if cited.is_empty() {
        return empty(bid, l("Nenhuma decisão.", "No decision."));
    }
    if cited
        .iter()
        .all(|(d, body)| s(d, "titulo").chars().count() <= 200 && body.chars().count() <= 2000)
    {
        let long = cited.iter().any(|(_, body)| body.chars().count() > 600);
        return cited
            .chunks(24)
            .enumerate()
            .map(|(i, ch)| {
                let mut b = json!({"id": if i > 0 { format!("{bid}-{}", i) } else { bid.to_string() }, "tipo": "cartoes",
                    "itens": ch.iter().map(|(d, body)| json!({"titulo": s(d, "titulo"), "texto": body, "rotulo": clip(&d["id"], 60)})).collect::<Vec<_>>()});
                if long {
                    b["composicao"] = "pilha".into();
                }
                b
            })
            .collect();
    }
    md(
        bid,
        &cited
            .iter()
            .map(|(d, body)| format!("### {}\n\n`{}`\n\n{body}", s(d, "titulo"), s(d, "id")))
            .collect::<Vec<_>>()
            .join("\n\n"),
    )
}

fn cited_tasks<'a>(items: &[String], ctx: &'a Context) -> Vec<&'a Value> {
    let all = arr(ctx.contract, "tarefas");
    items
        .iter()
        .filter_map(|r| r.strip_prefix("tarefa:"))
        .filter_map(|id| all.iter().find(|t| s(t, "id") == id))
        .collect()
}

fn task_state<'a>(ctx: &'a Context, id: &str) -> &'a Value {
    static EMPTY: Value = Value::Null;
    ctx.state
        .get("tarefas")
        .and_then(|t| t.get(id))
        .unwrap_or(&EMPTY)
}

fn v_tasks(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let rows = cited_tasks(items, ctx)
        .iter()
        .map(|t| {
            let op = task_state(ctx, s(t, "id"));
            let status = op
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("pendente");
            let deps = strs(t, "depende");
            vec![
                t["id"].clone(),
                t["titulo"].clone(),
                json!(
                    op.get("nivel")
                        .and_then(Value::as_str)
                        .map(label)
                        .unwrap_or(l("não classificada", "not classified").into())
                ),
                json!(
                    op.get("justificativa")
                        .and_then(Value::as_str)
                        .unwrap_or("—")
                ),
                json!(label(status)),
                json!(if deps.is_empty() {
                    "—".to_string()
                } else {
                    deps.join(", ")
                }),
            ]
        })
        .collect();
    table(
        bid,
        &[
            "ID",
            l("Tarefa", "Task"),
            l("Nível", "Level"),
            l("Motivo do nível", "Level reason"),
            l("Estado", "State"),
            l("Depende de", "Depends on"),
        ],
        rows,
        l("Nenhuma tarefa.", "No task."),
    )
}

fn v_flow(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let tasks: Vec<&Value> = cited_tasks(items, ctx).into_iter().take(60).collect();
    if tasks.is_empty() {
        return empty(bid, l("Nenhuma tarefa.", "No task."));
    }
    let id_of = |id: &str| {
        tasks
            .iter()
            .position(|t| s(t, "id") == id)
            .map(|i| format!("t{i}"))
    };
    let nodes: Vec<Value> = tasks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let op = task_state(ctx, s(t, "id"));
            json!({"id": format!("t{i}"), "rotulo": clip(&json!(format!("{} · {}", s(t, "id"), s(t, "titulo"))), 90),
                "natureza": clip(&json!(op.get("nivel").and_then(Value::as_str).map(label).unwrap_or(l("sem nível", "no level").into())), 40),
                "detalhes": clip(&json!(if english() {
                    format!("State: {}. {}", label(op.get("status").and_then(Value::as_str).unwrap_or("pendente")), s(t, "titulo"))
                } else {
                    format!("Estado: {}. {}", op.get("status").and_then(Value::as_str).unwrap_or("pendente"), s(t, "titulo"))
                }), 1000)})
        })
        .collect();
    let edges: Vec<Value> = tasks
        .iter()
        .flat_map(|t| {
            strs(t, "depende")
                .into_iter()
                .filter_map(|d| id_of(&d))
                .map(|from| json!({"de": from, "para": id_of(s(t, "id"))}))
                .collect::<Vec<_>>()
        })
        .take(120)
        .collect();
    vec![json!({"id": bid, "tipo": "diagrama", "nos": nodes, "arestas": edges, "direcao": "TB"})]
}

fn v_progress(bid: &str, ctx: &Context) -> Vec<Value> {
    let tasks = arr(ctx.contract, "tarefas");
    let done = tasks
        .iter()
        .filter(|t| s(task_state(ctx, s(t, "id")), "status") == "concluida")
        .count();
    let approval = ctx.state.get("aprovacao").filter(|a| !a.is_null());
    let pct = if tasks.is_empty() {
        0
    } else {
        (100.0 * done as f64 / tasks.len() as f64).round() as i64
    };
    grid(
        bid,
        vec![
            metric(
                &format!("{bid}-estado"),
                l("Estado", "State"),
                label(s(ctx.state, "estado")),
                Some(format!("{} {}", l("revisão", "revision"), ctx.revision)),
            ),
            metric(
                &format!("{bid}-tarefas"),
                l("Tarefas concluídas", "Tasks concluded"),
                format!("{done}/{}", tasks.len()),
                Some(if tasks.is_empty() {
                    l("nenhuma tarefa no plano", "no task in the plan").into()
                } else {
                    format!("{pct}% {}", l("do plano", "of the plan"))
                }),
            ),
            metric(
                &format!("{bid}-aprovacao"),
                l("Aprovação", "Approval"),
                approval
                    .map(|a| s(a, "aprovadoPor").to_string())
                    .unwrap_or(l("pendente", "pending").into()),
                Some(
                    approval
                        .map(|a| {
                            format!(
                                "{} {} {} {}",
                                l("revisão", "revision"),
                                a["revisao"],
                                l("em", "on"),
                                s(a, "em")
                            )
                        })
                        .unwrap_or(
                            l(
                                "nenhuma aprovação válida para a revisão atual",
                                "no valid approval for the current revision",
                            )
                            .into(),
                        ),
                ),
            ),
        ],
    )
}

fn v_impact(bid: &str, ctx: &Context) -> Vec<Value> {
    let Some(r) = &ctx.impact else {
        return empty(
            bid,
            l(
                "Relatório de impacto indisponível nesta leitura.",
                "Impact report unavailable in this read.",
            ),
        );
    };
    let rows: Vec<Vec<Value>> = arr(r, "entidades")
        .iter()
        .map(|e| {
            let path = strs(e, "caminho");
            vec![
                e["id"].clone(),
                json!(e.get("titulo").and_then(Value::as_str).unwrap_or("—")),
                e["grau"].clone(),
                json!(if path.is_empty() {
                    "—".into()
                } else {
                    path.join(" → ")
                }),
                e["motivo"].clone(),
            ]
        })
        .collect();
    let conflicts = ctx.conflicts.clone().unwrap_or_default();
    let blocking = conflicts.iter().filter(|x| x["bloqueia"] == true).count();
    let gaps = arr(r, "lacunas");
    let mut out = grid(
        &format!("{bid}-resumo"),
        vec![
            metric(
                &format!("{bid}-r-ent"),
                l("Entidades alcançadas", "Entities reached"),
                arr(r, "entidades").len(),
                Some(format!(
                    "{} {}",
                    l("profundidade", "depth"),
                    r["profundidade"]
                )),
            ),
            metric(
                &format!("{bid}-r-lac"),
                l("Lacunas", "Gaps"),
                gaps.len(),
                Some(if gaps.is_empty() {
                    l("tudo ligado ao grafo", "everything linked to the graph").into()
                } else {
                    l(
                        "requisitos sem ligação no grafo",
                        "requirements not linked to the graph",
                    )
                    .into()
                }),
            ),
            metric(
                &format!("{bid}-r-con"),
                l("Conflitos bloqueantes", "Blocking conflicts"),
                blocking,
                Some(if conflicts.is_empty() {
                    l("nenhum conflito detectado", "no conflict detected").into()
                } else {
                    format!(
                        "{} {}",
                        conflicts.len(),
                        l("detectado(s) no total", "detected in total")
                    )
                }),
            ),
        ],
    );
    out.extend(table(
        &format!("{bid}-e"),
        &[
            l("Entidade", "Entity"),
            l("Título", "Title"),
            l("Grau", "Degree"),
            l("Caminho", "Path"),
            l("Motivo", "Reason"),
        ],
        rows,
        l(
            "Nenhuma entidade ligada a esta Change.",
            "No entity linked to this Change.",
        ),
    ));
    out.extend(table(
        &format!("{bid}-l"),
        &[
            l("Requisito ou item", "Requirement or item"),
            l("Lacuna", "Gap"),
        ],
        gaps.iter()
            .map(|x| vec![x["item"].clone(), x["motivo"].clone()])
            .collect(),
        l("Nenhuma lacuna identificada.", "No gap identified."),
    ));
    out.extend(table(
        &format!("{bid}-k"),
        &[
            l("Conflito", "Conflict"),
            l("Gravidade", "Severity"),
            l("Outras Changes", "Other Changes"),
            l("Situação", "Status"),
        ],
        conflicts
            .iter()
            .map(|x| {
                let others = strs(x, "outras");
                vec![
                    x["mensagem"].clone(),
                    x["gravidade"].clone(),
                    json!(if others.is_empty() {
                        "baseline".into()
                    } else {
                        others.join(", ")
                    }),
                    json!(if x["bloqueia"] == true {
                        l("bloqueia", "blocks")
                    } else if x.get("resolucao").is_some() {
                        l("resolvido", "resolved")
                    } else {
                        l("aviso", "warning")
                    }),
                ]
            })
            .collect(),
        l("Nenhum conflito detectado.", "No conflict detected."),
    ));
    out.push(json!({"id": format!("{bid}-n"), "tipo": "aviso", "variante": "info",
        "texto": if english() {
            format!("Revision {}, depth {}. The analysis only covers what the graph knows: it does not guarantee full coverage.", r["revisao"], r["profundidade"])
        } else {
            format!("Revisão {}, profundidade {}. A análise cobre só o que o grafo conhece: não é garantia de cobertura completa.", r["revisao"], r["profundidade"])
        }}));
    out
}

/// Who produced a proof: run by baak or declared by the agent (with or without the recorded output).
fn proof_origin(e: &Value) -> &'static str {
    match s(e, "origem") {
        "executado" => l("executado pelo baak", "run by baak"),
        "declarado" if e["semSaida"] == true => l(
            "declarado pelo agente, sem saída gravada",
            "declared by the agent, no recorded output",
        ),
        "declarado" => l("declarado pelo agente", "declared by the agent"),
        _ => l("origem não informada", "origin not informed"),
    }
}

/// Effects outside the contract recorded in the state (the answer of the person who accepted one is not shown).
fn v_effects(bid: &str, ctx: &Context) -> Vec<Value> {
    let effects = arr(ctx.state, "efeitos");
    if effects.is_empty() {
        return Vec::new();
    }
    let rows: Vec<Vec<Value>> = effects
        .iter()
        .map(|e| {
            let sources: Vec<String> = arr(e, "fontes")
                .iter()
                .map(|f| {
                    let place = ["caminho", "url", "referencia"]
                        .iter()
                        .map(|k| s(f, k))
                        .find(|x| !x.is_empty())
                        .unwrap_or("—");
                    match f.get("linhas").filter(|x| !x.is_null()) {
                        Some(Value::String(lines)) => format!("{place}:{lines}"),
                        Some(lines) => format!("{place}:{lines}"),
                        None => place.to_string(),
                    }
                })
                .collect();
            let how = &e["resolucao"];
            let situation = match s(e, "situacao") {
                "aberto" => l("em aberto", "open").to_string(),
                "aceito" => l("aceito", "accepted").to_string(),
                "removido" => format!("{}: {}", l("removido", "removed"), s(how, "justificativa")),
                "no-contrato" => format!(
                    "{}: {}",
                    l("coberto pelo contrato", "covered by the contract"),
                    s(how, "requisito")
                ),
                other => other.to_string(),
            };
            let accepted = Some(s(how, "aceitoPor")).filter(|x| !x.is_empty());
            vec![
                e["descricao"].clone(),
                json!(sources.join("; ")),
                json!(situation),
                json!(accepted.unwrap_or("—")),
            ]
        })
        .collect();
    let mut out = vec![
        json!({"id": format!("{bid}-efeitos-t"), "tipo": "cabecalho", "texto": l("Efeitos fora do contrato", "Effects outside the contract"), "nivel": 3}),
    ];
    out.extend(table(
        &format!("{bid}-efeitos"),
        &[
            l("Efeito", "Effect"),
            l("Fontes", "Sources"),
            l("Situação", "Status"),
            l("Quem aceitou", "Accepted by"),
        ],
        rows,
        "",
    ));
    out
}

fn v_conformance(bid: &str, ctx: &Context) -> Vec<Value> {
    let mut out = v_matrix(bid, ctx);
    out.extend(v_runs(&format!("{bid}-saidas"), ctx));
    out.extend(v_effects(bid, ctx));
    out
}

/// "4 passed · 132 skipped · 1.58 s", read from what the test runner printed.
fn counts_text(output: &str) -> Option<String> {
    let counts = test_counts(output)?;
    let mut parts = Vec::new();
    let mut push = |n: u64, one: &str, many: &str| {
        if n > 0 {
            parts.push(format!("{n} {}", if n == 1 { one } else { many }));
        }
    };
    push(counts.passed, l("passou", "passed"), l("passaram", "passed"));
    push(counts.failed, l("falhou", "failed"), l("falharam", "failed"));
    push(counts.skipped, l("pulado", "skipped"), l("pulados", "skipped"));
    if counts.passed + counts.failed + counts.skipped == 0 {
        push(counts.packages, l("pacote sem contagem de testes", "package without a test count"), l("pacotes sem contagem de testes", "packages without a test count"));
    }
    if parts.is_empty() {
        parts.push(l("nenhum teste contado", "no test counted").to_string());
    }
    if let Some(seconds) = counts.seconds {
        let shown = if seconds < 10.0 { format!("{seconds:.2}") } else { format!("{seconds:.1}") };
        parts.push(format!("{} s", if english() { shown } else { shown.replace('.', ",") }));
    }
    Some(parts.join(" · "))
}

const MAX_RUNS: usize = 24;
const RUN_OUTPUT: usize = 2000;

/// The recorded outputs, newest first: what ran in one line, and the original folded under it.
fn v_runs(bid: &str, ctx: &Context) -> Vec<Value> {
    let mut runs: Vec<(&Value, Vec<&str>)> = Vec::new();
    for e in arr(ctx.state, "evidencias").iter().rev().filter(|e| !s(e, "saida").trim().is_empty()) {
        match runs.iter_mut().find(|(run, _)| s(run, "saida") == s(e, "saida") && s(run, "comando") == s(e, "comando")) {
            Some((_, scenarios)) => scenarios.push(s(e, "cenario")),
            None => runs.push((e, vec![s(e, "cenario")])),
        }
    }
    if runs.is_empty() {
        return Vec::new();
    }
    let hidden = runs.len().saturating_sub(MAX_RUNS);
    let items: Vec<Value> = runs
        .iter()
        .take(MAX_RUNS)
        .enumerate()
        .map(|(n, (e, scenarios))| {
            let output = s(e, "saida").trim();
            let command = s(e, "comando");
            let what = counts_text(output).unwrap_or_else(|| label(s(e, "resultado")));
            let title = if command.is_empty() { what } else { format!("{what} · {command}") };
            let mut cited: Vec<&str> = scenarios.iter().copied().filter(|r| !r.is_empty()).collect();
            cited.dedup();
            let mut blocks = Vec::new();
            if !cited.is_empty() {
                blocks.extend(md(&format!("{bid}-c{n}"), &format!("{}:\n\n{}", l("Comprova", "Proves"), cited.iter().take(20).map(|r| format!("- `{r}`")).collect::<Vec<_>>().join("\n"))));
            }
            let size = output.chars().count();
            let tail: String = output.chars().skip(size.saturating_sub(RUN_OUTPUT)).collect();
            let shown = if command.is_empty() { tail } else { format!("$ {}\n\n{tail}", truncate(command, 2000)) };
            blocks.push(json!({"id": format!("{bid}-o{n}"), "tipo": "codigo", "linguagem": "text", "codigo": shown}));
            json!({"id": format!("e{n}"), "titulo": clip(&json!(title), 200), "blocos": blocks})
        })
        .collect();
    let mut out = vec![
        json!({"id": format!("{bid}-t"), "tipo": "cabecalho", "texto": l("Saídas gravadas", "Recorded outputs"), "nivel": 3}),
        json!({"id": bid, "tipo": "sanfona", "itens": items}),
    ];
    if hidden > 0 {
        out.extend(empty(&format!("{bid}-mais"), &crate::lf!("Mais {} saída(s) antiga(s) fora desta lista.", "{} older output(s) not shown.", hidden)));
    }
    out
}

fn v_matrix(bid: &str, ctx: &Context) -> Vec<Value> {
    let Some(m) = &ctx.conformance else {
        return empty(
            bid,
            l(
                "Matriz de conformidade indisponível nesta leitura.",
                "Conformance matrix unavailable in this read.",
            ),
        );
    };
    let scen = arr(m, "cenarios");
    if scen.is_empty() {
        return empty(
            bid,
            l("Nenhum cenário aplicável.", "No applicable scenario."),
        );
    }
    let outputs: HashMap<&str, String> = arr(ctx.state, "evidencias")
        .iter()
        .filter_map(|e| Some((s(e, "id"), counts_text(s(e, "saida"))?)))
        .collect();
    let proof = |e: &Value| {
        if s(e, "tipo") == "excecao" {
            format!(
                "{} {}",
                l("exceção registrada por", "exception recorded by"),
                s(e, "por")
            )
        } else {
            let kind = if english() {
                if s(e, "tipo") == "teste" {
                    "test"
                } else {
                    "inspection"
                }
            } else if s(e, "tipo") == "teste" {
                "teste"
            } else {
                "inspeção"
            };
            let counts = outputs.get(s(e, "id")).map(|text| format!(": {text}")).unwrap_or_default();
            format!(
                "{kind} {} {} {} ({}){counts}",
                label(s(e, "resultado")),
                l("por", "by"),
                s(e, "por"),
                proof_origin(e)
            )
        }
    };
    let rows: Vec<Vec<Value>> = scen
        .iter()
        .map(|x| {
            let evs: Vec<String> = arr(x, "evidencias").iter().map(proof).collect();
            vec![
                x["ref"].clone(),
                json!(
                    label(s(x, "estado"))
                        + if x.get("excecao").is_some() {
                            l(" (exceção aprovada)", " (approved exception)")
                        } else {
                            ""
                        }
                ),
                json!(x.get("motivo").and_then(Value::as_str).unwrap_or("—")),
                json!(if evs.is_empty() {
                    l("nenhuma", "none").into()
                } else {
                    evs.join("; ")
                }),
            ]
        })
        .collect();
    let count = |st: &str| scen.iter().filter(|x| s(x, "estado") == st).count();
    let exceptions = scen.iter().filter(|x| x.get("excecao").is_some()).count();
    let pending_exceptions = scen
        .iter()
        .filter(|x| x.get("excecao").is_some() && s(x, "estado") != "aprovado")
        .count();
    let mut out = grid(
        &format!("{bid}-resumo"),
        vec![
            metric(
                &format!("{bid}-r-total"),
                l("Cenários aplicáveis", "Applicable scenarios"),
                scen.len(),
                None,
            ),
            metric(
                &format!("{bid}-r-ok"),
                l("Com evidência aprovada", "With approved evidence"),
                count("aprovado"),
                Some(format!(
                    "{}% {}",
                    (100.0 * count("aprovado") as f64 / scen.len() as f64).round() as i64,
                    l("dos cenários", "of the scenarios")
                )),
            ),
            metric(
                &format!("{bid}-r-exc"),
                l("Exceções aprovadas", "Approved exceptions"),
                exceptions,
                None,
            ),
            metric(
                &format!("{bid}-r-pend"),
                l("Sem verificação", "Not verified"),
                scen.len() - count("aprovado") - pending_exceptions,
                None,
            ),
            metric(
                &format!("{bid}-r-exec"),
                l("Comprovados por execução", "Proved by execution"),
                m["resumo"]["comprovadosPorExecucao"].as_u64().unwrap_or(0),
                None,
            ),
            metric(
                &format!("{bid}-r-decl"),
                l(
                    "Comprovados só por declaração",
                    "Proved by declaration only",
                ),
                m["resumo"]["comprovadosSoPorDeclaracao"]
                    .as_u64()
                    .unwrap_or(0),
                None,
            ),
        ],
    );
    out.extend(table(
        bid,
        &[
            l("Cenário", "Scenario"),
            l("Estado", "State"),
            l("Motivo", "Reason"),
            l("Evidências", "Evidence"),
        ],
        rows,
        l("Nenhum cenário aplicável.", "No applicable scenario."),
    ));
    out
}

fn v_graph(bid: &str, items: &[String], ctx: &Context) -> Vec<Value> {
    let ids: Vec<&str> = items
        .iter()
        .filter_map(|r| r.strip_prefix("no:"))
        .filter(|n| ctx.nodes.contains(*n))
        .take(40)
        .collect();
    if ids.is_empty() {
        empty(bid, l("Nenhum nó ligado.", "No linked node."))
    } else {
        vec![json!({"id": bid, "tipo": "grafo", "nos": ids, "profundidade": 1})]
    }
}

fn resolve_block(b: &Value, ctx: &Context) -> Vec<Value> {
    let bid = s(b, "id");
    let items = strs(b, "itens");
    match s(b, "visao") {
        "escopo" => v_scope(bid, ctx),
        "comparacao" => v_comparison(bid, &items, ctx),
        "requisitos" => v_requirements(bid, &items, ctx),
        "decisoes" => v_decisions(bid, &items, ctx),
        "tarefas" => v_tasks(bid, &items, ctx),
        "fluxo" => v_flow(bid, &items, ctx),
        "progresso" => v_progress(bid, ctx),
        "impacto" => v_impact(bid, ctx),
        "conformidade" => v_conformance(bid, ctx),
        "grafo" => v_graph(bid, &items, ctx),
        _ => vec![b.clone()],
    }
}

/// Section ids and titles `generate` writes, with the English shown at read time.
const SECTION_TITLES: [(&str, &str, &str); 9] = [
    ("visao-geral", "Objetivo e escopo", "Goal and scope"),
    ("narrativa", "Explicação", "Explanation"),
    ("mudancas", "Antes e depois", "Before and after"),
    (
        "requisitos",
        "Requisitos e cenários",
        "Requirements and scenarios",
    ),
    ("decisoes", "Decisões", "Decisions"),
    ("tarefas", "Tarefas e fluxo", "Tasks and flow"),
    ("progresso", "Progresso", "Progress"),
    ("impacto", "Impacto e conflitos", "Impact and conflicts"),
    (
        "conformidade",
        "Evidências e conformidade",
        "Evidence and conformance",
    ),
];

/// The canvas with every `norma` block replaced by ordinary blocks filled from the canonical source.
pub fn resolve(canvas: &Value, ctx: &Context) -> Value {
    fn swap(list: &[Value], ctx: &Context) -> Vec<Value> {
        let mut out = Vec::new();
        for b in list {
            if s(b, "tipo") == "norma" {
                out.extend(resolve_block(b, ctx));
                continue;
            }
            let mut b = b.clone();
            if let Some(inner) = b.get("blocos").and_then(Value::as_array).cloned() {
                b["blocos"] = swap(&inner, ctx).into();
            }
            for k in ["abas", "itens"] {
                if let Some(list) = b.get_mut(k).and_then(Value::as_array_mut) {
                    for x in list.iter_mut() {
                        if let Some(inner) = x.get("blocos").and_then(Value::as_array).cloned() {
                            x["blocos"] = swap(&inner, ctx).into();
                        }
                    }
                }
            }
            out.push(b);
        }
        out
    }
    let mut doc = canvas.clone();
    if let Some(list) = doc.get("blocos").and_then(Value::as_array).cloned() {
        doc["blocos"] = swap(&list, ctx).into();
    }
    if let Some(sections) = doc.get_mut("secoes").and_then(Value::as_array_mut) {
        for sec in sections.iter_mut() {
            // the titles `generate` writes are presentation: they follow the reader; edited titles stay
            if let Some(title) = SECTION_TITLES
                .iter()
                .find(|(id, pt, _)| s(sec, "id") == *id && s(sec, "titulo") == *pt)
                .map(|(_, pt, en)| l(pt, en))
            {
                sec["titulo"] = title.into();
            }
            if let Some(list) = sec.get("blocos").and_then(Value::as_array).cloned() {
                sec["blocos"] = swap(&list, ctx).into();
            }
        }
    }
    if let Some(o) = doc.as_object_mut() {
        o.shift_remove("mudanca");
    }
    doc
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::locale::{Locale, scoped};
    use crate::norms::conformance;

    fn contract() -> Value {
        let scenario = |id: &str, name: &str| json!({"id": id, "nome": name, "obrigatorio": true, "passos": ["WHEN a", "THEN b"]});
        json!({"id": "c", "titulo": "C", "objetivo": "o", "escopo": ["x"], "tarefas": [],
        "decisoes": [
            {"id": "antiga", "titulo": "Antiga", "texto": "Texto antigo"},
            {"id": "da-pessoa", "titulo": "P", "texto": "t", "origem": "pessoa", "por": "Rafael", "confirmacao": "frase secreta da pessoa",
             "cenarios": ["a/b#r#um"]},
            {"id": "delegada", "titulo": "D", "texto": "t", "origem": "delegada", "por": "Bia", "confirmacao": "pode decidir"},
            {"id": "de-spec", "titulo": "S", "texto": "t", "origem": "spec", "requisito": "a/base#antigo"},
            {"id": "palpite", "titulo": "H", "texto": "t", "origem": "suposicao"},
            {"id": "confirmado", "titulo": "K", "texto": "t", "origem": "suposicao"},
            {"id": "duvida", "titulo": "Q", "texto": "t", "situacao": "aberta", "pergunta": "Qual formato?"}
        ],
        "deltas": [{"id": "d1", "capacidade": "a/b", "operacao": "adicionar", "requisito": "r", "nome": "R",
            "conteudo": {"enunciado": "DEVE x.", "cenarios": [scenario("um", "Entrada vazia"), scenario("dois", "Dois")], "nos": []}}]})
    }

    fn state() -> Value {
        json!({"estado": "em-implementacao", "revisao": 1, "hash": "h", "tarefas": {},
        "decisoesConfirmadas": {"confirmado": {"por": "Ana", "em": "2026-12-23T10:00:00Z", "confirmacao": "sim, frase reservada"}}})
    }

    fn resolved(
        contract: &Value,
        state: &Value,
        view: &str,
        items: &[&str],
        locale: Locale,
    ) -> Value {
        let specs: Specs = serde_json::from_value(json!({"a/base": {"capacidade": "a/base",
            "requisitos": [{"id": "antigo", "nome": "Regra antiga", "enunciado": "DEVE."}]}}))
        .unwrap();
        let nodes = HashSet::new();
        let ctx = Context {
            contract,
            state,
            revision: 1,
            hash: "h",
            specs: &specs,
            nodes: &nodes,
            impact: None,
            conflicts: None,
            conformance: Some(conformance::matrix(&std::env::temp_dir(), contract, state)),
        };
        let doc = json!({"blocos": [{"id": "v", "tipo": "norma", "visao": view, "itens": items}]});
        scoped(locale, || resolve(&doc, &ctx))
    }

    fn cards(locale: Locale) -> Vec<String> {
        let ids: Vec<String> = arr(&contract(), "decisoes")
            .iter()
            .map(|d| format!("decisao:{}", s(d, "id")))
            .collect();
        let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        let doc = resolved(&contract(), &state(), "decisoes", &ids, locale);
        assert_eq!(doc["blocos"][0]["tipo"], "cartoes");
        arr(&doc["blocos"][0], "itens")
            .iter()
            .map(|c| s(c, "texto").to_string())
            .collect()
    }

    #[test]
    fn decisions_show_origin_and_old_ones_say_not_informed() {
        let pt = cards(Locale::Portuguese);
        assert_eq!(pt[0], "Texto antigo\n\n- **Origem:** origem não informada");
        assert!(pt[1].contains("**Origem:** da pessoa"), "{}", pt[1]);
        assert!(pt[1].contains("**Decidido por:** Rafael"), "{}", pt[1]);
        assert!(
            pt[2].contains("**Origem:** delegada ao agente\n- **Delegada por:** Bia"),
            "{}",
            pt[2]
        );
        assert!(
            pt[3].contains("**Requisito citado:** Regra antiga (`a/base#antigo`)"),
            "{}",
            pt[3]
        );
        assert!(
            pt[4].contains("suposição, ainda não confirmada"),
            "{}",
            pt[4]
        );
        assert!(
            pt[5].contains("suposição confirmada por Ana (2026-12-23)"),
            "{}",
            pt[5]
        );
        let en = cards(Locale::English);
        assert_eq!(en[0], "Texto antigo\n\n- **Origin:** origin not informed");
        assert!(
            en[1].contains("**Origin:** from the person\n- **Decided by:** Rafael"),
            "{}",
            en[1]
        );
        assert!(en[2].contains("**Delegated by:** Bia"), "{}", en[2]);
        assert!(
            en[3].contains("**Cited requirement:** Regra antiga (`a/base#antigo`)"),
            "{}",
            en[3]
        );
        assert!(en[4].contains("assumption, not confirmed yet"), "{}", en[4]);
        assert!(
            en[5].contains("assumption confirmed by Ana (2026-12-23)"),
            "{}",
            en[5]
        );
        for text in pt.iter().chain(&en) {
            assert!(
                !text.contains("frase"),
                "the person's answer is not shown: {text}"
            );
        }
    }

    #[test]
    fn open_questions_and_cited_scenarios_are_shown_with_the_decision() {
        let pt = cards(Locale::Portuguese);
        assert!(
            pt[6].starts_with("**Dúvida em aberto:** Qual formato?\n\n"),
            "{}",
            pt[6]
        );
        assert!(
            pt[1].contains("**Cenários:**\n    - Entrada vazia (`a/b#r#um`)"),
            "{}",
            pt[1]
        );
        let en = cards(Locale::English);
        assert!(
            en[6].starts_with("**Open question:** Qual formato?"),
            "{}",
            en[6]
        );
        assert!(
            en[1].contains("**Scenarios:**\n    - Entrada vazia"),
            "{}",
            en[1]
        );
        assert!(!en[0].contains("Open question"));
    }

    #[test]
    fn a_decision_that_no_longer_fits_a_card_falls_back_to_markdown() {
        let mut k = contract();
        k["decisoes"][0]["texto"] = "a".repeat(1990).into();
        let doc = resolved(
            &k,
            &state(),
            "decisoes",
            &["decisao:antiga"],
            Locale::Portuguese,
        );
        assert_eq!(doc["blocos"][0]["tipo"], "markdown");
        assert!(s(&doc["blocos"][0], "texto").contains("origem não informada"));
    }

    #[test]
    fn proofs_say_who_ran_them_and_whether_the_output_is_missing() {
        let evidence = |scenario: &str, origin: &str, result: &str, output: Option<&str>| {
            let mut e = json!({"id": format!("ev-{scenario}-{origin}-{result}"), "cenario": format!("a/b#r#{scenario}"), "tipo": "teste",
                "resultado": result, "por": "x", "em": "2026-12-23T10:00:00Z", "revisao": 1, "hash": "h", "origem": origin,
                "comando": format!("cmd-{result}-{origin}"), "fontes": []});
            if let Some(o) = output {
                e["saida"] = o.into();
            }
            e
        };
        let mut st = state();
        st["evidencias"] = json!([
            evidence("um", "executado", "aprovado", Some("ok")),
            evidence("um", "executado", "nao-executado", Some("0 tests")),
            evidence("dois", "declarado", "aprovado", None),
        ]);
        st["evidencias"][1]["comando"] = "outro".into();
        for (locale, run, declared, not_run, by_run, by_declaration) in [
            (
                Locale::Portuguese,
                "teste aprovado por x (executado pelo baak)",
                "(declarado pelo agente, sem saída gravada)",
                "teste não executado por x",
                "Comprovados por execução",
                "Comprovados só por declaração",
            ),
            (
                Locale::English,
                "test approved by x (run by baak)",
                "(declared by the agent, no recorded output)",
                "test not run by x",
                "Proved by execution",
                "Proved by declaration only",
            ),
        ] {
            let doc = resolved(&contract(), &st, "conformidade", &[], locale);
            let text = doc.to_string();
            for expected in [run, declared, not_run] {
                assert!(text.contains(expected), "{expected}: {text}");
            }
            assert!(
                !text.contains("nao-executado") && !text.contains("None"),
                "{text}"
            );
            let metrics = arr(&doc["blocos"][0], "blocos");
            for label in [by_run, by_declaration] {
                let m = metrics.iter().find(|m| m["rotulo"] == label).expect(label);
                assert_eq!(m["valor"], "1", "{label}");
            }
        }
    }

    #[test]
    fn effects_outside_the_contract_are_listed_with_who_accepted() {
        let plain = resolved(
            &contract(),
            &state(),
            "conformidade",
            &[],
            Locale::Portuguese,
        );
        assert!(!plain.to_string().contains("Efeitos fora do contrato"));
        let mut st = state();
        st["efeitos"] = json!([
            {"id": "ef-1", "descricao": "Grava um log", "situacao": "aberto",
             "fontes": [{"tipo": "codigo", "repo": "workspace", "caminho": "src/log.rs", "linhas": "3-9"}]},
            {"id": "ef-2", "descricao": "Muda o cache", "situacao": "aceito", "fontes": [{"tipo": "documento", "url": "https://x.test/a"}],
             "resolucao": {"aceitoPor": "Ana", "confirmacao": "frase reservada"}},
        ]);
        for (locale, title, open, accepted) in [
            (
                Locale::Portuguese,
                "Efeitos fora do contrato",
                "em aberto",
                "aceito",
            ),
            (
                Locale::English,
                "Effects outside the contract",
                "open",
                "accepted",
            ),
        ] {
            let doc = resolved(&contract(), &st, "conformidade", &[], locale);
            let blocks = arr(&doc, "blocos");
            assert!(blocks.iter().any(|b| b["texto"] == title), "{title}");
            let table = blocks.iter().find(|b| b["id"] == "v-efeitos").unwrap();
            assert_eq!(
                table["linhas"][0],
                json!(["Grava um log", "src/log.rs:3-9", open, "—"])
            );
            assert_eq!(
                table["linhas"][1],
                json!(["Muda o cache", "https://x.test/a", accepted, "Ana"])
            );
            assert!(!doc.to_string().contains("frase reservada"));
        }
    }

    #[test]
    fn repeated_names_and_sources_are_shown_once_and_outputs_become_counts() {
        let mut k = contract();
        let source = |path: &str| json!(format!("codigo:api:{path}"));
        let requirement = |id: &str, name: &str, scenario: &str, sources: Value| json!({"id": id, "capacidade": "a/b", "operacao": "adicionar", "requisito": id, "nome": name,
            "conteudo": {"enunciado": "O sistema DEVE exibir.", "cenarios": [{"id": "c", "nome": scenario, "passos": ["WHEN a", "THEN b"]}], "fontes": sources}});
        k["deltas"] = json!([
            requirement("r1", "Depósitos", "Depósitos", json!([source("x.go"), source("y.go")])),
            requirement("r2", "Saques", "Saque negado", json!([source("x.go"), source("z.go")])),
        ]);
        let refs = ["requisito:a/b#r1", "requisito:a/b#r2", "cenario:a/b#r1#c", "cenario:a/b#r2#c"];
        let ctx_state = state();
        let doc = resolved(&k, &ctx_state, "requisitos", &refs, Locale::Portuguese);
        let text = doc.to_string();
        assert!(text.contains("**Cenário** (`c`)") && text.contains("**Cenário: Saque negado** (`c`)"), "{text}");
        assert_eq!(text.matches("x.go").count(), 1, "{text}");
        assert!(text.contains("Fontes de todos os requisitos (1)") && text.contains("Fontes (1): Saques"), "{text}");

        let mut st = state();
        let run = " Test Files  2 passed (2)\n      Tests  4 passed | 132 skipped (136)\n   Duration  1.58s";
        st["evidencias"] = json!([
            {"id": "e1", "cenario": "a/b#r#um", "tipo": "teste", "resultado": "aprovado", "por": "x", "em": "2026-12-23T10:00:00Z", "revisao": 1, "hash": "h", "origem": "executado", "comando": "npx vitest run a", "saida": run, "fontes": []},
            {"id": "e2", "cenario": "a/b#r#dois", "tipo": "teste", "resultado": "aprovado", "por": "x", "em": "2026-12-23T10:00:00Z", "revisao": 1, "hash": "h", "origem": "executado", "comando": "npx vitest run a", "saida": run, "fontes": []},
        ]);
        let doc = resolved(&contract(), &st, "conformidade", &[], Locale::Portuguese);
        let folds: Vec<&Value> = arr(&doc, "blocos").iter().filter(|b| b["tipo"] == "sanfona").collect();
        assert_eq!(arr(folds[0], "itens").len(), 1, "one run, two scenarios");
        assert_eq!(folds[0]["itens"][0]["titulo"], "4 passaram · 132 pulados · 1,58 s · npx vitest run a");
        assert!(doc.to_string().contains("(executado pelo baak): 4 passaram · 132 pulados · 1,58 s"));
    }
}

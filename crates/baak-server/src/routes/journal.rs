//! `diario.json`: the journal in the legacy viewer's shape, filtered and summarised from the
//! database (live only).

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use baak_engine::store_error;
use serde_json::json;

use super::live::Asset;
use super::{ApiError, no_store_json, period_bound, projected_graph};
use crate::legacy_view;

fn journal_error(code: &str, message: String, path: &str, hint: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"codigo":code, "mensagem":message, "caminho":path, "dica":hint})),
    )
        .into_response()
}

pub(crate) async fn handle(req: &Asset<'_>) -> Option<Response> {
    (req.live && req.path == "diario.json").then_some(())?;
    Some(journal(req).await)
}

async fn journal(req: &Asset<'_>) -> Response {
    let (baak, project) = (req.baak, req.project);
    let mut params = std::collections::HashMap::<String, Vec<String>>::new();
    for (key, value) in form_urlencoded::parse(req.query.as_bytes()) {
        if !value.is_empty() {
            params
                .entry(key.into_owned())
                .or_default()
                .push(value.into_owned());
        }
    }
    let first = |key: &str| params.get(key).and_then(|v| v.first()).map(String::as_str);
    let list = |key: &str| {
        params
            .get(key)
            .into_iter()
            .flatten()
            .flat_map(|v| v.split(','))
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>()
    };
    let now = baak_core::time::now();
    let since = match period_bound(first("desde"), false, now) {
        Ok(v) => v,
        Err(_) => {
            return journal_error(
                "DIARIO_PERIODO_INVALIDO",
                baak_core::lf!(
                    "período inválido em 'desde': '{}'", "invalid period in 'desde': '{}'",
                    first("desde").unwrap_or("").trim()
                ),
                "desde",
                baak_core::locale::l("Use uma duração (24h, 7d, 2w) ou uma data ISO (2026-11-20 ou 2026-11-20T09:00:00Z)", "Use a duration (24h, 7d, 2w) or an ISO date (2026-11-20 or 2026-11-20T09:00:00Z)"),
            );
        }
    };
    let until = match period_bound(first("ate"), true, now) {
        Ok(v) => v,
        Err(_) => {
            return journal_error(
                "DIARIO_PERIODO_INVALIDO",
                baak_core::lf!(
                    "período inválido em 'ate': '{}'", "invalid period in 'ate': '{}'",
                    first("ate").unwrap_or("").trim()
                ),
                "ate",
                baak_core::locale::l("Use uma duração (24h, 7d, 2w) ou uma data ISO (2026-11-20 ou 2026-11-20T09:00:00Z)", "Use a duration (24h, 7d, 2w) or an ISO date (2026-11-20 or 2026-11-20T09:00:00Z)"),
            );
        }
    };
    if since.zip(until).is_some_and(|(a, b)| a >= b) {
        return journal_error(
            "DIARIO_PERIODO_INVALIDO",
            baak_core::locale::l("'desde' deve ser anterior a 'ate'", "'desde' must be before 'ate'").into(),
            "desde",
            baak_core::locale::l("Troque os limites do período", "Swap the bounds of the period"),
        );
    }
    let filters = legacy_view::JournalFilters {
        domains: list("dominio"),
        tasks: list("tarefa"),
        authors: list("por"),
        natures: list("natureza"),
        operations: list("operacao"),
    };
    for (field, values, allowed) in [
        (
            "natureza",
            &filters.natures,
            &["no", "aresta", "canvas"][..],
        ),
        (
            "operacao",
            &filters.operations,
            &[
                "criar",
                "atualizar",
                "ligar",
                "revalidar",
                "obsoletar",
                "remover",
                "manutencao",
            ][..],
        ),
    ] {
        if let Some(invalid) = values.iter().find(|v| !allowed.contains(&v.as_str())) {
            return journal_error(
                "DIARIO_FILTRO_INVALIDO",
                format!("{field} desconhecida: '{invalid}'"),
                field,
                &format!("Use: {}", allowed.join(", ")),
            );
        }
    }
    let graph = match projected_graph(baak, project).await {
        Ok(graph) => graph,
        Err(e) => return e.into_response(),
    };
    let entries = match baak.store().journal_range(project, since, until).await {
        Ok(entries) => entries,
        Err(e) => return ApiError(store_error(e)).into_response(),
    };
    let ids = match baak.store().get_document(project, "legacy", "id-map").await {
        Ok(Some(doc)) => match serde_json::from_str(&doc.body) {
            Ok(ids) => Some(ids),
            Err(_) => {
                return (StatusCode::INTERNAL_SERVER_ERROR, "invalid id map").into_response();
            }
        },
        Ok(None) => None,
        Err(e) => return ApiError(store_error(e)).into_response(),
    };
    let metas = match baak
        .store()
        .list_documents(project, Some("legacy/canvas"))
        .await
    {
        Ok(docs) => docs,
        Err(e) => return ApiError(store_error(e)).into_response(),
    };
    let mut canvases = std::collections::HashMap::new();
    for meta in metas {
        let Some(name) = meta
            .id
            .strip_prefix("canvas/")
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|s| !s.contains('/'))
        else {
            continue;
        };
        match baak
            .store()
            .get_document(project, "legacy/canvas", &meta.id)
            .await
        {
            Ok(Some(doc)) => match serde_json::from_str(&doc.body) {
                Ok(doc) => {
                    canvases.insert(name.to_string(), doc);
                }
                Err(_) => {
                    return (StatusCode::INTERNAL_SERVER_ERROR, "invalid canvas document")
                        .into_response();
                }
            },
            Ok(None) => continue,
            Err(e) => return ApiError(store_error(e)).into_response(),
        }
    }
    let mut body = legacy_view::journal(&entries, &graph, ids, &canvases, &filters);
    body["periodo"] =
        json!({"desde":since.map(baak_core::time::format), "ate":until.map(baak_core::time::format)});
    // grafo-conhecimento/confianca#mudancas-no-periodo: `objeto` keeps only its events and adds the comparison
    // visualizador/diario#seguir-objeto: the same scope as `/journal?objeto=` and `baak_journal` with `object`
    if let Some(object) = first("objeto").map(str::trim).filter(|o| !o.is_empty()) {
        let scope = match baak.journal_scope(project, object).await {
            Ok(scope) => scope,
            Err(e) => return ApiError(e.at("objeto")).into_response(),
        };
        if scope.kind == baak_engine::ObjectKind::Node {
            match baak.timeline(project, object, since, until).await {
                Ok(timeline) => body["linhaDoTempo"] = timeline,
                Err(e) => return ApiError(e).into_response(),
            }
        }
        if let Some(events) = body["eventos"].as_array_mut() {
            events.retain(|ev| scope.matches(ev["id"].as_str().unwrap_or_default()));
        }
        body["objeto"] = scope.describe();
    }
    no_store_json(body)
}

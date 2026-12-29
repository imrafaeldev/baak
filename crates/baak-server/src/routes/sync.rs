//! Project replication. Only domain commands are accepted, never arbitrary SQL or tools.
use super::{ApiError, ApiResult, TimedJson};
use crate::auth::ViewerActor;
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post},
};
use baak_core::{BaakError, ReviewResult};
use baak_engine::{Baak, WriteMeta, store_error};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{convert::Infallible, time::Duration};

pub fn router() -> Router<Baak> {
    Router::new()
        .route("/api/projects/{p}/sync/status", get(status))
        .route("/api/projects/{p}/sync/pull", get(pull))
        .route("/api/projects/{p}/sync/ack", post(ack))
        .route("/api/projects/{p}/sync/push", post(push))
        .route("/api/projects/{p}/sync/events", get(events))
}

async fn status(State(baak): State<Baak>, Path(p): Path<String>) -> ApiResult<Value> {
    let store = baak.store();
    let (database, cursor) =
        tokio::try_join!(store.project_cache_identity(&p), store.sync_cursor(&p)).map_err(store_error)?;
    Ok(TimedJson(json!({"database":database,"cursor":cursor})))
}

#[derive(Deserialize)]
struct Pull {
    cursor: i64,
    database: String,
}

async fn pull(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    Query(q): Query<Pull>,
) -> ApiResult<Value> {
    let store = baak.store();
    let (database, head, mut rows) = tokio::try_join!(
        store.project_cache_identity(&p),
        store.sync_cursor(&p),
        store.sync_pull(&p, q.cursor)
    )
    .map_err(store_error)?;
    if database != q.database {
        return Err(BaakError::conflict("database changed").into());
    }
    let mut cursor = q.cursor;
    for event in &rows {
        if event["cursor"].as_i64() != Some(cursor + 1) {
            return Err(BaakError::conflict("expired cursor").into());
        }
        cursor += 1;
    }
    if q.cursor > head || (rows.is_empty() && cursor < head) {
        return Err(BaakError::conflict("reset snapshot").into());
    }
    // Versioned canvas history and TOON documents are not current JSON
    // entities. Send only the current projection, keeping every cursor.
    let mut normative = false;
    for e in &mut rows {
        match e["entity"].as_str().unwrap_or_default() {
            "nodes" | "edges" | "tasks" | "journal" | "projects" => continue,
            "legacy/canvas" => {
                if let Some(id) = e["id"]
                    .as_str()
                    .and_then(|s| s.strip_prefix("canvas/"))
                    .and_then(|s| s.strip_suffix(".json"))
                    .filter(|s| !s.contains('/'))
                    .map(str::to_owned)
                {
                    e["entity"] = json!("documents");
                    e["id"] = json!(id);
                    if let Some(doc) = e["body"]
                        .as_str()
                        .and_then(|s| serde_json::from_str::<Value>(s).ok())
                    {
                        let (index, text) =
                            crate::legacy_view::canvas_indexes(&[doc], &Value::Null, &Default::default());
                        e["index"] = json!(index.first());
                        e["text"] = json!(text.first());
                    }
                    continue;
                }
            }
            "legacy/changes" | "legacy/specs" => normative = true,
            _ => {}
        }
        *e = json!({"entity":"skip","cursor":e["cursor"],"body":null});
    }
    let mut result = json!({"events":rows,"cursor":cursor,"more":cursor<head});
    if cursor != q.cursor {
        result["revision"] = json!(store.read_version(&p).await.map_err(store_error)?.0);
    }
    if normative {
        result["normative"] = baak
            .changes_read(&p, |tx| {
                Ok(json!({"contracts":tx.all_changes()?,"specs":tx.read_specs()?}))
            })
            .await?;
    }
    Ok(TimedJson(result))
}

async fn events(State(baak): State<Baak>, Path(p): Path<String>) -> Response {
    let stream = futures_util::stream::unfold((baak, p, -1), |(baak, p, mut last)| async move {
        loop {
            if last >= 0 {
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
            let cursor = baak.store().sync_cursor(&p).await.ok()?;
            if cursor != last {
                last = cursor;
                return Some((
                    Ok::<_, Infallible>(Event::default().data(cursor.to_string())),
                    (baak, p, last),
                ));
            }
        }
    });
    Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Batch {
    database: String,
    device_id: String,
    #[serde(default)]
    operations: Vec<Value>,
    #[serde(default)]
    cursor: i64,
}

pub(crate) fn allowed(h: &HeaderMap) -> bool {
    let Some(host) = h.get("host").and_then(|s| s.to_str().ok()) else {
        return false;
    };
    let Some(origin) = h.get("origin").and_then(|s| s.to_str().ok()) else {
        return false;
    };
    (origin == format!("https://{host}") || origin == format!("http://{host}"))
        && h.get("x-baak-sync").is_some_and(|v| v == "1")
}

async fn ack(
    State(baak): State<Baak>,
    Path(p): Path<String>,
    h: HeaderMap,
    Json(b): Json<Batch>,
) -> Response {
    if !allowed(&h) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if baak.store().project_cache_identity(&p).await.ok() != Some(b.database)
        || b.device_id.len() > 128
        || b.cursor < 0
        || b.cursor > baak.store().sync_cursor(&p).await.unwrap_or(-1)
    {
        return StatusCode::CONFLICT.into_response();
    }
    match baak.store().sync_ack(&p, &b.device_id, b.cursor).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => ApiError(store_error(e)).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Operation {
    operation_id: String,
    entity: String,
    entity_id: String,
    action: String,
    #[serde(default)]
    base: Value,
    #[serde(default)]
    patch: Value,
    #[serde(default)]
    dependencies: Vec<String>,
}

async fn push(
    State(baak): State<Baak>,
    Extension(ViewerActor(actor)): Extension<ViewerActor>,
    Path(p): Path<String>,
    h: HeaderMap,
    Json(b): Json<Batch>,
) -> Response {
    if !allowed(&h) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if b.operations.len() > 50 || b.device_id.is_empty() || b.device_id.len() > 128 {
        return StatusCode::BAD_REQUEST.into_response();
    }
    if baak.store().project_cache_identity(&p).await.ok() != Some(b.database) {
        return StatusCode::CONFLICT.into_response();
    }
    let meta = WriteMeta {
        by: Some(actor),
        session: Some(b.device_id),
        ..Default::default()
    };
    let mut results = Vec::new();
    for raw in b.operations {
        let id = raw["operationId"].clone();
        let outcome = match apply(&baak, &p, raw, &meta).await {
            Ok(value) => value,
            Err(e) => json!({"status":match e.code.as_str() {
                "CONFLICT" => "conflict", "STORAGE" => "retry", _=>"invalid"
            },"error":e}),
        };
        results.push(json!({"id":id,"result":outcome}));
    }
    Json(json!({"results":results})).into_response()
}

fn decode<T: serde::de::DeserializeOwned>(v: Value) -> Result<T, BaakError> {
    serde_json::from_value(v).map_err(|e| BaakError::invalid(e.to_string()))
}

async fn apply(baak: &Baak, p: &str, raw: Value, meta: &WriteMeta) -> Result<Value, BaakError> {
    let digest = format!("{:x}", Sha256::digest(raw.to_string()));
    let op: Operation = decode(raw)?;
    if op.operation_id.is_empty()
        || op.operation_id.len() > 128
        || op.entity_id.is_empty()
        || op.dependencies.len() > 50
    {
        return Err(BaakError::invalid("invalid operation"));
    }
    let store = baak.store();
    for _ in 0..3 {
        if let Some((seen, revision)) = store
            .sync_receipt(p, &op.operation_id)
            .await
            .map_err(store_error)?
        {
            if seen != digest {
                return Err(BaakError::invalid("operation id reused"));
            }
            return Ok(json!({"status":"applied","revision":revision}));
        }
        for dep in &op.dependencies {
            if store
                .sync_receipt(p, dep)
                .await
                .map_err(store_error)?
                .is_none()
            {
                return Ok(json!({"status":"blocked"}));
            }
        }
        let version = store.read_version(p).await.map_err(store_error)?;
        let scope = baak_store::SyncWrite {
            id: op.operation_id.clone(),
            digest: digest.clone(),
            version,
        };
        let result = baak_store::SYNC_WRITE
            .scope(scope.clone(), execute(baak, p, &op, meta, version))
            .await;
        if let Some((seen, revision)) = store
            .sync_receipt(p, &op.operation_id)
            .await
            .map_err(store_error)?
        {
            if seen != digest {
                return Err(BaakError::invalid("operation id reused"));
            }
            return Ok(json!({"status":"applied","revision":revision}));
        }
        if store.read_version(p).await.map_err(store_error)? != version {
            continue;
        }
        result?;
        if store.sync_noop(p, &scope).await.map_err(store_error)? {
            return Ok(json!({"status":"applied","revision":version.0}));
        }
    }
    Ok(json!({"status":"retry"}))
}

fn check(base: &Value, patch: &Value, current: &Value) -> Result<(), BaakError> {
    for (field, value) in patch
        .as_object()
        .ok_or_else(|| BaakError::invalid("missing patch"))?
    {
        if base[field] != current[field] && current[field] != *value {
            return Err(BaakError::conflict(format!("changed field: {field}")));
        }
    }
    Ok(())
}

async fn execute(
    baak: &Baak,
    p: &str,
    op: &Operation,
    meta: &WriteMeta,
    version: (i64, i64),
) -> Result<(), BaakError> {
    let id = op.entity_id.as_str();
    let patch = &op.patch;
    let store = baak.store();
    let create = op.action == "create";
    let remove = op.action == "delete";
    if !matches!(op.action.as_str(), "create" | "update" | "delete") {
        return Err(BaakError::invalid("unknown action"));
    }
    if !create && !op.base.is_object() {
        return Err(BaakError::invalid("expected base record"));
    }
    if !patch.is_object() {
        return Err(BaakError::invalid("expected patch object"));
    }
    if !create
        && !remove
        && op.entity == "nodes"
        && patch.as_object().unwrap().keys().any(|k| {
            !matches!(
                k.as_str(),
                "summary" | "details" | "title" | "tags" | "aliases" | "sources" | "domain"
            )
        })
    {
        return Err(BaakError::invalid("unsupported node field"));
    }
    baak_core::secrets::require_confirmation(patch, false, "offline edit")?;
    match op.entity.as_str() {
        "nodes" | "edges" => {
            let node = op.entity == "nodes";
            let current = if node {
                json!(store.get_node(p, id).await.map_err(store_error)?)
            } else {
                json!(store.get_edge(p, id).await.map_err(store_error)?)
            };
            if create != current.is_null() {
                return Err(BaakError::conflict("item removed or id taken"));
            }
            if remove {
                if op.base != current {
                    return Err(BaakError::conflict("item changed before removal"));
                }
                baak.revalidate(p, id, ReviewResult::Invalid, meta).await?;
            } else if node && create {
                let mut input: baak_core::ops::NewNode = decode(patch.clone())?;
                input.id = Some(id.to_owned());
                baak.add_node(p, input, meta).await?;
            } else if node {
                check(&op.base, patch, &current)?;
                let mut fields = patch.clone();
                for (field, subtract) in [
                    ("tags", "removeTags"),
                    ("aliases", "removeAliases"),
                    ("sources", "removeSources"),
                ] {
                    if let Some(values) = patch[field].as_array() {
                        let old = current[field].as_array().cloned().unwrap_or_default();
                        fields[subtract] = json!(
                            old.iter()
                                .filter(|v| !values.contains(v))
                                .collect::<Vec<_>>()
                        );
                        fields[field] = json!(
                            values
                                .iter()
                                .filter(|v| !old.contains(v))
                                .collect::<Vec<_>>()
                        );
                    }
                }
                if patch.get("domain").is_some()
                    && (patch["domain"].is_null() || patch["domain"] == "")
                {
                    fields["removeDomain"] = json!(true);
                    fields["domain"] = Value::Null;
                }
                baak.update_node(p, id, decode(fields)?, meta).await?;
            } else {
                let mut value = current;
                if create {
                    value = patch.clone();
                } else {
                    check(&op.base, patch, &value)?;
                    for (key, v) in patch.as_object().unwrap() {
                        value[key] = v.clone();
                    }
                }
                let edge: baak_core::ops::NewEdge = decode(value)?;
                if baak_core::edge_id(&edge.from, &edge.kind, &edge.to) != id {
                    return Err(BaakError::invalid("edge identity mismatch"));
                }
                if !create && patch.get("sources").is_some() {
                    baak.write(p, meta, false, |g, ctx| {
                        let existing = g.edge_mut(id).ok_or_else(|| BaakError::not_found("edge"))?;
                        existing.sources.clear();
                        let outcome = baak_core::ops::link(g, edge.clone(), ctx)?;
                        baak_core::ops::touch(&mut g.edge_mut(id).unwrap().provenance, ctx);
                        Ok(outcome)
                    })
                    .await?;
                } else {
                    baak.link(p, edge, meta).await?;
                }
            }
        }
        "canvases" => {
            if create {
                baak.canvas_create_with(p, patch, Some(id), meta, false, &[], &[])
                    .await?;
            } else {
                let current = baak.canvas(p, id).await?;
                if remove {
                    if current != op.base {
                        return Err(BaakError::conflict("canvas changed"));
                    }
                    baak.canvas_remove(p, id, op.base["revisao"].as_u64(), meta)
                        .await?;
                } else {
                    check(&op.base, patch, &current)?;
                    baak.canvas_update(
                        p,
                        id,
                        patch,
                        current["revisao"].as_u64(),
                        false,
                        meta,
                        false,
                    )
                    .await?;
                }
            }
        }
        "domains" => {
            let mut schema = baak.schema(p).await?;
            let existing = schema.domains.iter().position(|d| d.id == id);
            if create != existing.is_none() {
                return Err(BaakError::conflict("domain id changed"));
            }
            if let Some(i) = existing {
                let mut v = json!(schema.domains[i]);
                if remove {
                    if op.base != v
                        || store
                            .home_graph(p)
                            .await
                            .map_err(store_error)?
                            .nodes
                            .values()
                            .any(|n| n.domain.as_deref() == Some(id))
                    {
                        return Err(BaakError::conflict("domain changed or still in use"));
                    }
                    schema.domains.remove(i);
                } else {
                    check(&op.base, patch, &v)?;
                    // `verbos`: verbs the domain adds to the catalog (grafo-conhecimento/ontologia#vocabulario-de-dominio)
                    for field in ["name", "description", "verbos"] {
                        if let Some(x) = patch.get(field) {
                            v[field] = x.clone();
                        }
                    }
                    if v.get("verbos").is_some_and(Value::is_null) {
                        v.as_object_mut().map(|o| o.remove("verbos"));
                    }
                    schema.domains[i] = decode(v)?;
                }
            } else {
                let mut domain = json!({"id":id,"name":patch["name"],"description":patch["description"].as_str().unwrap_or("")});
                if let Some(verbs) = patch.get("verbos").filter(|v| !v.is_null()) {
                    domain["verbos"] = verbs.clone();
                }
                schema.domains.push(decode(domain)?);
            }
            schema.validate()?;
            store
                .sync_schema(p, &schema, version)
                .await
                .map_err(store_error)?;
        }
        "tasks" => {
            if create {
                baak.write(p, meta, false, |graph, ctx| {
                    if graph.tasks.contains_key(id) {
                        return Err(BaakError::conflict("task exists"));
                    }
                    baak_core::ops::open_task(graph, id, ctx)
                })
                .await?;
            } else if remove {
                let (graph, _) = baak.graph(p).await?;
                if json!(graph.tasks.get(id)) != op.base {
                    return Err(BaakError::conflict("task changed"));
                }
                baak.task_close(p, id, vec![], vec![], meta, false).await?;
            } else if let Err(errors) = baak
                .task_link(p, id, &decode(patch.clone())?, meta, false)
                .await?
            {
                return Err(BaakError::invalid(format!("{errors:?}")));
            }
        }
        "metrics" if create => {
            let mut schema = baak.schema(p).await?;
            let mut metric = patch.clone();
            metric["id"] = json!(id);
            baak_core::measurements::add_metric(&mut schema, decode(metric)?)?;
            schema.validate()?;
            store
                .sync_schema(p, &schema, version)
                .await
                .map_err(store_error)?;
        }
        "measurements" => {
            baak.write(p, meta, false, |g, ctx| {
                let n = g.node_mut(id).ok_or_else(|| BaakError::not_found("node"))?;
                let values = n
                    .extra
                    .entry("measurements".into())
                    .or_insert_with(|| json!([]))
                    .as_array_mut()
                    .ok_or_else(|| BaakError::invalid("expected measurements array"))?;
                if !create {
                    let i = values
                        .iter()
                        .position(|v| v == &op.base)
                        .ok_or_else(|| BaakError::conflict("measurement changed"))?;
                    values.remove(i);
                }
                if !remove {
                    let initial = values.len();
                    let mut data = if create { json!({}) } else { op.base.clone() };
                    for (field, value) in patch.as_object().unwrap() {
                        data[field] = value.clone();
                    }
                    data["node"] = json!(id);
                    baak_core::measurements::record(g, decode(data)?, ctx)?;
                    let count = g
                        .node(id)
                        .and_then(|n| n.extra.get("measurements"))
                        .and_then(Value::as_array)
                        .map_or(0, Vec::len);
                    if count != initial + 1 {
                        return Err(BaakError::conflict("measurement already exists"));
                    }
                }
                Ok(())
            })
            .await?;
        }
        "workflow" if !create && !remove => {
            let revision = op.base["revision"]
                .as_i64()
                .ok_or_else(|| BaakError::invalid("missing revision"))?;
            baak.changes_write(p, meta, false, |tx| {
                let current = tx.read_change(id)?;
                if current["estado"]["revisao"] != revision
                    || current["estado"]["hash"] != op.base["hash"]
                    || current["estado"]["estado"] != op.base["state"]
                {
                    return Err(BaakError::conflict(
                        "Change moved to another state or revision",
                    ));
                }
                let rev = Some(revision);
                match patch["command"].as_str().unwrap_or_default() {
                    "propose" => tx.propose(id, rev),
                    "approve" => tx.approve(
                        id,
                        rev,
                        patch["approvedBy"].as_str(),
                        patch["confirmation"].as_str(),
                    ),
                    "start" => tx.start(id, rev),
                    "task" => {
                        let tid = patch["task"].as_str().unwrap_or_default();
                        if current["estado"]["tarefas"][tid] != op.base["tasks"][tid] {
                            return Err(BaakError::conflict("task changed"));
                        }
                        tx.update_task(
                            id,
                            tid,
                            patch["status"].as_str().unwrap_or_default(),
                            rev,
                            patch["note"].as_str(),
                        )
                    }
                    "evidence" => tx.record_evidence(id, rev, &patch["evidence"], None),
                    "verify" => tx.verify(id, rev)?,
                    "archive" => tx.archive(id, rev)?,
                    _ => Err(BaakError::invalid("unknown workflow command")),
                }
            })
            .await?;
        }
        "changes" | "specs" => {
            let contract = patch
                .get("contract")
                .unwrap_or(&op.base["contract"])
                .clone();
            if !remove && contract["id"] != id {
                return Err(BaakError::invalid("change identity mismatch"));
            }
            if !create && !op.base["revision"].is_i64() {
                return Err(BaakError::invalid("missing revision"));
            }
            let input = baak_engine::changes::ChangeInput {
                contract,
                canvas: patch.get("canvas").cloned(),
                classifications: patch["classifications"].clone(),
                note: None,
            };
            baak.changes_write(p, meta, false, |tx| {
                if create {
                    tx.create(&input, false)
                } else if remove {
                    let c = tx.read_change(id)?;
                    if c["estado"]["revisao"] != op.base["revision"] {
                        return Err(BaakError::conflict("change revised"));
                    }
                    tx.cancel(id, patch["reason"].as_str().unwrap_or_default())
                } else {
                    tx.revise(id, &input, op.base["revision"].as_i64())
                }
            })
            .await?;
        }
        _ => return Err(BaakError::invalid("unsupported entity")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn receipt_is_atomic_and_retry_safe() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store.clone());
        let meta = WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        };
        let op = json!({"entity":"domains","action":"create","entityId":"payment","operationId":"one",
            "patch":{"name":"Payments","description":"Billing"}});
        let a = apply(&baak, "p", op.clone(), &meta).await.unwrap();
        assert_eq!(a["status"], "applied");
        assert_eq!(apply(&baak, "p", op.clone(), &meta).await.unwrap(), a);
        assert_eq!(store.sync_cursor("p").await.unwrap(), 1);
        assert_eq!(
            store.sync_pull("p", 0).await.unwrap()[0]["entity"],
            "projects"
        );
        let mut other = op.clone();
        other["patch"]["name"] = json!("different");
        assert!(apply(&baak, "p", other, &meta).await.is_err());
        let update = json!({"entity":"domains","action":"update","entityId":"payment","operationId":"two",
            "base":{"name":"Old"},"patch":{"name":"New"}});
        assert_eq!(
            apply(&baak, "p", update, &meta).await.unwrap_err().code,
            "CONFLICT"
        );
        assert!(store.sync_receipt("p", "two").await.unwrap().is_none());
        let mut blocked = op;
        blocked["operationId"] = json!("three");
        blocked["dependencies"] = json!(["two"]);
        assert_eq!(
            apply(&baak, "p", blocked, &meta).await.unwrap()["status"],
            "blocked"
        );
        assert_eq!(store.sync_cursor("p").await.unwrap(), 1);
    }
    /// GOV-02: the next step follows the engine preconditions and a workflow confirmation prepared on an older
    /// revision never applies to the newer one.
    #[tokio::test]
    async fn next_step_and_stale_workflow_confirmation() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store.clone());
        let meta = WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        };
        let contract = |goal: &str| {
            json!({"esquema":1,"id":"gov","titulo":"Gov","objetivo":goal,"escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"deltas":[{"id":"d1","capacidade":"teste/gov","operacao":"adicionar","requisito":"req",
            "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":["teste/gov#req#c1"],"escopo":["x"],"criterios":["y"]}]})
        };
        let input = |goal: &str| baak_engine::changes::ChangeInput {
            contract: contract(goal),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        };
        baak.changes_write("p", &meta, false, |tx| tx.create(&input("a"), false))
            .await
            .unwrap();
        // a new Change is `proposta`: the next step is to start, and the missing approval is only a note
        let next = baak.change_next("p", "gov").await.unwrap();
        assert_eq!((next["state"].as_str(), next["action"].as_str(), next["human"].as_bool(), next["allowed"].as_bool()), (Some("proposta"), Some("start"), Some(false), Some(true)));
        assert_eq!(next["author"], "tester");
        assert!(next["notes"].as_array().unwrap().iter().any(|n| n["code"] == "APROVACAO_AUSENTE"));
        let view = baak.change_next("p", "gov").await.unwrap();
        let base = json!({"revision": 1, "hash": view["hash"], "state": "proposta"});
        // a new revision arrives before the approval prepared on revision 1 is sent
        baak.changes_write("p", &meta, false, |tx| tx.revise("gov", &input("b"), Some(1)))
            .await
            .unwrap();
        let approve = json!({"entity":"workflow","action":"update","entityId":"gov","operationId":"approve-1","base": base,
            "patch":{"command":"approve","approvedBy":"Pessoa","confirmation":"aprovo a revisão 1"}});
        assert_eq!(apply(&baak, "p", approve, &meta).await.unwrap_err().code, "CONFLICT");
        let next = baak.change_next("p", "gov").await.unwrap();
        assert_eq!((next["revision"].as_i64(), next["state"].as_str()), (Some(2), Some("proposta")));
        assert!(next["approval"].is_null());
        // the approval is a record: it keeps the state
        let approved = baak
            .changes_write("p", &meta, false, |tx| tx.approve("gov", Some(2), Some("Pessoa"), Some("aprovo a revisão 2")))
            .await
            .unwrap();
        assert_eq!(approved["state"], "proposta");
        baak.changes_write("p", &meta, false, |tx| tx.start("gov", Some(2)))
            .await
            .unwrap();
        // in implementation the next step is to conclude; missing evidence and verification are notes, not blockers
        let next = baak.change_next("p", "gov").await.unwrap();
        assert_eq!((next["action"].as_str(), next["allowed"].as_bool()), (Some("archive"), Some(true)));
        assert!(next["blockers"].as_array().unwrap().is_empty());
        let notes = next["notes"].as_array().unwrap();
        let no_proof = notes.iter().find(|n| n["code"] == "CENARIO_SEM_EVIDENCIA").unwrap();
        // each cited scenario and its requirement come with a name, and the note with the total of required ones
        let items = no_proof["items"].as_array().unwrap();
        assert!(no_proof["total"].as_u64().unwrap() >= items.len() as u64);
        for item in items {
            let scenario = item.as_str().unwrap();
            let requirement = scenario.rsplit_once('#').unwrap().0;
            assert!(next["names"][scenario].is_string(), "{next}");
            assert!(next["names"][requirement].is_string(), "{next}");
        }
        assert!(notes.iter().any(|n| n["code"] == "VERIFICACAO_AUSENTE"));
        assert!(!notes.iter().any(|n| n["code"] == "APROVACAO_AUSENTE"));
    }
    /// Three states: a Change starts without approval and concludes without verification, consolidating the specs.
    #[tokio::test]
    async fn three_state_lifecycle_without_gates() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        store
            .create_project("p", None, &Default::default())
            .await
            .unwrap();
        let baak = Baak::new(store.clone());
        let meta = WriteMeta {
            by: Some("tester".into()),
            ..Default::default()
        };
        let input = baak_engine::changes::ChangeInput {
            contract: json!({"esquema":1,"id":"gov","titulo":"Gov","objetivo":"a","escopo":["x"],"naoObjetivos":["y"],
            "design":"d","decisoes":[],"deltas":[{"id":"d1","capacidade":"teste/gov","operacao":"adicionar","requisito":"req",
            "nome":"Req","conteudo":{"enunciado":"O sistema DEVE testar.","cenarios":[{"id":"c1","nome":"c1","obrigatorio":true,
            "passos":["WHEN algo","THEN outra coisa"]}],"nos":[],"fontes":[],"depende":[]}}],
            "tarefas":[{"id":"t1","titulo":"T","obrigatoria":true,"depende":[],"cenarios":["teste/gov#req#c1"],"escopo":["x"],"criterios":["y"]}]}),
            canvas: None,
            classifications: json!({"t1":{"nivel":"simples","justificativa":"teste"}}),
            note: None,
        };
        let created = baak
            .changes_write("p", &meta, false, |tx| tx.create(&input, false))
            .await
            .unwrap();
        assert_eq!(created["state"], "proposta");
        let started = baak
            .changes_write("p", &meta, false, |tx| tx.start("gov", Some(1)))
            .await
            .unwrap();
        assert_eq!(started["state"], "em-implementacao");
        // no implicit approval is recorded: approval stays whatever a person recorded
        let next = baak.change_next("p", "gov").await.unwrap();
        assert!(next["approval"].is_null());
        // repeating apply is safe
        baak.changes_write("p", &meta, false, |tx| tx.start("gov", Some(1)))
            .await
            .unwrap();
        // concluding with the task pending and no verification still consolidates the requirement
        let done = baak
            .changes_write("p", &meta, false, |tx| tx.archive("gov", Some(1)))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(done["state"], "concluida");
        let spec = baak
            .changes_read("p", |tx| tx.read_spec("teste/gov"))
            .await
            .unwrap();
        assert!(spec.is_some(), "the requirement is in the specs in force");
        // concluded is final: it does not start again and cannot be cancelled
        let again = baak.changes_write("p", &meta, false, |tx| tx.start("gov", Some(1))).await;
        assert_eq!(again.unwrap_err().code, "TRANSICAO_INVALIDA");
    }
    #[test]
    fn mutations_require_origin_and_header() {
        let mut h = HeaderMap::new();
        h.insert("host", "localhost:7420".parse().unwrap());
        h.insert("origin", "http://localhost:7420".parse().unwrap());
        assert!(!allowed(&h));
        h.insert("x-baak-sync", "1".parse().unwrap());
        assert!(allowed(&h));
        h.insert("origin", "https://elsewhere.test".parse().unwrap());
        assert!(!allowed(&h));
    }
}

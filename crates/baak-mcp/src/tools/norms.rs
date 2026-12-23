//! MCP tools of the normative domain: specs, Change lifecycle, presentation, impact, conflicts and conformance.

use baak_core::BaakError;
use baak_core::norms::conformance;
use baak_engine::WriteMeta;
use baak_engine::changes::{ChangeInput, ReadOptions};
use serde_json::{Value, json};

use crate::{Server, arg, required, tool, write_props};

fn id() -> Value {
    json!({"type": "string", "description": "Change id"})
}

fn rev() -> Value {
    json!({"type": "integer", "description": "expected normative revision (the current one)"})
}

fn human(mut v: Value) -> Value {
    v["approvedBy"] =
        json!({"type": "string", "description": "name of the PERSON who decided (never an agent)"});
    v["confirmation"] =
        json!({"type": "string", "description": "their answer, copied from the conversation"});
    v
}

fn confirmed(mut v: Value) -> Value {
    v["secretConfirmed"] = json!({"type": "boolean", "description": "only with the client's explicit yes to THIS secret"});
    v
}

fn evidence() -> Value {
    json!({
        "type": "object",
        "description": "proof of ONE scenario. teste: comando, ambiente, resultado and fontes (or commit). inspecao: justificativa, ambiente, resultado and fontes. excecao: justificativa and human approval (aprovadoPor, confirmacao). What did not run is not evidence: a run where no test ran is nao-executado, and aprovado with a saida showing that is refused.",
        "properties": {
            "cenario": {"type": "string", "description": "<capability>#<requirement>#<scenario> of this revision"},
            "tipo": {"type": "string", "enum": ["teste", "inspecao", "excecao"]},
            "resultado": {"type": "string", "enum": ["aprovado", "falhou", "nao-executado"]},
            "ambiente": {"type": "string", "description": "e.g. local, ci"},
            "comando": {"type": "string"}, "saida": {"type": "string"}, "justificativa": {"type": "string"}, "commit": {"type": "string"},
            "tarefa": {"type": "string"}, "aprovadoPor": {"type": "string"}, "confirmacao": {"type": "string"},
            "fontes": {"type": "array", "items": {"type": "string"}, "description": "existing files: a path relative to the workspace, codigo:<repo>:<path>[:N-M] or doc:<path>"},
        },
        "required": ["cenario", "tipo"],
    })
}

fn effects() -> Value {
    json!({
        "type": "array",
        "description": "what the implementation does that the contract does not cover. A new effect takes descricao and fontes; to resolve a recorded one send its id and situacao. The result of the verification does not depend on them.",
        "items": {
            "type": "object",
            "properties": {
                "descricao": {"type": "string", "description": "what the implementation does beyond the contract"},
                "fontes": {"type": "array", "items": {"type": ["string", "object"]}, "description": "existing files: a path relative to the workspace, codigo:<repo>:<path>[:N-M] or doc:<path>"},
                "id": {"type": "string", "description": "id of a recorded effect, to resolve it"},
                "situacao": {"type": "string", "enum": ["aceito", "removido", "no-contrato"], "description": "aceito requires aceitoPor and confirmacao; removido, justificativa; no-contrato, requisito"},
                "aceitoPor": {"type": "string", "description": "name of the PERSON who decided (never an agent)"},
                "confirmacao": {"type": "string", "description": "their answer, copied from the conversation"},
                "justificativa": {"type": "string", "description": "how it was removed"},
                "requisito": {"type": "string", "description": "<capability>#<requirement> in the deltas of this revision"}
            }
        }
    })
}

pub fn tools() -> Vec<Value> {
    let contract = json!({"anyOf": [{"type": "string"}, {"type": "object"}], "description": "TOON or JSON: {id, titulo, motivacao?, objetivo, escopo[], naoObjetivos[], design, dependencias?[], fase?: {id, nome?}, decisoes[{id, titulo, texto, origem?: pessoa|delegada|spec|suposicao, por?, confirmacao? (pessoa and delegada require both), requisito?: <capability>#<requirement> in force (required by spec), situacao?: aberta, pergunta? (required when aberta), cenarios?[]}], deltas[{id, capacidade, operacao: adicionar|modificar|remover|renomear, requisito, nome?, novoNome?, motivo?, conteudo?: {enunciado with SHALL|MUST|DEVE, cenarios[{id, nome, passos[\"WHEN ...\", \"THEN ...\"]}], nos?, fontes?, depende?}}], tarefas[{id, titulo, descricao?, obrigatoria?, depende?[], escopo?[], cenarios?[], criterios?[]}]}"});
    let classifications = json!({"type": "object", "description": "{task: {criterios 0-3 (risco, ambiguidade, alcance, concorrencia, criticidade, testabilidade) or nivel, justificativa}}"});
    vec![
        tool("baak_spec_list", "Current capabilities (specs) with purpose, requirements and who holds the authority.", json!({}), &[]),
        tool(
            "baak_spec_get",
            "A capability spec, or with 'requirement' one requirement with traceability and history; 'format' toon returns the TOON text.",
            json!({"capability": {"type": "string", "description": "<area>/<capability>"}, "requirement": {"type": "string"}, "format": {"type": "string", "enum": ["json", "toon"]}}),
            &["capability"],
        ),
        tool("baak_change_list", "Changes with revision, progress, presentation, phase and blocking conflicts; 'state' (a state or a list) filters.", json!({"state": {"anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]}}), &[]),
        tool(
            "baak_change_get",
            "Reads a Change whole (compact), by 'sections' (motivacao, objetivo, escopo, naoObjetivos, design, dependencias, decisoes, deltas, tarefas, estado, progresso, aprovacao, verificacao, consolidacao, evidencias, efeitos, historico) or by 'items' (delta:<id>, requisito:<cap>#<req>, cenario:<cap>#<req>#<scn>, tarefa:<id>, decisao:<id>); 'revision' reads the history; 'format' toon returns TOON.",
            json!({"id": {"type": "string"}, "sections": {"anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]},
                   "items": {"anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]},
                   "revision": {"type": "integer"}, "format": {"type": "string", "enum": ["json", "toon"]}}),
            &["id"],
        ),
        tool(
            "baak_change_create",
            "Creates a Change (state proposta) and its canvas. Errors carry code, path and hint for every invalid field.",
            confirmed(write_props(
                json!({"contract": contract, "classifications": classifications, "canvas": {"type": "object"}, "simulate": {"type": "boolean"}}),
            )),
            &["contract"],
        ),
        tool(
            "baak_change_revise",
            "Publishes a new contract revision from the current one (a stale revision returns the diff). A semantic change invalidates approval and verification.",
            confirmed(write_props(
                json!({"id": id(), "revision": rev(), "contract": contract, "classifications": classifications, "canvas": {"type": "object"}, "note": {"type": "string"}}),
            )),
            &["id", "revision", "contract"],
        ),
        tool(
            "baak_change_canvas",
            "Published canvas (references), or with resolved=true (content from the contract, state and specs).",
            json!({"id": id(), "revision": {"type": "integer"}, "resolved": {"type": "boolean"}}),
            &["id"],
        ),
        tool(
            "baak_change_publish_canvas",
            "Publishes the presentation of the current revision: a 'narrative' (explanatory blocks), your own 'canvas', or nothing to regenerate. Replacing a current canvas requires 'canvasBase'. Keeps the semantics.",
            confirmed(write_props(
                json!({"id": id(), "revision": rev(), "canvas": {"type": "object"}, "narrative": {"type": "array", "items": {"type": "object"}}, "canvasBase": {"type": "string"}}),
            )),
            &["id", "revision"],
        ),
        tool(
            "baak_change_diff",
            "Semantic differences between revisions of a Change (default: previous → current).",
            json!({"id": id(), "from": {"type": "integer"}, "to": {"type": "integer"}}),
            &["id"],
        ),
        tool(
            "baak_change_validate",
            "What is missing in the contract and its presentation: problems with paths, conflicts and canvas.",
            json!({"id": id()}),
            &["id"],
        ),
        tool(
            "baak_change_simulate",
            "How the specs would look if the Change were concluded now (writes nothing). With whatIf {object, operation: remover|alterar, fields?, draft?} instead of id: simulates removing or changing a node on in-memory copies (requirements, scenarios in conflict, consumers by degree, gaps); draft also returns a contract checked by baak_change_create simulate. Nothing is written.",
            json!({"id": id(), "whatIf": {"type": "object", "properties": {"object": {"type": "string"}, "operation": {"type": "string", "enum": ["remover", "alterar"]}, "fields": {"type": "array", "items": {"type": "string"}}, "draft": {"type": "boolean"}}, "required": ["object", "operation"]}}),
            &[],
        ),
        tool(
            "baak_change_impact",
            "Impact of the revision: entities with path and degree (direto, transitivo, inferido, desconhecido), files and gaps.",
            json!({"id": id(), "depth": {"type": "integer"}}),
            &["id"],
        ),
        tool(
            "baak_change_conflicts",
            "Conflicts with the baseline and between active Changes; 'bloqueia' keeps it from moving on.",
            json!({"id": id()}),
            &["id"],
        ),
        tool(
            "baak_change_resolve",
            "Resolves a conflict between Changes saying which goes first (with justification and actor).",
            confirmed(human(write_props(
                json!({"id": id(), "conflict": {"type": "string"}, "precedent": {"type": "string"}, "justification": {"type": "string"}}),
            ))),
            &["id", "conflict", "precedent", "justification"],
        ),
        tool(
            "baak_change_rebase",
            "Explicit rebase: resolutions = {delta: {acao: manter|substituir|descartar, justificativa, delta?}} for each divergent delta. Requires a new approval.",
            confirmed(write_props(
                json!({"id": id(), "revision": rev(), "resolutions": {"type": "object"}, "canvas": {"type": "object"}}),
            )),
            &["id", "revision", "resolutions"],
        ),
        tool(
            "baak_change_propose",
            "Checks that the contract, classification and canvas are complete. Every open Change is already 'proposta' (states: proposta, em-implementacao, concluida); nothing changes state.",
            write_props(json!({"id": id(), "revision": rev()})),
            &["id", "revision"],
        ),
        tool(
            "baak_change_approve",
            "Records the HUMAN approval of the revision, obtained in the conversation. Only call it after a clear yes from the person; the agent does not approve. The approval is a record shown as a label: it does not change the state nor gate any step.",
            confirmed(human(write_props(json!({"id": id(), "revision": rev()})))),
            &["id", "revision", "approvedBy", "confirmation"],
        ),
        tool(
            "baak_change_confirm",
            "Records that a PERSON confirmed a decision of origin suposicao, obtained in the conversation; the agent does not confirm. The decision then holds as pessoa. It keeps the revision, the approval and the evidence; a later revision that changes that decision discards the confirmation.",
            confirmed(write_props(
                json!({"id": id(), "revision": rev(), "decision": {"type": "string", "description": "id of a decision of origin suposicao"},
                    "confirmedBy": {"type": "string", "description": "name of the PERSON who decided (never an agent)"},
                    "confirmation": {"type": "string", "description": "their answer, copied from the conversation"}}),
            )),
            &["id", "revision", "decision", "confirmedBy", "confirmation"],
        ),
        tool(
            "baak_change_start",
            "Starts the implementation (apply): proposta → em-implementacao. Approval is not required. Requires concluded dependencies and no blocking conflict.",
            write_props(json!({"id": id(), "revision": rev()})),
            &["id", "revision"],
        ),
        tool(
            "baak_change_task",
            "Progress of a task (keeps the revision).",
            confirmed(write_props(
                json!({"id": id(), "taskId": {"type": "string"}, "status": {"type": "string", "enum": ["pendente", "em-andamento", "concluida", "bloqueada", "falhou"]}, "revision": rev(), "note": {"type": "string"}}),
            )),
            &["id", "taskId", "status", "revision"],
        ),
        tool(
            "baak_change_classify",
            "Changes a task's level before execution, with a reason; a level chosen by the user only changes with approvedBy and confirmation.",
            human(write_props(
                json!({"id": id(), "taskId": {"type": "string"}, "level": {"type": "string", "enum": ["simples", "medio", "alto", "complexo"]}, "reason": {"type": "string"}, "revision": rev()}),
            )),
            &["id", "taskId", "level", "reason", "revision"],
        ),
        tool(
            "baak_change_evidence",
            "Records the evidence of one scenario for the current revision.",
            confirmed(write_props(
                json!({"id": id(), "revision": rev(), "evidence": evidence()}),
            )),
            &["id", "revision", "evidence"],
        ),
        tool(
            "baak_change_verify",
            "Evaluates the conformance matrix and records the verification (approved only with every task done and every scenario proved). A record shown as a label: it does not change the state nor gate concluding. With 'effects' it also records what the implementation does outside the contract, kept even when the verification fails. A concluded Change takes only resolutions of recorded effects (nothing is verified again); a cancelled one takes none.",
            write_props(json!({"id": id(), "revision": rev(), "effects": effects()})),
            &["id", "revision"],
        ),
        tool(
            "baak_change_archive",
            "Concludes the Change: em-implementacao → concluida, consolidating the deltas into the specs (one transaction); repeating it changes nothing. Approval, verification and pending tasks do not block; dependencies must be concluded and no conflict may block. Effects outside the contract still open do not block either: they are listed in openEffects.",
            write_props(json!({"id": id(), "revision": rev()})),
            &["id"],
        ),
        tool(
            "baak_change_cancel",
            "Cancels the Change keeping its history (reason required).",
            confirmed(write_props(
                json!({"id": id(), "reason": {"type": "string"}}),
            )),
            &["id", "reason"],
        ),
        tool(
            "baak_change_phase",
            "Sets (or removes, with null) the planning phase {id: F<n>, nome?}; keeps the revision and the approval.",
            write_props(json!({"id": id(), "phase": {"type": ["object", "string", "null"]}})),
            &["id", "phase"],
        ),
        tool(
            "baak_change_conformance",
            "Traceability and conformance matrix of the current revision.",
            json!({"id": id()}),
            &["id"],
        ),
        tool(
            "baak_drift",
            "Divergences between the current specs and the sources linked to them (reports only; the specs never change). With 'record', keeps the report in the project.",
            write_props(json!({"record": {"type": "boolean"}})),
            &[],
        ),
    ]
}

/// `format`: json (default) or toon.
fn toon_format(args: &Value) -> Result<bool, BaakError> {
    match arg::<String>(args, "format")?.as_deref() {
        None | Some("json") => Ok(false),
        Some("toon") => Ok(true),
        Some(_) => Err(BaakError::new("ARGUMENTO_INVALIDO", "format must be json or toon").at("format")),
    }
}

/// A string or a list of strings under the first of `names` that is present.
fn string_list(args: &Value, names: &[&str]) -> Result<Vec<String>, BaakError> {
    for n in names {
        match args.get(*n) {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) => return Ok(vec![s.clone()]),
            Some(v) => return serde_json::from_value(v.clone()).map_err(|_| BaakError::invalid(format!("'{n}' must be text or a list of texts")).at(*n)),
        }
    }
    Ok(vec![])
}

fn split(r: Result<Result<Value, BaakError>, BaakError>) -> Result<Value, BaakError> {
    r?
}

/// Runs a Change tool; `None` when `name` is not one of them.
pub async fn call(server: &Server, p: &str, name: &str, args: &Value) -> Option<Result<Value, BaakError>> {
    let baak = &server.baak;
    let r = async {
        let secret: bool = arg(args, "secretConfirmed")?.unwrap_or(false);
        let revision: Option<i64> = arg(args, "revision")?;
        let input = || -> Result<ChangeInput, BaakError> {
            Ok(ChangeInput {
                contract: args.get("contract").cloned().unwrap_or(Value::Null),
                canvas: arg(args, "canvas")?,
                classifications: args.get("classifications").cloned().unwrap_or(Value::Null),
                note: arg(args, "note")?,
            })
        };
        Ok(Some(match name {
                "baak_spec_list" => baak.spec_index(p).await?,
                "baak_spec_get" => {
                    let requirement: Option<String> = arg(args, "requirement")?;
                    baak.spec_view(p, &required::<String>(args, "capability")?, requirement.as_deref(), toon_format(args)?).await?
                }
                "baak_change_list" => json!(baak.changes_index(p, &string_list(args, &["state"])?).await?),
                "baak_change_get" => {
                    let opts = ReadOptions {
                        id: required(args, "id")?,
                        sections: string_list(args, &["sections", "section", "secoes", "secao"])?,
                        items: string_list(args, &["items", "itens"])?,
                        revision: arg(args, "revision")?,
                        toon: toon_format(args)?,
                    };
                    baak.change_read(p, &opts).await?
                }
            "baak_change_create" => {
                let i = input()?;
                let simulate = arg(args, "simulate")?.unwrap_or(false);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.create(&i, simulate)).await?
            }
            "baak_change_revise" => {
                let (cid, i) = (required::<String>(args, "id")?, input()?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.revise(&cid, &i, revision)).await?
            }
            "baak_change_canvas" => {
                let cid: String = required(args, "id")?;
                if let Some(r) = arg::<i64>(args, "revision")? {
                    json!({"id": cid, "revision": r, "canvas": baak.change_revision(p, &cid, r).await?["canvas"]})
                } else if arg(args, "resolved")?.unwrap_or(false) {
                    baak.changes_read(p, |tx| tx.resolved_canvas(&cid)).await?
                } else {
                    baak.changes_read(p, |tx| {
                        let c = tx.read_change(&cid)?;
                        Ok(json!({"summary": baak_engine::changes::summary(&c, &[]), "canvas": c["canvas"]}))
                    })
                    .await?
                }
            }
            "baak_change_publish_canvas" => {
                let cid: String = required(args, "id")?;
                let canvas: Option<Value> = arg(args, "canvas")?;
                let narrative: Option<Value> = arg(args, "narrative")?;
                let base: Option<String> = arg(args, "canvasBase")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| {
                    tx.publish(&cid, revision, canvas.clone(), narrative.as_ref(), base.clone())
                })
                .await?
            }
            "baak_change_diff" => baak.change_diff(p, &required::<String>(args, "id")?, arg(args, "from")?, arg(args, "to")?).await?,
            "baak_change_validate" => {
                let cid: String = required(args, "id")?;
                baak.changes_read(p, |tx| tx.validate(&cid)).await?
            }
            // grafo-conhecimento/consultas#simulacao-descartavel
            "baak_change_simulate" if args.get("whatIf").is_some_and(|v| !v.is_null()) => {
                let w = &args["whatIf"];
                let object: String = required(w, "object")?;
                let operation: String = required(w, "operation")?;
                let fields: Vec<String> = arg(w, "fields")?.unwrap_or_default();
                if arg(w, "draft")?.unwrap_or(false) {
                    let meta = server.meta(args)?;
                    baak.what_if_draft(p, &object, &operation, &fields, &meta).await?
                } else {
                    baak.what_if(p, &object, &operation, &fields).await?
                }
            }
            "baak_change_simulate" => {
                let cid: String = required(args, "id")?;
                baak.changes_read(p, |tx| tx.simulation(&cid)).await?
            }
            "baak_change_impact" => {
                let cid: String = required(args, "id")?;
                let depth = arg(args, "depth")?;
                baak.changes_read(p, |tx| tx.impact(&cid, depth)).await?
            }
            "baak_change_conflicts" => {
                let cid: String = required(args, "id")?;
                baak.changes_read(p, |tx| tx.conflicts(&cid)).await?
            }
            "baak_change_conformance" => {
                let cid: String = required(args, "id")?;
                baak.changes_read(p, |tx| tx.conformance(&cid)).await?
            }
            "baak_drift" => {
                if arg(args, "record")?.unwrap_or(false) {
                    baak.drift_report(p, &server.meta(args)?, true).await?
                } else {
                    baak.drift_report(p, &WriteMeta::default(), false).await?
                }
            }
            "baak_change_resolve" => {
                let cid: String = required(args, "id")?;
                let (conflict, precedent, justification): (String, String, String) = (required(args, "conflict")?, required(args, "precedent")?, required(args, "justification")?);
                let (by, conf): (Option<String>, Option<String>) = (arg(args, "approvedBy")?, arg(args, "confirmation")?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.resolve_conflict(&cid, &conflict, &precedent, &justification, by.as_deref(), conf.as_deref())).await?
            }
            "baak_change_rebase" => {
                let cid: String = required(args, "id")?;
                let resolutions = args.get("resolutions").cloned().unwrap_or(Value::Null);
                let canvas: Option<Value> = arg(args, "canvas")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.rebase(&cid, revision, &resolutions, canvas.clone())).await?
            }
            "baak_change_propose" => {
                let cid: String = required(args, "id")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.propose(&cid, revision)).await?
            }
            "baak_change_approve" => {
                let cid: String = required(args, "id")?;
                let (by, conf): (Option<String>, Option<String>) = (arg(args, "approvedBy")?, arg(args, "confirmation")?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.approve(&cid, revision, by.as_deref(), conf.as_deref())).await?
            }
            "baak_change_confirm" => {
                let (cid, decision): (String, String) = (required(args, "id")?, required(args, "decision")?);
                let (by, conf): (Option<String>, Option<String>) = (arg(args, "confirmedBy")?, arg(args, "confirmation")?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.confirm_decision(&cid, revision, &decision, by.as_deref(), conf.as_deref())).await?
            }
            "baak_change_start" => {
                let cid: String = required(args, "id")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.start(&cid, revision)).await?
            }
            "baak_change_task" => {
                let (cid, tid, status): (String, String, String) = (required(args, "id")?, required(args, "taskId")?, required(args, "status")?);
                let note: Option<String> = arg(args, "note")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.update_task(&cid, &tid, &status, revision, note.as_deref())).await?
            }
            "baak_change_classify" => {
                let (cid, tid, level, reason): (String, String, String, String) = (required(args, "id")?, required(args, "taskId")?, required(args, "level")?, required(args, "reason")?);
                let (by, conf): (Option<String>, Option<String>) = (arg(args, "approvedBy")?, arg(args, "confirmation")?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.reclassify(&cid, &tid, &level, &reason, revision, by.as_deref(), conf.as_deref())).await?
            }
            "baak_change_evidence" => {
                let cid: String = required(args, "id")?;
                let ev: Value = required(args, "evidence")?;
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.record_evidence(&cid, revision, &ev, None::<&conformance::Executed>)).await?
            }
            "baak_change_verify" => {
                let cid: String = required(args, "id")?;
                let effects: Option<Value> = arg(args, "effects")?;
                split(baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.verify_with_effects(&cid, revision, effects.as_ref())).await)?
            }
            "baak_change_archive" => {
                let cid: String = required(args, "id")?;
                split(baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.archive(&cid, revision)).await)?
            }
            "baak_change_cancel" => {
                let (cid, reason): (String, String) = (required(args, "id")?, required(args, "reason")?);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.cancel(&cid, &reason)).await?
            }
            "baak_change_phase" => {
                let cid: String = required(args, "id")?;
                let phase = args.get("phase").cloned().unwrap_or(Value::Null);
                baak.changes_write(p, &server.meta(args)?, secret, |tx| tx.set_phase(&cid, &phase)).await?
            }
            _ => return Ok::<Option<Value>, BaakError>(None),
        }))
    }
    .await;
    match r {
        Ok(None) => None,
        Ok(Some(v)) => Some(Ok(v)),
        Err(e) => Some(Err(e)),
    }
}

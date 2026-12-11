//! Compatibilidade com o servidor em Python: os nomes antigos das ferramentas e dos argumentos,
//! em português, valem como apelidos dos nomes em inglês. Os apelidos não aparecem em
//! `tools/list`; esta é a única tabela deles.

use serde_json::{Map, Value};

/// Nome antigo (português) → nome atual (inglês) de cada ferramenta renomeada.
const TOOLS: &[(&str, &str)] = &[
    ("baak_projetos", "baak_projects"),
    ("baak_contexto", "baak_context"),
    ("baak_buscar", "baak_search"),
    ("baak_mostrar", "baak_show"),
    ("baak_vizinhos", "baak_neighbors"),
    ("baak_pendentes", "baak_pending"),
    ("baak_sobre_arquivo", "baak_about_file"),
    ("baak_medicoes", "baak_measurements"),
    ("baak_mudancas", "baak_changes"),
    ("baak_sessao", "baak_session"),
    ("baak_saude", "baak_health"),
    ("baak_adicionar_no", "baak_add_node"),
    ("baak_atualizar_no", "baak_update_node"),
    ("baak_ligar", "baak_link"),
    ("baak_revalidar", "baak_revalidate"),
    ("baak_registrar", "baak_record"),
    ("baak_nada_a_registrar", "baak_nothing_to_record"),
    ("baak_metricas", "baak_metrics"),
    ("baak_medir", "baak_measure"),
    ("baak_fundir", "baak_merge"),
    ("baak_retipar", "baak_retype"),
    ("baak_sinonimos", "baak_synonyms"),
    ("baak_manutencao", "baak_maintenance"),
    ("baak_extrair", "baak_extract"),
    ("baak_util", "baak_useful"),
    ("baak_tarefa_dossie", "baak_task_dossier"),
    ("baak_tarefa_vincular", "baak_task_link"),
    ("baak_tarefa_relatorio", "baak_task_report"),
    ("baak_tarefa_encerrar", "baak_task_close"),
    ("canvas_criar", "canvas_create"),
    ("canvas_obter", "canvas_get"),
    ("canvas_atualizar", "canvas_update"),
    ("canvas_listar", "canvas_list"),
    ("canvas_buscar", "canvas_search"),
    ("canvas_remover", "canvas_remove"),
    ("canvas_validar", "canvas_validate"),
    ("canvas_gerar", "canvas_generate"),
    ("canvas_exportar", "canvas_export"),
    ("canvas_abrir", "canvas_open"),
    ("baak_spec_listar", "baak_spec_list"),
    ("baak_spec_obter", "baak_spec_get"),
    ("baak_change_listar", "baak_change_list"),
    ("baak_change_obter", "baak_change_get"),
    ("baak_change_criar", "baak_change_create"),
    ("baak_change_revisar", "baak_change_revise"),
    ("baak_change_publicar_canvas", "baak_change_publish_canvas"),
    ("baak_change_validar", "baak_change_validate"),
    ("baak_change_simular", "baak_change_simulate"),
    ("baak_change_impacto", "baak_change_impact"),
    ("baak_change_conflitos", "baak_change_conflicts"),
    ("baak_change_resolver", "baak_change_resolve"),
    ("baak_change_propor", "baak_change_propose"),
    ("baak_change_aprovar", "baak_change_approve"),
    ("baak_change_iniciar", "baak_change_start"),
    ("baak_change_tarefa", "baak_change_task"),
    ("baak_change_fase", "baak_change_phase"),
    ("baak_change_classificar", "baak_change_classify"),
    ("baak_change_evidencia", "baak_change_evidence"),
    ("baak_change_conformidade", "baak_change_conformance"),
    ("baak_change_verificar", "baak_change_verify"),
    ("baak_change_arquivar", "baak_change_archive"),
    ("baak_change_cancelar", "baak_change_cancel"),
    ("baak_change_abrir", "baak_change_open"),
    ("baak_orquestrar_plano", "baak_orchestrate_plan"),
    ("baak_orquestrar_despachar", "baak_orchestrate_dispatch"),
    ("baak_orquestrar_resultado", "baak_orchestrate_result"),
    ("baak_orquestrar_retomar", "baak_orchestrate_resume"),
    ("baak_orquestrar_reconciliar", "baak_orchestrate_reconcile"),
    ("baak_config_abrir", "baak_config_open"),
    ("baak_config_mostrar", "baak_config_show"),
    ("baak_migrar_openspec", "baak_migrate_openspec"),
    ("baak_migrar_situacao", "baak_migrate_status"),
];

/// Argumentos antigos → atuais, para qualquer ferramenta. As exceções estão em [`arg_for`].
const ARGS: &[(&str, &str)] = &[
    ("projeto", "project"),
    ("por", "by"),
    ("nota", "note"),
    ("tarefa", "task"),
    ("sessao", "session"),
    ("segredo_confirmado", "secretConfirmed"),
    ("campos", "fields"),
    ("formato", "format"),
    ("max_caracteres", "maxChars"),
    ("se_diferente_de", "ifNoneMatch"),
    ("limite", "limit"),
    ("incluir_obsoletos", "includeObsolete"),
    ("consulta", "query"),
    ("arquivos", "files"),
    ("orcamento", "budget"),
    ("caminho", "path"),
    ("linhas", "lines"),
    ("profundidade", "depth"),
    ("relacao", "relation"),
    ("proximidade_min", "minProximity"),
    ("janela_dias", "windowDays"),
    ("revisao", "revision"),
    ("simular", "simulate"),
    ("fontes", "sources"),
    ("nos", "nodes"),
    ("no", "node"),
    ("apelidos", "aliases"),
    ("remover_tags", "removeTags"),
    ("remover_apelidos", "removeAliases"),
    ("remover_fontes", "removeSources"),
    ("titulo", "title"),
    ("resumo", "summary"),
    ("detalhes", "details"),
    ("dominio", "domain"),
    ("distinto_de", "distinctFrom"),
    ("tipo", "type"),
    ("origem", "from"),
    ("destino", "to"),
    ("descricao", "description"),
    ("proximidade", "proximity"),
    ("resultado", "result"),
    ("operacoes", "operations"),
    ("absorver", "absorb"),
    ("manter", "keep"),
    ("metrica", "metric"),
    ("valor", "value"),
    ("em", "at"),
    ("ambiente", "environment"),
    ("alvo", "target"),
    ("condicoes", "conditions"),
    ("unidade", "unit"),
    ("fonte", "source"),
    ("acao", "action"),
    ("grupo", "group"),
    ("nome", "name"),
    ("sentido", "direction"),
    ("documento", "document"),
    ("revisar", "review"),
    ("estrito", "strict"),
    ("de", "from"),
    ("para", "to"),
    ("gerador", "generator"),
    ("prefixo", "prefix"),
    ("cartoes", "cards"),
    ("colunas", "columns"),
    ("grafico", "chart"),
    ("procedencia", "provenance"),
    ("secao", "section"),
    ("base_url", "baseUrl"),
    ("motivo", "reason"),
    ("estado", "state"),
    ("capacidade", "capability"),
    ("requisito", "requirement"),
    ("contrato", "contract"),
    ("classificacoes", "classifications"),
    ("resolvido", "resolved"),
    ("narrativa", "narrative"),
    ("conflito", "conflict"),
    ("precedente", "precedent"),
    ("justificativa", "justification"),
    ("resolucoes", "resolutions"),
    ("aprovadoPor", "approvedBy"),
    ("confirmacao", "confirmation"),
    ("evidencia", "evidence"),
    ("evidencias", "evidences"),
    ("fase", "phase"),
    ("nivel", "level"),
    ("registrar", "record"),
    ("minutos", "minutes"),
    ("causa", "cause"),
    ("configuracaoEfetiva", "effectiveConfiguration"),
    ("aceitarDivergencia", "acceptDivergence"),
    ("assumir", "assume"),
    ("decisao", "decision"),
    ("observado", "observed"),
    ("sinteses", "syntheses"),
    ("remover", "remove"),
    ("desde", "since"),
    ("ate", "until"),
    ("natureza", "natures"),
    ("operacao", "operations"),
    ("alvos", "targets"),
    ("inferir_dominios", "inferDomains"),
    ("inferir_fases", "inferPhases"),
    ("duplicatas", "findDuplicates"),
    ("sinonimos", "synonyms"),
    ("aplicar", "apply"),
    ("limiar", "threshold"),
    ("avaliacao", "rating"),
    ("navegador", "browser"),
    ("porta", "port"),
    ("foco", "focus"),
    ("perfil", "profile"),
    ("ilhado_permitido", "isolatedAllowed"),
];

/// A ferramenta em inglês que atende `name` (o próprio nome quando não é um apelido).
pub fn tool_name(name: &str) -> &str {
    TOOLS
        .iter()
        .find(|(old, _)| *old == name)
        .map_or(name, |(_, new)| new)
}

/// O nome atual do argumento antigo `key` na ferramenta `tool`; `None` quando não é um apelido.
fn arg_for(tool: &str, key: &str) -> Option<&'static str> {
    Some(match (tool, key) {
        // a tarefa é o `id` nas ferramentas de tarefa e o `taskId` nas de Change e orquestração
        (t, "tarefa") if t.starts_with("baak_task_") => "id",
        (
            "baak_change_task" | "baak_change_classify" | "baak_orchestrate_dispatch"
            | "baak_orchestrate_result" | "baak_orchestrate_reconcile",
            "tarefa",
        ) => "taskId",
        ("baak_session", "id") => "session",
        ("baak_search", "tag") => "tags",
        ("baak_search", "repo") => "repos",
        ("baak_search", "status") => "statuses",
        ("baak_search", "dominio") => "domains",
        ("baak_search", "tipo") => "types",
        ("baak_search", "por") => "authors",
        ("baak_search", "natureza") => "natures",
        ("baak_changes", "dominio") => "domains",
        ("baak_changes", "tarefa") => "tasks",
        ("baak_measurements", "ambiente") => "environments",
        ("baak_change_get", "secao") => "sections",
        ("baak_change_get", "itens") => "items",
        ("baak_update_node", "sem_dominio") => "removeDomain",
        ("baak_add_node", "sem_dominio") => "noDomain",
        ("baak_retype", "tipo") => "newType",
        ("canvas_generate", "linhas") => "rows",
        ("baak_migrate_openspec", "origem") => "source",
        ("baak_extract", "repo") => "repos",
        _ => return ARGS.iter().find(|(old, _)| *old == key).map(|(_, new)| *new),
    })
}

/// Valores antigos de enums → atuais, por argumento já traduzido.
fn value_for(key: &str, value: &str) -> Option<&'static str> {
    Some(match (key, value) {
        ("result", "inalterado") => "unchanged",
        ("result", "alterado") => "changed",
        ("result", "invalido") => "invalid",
        ("action", "listar") => "list",
        ("action", "adicionar") => "add",
        ("action", "remover") => "remove",
        ("direction", "menor-melhor") => "lower-better",
        ("direction", "maior-melhor") => "higher-better",
        ("mode", "lexico") => "lexical",
        ("mode", "hibrido") => "hybrid",
        ("format", "completo") => "full",
        ("format", "compacto") => "compact",
        ("rating", "util") => "useful",
        ("rating", "inutil") => "useless",
        ("rating", "enganoso") => "misleading",
        ("op", "criar_no") => "create_node",
        ("op", "atualizar_no") => "update_node",
        ("op", "ligar") => "link",
        ("op", "revalidar") => "revalidate",
        _ => return None,
    })
}

fn translate_object(tool: &str, object: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    // as chaves já em inglês têm precedência sobre as traduzidas
    for (key, value) in object {
        if arg_for(tool, key).is_none() {
            out.insert(key.clone(), value.clone());
        }
    }
    for (key, value) in object {
        if let Some(new) = arg_for(tool, key)
            && !out.contains_key(new)
        {
            out.insert(new.to_string(), value.clone());
        }
    }
    for (key, value) in out.iter_mut() {
        if let Some(text) = value.as_str()
            && let Some(new) = value_for(key, text)
        {
            *value = Value::String(new.to_string());
        }
    }
    out
}

/// Os argumentos de `tool` (já com o nome atual) com as chaves e os valores antigos traduzidos.
/// Argumentos que não são apelidos passam intactos.
pub fn translate_args(tool: &str, args: &Value) -> Value {
    let Some(object) = args.as_object() else {
        return args.clone();
    };
    let mut out = translate_object(tool, object);
    match tool {
        "baak_task_link" => {
            if let Some(Value::Object(remove)) = out.get("remove") {
                let renamed = translate_object(tool, remove);
                out.insert("remove".into(), Value::Object(renamed));
            }
        }
        "baak_record" => {
            if let Some(Value::Array(operations)) = out.get_mut("operations") {
                for item in operations.iter_mut() {
                    if let Some(op) = item.as_object() {
                        *item = Value::Object(translate_object("baak_record", op));
                    }
                }
            }
        }
        _ => {}
    }
    Value::Object(out)
}

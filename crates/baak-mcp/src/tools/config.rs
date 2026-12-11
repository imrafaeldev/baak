//! Configuration tools: models and efforts per harness.

use baak_core::BaakError;
use serde_json::{Value, json};

use crate::{Server, arg, tool};

pub fn tools() -> Vec<Value> {
    vec![
        tool(
            "baak_config_show",
            "Perfis por harness (com origem global ou do projeto), política de escalonamento e paralelismo. Com 'harness' (codex, claude, opencode), traz também a situação aplicada para o usuário e para o projeto.",
            json!({"harness": {"type": "string", "enum": ["codex", "claude", "opencode"]}}),
            &[],
        ),
        tool(
            "baak_config_open",
            "baak:config — abre o painel local (loopback) de modelos e esforços por harness e devolve a URL. Reaproveita o painel que já responde; senão inicia `baak config panel`.",
            json!({"browser": {"type": "boolean", "description": "tenta abrir o navegador (padrão: sim)"}}),
            &[],
        ),
    ]
}

/// Runs one of this area's tools; `None` when `name` is not one of them.
pub async fn call(server: &Server, p: &str, name: &str, args: &Value) -> Option<Result<Value, BaakError>> {
    let r = match name {
        "baak_config_show" => {
            let harness: Option<String> = match arg(args, "harness") {
                Ok(h) => h,
                Err(e) => return Some(Err(e)),
            };
            server.baak.config_show(p, harness.as_deref()).await
        }
        "baak_config_open" => match arg::<bool>(args, "browser") {
            Ok(b) => server.baak.config_open(p, b.unwrap_or(true)).await,
            Err(e) => Err(e),
        },
        _ => return None,
    };
    Some(r)
}

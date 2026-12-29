use std::collections::{BTreeMap, BTreeSet};

use baak_core::locale::l;
use baak_core::norms::model::{self, arr, s};
use serde_json::{Map, Value, json};

use crate::changes::{ChangeInput, err, summary, with};
use crate::{Baak, Result, WriteMeta};

impl Baak {
    pub(crate) async fn create_corrective(
        &self,
        project: &str,
        review: &Value,
        selected: &[Value],
        simulate: bool,
    ) -> Result<Value> {
        let review_id = s(review, "id");
        let mut findings: Vec<&Value> = selected.iter().collect();
        findings.sort_by_key(|finding| s(finding, "id"));
        let identity = json!([
            review_id,
            findings
                .iter()
                .map(|f| [s(f, "id"), s(f, "runId")])
                .collect::<Vec<_>>()
        ]);
        let digest = model::sha(&identity.to_string());
        let id = format!("correcao-{}", &digest["sha256:".len()..]);
        let meta = WriteMeta {
            by: Some("engineering-review".into()),
            ..Default::default()
        };
        self.changes_write(project, &meta, false, |tx| {
            if tx.exists(&id) {
                let existing = tx.read_change(&id)?;
                let correction = &existing["contrato"]["correcao"];
                let origin = json!([s(correction, "revisao"), arr(correction, "achados").iter()
                    .map(|f| [s(f, "id"), s(f, "execucao")])
                    .collect::<Vec<_>>()]);
                if origin != identity {
                    return Err(err("CHANGE_JA_EXISTE", "the corrective Change id is already in use", "id", ""));
                }
                return Ok(with(with(summary(&existing, &[]), "alreadyCreated", true), "simulated", simulate));
            }

            let mut scenarios = Vec::new();
            let mut scope = BTreeSet::new();
            let mut tasks = Vec::new();
            let mut classes = Map::new();
            let mut source_findings = Vec::new();
            let mut requirements = BTreeMap::<(&str, &str), BTreeSet<&str>>::new();
            for (index, finding) in findings.iter().enumerate() {
                let task = format!("achado-{}", index + 1);
                let title = s(finding, "title");
                let place = if s(finding, "repo").is_empty() || s(finding, "repo") == "workspace" {
                    s(finding, "path").to_string()
                } else {
                    format!("{}/{}", s(finding, "repo"), s(finding, "path"))
                };
                scope.insert(place.clone());
                let observed = finding["observed"].as_str()
                    .filter(|text| !text.trim().is_empty())
                    .unwrap_or_else(|| s(finding, "description"));
                let solution = s(finding, "solution");
                let expected = finding["expected"].as_str()
                    .filter(|text| !text.trim().is_empty())
                    .unwrap_or(solution);
                let line = &finding["line"];
                let trigger = baak_core::lf!(
                    "QUANDO o caso descrito em {}, linha {}, é reproduzido: {}",
                    "WHEN the case described in {}, line {}, is reproduced: {}",
                    place, line, observed
                );
                scenarios.push(json!({"id": task, "nome": clip(title, 300), "obrigatorio": true, "passos": [
                    clip(&trigger, 2000),
                    clip(&format!("{} {expected}", l("ENTÃO", "THEN")), 2000)
                ]}));
                tasks.push(json!({"id": task, "titulo": clip(title, 1000), "descricao": solution,
                    "depende": [], "cenarios": [model::regression_ref(&task)], "escopo": [place],
                    "criterios": [clip(expected, 2000), l("Registrar evidência de execução do cenário de regressão.",
                        "Record evidence of running the regression scenario.")]}));
                let severity = s(finding, "severity");
                let (criticality, reason) = match severity {
                    "critical" => (3, l("O achado confirmado tem impacto crítico.",
                        "The confirmed finding has critical impact.")),
                    "high" => (2, l("O impacto confirmado exige revisão cuidadosa da correção e do teste.",
                        "The confirmed impact calls for careful review of the fix and test.")),
                    "medium" | "major" => (1, l("A correção requer reproduzir o problema e verificar o comportamento esperado.",
                        "The fix requires reproducing the problem and checking the expected behavior.")),
                    _ => (0, l("A correção parte de um achado localizado com cenário de regressão obrigatório.",
                        "The fix addresses a localized finding with a required regression scenario.")),
                };
                classes.insert(task.clone(), json!({
                    "criterios": {"criticidade": criticality, "testabilidade": 1},
                    "justificativa": reason
                }));
                for value in arr(finding, "specs") {
                    let reference = value.as_str().unwrap_or_default();
                    let parts: Vec<&str> = reference.split('#').collect();
                    match parts.as_slice() {
                        [cap, req] => { requirements.entry((cap, req)).or_default(); }
                        [cap, req, scenario] => { requirements.entry((cap, req)).or_default().insert(scenario); }
                        _ => return Err(err("REFERENCIA_INVALIDA", format!("invalid Spec reference: {reference}"), "specs", "")),
                    }
                }
                source_findings.push(json!({
                    "id": finding["id"], "tarefa": task, "execucao": finding["runId"],
                    "descricao": finding["description"], "gravidade": severity, "esperado": finding["expected"],
                    "observado": finding["observed"], "local": {
                        "repo": finding["repo"], "path": finding["path"], "line": finding["line"],
                        "endLine": finding["endLine"], "side": finding["side"]
                    },
                    "evidencias": finding["evidence"], "specs": finding["specs"], "nos": finding["nodes"]
                }));
            }

            let mut specs = Vec::new();
            for ((cap, req), cited_scenarios) in requirements {
                let spec = tx.read_spec(cap)?;
                let reference = model::requirement_ref(cap, req);
                let Some(requirement) = model::requirement_of(spec.as_ref(), req) else {
                    return Err(err("REFERENCIA_INVALIDA", format!("no current Spec requirement: {reference}"), "specs", ""));
                };
                if let Some(missing) = cited_scenarios.iter().find(|scenario| {
                    !arr(requirement, "cenarios").iter().any(|c| s(c, "id") == **scenario)
                }) {
                    return Err(err("REFERENCIA_INVALIDA", format!("no current Spec scenario: {reference}#{missing}"), "specs", ""));
                }
                let hash = model::requirement_hash(s(requirement, "nome"), requirement);
                let revision = &spec.as_ref().expect("requirement belongs to the Spec")["revisao"];
                if let Some(original) = review["specBaselines"].get(&reference)
                    && (original["hash"] != hash || original["specRevision"] != *revision)
                {
                    return Err(baak_core::BaakError::conflict("the referenced Spec changed during review"));
                }
                specs.push(json!({"ref": reference, "revisao": revision, "hash": hash}));
            }
            let mut correction = json!({"revisao": review_id, "achados": source_findings, "specs": specs, "cenarios": scenarios});
            let linked = s(review, "changeId");
            if !linked.is_empty() {
                let source = tx.read_change(linked)?;
                if let Some(original) = review.get("changeBaseline").filter(|v| !v.is_null())
                    && (original["hash"] != source["estado"]["hash"] || original["revision"] != source["estado"]["revisao"])
                {
                    return Err(baak_core::BaakError::conflict("the source Change changed during review"));
                }
                correction["change"] = json!({"id": linked, "revisao": source["estado"]["revisao"], "hash": source["estado"]["hash"]});
            }
            let contract = json!({
                "id": id, "titulo": clip(&baak_core::lf!("Correções da revisão {}", "Fixes from review {}", s(review, "title")), 200),
                "objetivo": l("Corrigir os achados confirmados selecionados e demonstrar a correção com testes de regressão.",
                    "Fix the selected confirmed findings and demonstrate the fix with regression tests."),
                "escopo": scope, "naoObjetivos": [l("Alterar requisitos das Specs vigentes.", "Change current Spec requirements.")],
                "design": l("Aplicar a solução registrada para cada achado e verificar o comportamento esperado no seu cenário de regressão.",
                    "Apply the recorded solution to each finding and verify the expected behavior in its regression scenario."),
                "decisoes": [], "deltas": [], "tarefas": tasks, "correcao": correction
            });
            let input = ChangeInput {
                contract,
                classifications: Value::Object(classes),
                ..Default::default()
            };
            tx.create(&input, simulate)
        }).await
    }
}

fn clip(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

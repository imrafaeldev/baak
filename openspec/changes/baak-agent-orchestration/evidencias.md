# Evidências — baak-agent-orchestration

Registradas em 2026-11-27 no branch `baak/fase-0`. Comandos: `python3 -m unittest discover -s tests -p 'test_baak*.py'` e,
no navegador, `cd tests/viewer && node --test --test-concurrency=1 test_changes.mjs`.

| Requisito / cenário | Evidência |
|---|---|
| Proposta | E2E real nas três harnesses (`baak:propose`); `test_baak_harness.AdapterTest.test_comandos_nativos_com_os_nomes_reais` |
| Exploração | E2E real: `baak:explore` sem alterar código nem specs (no OpenCode, agente `plan`) |
| Change heterogênea | `test_baak_orquestracao.DelegacaoTest.test_niveis_independentes_visiveis_no_canvas` |
| Override | `test_baak_orquestracao.OverrideTest.test_override_do_usuario_vale_na_proxima_delegacao` |
| Modelos distintos | `…test_modelos_distintos_em_cada_harness`; metadados das sessões no E2E |
| Dependência pendente | `…test_dependencia_pendente_nao_e_delegada` |
| Delegação incompatível | `…test_delegacao_incompativel_bloqueia_sem_substituir`; `…test_codex_sem_confianca_no_projeto_bloqueia`; `…test_harness_ausente_ou_sem_perfil` |
| Interrupção | `test_baak_orquestracao.RetomadaTest`; retomada real no Claude Code e no OpenCode |
| Escalonamento | `test_baak_orquestracao.EscalonamentoTest` |

## Achados do E2E corrigidos

- Evidência difícil de preencher (10 tentativas no Codex): esquema detalhado no MCP, modelo no pacote, caminho simples
  como fonte e todos os erros de uma vez.
- Executor não criava arquivo novo do escopo: instrução e pacote deixam explícito.
- OpenCode perdia a variante no subagente: o despacho manda passá-la em `model`.
- Autorrelato ou o próprio perfil entravam como "configuração efetiva": agora ficam `nao-confirmada`.
- Revisão nova mantinha tarefas bloqueadas e despachos antigos válidos: agora voltam à fila.
- Codex ignora `.codex/` de projeto não confiável: o baak passa a bloquear a delegação nesse caso.

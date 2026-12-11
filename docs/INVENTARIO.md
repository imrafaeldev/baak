# Inventário do port

O backlog do port, uma linha por ação: ferramenta MCP, comando de CLI, ação de tela e rota HTTP. As regras de trabalho estão em [DIRETRIZES.md](DIRETRIZES.md).

- **Levantamento:** 2026-12-09, feito lendo o código, sem executar nada. Referência: `/home/rafael/baak`, incluindo as alterações não commitadas do viewer. Port: `rewrite/rust-port`.
- **Estados:**
  - `ok`: existe e está ligado de ponta a ponta;
  - `parcial`: existe, mas falta algo, descrito na linha;
  - `falta`: não existe.
- **Manutenção:** quem concluir uma ação atualiza a linha dela e o resumo abaixo no mesmo commit.

## Resumo

| Frente | Ações | ok | parcial | falta |
|---|---|---|---|---|
| MCP | 106 | 104 | 0 | 2 |
| CLI | 127 | 114 | 0 | 13 |
| UI: telas | 227 | 216 | 10 | 1 |
| UI: rotas HTTP | 36 | 36 | 0 | 0 |
| Desktop e site estático | 8 | 2 | 4 | 2 |
| **Total** | **504** | **472 (94%)** | **14** | **18** |

Se cada parcial contar como meia ação, o port está em cerca de **95%**.

## MCP

Resumo: 106 ações, 104 ok, 0 parcial, 2 falta.

### Grafo — leitura

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Busca unificada em nós e canvases | `baak_buscar` (mcp.py) | `baak_search` (tools/read.rs) | ok |  |
| Briefing para começar a tarefa | `baak_contexto` (mcp.py) | `baak_context` (tools/read.rs) | ok |  |
| O que o grafo sabe de um arquivo | `baak_sobre_arquivo` (mcp.py) | `baak_about_file` (tools/read.rs) | ok |  |
| Mostrar nó ou aresta completo | `baak_mostrar` (mcp.py) | `baak_show` (tools/read.rs) | ok |  |
| Vizinhança até 3 saltos | `baak_vizinhos` (mcp.py) | `baak_neighbors` (tools/read.rs) | ok |  |
| Fila de revisão priorizada | `baak_pendentes` (mcp.py) | `baak_pending` (tools/read.rs) | ok |  |
| Relatório de saúde do grafo | `baak_saude` (mcp.py) | `baak_health` (tools/read.rs) | ok |  |
| Auditoria de uma sessão | `baak_sessao` (mcp.py) | `baak_session` (tools/read.rs) | ok |  |
| O que mudou num período (diário) | `baak_mudancas` (mcp.py) | `baak_changes` (tools/read.rs) | ok |  |
| Séries de medições por métrica | `baak_medicoes` (mcp.py) | `baak_measurements` (tools/read.rs) | ok |  |
| Listar projetos e o padrão da sessão | `baak_projetos` (mcp.py) | `baak_projects` (tools/read.rs) | ok |  |

### Grafo — escrita

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Criar nó | `baak_adicionar_no` (mcp.py) | `baak_add_node` (tools/write.rs) | ok |  |
| Atualizar nó | `baak_atualizar_no` (mcp.py) | `baak_update_node` (tools/write.rs) | ok |  |
| Criar ou atualizar aresta | `baak_ligar` (mcp.py) | `baak_link` (tools/write.rs) | ok |  |
| Trocar o tipo de uma aresta | `baak_retipar` (mcp.py) | `baak_retype` (tools/maintenance.rs) | ok |  |
| Registrar revalidação | `baak_revalidar` (mcp.py) | `baak_revalidate` (tools/write.rs) | ok |  |
| Fundir nó duplicado | `baak_fundir` (mcp.py) | `baak_merge` (tools/maintenance.rs) | ok |  |
| Lote atômico de escritas | `baak_registrar` (mcp.py) | `baak_record` (tools/write.rs) | ok |  |
| Declarar sessão sem nada a registrar | `baak_nada_a_registrar` (mcp.py) | `baak_nothing_to_record` (tools/write.rs) | ok |  |
| Catálogo de métricas (listar, adicionar) | `baak_metricas` (mcp.py) | `baak_metrics` (tools/write.rs) | ok |  |
| Registrar medição num nó | `baak_medir` (mcp.py) | `baak_measure` (tools/write.rs) | ok |  |

### Manutenção e curadoria

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Manutenção mecânica do grafo | `baak_manutencao` (mcp.py) | `baak_maintenance` (tools/maintenance.rs) | ok |  |
| Sinônimos de busca (listar, adicionar, remover) | `baak_sinonimos` (mcp.py) | `baak_synonyms` (tools/maintenance.rs) | ok |  |

### Extração

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Extrair endpoints, tabelas e eventos do código | `baak_extrair` (mcp.py) | `baak_extract` (tools/extract.rs) | ok | `Baak::extract(project, repos, simulate, meta)` lê `extraction` do schema (subchaves legadas em português, com apelidos em inglês), grava nós, ligações e estado numa transação e, sem mudança no código, não grava nada |

### Uso

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Avaliar utilidade de um item (util, inutil, enganoso) | `baak_util` (mcp.py) | `baak_useful` (tools/usage.rs) | ok |  |

### Tarefas

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Dossiê da tarefa | `baak_tarefa_dossie` (mcp.py) | `baak_task_dossier` (tools/tasks.rs) | ok |  |
| Vincular nós, canvases e specs à tarefa | `baak_tarefa_vincular` (mcp.py) | `baak_task_link` (tools/tasks.rs) | ok |  |
| Relatório Markdown da tarefa | `baak_tarefa_relatorio` (mcp.py) | `baak_task_report` (tools/tasks.rs) | ok |  |
| Encerrar a tarefa com sínteses | `baak_tarefa_encerrar` (mcp.py) | `baak_task_close` (tools/tasks.rs) | ok |  |

### Canvas

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Criar canvas | `canvas_criar` (mcp.py) | `canvas_create` (tools/canvas.rs) | ok |  |
| Ler canvas | `canvas_obter` (mcp.py) | `canvas_get` (tools/canvas.rs) | ok |  |
| Atualizar canvas por patch | `canvas_atualizar` (mcp.py) | `canvas_update` (tools/canvas.rs) | ok |  |
| Listar canvases | `canvas_listar` (mcp.py) | `canvas_list` (tools/canvas.rs) | ok |  |
| Buscar nos canvases | `canvas_buscar` (mcp.py) | `canvas_search` (tools/canvas.rs) | ok |  |
| Diff entre revisões do canvas | `canvas_diff` (mcp.py) | `canvas_diff` (tools/canvas.rs) | ok |  |
| Remover canvas | `canvas_remover` (mcp.py) | `canvas_remove` (tools/canvas.rs) | ok |  |
| Validar documento sem gravar | `canvas_validar` (mcp.py) | `canvas_validate` (tools/canvas.rs) | ok |  |
| Gerar blocos DSL | `canvas_gerar` (mcp.py) | `canvas_generate` (tools/canvas.rs) | ok |  |
| Andamento de coleção deep | `canvas_deep` (mcp.py) | `canvas_deep` (tools/canvas.rs) | ok |  |
| Exportar canvas ou seção em Markdown | `canvas_exportar` (mcp.py) | `canvas_export` (tools/canvas.rs) | ok |  |
| URL do canvas no visualizador | `canvas_abrir` (mcp.py) | `canvas_open` (tools/canvas.rs) | ok |  |

### Specs

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar specs vigentes | `baak_spec_listar` (normas/mcp.py) | `baak_spec_list` (tools/norms.rs) | ok |  |
| Ler spec ou requisito | `baak_spec_obter` (normas/mcp.py) | `baak_spec_get` (tools/norms.rs) | ok |  |
| Divergências entre specs e fontes | `baak_drift` (normas/mcp.py) | `baak_drift` (tools/norms.rs) | ok |  |

### Changes

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar Changes | `baak_change_listar` (normas/mcp.py) | `baak_change_list` (tools/norms.rs) | ok |  |
| Ler Change (inteira, seções, itens) | `baak_change_obter` (normas/mcp.py) | `baak_change_get` (tools/norms.rs) | ok |  |
| Criar Change | `baak_change_criar` (normas/mcp.py) | `baak_change_create` (tools/norms.rs) | ok |  |
| Publicar nova revisão do contrato | `baak_change_revisar` (normas/mcp.py) | `baak_change_revise` (tools/norms.rs) | ok |  |
| Canvas publicado da Change | `baak_change_canvas` (normas/mcp.py) | `baak_change_canvas` (tools/norms.rs) | ok |  |
| Publicar apresentação (canvas/narrativa) | `baak_change_publicar_canvas` (normas/mcp.py) | `baak_change_publish_canvas` (tools/norms.rs) | ok |  |
| Diff semântico entre revisões | `baak_change_diff` (normas/mcp.py) | `baak_change_diff` (tools/norms.rs) | ok |  |
| O que falta para propor ou aprovar | `baak_change_validar` (normas/mcp.py) | `baak_change_validate` (tools/norms.rs) | ok |  |
| Simular o arquivamento | `baak_change_simular` (normas/mcp.py) | `baak_change_simulate` (tools/norms.rs) | ok |  |
| Impacto da revisão | `baak_change_impacto` (normas/mcp.py) | `baak_change_impact` (tools/norms.rs) | ok |  |
| Conflitos com baseline e entre Changes | `baak_change_conflitos` (normas/mcp.py) | `baak_change_conflicts` (tools/norms.rs) | ok |  |
| Resolver conflito entre Changes | `baak_change_resolver` (normas/mcp.py) | `baak_change_resolve` (tools/norms.rs) | ok |  |
| Rebase explícito | `baak_change_rebase` (normas/mcp.py) | `baak_change_rebase` (tools/norms.rs) | ok |  |
| Propor | `baak_change_propor` (normas/mcp.py) | `baak_change_propose` (tools/norms.rs) | ok |  |
| Aprovar (humano) | `baak_change_aprovar` (normas/mcp.py) | `baak_change_approve` (tools/norms.rs) | ok |  |
| Iniciar implementação | `baak_change_iniciar` (normas/mcp.py) | `baak_change_start` (tools/norms.rs) | ok |  |
| Progresso de tarefa | `baak_change_tarefa` (normas/mcp.py) | `baak_change_task` (tools/norms.rs) | ok |  |
| Definir fase da Change | `baak_change_fase` (normas/mcp.py) | `baak_change_phase` (tools/norms.rs) | ok |  |
| Reclassificar nível de tarefa | `baak_change_classificar` (normas/mcp.py) | `baak_change_classify` (tools/norms.rs) | ok |  |
| Registrar evidência de cenário | `baak_change_evidencia` (normas/mcp.py) | `baak_change_evidence` (tools/norms.rs) | ok |  |
| Matriz de conformidade | `baak_change_conformidade` (normas/mcp.py) | `baak_change_conformance` (tools/norms.rs) | ok |  |
| Verificar | `baak_change_verificar` (normas/mcp.py) | `baak_change_verify` (tools/norms.rs) | ok |  |
| Arquivar | `baak_change_arquivar` (normas/mcp.py) | `baak_change_archive` (tools/norms.rs) | ok |  |
| Cancelar | `baak_change_cancelar` (normas/mcp.py) | `baak_change_cancel` (tools/norms.rs) | ok |  |
| URL da Change no visualizador | `baak_change_abrir` (normas/mcp.py) | `baak_change_open` (tools/viewer.rs) | ok | `Baak::open_change` valida a Change e garante o visualizador servindo |

### Orquestração

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Tarefas prontas para delegar | `baak_orquestrar_plano` (normas/mcp.py) | `baak_orchestrate_plan` (tools/orchestration.rs) | ok |  |
| Abrir lease e despachar tarefa | `baak_orquestrar_despachar` (normas/mcp.py) | `baak_orchestrate_dispatch` (tools/orchestration.rs) | ok |  |
| Fim de uma tentativa | `baak_orquestrar_resultado` (normas/mcp.py) | `baak_orchestrate_result` (tools/orchestration.rs) | ok |  |
| Retomar despachos vencidos | `baak_orquestrar_retomar` (normas/mcp.py) | `baak_orchestrate_resume` (tools/orchestration.rs) | ok |  |
| Reconciliar despacho interrompido | `baak_orquestrar_reconciliar` (normas/mcp.py) | `baak_orchestrate_reconcile` (tools/orchestration.rs) | ok |  |

### Configuração

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Abrir painel local de modelos e esforços | `baak_config_abrir` (normas/mcp.py) | `baak_config_open` (tools/config.rs) | ok | `Baak::config_open` reaproveita o painel que responde ou inicia o executável com `baak config panel`, que agora existe |
| Mostrar perfis por harness e situação | `baak_config_mostrar` (normas/mcp.py) | `baak_config_show` (tools/config.rs) | ok | `Baak::config_show(project, harness)` |

### OpenSpec

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Importar o OpenSpec (simulação ou aplicação) | `baak_migrar_openspec` (normas/mcp.py) | — | falta | não existe (`baak_migrate_openspec` em `PLANNED_TOOLS`); o importador do Python (`normas/importacao.py`, ~765 linhas, com conferência e reversão) não tem engine no Rust |
| Gates da fase 0 e autoridade normativa | `baak_migrar_situacao` (normas/mcp.py) | — | falta | não existe (`baak_migrate_status` em `PLANNED_TOOLS`) |

### Resources

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar resources (nós e canvases, paginado) | `resources/list` (mcp_recursos.py) | `resources/list` (resources.rs) | ok |  |
| Modelos de URI | `resources/templates/list` (mcp_recursos.py) | `resources/templates/list` (resources.rs) | ok |  |
| Ler nó (`baak://<projeto>/no/<id>`) | `resources/read` (mcp_recursos.py) | `resources/read` (resources.rs) | ok |  |
| Ler aresta (`.../aresta/<id>`) | `resources/read` (mcp_recursos.py) | `resources/read` (resources.rs) | ok |  |
| Ler canvas (`.../canvas/<id>`) | `resources/read` (mcp_recursos.py) | `resources/read` (resources.rs) | ok |  |
| Ler seção de canvas (`.../canvas/<id>/secao/<s>`) | `resources/read` (mcp_recursos.py) | `resources/read` (resources.rs) | ok |  |
| Ler saúde (`.../saude`) | `resources/read` (mcp_recursos.py) | `resources/read` (resources.rs) | ok |  |

### Prompts

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar prompts | `prompts/list` (mcp_prompts.py) | `prompts/list` (prompts.rs) | ok |  |
| Contexto da tarefa (com avisos de vencidos e suspeitos) | `baak-comecar` (mcp_prompts.py) | `baak-comecar` (prompts.rs) | ok |  |
| Gravar o que a tarefa descobriu | `baak-registrar` (mcp_prompts.py) | `baak-registrar` (prompts.rs) | ok |  |
| Explicar o assunto como canvas | `baak-explicar` (mcp_prompts.py) | `baak-explicar` (prompts.rs) | ok |  |
| Revisar se o canvas continua verdadeiro | `baak-revisar-canvas` (mcp_prompts.py) | `baak-revisar-canvas` (prompts.rs) | ok |  |
| Fluxos explore, propose, apply, verify, archive | `baak-explore` e outros 4 (mcp_prompts.py) | `baak-explore` e outros 4 (prompts.rs) | ok |  |

### Assinaturas

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Assinar resource (limite de 100) | `resources/subscribe` (mcp.py) | `resources/subscribe` (resources.rs) | ok |  |
| Cancelar assinatura | `resources/unsubscribe` (mcp.py) | `resources/unsubscribe` (resources.rs) | ok |  |
| Notificar mudança do resource assinado, inclusive escrita de outro processo | `notifications/resources/updated` (mcp.py) | `notifications/resources/updated` (resources.rs) | ok |  |
| Notificar mudança no conjunto de nós e canvases | `notifications/resources/list_changed` (mcp.py) | `notifications/resources/list_changed` (resources.rs) | ok |  |
| Observador ligado só enquanto há assinaturas | `_observar` (mcp.py) | `Hub::observe` (resources.rs) | ok |  |

### Servidor

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Handshake, negociação de protocolo e capacidades | `initialize` (mcp.py) | `initialize` (lib.rs) | ok |  |
| Lote JSON-RPC, erros e `ping` | `responder`/`servir` (mcp.py) | `handle`/`answer_line` (lib.rs) | ok |  |
| Instruções do servidor | `INSTRUCOES` (mcp.py) | `INSTRUCTIONS` (lib.rs) | ok |  |
| Argumento `projeto` em toda ferramenta (menos a que lista) | `_schema_com_projeto` (mcp.py) | `tool()` (lib.rs) | ok | chama-se `project` no Rust |

### Apelidos

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Nomes de ferramentas em português (`baak_contexto`, `canvas_gerar`, `baak_orquestrar_plano`...) | nomes atuais (mcp.py) | — | ok | em `crates/baak-mcp/src/compat.rs`; não aparecem em `tools/list` |
| Argumentos em português (`projeto`, `por`, `tarefa`, `segredo_confirmado`, `fontes`, `consulta`...) | argumentos atuais (mcp.py) | — | ok | traduzidos antes da desserialização (`compat.rs`) |
| Seções e itens de `baak_change_obter` em português (`secao`, `secoes`, `itens`) | `baak_change_obter` (normas/mcp.py) | `baak_change_get` (tools/norms.rs) | ok |  |
| Palavras antigas nas URIs (`no`, `aresta`, `secao`, `saude`) | `mcp_recursos.py` | `parse` (resources.rs) | ok |  |
| Argumentos em português de `canvas_gerar` (`nos`, `profundidade`, `colunas`...) | `canvas_gerar` (mcp.py) | `canvas_generate` (tools/canvas.rs) | ok | o engine traduz os nomes em inglês para os antigos |
| Lista `PLANNED_TOOLS` da skill | — | `PLANNED_TOOLS` (baak-cli/src/install.rs) | ok | lista os 2 nomes ainda inexistentes (`baak_migrate_openspec`, `baak_migrate_status`); remover cada um ao implementar |

Extras só no Rust, fora da contagem: `baak_stats`, `baak_journal`, `baak_tasks` (tools/read.rs e tools/tasks.rs), e `revision` em `canvas_get`.

## CLI

Resumo: 127 ações, 114 ok, 0 parcial, 13 falta.

### Projeto e dados

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar projetos | `baak projetos` (baak.py) | `baak project list` (commands/project.rs) | ok | |
| Criar projeto, com raiz opcional | `baak projetos criar <nome> [--raiz]` (baak.py) | `baak project create <nome> [--root]` (commands/project.rs) | ok | |
| Registrar a raiz das fontes do projeto | `baak projetos raiz <nome> <dir>` (baak.py) | `baak project set-root <nome> [raiz]` (commands/project.rs) | ok | |

### Consulta

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Busca unificada em nós e canvases | `baak buscar` (baak.py) | `baak search <termos…> [--type] [--tag] [--task] [--repo] [--domain] [--status] [--include-obsolete] [--nature] [--by] [--mode] [--fields] [--format] [--max-chars] [--limit] [--cursor]` (commands/query.rs) | ok | `Baak::read_search`: o mesmo caminho do MCP; apelidos em português ocultos. |
| Mostrar nó ou aresta completo, com relações | `baak mostrar` (baak.py) | `baak show <id> [--fields] [--format] [--max-chars] [--if-none-match]` (commands/query.rs; apelido `mostrar`) | ok | `Baak::read_item` (nó ou aresta `a|tipo|b`, com `etag`). |
| Navegar pela vizinhança de um nó | `baak vizinhos` (baak.py) | `baak neighbors <id> [--depth] [--relation] [--min-proximity] [--include-obsolete] [--fields] [--format] [--limit] [--cursor]` (commands/query.rs; apelido `vizinhos`) | ok | `Baak::read_neighbors`. |
| Briefing da tarefa em uma chamada | `baak contexto` (baak.py) | `baak context [termos…] [--query] [--file] [--task] [--budget]` (commands/query.rs; apelido `contexto`) | ok | `Baak::read_context`. |
| Fila de revisão priorizada | `baak pendentes` (baak.py) | `baak pending [--window-days] [--type] [--tag] [--task] [--repo] [--domain] [--by] [--fields] [--format] [--max-chars] [--limit] [--cursor]` (commands/query.rs) | ok | `Baak::read_pending`. |
| Camada semântica: aquecer cache e mostrar situação | `baak semantica aquecer\|situacao` (baak.py) | `baak semantics <projeto> warm\|status` (commands/query.rs) | ok | |
| Relatório de saúde do grafo | `baak saude` (baak.py) | `baak health` (commands/query.rs; apelido `saude`) | ok | `Baak::health`. |
| Validar a integridade (sai com 1 em erro) | `baak validar` (baak.py) | `baak validate` (commands/query.rs; apelido `validar`) | ok | `Baak::validate` (novo): `{valid, errors, warnings}`; sai com 1 em erro. |
| Avaliar a utilidade de um item (util, inutil, enganoso) | `baak util` (baak.py) | `baak useful <id> <rating> --reason [--by] [--session]` (commands/query.rs; apelido `util`, avaliações `util|inutil|enganoso`) | ok | `Baak::rate_item`. |
| Auditoria do que uma sessão escreveu | `baak sessao <id>` (baak.py) | `baak session [id]` (commands/query.rs; apelido `sessao`) | ok | `Baak::session_audit`; sem id, usa `BAAK_SESSION`. |
| O que mudou num período (diário de escritas) | `baak mudancas` (baak.py) | `baak changes [--since] [--until] [--domain] [--task] [--by] [--nature] [--operation]` (commands/query.rs; apelido `mudancas`) | ok | `Baak::changes_summary`, com `period_bound`. |
| Séries de medições por métrica | `baak medicoes <metrica>` (baak.py) | `baak measurements <metric> [--target] [--environment] [--condition] [--task] [--since] [--until] [--include-obsolete]` (commands/query.rs; apelido `medicoes`) | ok | `Baak::measurements`. |
| Conhecimento que cita um arquivo | `baak sobre <caminho> [--linhas]` (baak.py) | `baak about <caminho> [--lines]` (commands/hooks.rs; apelidos `sobre`, `--linhas`) | ok | |

### Escrita no grafo

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Criar nó | `baak adicionar-no` (baak.py) | `baak add-node [--type] [--id] [--title] [--summary] [--details|--details-file] [--tag] [--alias] [--domain|--no-domain] [--source] [--distinct-from] [--from-json]` (commands/graph.rs; apelido `adicionar-no`) | ok | `Baak::add_node_with_report`; autoria por `--by` (apelido `--por`) ou `BAAK_AGENT`. |
| Atualizar nó | `baak atualizar-no` (baak.py) | `baak update-node <id> [--title] [--summary] [--details] [--tag] [--remove-tag] [--source] [--remove-source] [--domain|--no-domain] [--alias] [--remove-alias] [--distinct-from] [--from-json]` (commands/graph.rs; apelido `atualizar-no`) | ok | `Baak::update_node`. |
| Criar ou atualizar aresta descrita | `baak ligar` (baak.py) | `baak link <de> <tipo> <para> --description [--proximity] [--source]` (commands/graph.rs; apelido `ligar`) | ok | `Baak::link`. |
| Trocar o tipo de uma aresta | `baak retipar` (baak.py) | `baak retype <id> --type` (commands/graph.rs; apelido `retipar`) | ok | `Baak::retype`. |
| Registrar revalidação | `baak revalidar` (baak.py) | `baak revalidate <id> --result unchanged|changed|invalid` (commands/graph.rs; apelido `revalidar`) | ok | `Baak::revalidate`; aceita `inalterado|alterado|invalido`. |
| Lote atômico de escritas | `baak registrar --de-json [--simular]` (baak.py) | `baak record --from-json [--dry-run]` (commands/graph.rs; apelido `registrar`) | ok | `Baak::record`; erros do lote saem em `{errors}` com código 1. |
| Fundir nó duplicado em outro | `baak fundir <manter> <absorver>` (baak.py) | `baak merge <manter> <absorver>` (commands/graph.rs; apelido `fundir`) | ok | `Baak::merge`. |
| Sinônimos do projeto (listar, adicionar, remover) | `baak sinonimos` (baak.py) | `baak synonyms list|add|remove [termos…]` (commands/graph.rs; apelido `sinonimos`) | ok | `Baak::synonyms`. |
| Registrar medição num nó | `baak medir` (baak.py) | `baak measure <nó> --metric --value --at --environment --source [--target] [--unit] [--condition]` (commands/graph.rs; apelido `medir`) | ok | `Baak::measure`. |
| Listar o catálogo de métricas | `baak metricas listar` (baak.py) | `baak metrics list` (commands/graph.rs; apelido `metricas listar`) | ok | `Baak::metrics`. |
| Declarar métrica no catálogo | `baak metricas adicionar` (baak.py) | `baak metrics add <id> --name --unit --direction` (commands/graph.rs; apelido `metricas adicionar`) | ok | `Baak::add_metric`; aceita `menor-melhor|maior-melhor`. |

### Manutenção e extração

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Marcar suspeito o que tem fonte alterada | `baak verificar-fontes` (baak.py) | `baak verify-sources` (commands/maintenance.rs; apelido `verificar-fontes`) | ok | `Baak::maintenance` (confere as fontes e propaga a suspeita). |
| Manutenção: vencidos, fontes e validação (com `--duplicatas`) | `baak manutencao` (baak.py) | `baak maintenance [--duplicates] [--threshold] [--dry-run]` (commands/maintenance.rs; apelido `manutencao`) | ok | `Baak::maintenance`, `duplicate_pairs_at` e `canvas_verify`; sai com 1 em erro de validação. |
| Inferir domínio dos nós sem domínio | `baak manutencao --inferir-dominios` (baak.py) | `baak maintenance --infer-domains [--dry-run]` (commands/maintenance.rs) | ok | `Baak::infer_domains`. Também `--infer-phases [--apply]`, `Baak::infer_phases`. |
| Sugerir grupos de sinônimos minerados dos apelidos | `baak manutencao --sinonimos` (baak.py) | `baak maintenance --synonyms` (commands/maintenance.rs) | ok | `Baak::mine_synonyms`. |
| Semear nós-âncora de serviços e documentação | `baak semear` (baak.py) | `baak seed [--dry-run]` (commands/maintenance.rs; apelido `semear`) | ok | `Baak::seed` (novo, `baak-engine/src/seed.rs`): porta `semear.py`; ids em inglês (`concept:plataforma-shop`, `service:<repo>`, relação `part-of`). Idempotente. |
| Extrair endpoints, tabelas e eventos do código | `baak extrair [--repo] [--simular]` (baak.py, baaklib/extracao) | `baak extract [--repo] [--dry-run]` (commands/maintenance.rs; apelido `extrair`) | ok | `Baak::extract`. |

### Canvas

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Criar canvas a partir de documento JSON | `baak canvas criar` (baak.py) | `baak canvas create --from-json [--id] [--source] [--node]` (commands/canvas.rs; apelidos `criar`, `--de-json`, `--fonte`, `--no`, `--segredo-confirmado`) | ok | `Baak::canvas_create_with`; devolve `{id, revision, warnings, url}`. |
| Atualizar canvas com patch e revisão otimista | `baak canvas atualizar` (baak.py) | `baak canvas update <id> --revision [--from-json] [--review]` (commands/canvas.rs; apelido `atualizar`) | ok | `Baak::canvas_update`. |
| Mostrar canvas, inteiro ou por seção | `baak canvas mostrar [--secao]` (baak.py) | `baak canvas show <id> [--section] [--revision] [--fields] [--format] [--max-chars] [--if-none-match]` (commands/canvas.rs; apelido `mostrar`) | ok | `Baak::read_canvas`. |
| Listar canvases (por nó ou tag) | `baak canvas listar` (baak.py) | `baak canvas list [--node] [--tag] [--fields] [--format] [--limit] [--cursor]` (commands/canvas.rs; apelido `listar`) | ok | Filtros do engine (`Baak::canvas_list`); o resumo é o do `canvas/indice.json` do snapshot (`baak_server::canvas_indexes`), o que o `viewer/build.sh` consome. |
| Texto pesquisável de cada canvas | `baak canvas textos` (baak.py) | `baak canvas texts` (commands/canvas.rs; apelido `textos`) | ok | Formato do `canvas/textos.json` (`baak_server::canvas_indexes`), o que o `viewer/build.sh` consome. |
| Diff entre duas revisões de canvas | `baak canvas diff` (baak.py) | `baak canvas diff <id> [--from] [--to]` (commands/canvas.rs; apelidos `--de`, `--para`) | ok | `Baak::canvas_diff` (extraído do MCP). |
| Buscar nos canvases | `baak canvas buscar` (baak.py) | `baak canvas search <termos…> [--limit]` (commands/canvas.rs; apelido `buscar`) | ok | `Baak::canvas_search`. |
| Remover canvas | `baak canvas remover` (baak.py) | `baak canvas remove <id> --revision` (commands/canvas.rs; apelido `remover`) | ok | `Baak::canvas_remove`. |
| Validar documento ou canvases gravados (`--estrito`) | `baak canvas validar` (baak.py) | `baak canvas validate [id] [--from-json] [--strict]` (commands/canvas.rs; apelidos `validar`, `--estrito`) | ok | `Baak::canvas_validate` (documento) e `Baak::canvas_validate_stored` (novo); sai com 1 se algum for inválido. |
| Gerar blocos DSL (nos, relacoes, dados, linha-tempo-tarefa, modelo) | `baak canvas gerar` (baak.py) | `baak canvas generate nodes|relations|data|task-timeline|template [--from-json] [--prefix] [--node] [--depth] [--task] [--canvas] [--unit] [--chart] [--title] [--cards]` (commands/canvas.rs; apelido `gerar`) | ok | `Baak::canvas_generate`; aceita também os nomes `nos|relacoes|dados|linha-tempo-tarefa|modelo`. |
| Andamento de coleção deep | `baak canvas deep` (baak.py) | `baak canvas deep <id>` (commands/canvas.rs) | ok | `Baak::canvas_deep`. |
| Exportar canvas ou seção em Markdown | `baak canvas exportar` (baak.py) | `baak canvas export <id> [--format] [--section] [--base-url]` (commands/canvas.rs; apelido `exportar`) | ok | `Baak::canvas_export`; imprime o Markdown. |
| Marcar desatualizado o canvas com fonte ou nó alterado | `baak canvas verificar` (baak.py) | `baak canvas verify [--dry-run]` (commands/canvas.rs; apelido `verificar`) | ok | `Baak::canvas_verify`. |

### Changes e specs

Todas as ações abaixo usam `Baak::changes_write` (escrita) ou `Baak::changes_read` (leitura) com a transação `tx.<método>`; o MCP já as expõe. Falta só o adaptador de CLI (a skill instalada já cita `baak spec`, `baak change` e `baak orchestrate`).

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Listar capacidades e requisitos vigentes | `baak spec listar` (normas/cli.py) | `baak spec list` (commands/changes.rs) | ok | `Baak::spec_index`. |
| Mostrar spec de capacidade ou requisito | `baak spec mostrar [--requisito] [--toon]` (normas/cli.py) | `baak spec show <cap> [--requirement] [--toon]` (commands/changes.rs) | ok | `Baak::spec_view`; `--toon` imprime o texto TOON. |
| Listar Changes (`--estado`) | `baak change listar` (normas/cli.py) | `baak change list [--state]` (commands/changes.rs) | ok | `Baak::changes_index`. |
| Criar Change a partir de change.toon ou JSON | `baak change criar [--simular]` (normas/cli.py) | `baak change create --from [--classifications] [--canvas] [--dry-run]` (commands/changes.rs) | ok | `tx.create`; contrato em arquivo `.toon`/JSON ou `-` (stdin). |
| Publicar nova revisão do contrato | `baak change revisar` (normas/cli.py) | `baak change revise --from --revision [--classifications] [--canvas]` (commands/changes.rs) | ok | `tx.revise`. |
| Ler a Change, por seção ou item | `baak change mostrar [--secao] [--item] [--revisao] [--toon]` (normas/cli.py) | `baak change show <id> [--section] [--item] [--revision] [--toon]` (commands/changes.rs) | ok | `Baak::change_read`. |
| Canvas publicado ou resolvido da Change | `baak change canvas` (normas/cli.py) | `baak change canvas <id> [--resolved] [--revision]` (commands/changes.rs) | ok | `tx.resolved_canvas` e `Baak::change_revision`. |
| Publicar ou regenerar a apresentação da revisão | `baak change publicar-canvas` (normas/cli.py) | `baak change publish-canvas <id> --revision [--from-json] [--narrative] [--canvas-base]` (commands/changes.rs) | ok | `tx.publish`. |
| Diferenças entre revisões do contrato | `baak change diff` (normas/cli.py) | `baak change diff <id> [--from] [--to]` (commands/changes.rs) | ok | `Baak::change_diff`. |
| O que falta para propor | `baak change validar` (normas/cli.py) | `baak change validate <id>` (commands/changes.rs) | ok | `tx.validate`; sai com 1 se a Change não está pronta. |
| Como ficariam as specs | `baak change simular` (normas/cli.py) | `baak change simulate <id>` (commands/changes.rs) | ok | `tx.simulation`. |
| Conflitos com baseline e outras Changes | `baak change conflitos` (normas/cli.py) | `baak change conflicts <id>` (commands/changes.rs) | ok | `tx.conflicts`. |
| Matriz cenário para evidência | `baak change conformidade` (normas/cli.py) | `baak change conformance <id>` (commands/changes.rs) | ok | `tx.conformance`. |
| Relatório de impacto | `baak change impacto [--profundidade]` (normas/cli.py) | `baak change impact <id> [--depth]` (commands/changes.rs) | ok | `tx.impact`. |
| Divergências entre specs e fontes | `baak change drift [--registrar]` (normas/cli.py) | `baak change drift [--record]` (commands/changes.rs) | ok | `Baak::drift_report`. |
| Propor | `baak change propor` (normas/cli.py) | `baak change propose <id> --revision` (commands/changes.rs) | ok | `tx.propose`. |
| Aprovação humana da revisão | `baak change aprovar` (normas/cli.py) | `baak change approve <id> --revision --approved-by --confirmation` (commands/changes.rs) | ok | `tx.approve`. |
| Iniciar a implementação | `baak change iniciar` (normas/cli.py) | `baak change start <id> --revision` (commands/changes.rs) | ok | `tx.start`. |
| Atualizar progresso de uma tarefa | `baak change tarefa` (normas/cli.py) | `baak change task <id> <task> <status> --revision [--note]` (commands/changes.rs) | ok | `tx.update_task`. |
| Definir a fase de planejamento | `baak change fase` (normas/cli.py) | `baak change phase <id> [<phase>] [--name] [--remove]` (commands/changes.rs) | ok | `tx.set_phase`. |
| Mudar o nível de uma tarefa | `baak change classificar` (normas/cli.py) | `baak change classify <id> <task> --level --reason --revision [--approved-by --confirmation]` (commands/changes.rs) | ok | `tx.reclassify`. |
| Registrar evidência de um cenário | `baak change evidencia` (normas/cli.py) | `baak change evidence <id> --revision --scenario --kind --result --environment [--command --justification --commit --task --source --approved-by --confirmation --from-json]` (commands/changes.rs) | ok | `tx.record_evidence`; sai com 1 se o resultado for `falhou`. |
| Rodar o teste e gravar a evidência (`--executar -- cmd`, `--dir`) | `baak change evidencia --executar` (normas/cli.py) | `baak change evidence --run [--dir] -- <cmd>` (commands/changes.rs) | ok | `Baak::change_evidence_run` (novo): confere o cenário, executa com `conformance::run_command` (900 s, dentro do workspace) e grava a evidência com tipo teste e o código de saída; sai com 1 se o teste falhar. |
| Verificar a conformidade | `baak change verificar` (normas/cli.py) | `baak change verify <id> --revision` (commands/changes.rs) | ok | `tx.verify`. |
| Arquivar, consolidando deltas nas specs | `baak change arquivar` (normas/cli.py) | `baak change archive <id> --revision` (commands/changes.rs) | ok | `tx.archive`. |
| Cancelar preservando histórico | `baak change cancelar` (normas/cli.py) | `baak change cancel <id> --reason` (commands/changes.rs) | ok | `tx.cancel`. |
| Rebase para a baseline vigente | `baak change rebase` (normas/cli.py) | `baak change rebase <id> --revision [--canvas] [--from-json]` (commands/changes.rs) | ok | `tx.rebase`. |
| Resolver conflito entre Changes | `baak change resolver` (normas/cli.py) | `baak change resolve <id> <conflict> --precedent --justification [--approved-by --confirmation]` (commands/changes.rs) | ok | `tx.resolve_conflict`. |
| Plano do que pode ser delegado agora | `baak orquestrar plano` (normas/cli.py) | `baak orchestrate plan <id> --harness` (commands/changes.rs) | ok | `Baak::orchestrate_plan`. |
| Abrir lease de uma tarefa pronta | `baak orquestrar despachar` (normas/cli.py) | `baak orchestrate dispatch <id> <task> --harness --revision [--minutes]` (commands/changes.rs) | ok | `Baak::orchestrate_dispatch`. |
| Registrar fim de uma tentativa | `baak orquestrar resultado` (normas/cli.py) | `baak orchestrate result <id> <task> --lease --result [--cause --summary --from-json]` (commands/changes.rs) | ok | `Baak::orchestrate_result`; sai com 1 se o resultado não é aceito. |
| Marcar despachos interrompidos | `baak orquestrar retomar [--assumir]` (normas/cli.py) | `baak orchestrate resume <id> [--assume]` (commands/changes.rs) | ok | `Baak::orchestrate_resume`. |
| Fechar despacho interrompido pelo estado observado | `baak orquestrar reconciliar` (normas/cli.py) | `baak orchestrate reconcile <id> <task> --decision --observed --revision` (commands/changes.rs) | ok | `Baak::orchestrate_reconcile`. |
| Importar o OpenSpec (simula por padrão, `--aplicar`) | `baak migrar openspec` (normas/cli.py, importacao.py) | — | falta | Sem engine: não há importador de OpenSpec no Rust (`baak_migrate_openspec` planejada). |
| Comparar origem com o importado | `baak migrar conferir` (normas/cli.py) | — | falta | Sem engine. |
| Desfazer importação pelo backup | `baak migrar reverter` (normas/cli.py) | — | falta | Sem engine. |
| Situação dos gates do cutover (`--aprovar`) | `baak migrar cutover` (normas/cli.py, cutover.py) | — | falta | Sem engine. |
| Devolver a autoridade ao OpenSpec | `baak migrar cutover-reverter` (normas/cli.py) | — | falta | Sem engine. |
| Registrar passo de aceitação num harness real | `baak migrar registrar-e2e` (normas/cli.py) | — | falta | Sem engine. |

### Configuração de harness

Todas usam o módulo `baak_engine::harness` (`ConfigStore`, `Adapters`, `capabilities`, `panel`); o painel HTTP está em `baak_server::config_panel`. O MCP expõe `baak_config_show` e `baak_config_open`.

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Abrir o painel local no navegador | `baak config abrir` (normas/cli.py, harness/painel.py) | `baak config open [--no-browser] [--directory]` (commands/config.rs) | ok | `harness::panel::open`; reaproveita o painel que responde ou inicia `baak config panel`. |
| Servir o painel em loopback | `baak config painel` (normas/cli.py) | `baak config panel [--port] [--host] [--idle] [--directory]` (commands/config.rs) | ok | `baak_server::config_panel::serve`. |
| Mostrar perfis, política e overrides | `baak config mostrar` (normas/cli.py) | `baak config show [--harness]` (commands/config.rs) | ok | `Baak::config_show`. |
| O que cada harness instalado suporta | `baak config capacidades` (normas/cli.py) | `baak config capabilities [--harness] [--directory]` (commands/config.rs) | ok | `capabilities::discover`. |
| Definir o perfil de um papel | `baak config definir` (normas/cli.py) | `baak config set --harness --role --provider --model [--effort] [--override] [--revision]` (commands/config.rs) | ok | `ConfigStore::save`. |
| Remover o perfil de um papel | `baak config remover` (normas/cli.py) | `baak config remove --harness --role [--override] [--revision]` (commands/config.rs) | ok | `ConfigStore::save`. |
| Política de escalonamento e paralelismo | `baak config politica` (normas/cli.py) | `baak config policy [--escalate yes|no] [--max-attempts] [--max-promotions] [--parallelism] [--revision]` (commands/config.rs) | ok | `ConfigStore::save`. |
| Preview do que aplicar mudaria | `baak config preview` (normas/cli.py) | `baak config preview --harness [--scope user|project]` (commands/config.rs) | ok | `Adapters::preview`. |
| Gravar agentes e comandos do harness (com backup) | `baak config aplicar` (normas/cli.py) | `baak config apply --harness [--scope] [--plan] [--force]` (commands/config.rs) | ok | `Adapters::apply`. |
| Desfazer a última aplicação | `baak config reverter` (normas/cli.py) | `baak config revert --harness [--scope] [--force]` (commands/config.rs) | ok | `Adapters::revert`. |
| Restaurar aplicação interrompida | `baak config recuperar` (normas/cli.py) | `baak config recover` (commands/config.rs) | ok | `Adapters::recover_locked`. |
| Situação da configuração aplicada (sai com 1 em divergência) | `baak config doutor` (normas/cli.py) | `baak config doctor [--directory]` (commands/config.rs) | ok | `Adapters::status` para os 3 harnesses e os 2 escopos; sai com 1 em divergência. |

### Tarefas

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Dossiê da tarefa | `baak tarefa dossie` (baak.py) | `baak task dossier <id>` (commands/tasks.rs) | ok | `Baak::task_dossier`. |
| Markdown pronto para PR ou ticket | `baak tarefa relatorio [--base-url]` (baak.py) | `baak task report <id> [--base-url] [--projects] [--full]` (commands/tasks.rs) | ok | `Baak::task_report_multi`; imprime o Markdown (`--full` imprime dados e Markdown em JSON). |
| Vincular ou desvincular nós, canvases e specs | `baak tarefa vincular` (baak.py) | `baak task link <id> [--node] [--canvas] [--spec] [--remove-node] [--remove-canvas] [--remove-spec] [--dry-run]` (commands/tasks.rs) | ok | `Baak::task_link`; erros em `{errors}` com saída 1; `--dry-run` não exige autor. |
| Encerrar com sínteses e absorção atômica | `baak tarefa encerrar [--de-json] [--simular]` (baak.py) | `baak task close <id> [--from-json] [--dry-run]` (commands/tasks.rs) | ok | `Baak::task_close`; o arquivo aceita `syntheses`/`absorb` (e `sinteses`/`absorver`). |

### Ciclo de UI

Engine em `baak_engine::ui_cycle` (`UiCycles`, `is_visual`), módulo próprio e não `Baak::`; o MCP também não o expõe.

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Detectar se a tarefa é visual | `baak ui detectar` (baak.py) | `baak ui detect [--text] [--file]` (commands/ui.rs) | ok | `ui_cycle::is_visual`. |
| Abrir o ciclo | `baak ui abrir` (baak.py) | `baak ui open --task [--requirements] [--reference] [--file] [--max-cycles]` (commands/ui.rs) | ok | `UiCycles::open`. |
| Registrar relatório de auditoria | `baak ui auditar` (baak.py) | `baak ui audit --task --from-json` (commands/ui.rs) | ok | `UiCycles::record_audit`. |
| Marcar resultado dos testes | `baak ui testes` (baak.py) | `baak ui tests --task --result ok|fail` (commands/ui.rs) | ok | `UiCycles::record_tests`. |
| Portão de fechamento (sai com 0 só se aprovado e testes ok) | `baak ui fechar` (baak.py) | `baak ui close --task` (commands/ui.rs) | ok | `UiCycles::can_close`; sai com 1 se não pode fechar. |
| Mostrar estado do ciclo | `baak ui mostrar` (baak.py) | `baak ui show --task` (commands/ui.rs) | ok | `UiCycles::load`. |
| Carga para persistir o resultado no grafo | `baak ui resumo` (baak.py) | `baak ui summary --task` (commands/ui.rs) | ok | `UiCycles::summary_for_graph`. |

### Serviço

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Servir o visualizador e a API | `baak servir --porta --host` (baak.py) | `baak serve --addr [--web] [--snapshot-viewer]` (commands/serve.rs) | ok | |
| Servidor MCP por stdio | `baak mcp` (baak.py) | `baak mcp` (commands/serve.rs) | ok | |

### Instalação e hooks

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Registrar MCP, skill, hooks e plugin nos agentes (com backup) | `baak instalar [--alvos] [--simular] [--forcar] [--dados] [--projeto]` (baak.py, instalacao.py) | `baak install [--targets] [--dry-run] [--force] [--project] [--project-dir]` (commands/setup.rs, install.rs) | ok | |
| Remover só o que o baak gerencia | `baak desinstalar` (baak.py) | `baak uninstall` (commands/setup.rs, install.rs) | ok | |
| Diagnóstico da integração por agente | `baak doutor` (baak.py) | `baak doctor` (commands/setup.rs, install.rs) | ok | |
| Skill baak instalada nos hosts (SKILL.md, canvas.md, changes.md, fluxos, papéis, prompts) | `baak instalar` (instalacao.py, `skills/baak`) | `baak install` (install.rs, `assets/skill`, 16 arquivos embutidos) | ok | Todos os comandos de CLI que a skill cita existem (`baak config open|doctor`, `baak canvas export|generate`, `baak spec`, `baak change` com `evidence --run`, `baak orchestrate`, `baak hook`, `baak about --hook`, `baak install --targets`). As ferramentas MCP `baak_migrate_*`, planejadas, seguem citadas (`baak migrar` fora do escopo). |
| Plugin opencode (hooks do host) | `baak instalar` (baaklib/hooks/plugin_opencode.js) | `baak install` (install.rs, `assets/opencode-plugin.js`) | ok | |
| Evento de sessão dos hosts (inicio, editou, parada, compactar) | `baak hook <evento> --host` (baak.py, baaklib/hooks) | `baak hook start\|edit\|stop\|compact --host` (commands/hooks.rs) | ok | Aceita os nomes antigos em português; `Baak::hook`. Fora do ar, imprime a saída neutra. |
| Hook de leitura: injeta conhecimento do arquivo tocado | `baak sobre --hook` (baak.py) | `baak about --hook` (commands/hooks.rs) | ok | `Baak::about_hook`. |
| Declarar sessão sem conhecimento novo | `baak nada-a-registrar --motivo --host --sessao` (baak.py) | `baak nothing-to-record --reason [--host] [--session]` (commands/hooks.rs; apelidos `nada-a-registrar`, `--motivo`, `--sessao`) | ok | Lê `BAAK_AGENT` (ou `BAAK_AGENTE`) e `BAAK_SESSION`. |

### Scripts auxiliares

| Ação | Python | Rust | Estado | O que falta |
|---|---|---|---|---|
| Snapshot estático do viewer, um subdiretório por projeto | `viewer/build.sh` | `viewer/build.sh` | ok | `baak canvas listar --json` e `baak canvas textos --json` (apelidos de `list` e `texts`, com `BAAK_PROJETO`) devolvem o formato legado que o script consome; o `graph.json` vem de `data/` (`baak export`). O script não foi alterado. |
| Subir o servidor do viewer (padrão 0.0.0.0:8765) | `sl` | `baak serve --addr 0.0.0.0:8765` | ok | O `sl` do repositório chama `baak serve` (`BAAK_HOST`, `BAAK_PORTA` e `BAAK_ADDR` preservados). |
| Calibrar a qualidade da busca e do briefing | `tests/apoio/qualidade_busca.py` | — | falta | Ferramenta de apoio que importa `baaklib.busca` e `baaklib.contexto`: sem equivalente. |
| Calibrar o detector de quase duplicatas | `tests/apoio/calibrar_duplicatas.py` | — | falta | Importa `baaklib`: sem equivalente. |
| Calibrar o sugeridor de tipo de relação | `tests/apoio/calibrar_relacoes.py` | — | falta | Importa `baaklib.relacoes`: sem equivalente. |
| Validar a inferência de domínio sobre dados reais | `tests/apoio/validar_dominios.py` | — | falta | Importa `baaklib.dominios`: sem equivalente. |
| Medir o tamanho de contratos em TOON contra JSON | `tests/apoio/medir_toon.py` | — | falta | Depende de `baak migrar openspec`, que não existe no Rust. |
| Provedor de embeddings de teste (stdin/stdout) | `tests/apoio/embeddings_stub.py` | — | falta | Só serve aos testes da busca semântica; o Rust não tem equivalente. |
| Aceitação ponta a ponta da fase 0 num harness real | `tests/e2e/fase0.py` | — | falta | Usa `baak migrar`, que não existe na CLI Rust (`baak config`, `baak change` e `baak orchestrate` já existem). |

## UI

Resumo: 227 ações de tela (216 ok, 10 parcial, 1 falta); 36 rotas HTTP (36 ok, 0 parcial, 0 falta).

Desktop e site estático (8 itens, tabela final): 2 ok, 4 parcial, 2 falta; não entram na contagem acima.

Notas de leitura:
- Referência: `/home/rafael/baak/knowledge/viewer`, incluindo as alterações não commitadas (linha do tempo do roadmap, seletor "Arestas" do grafo). O viewer antigo não tem service worker nem manifest.
- Telas em `apps/web/src/views/` (grafo, início, projetos, busca, tarefas, canvas, changes e specs, roadmap, configuração, listas), ligadas em `screens.tsx`. Base: rotas por hash (`router.ts`), dados tipados (`api.ts`, `data.ts`), componentes (`components/ui.tsx`), textos (`i18n.ts`), tema (`theme.ts`, `themes.css`), folhas do celular (`layers.ts`) e service worker (`sw.ts`).
- Conferência de 2026-12-10: as ações de grafo (tarefa e fonte), início, projetos, tarefas, leitor (fontes e Markdown), Changes, specs e roadmap foram exercitadas no navegador contra as rotas reais do `baak serve` (banco temporário com cópias de `data/`; desktop, e iPhone nas telas com variação móvel), comparando com o viewer antigo em `/live/<p>/`. As parciais têm a limitação descrita na linha.
- Rust: `/live/<p>/*` serve o viewer antigo contra o banco (compatibilidade), incluindo aliases de home, roadmap, tarefas, Changes, specs, fontes e Markdown; `/live/projetos.json` expõe os resumos. O painel de configuração continua separado e não é servido na origem do `baak serve`.

### Tela: Grafo (`knowledge/viewer/index.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver o grafo com nós por tipo (cor e forma), anel de status e tamanho por grau | `render.js`, `tema.js` | `apps/web/src/views/graph/engine.ts` | ok |  |
| Layout de forças determinístico, com cache de posições e inclusão incremental | `render.js` | `apps/web/src/views/graph/engine.ts` | ok |  |
| Trocar layout (forças, concêntrico, hierárquico, por domínio) e "próximo layout" (l) | `ui.js`, `comandos.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Reorganizar o layout (recalcular) | `ui.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/Stage.tsx` | ok |  |
| Ajustar repulsão e repulsão entre domínios (sliders) | `ui.js`, `render.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/engine.ts` | ok |  |
| Escolher o traçado das arestas (automático, retas, suaves, curvas) — novo, não commitado | `ui.js`, `estado.js`, `render.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/state.ts` | ok |  |
| Agrupar nós por domínio, repo, tipo, tag ou comunidade (Louvain) | `grupos.js`, `render.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/Sidebar.tsx` | ok |  |
| Recolher e expandir um grupo (duplo clique ou toolbar) | `ui.js`, `render.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/GraphView.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Regiões translúcidas de domínio e grade técnica | `fundo.js` | `apps/web/src/views/graph/backdrop.ts`, `apps/web/src/views/graph/Sidebar.tsx` | ok |  |
| Recolher e expandir a vizinhança de um hub (duplo clique) | `render.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Arrastar um nó para fixá-lo e desafixar (u) | `render.js`, `comandos.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Rótulos inteligentes (prioridade e sem colisão conforme o zoom) | `rotulos.js` | `apps/web/src/views/graph/engine.ts` | ok |  |
| Hover card de nó e de relação | `rotulos.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/engine.ts` | ok |  |
| Aproximar, afastar, ajustar à tela, centralizar na seleção e redefinir a visão | `ui.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Minimapa com clique, arraste e setas (m) | `minimapa.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/backdrop.ts` | ok |  |
| Reduzir movimento (preferência que vale sobre a do sistema) | `movimento.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/state.ts` | ok |  |
| Filtrar por tipo de nó (chips, todos/nenhum, contagem facetada) | `ui.js`, `dados.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por domínio (chips, todos/nenhum, contagem facetada) | `ui.js`, `dados.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por status efetivo (ativo, vencido, suspeito, obsoleto) | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por tipo de relação | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por tags e por tarefa, com busca na lista e link para a página da tarefa | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por repo das fontes | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Filtrar por nível, proximidade mínima, "vence em N dias" e limite de nós | `ui.js`, `dados.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Chips de filtros ativos removíveis e "Limpar filtros" | `ui.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/Sidebar.tsx` | ok |  |
| Estado do grafo na URL (filtros, layout, lente, modo, seleção, canvas) | `estado.js`, `app.js` | `apps/web/src/views/graph/state.ts`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Lentes de cor (confiança, idade, procedência, autor, cobertura) e cor por tipo ou domínio | `lentes.js`, `dados.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/engine.ts` | ok |  |
| Legenda dinâmica clicável (filtra pela faixa) | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx` | ok |  |
| Buscar no grafo pelo campo do cabeçalho: destaque, contador "n de m", Enter e Shift+Enter, lista com motivo de oculto | `ui.js`, `busca.js` | `apps/web/src/views/graph/Header.tsx`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Selecionar nó ou relação com destaque da vizinhança (entrada e saída) | `render.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Focar no nó: duplo clique ou f, com pulso nas conexões | `render.js`, `comandos.js` | `apps/web/src/views/GraphView.tsx`, `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Modo Mapa do ecossistema (volta ao panorama) | `comandos.js` | `apps/web/src/views/graph/commands.ts`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Modo Visão por domínio | `comandos.js` | `apps/web/src/views/graph/commands.ts`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Análise de impacto de um nó (impactados, profundidade 1–6, por tipo de relação) | `exploracao.js`, `painel.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Ver dependências de um nó | `exploracao.js`, `painel.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Caminho entre dois nós (direcionado ou ignorando direção) | `exploracao.js`, `painel.js` | `apps/web/src/views/graph/model.ts`, `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Barra de status com modo ativo e resumo (domínios, nós, relações) | `ui.js` | `apps/web/src/views/graph/Stage.tsx` | ok |  |
| Toolbar flutuante contextual junto da seleção | `toolbar.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| Abrir o painel do nó: resumo, detalhes em Markdown, tags e apelidos | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Ações rápidas do nó (focar, impacto, dependências, caminho, copiar id) | `painel.js`, `comandos.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Abas do inspector (Geral, Relações, Dependências, Impacto) com aba lembrada | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Relações de saída e de entrada agrupadas por tipo e categoria, por proximidade | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Vizinhos a dois saltos ("via") | `painel.js`, `exploracao.js` | `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Fontes do nó e da relação (lista com repo, caminho, linhas, commit, hash) | `painel.js`, `fontes.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Expandir o trecho de uma fonte com selo de estado (sob demanda) | `fontes.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Ciclo de vida do item (status, nível, validação, próxima revisão, divergências, histórico) | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Comando de revalidação com "Copiar comando" | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Métricas e gráficos do nó (relações por tipo, vizinhos por tipo, revisões acumuladas) | `painel.js`, `graficos.js` | `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Posição do nó na hierarquia ("parte-de") e valor do nó na lente ativa | `painel.js`, `lentes.js` | `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Ver canvases que explicam o nó e abri-los ao lado do grafo | `painel.js`, `espaco.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Histórico de seleção com voltar e avançar no cabeçalho do inspector | `painel.js` | `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Detalhes de uma relação (origem → tipo → destino, categoria, proximidade, fontes, ciclo) | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Detalhes de relação agregada e de grupo | `painel.js` | `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Recolher e redimensionar barra lateral e inspector (`[`, `]`, alças com teclado) | `ui.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/graph/commands.ts`, `apps/web/src/views/graph/state.ts` | ok |  |
| Modo Mudanças: período (24h, 7d, 30d ou data), painel por dia, marcas criado e alterado no grafo | `mudancas.js` | `apps/web/src/views/graph/Header.tsx`, `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/GraphView.tsx` | ok |  |
| Lista de canvases na barra lateral, com busca e "só do nó selecionado" | `espaco.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/Inspector.tsx` | ok |  |
| Abrir canvas encaixado ao lado do grafo (abas Inspector e Canvas), enquadrar nós, abrir avulso, fechar | `espaco.js` | `apps/web/src/views/graph/Inspector.tsx`, `apps/web/src/views/canvas/Embedded.tsx` | ok |  |
| Trilhas: lista, condutor (introdução, anterior, próximo, abrir passo) e progresso local | `trilhas.js` | `apps/web/src/views/graph/Sidebar.tsx`, `apps/web/src/views/graph/Trails.tsx`, `apps/web/src/views/GraphView.tsx` | parcial | ligação completa no código (índice de canvases, lista da barra lateral, condutor); falta conferir com um canvas de trilha real, que não há nos dados de teste |
| Indicador "grafo atualizado há…" no cabeçalho | `ui.js` | `apps/web/src/views/graph/Header.tsx`, `apps/web/src/views/graph/model.ts` | ok |  |
| Erro de carga com opção de tentar de novo | `app.js` | `apps/web/src/components/ui.tsx` | ok |  |

### Tela: Início (`knowledge/viewer/inicio.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver totais do projeto (nós, relações, canvases) | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Ver os indicadores de 7 dias (escritas com variação, itens tocados, criados, agentes) | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Ver o gráfico de escritas por dia | `inicio.js`, `graficos.js` | `apps/web/src/views/home/HomeView.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Ver onde mudou na semana (escritas por domínio) | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Ver quem escreveu (ranking por agente) | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Ver tarefas com mais escrita, com link para a tarefa | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Ver últimas mudanças agrupadas por dia (hoje, ontem), com verbo, natureza e autor | `inicio.js` | `apps/web/src/views/home/HomeView.tsx`, `apps/web/src/views/home/model.ts` | ok |  |
| Abrir as mudanças da semana no grafo (`#mud=7d`) | `inicio.js` | `apps/web/src/views/home/HomeView.tsx` | ok |  |
| Abrir o grafo e saltar entre Início, Grafo, Buscar, Changes, Roadmap e Tarefas | `inicio.js` | `apps/web/src/components/Shell.tsx`, `apps/web/src/screens.tsx` | ok |  |
| Ver itens vencidos e suspeitos a revisar (tela própria do React) | — | `apps/web/src/views/Lists.tsx` | ok |  |

### Tela: Projetos (`knowledge/viewer/home.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Listar projetos com nós, relações e canvases | `home.html` | `apps/web/src/views/home/ProjectsView.tsx` | ok |  |
| Ver indicadores por projeto (vencidos, suspeitos, changes abertas, escritas em 7 dias) | `home.html` | `apps/web/src/views/home/ProjectsView.tsx` | ok |  |
| Ver as trilhas de cada projeto e abri-las no passo 1 | `home.html` | `apps/web/src/views/home/ProjectsView.tsx` | ok |  |
| Abrir um projeto | `home.html` | `apps/web/src/views/home/ProjectsView.tsx` | ok |  |

### Tela: Busca (`knowledge/viewer/busca.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Buscar nós e canvases (sem acento, sinônimos, radicais) | `pagina-busca.js`, `busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Ver trechos com os termos destacados | `pagina-busca.js` | `apps/web/src/views/search/Results.tsx` | ok |  |
| Ver seções de canvas que casaram, com trecho | `pagina-busca.js` | `apps/web/src/views/search/Results.tsx` | ok |  |
| Filtrar por facetas (natureza, tipo, domínio, status, tarefa) com contagem | `pagina-busca.js` | `apps/web/src/views/search/Facets.tsx`, `apps/web/src/views/search/model.ts` | ok |  |
| Limpar ou remover filtros quando nada é encontrado | `pagina-busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Ver aviso de resultado parcial (termos ausentes) | `pagina-busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Ver destaque do melhor nó (vizinhos, canvases, abrir no grafo, ver vizinhança) | `pagina-busca.js` | `apps/web/src/views/search/Featured.tsx` | ok |  |
| Carregar mais resultados | `pagina-busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Atalho `/` para a busca, setas e Enter percorrem os resultados | `pagina-busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Consulta e filtros na URL (compartilháveis) | `pagina-busca.js` | `apps/web/src/views/search/SearchView.tsx` | ok |  |
| Abrir o resultado no grafo | `pagina-busca.js` | `apps/web/src/views/search/Results.tsx` | ok |  |

### Tela: Tarefas (`knowledge/viewer/tarefa.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver o índice de tarefas em cartões, agrupados por faixa de tempo | `pagina-tarefa.js` | `apps/web/src/views/tasks/TasksIndex.tsx`, `apps/web/src/views/tasks/model.ts` | ok |  |
| Ver totais (nós, canvases, specs, pendentes) | `pagina-tarefa.js` | `apps/web/src/views/tasks/TasksIndex.tsx`, `apps/web/src/views/tasks/Parts.tsx` | ok |  |
| Buscar tarefa por id ou assunto | `pagina-tarefa.js` | `apps/web/src/views/tasks/TasksIndex.tsx`, `apps/web/src/views/tasks/model.ts` | ok |  |
| Filtrar tarefas abertas ou encerradas | `pagina-tarefa.js` | `apps/web/src/views/tasks/TasksIndex.tsx` | ok |  |
| Abrir uma tarefa: estado, período, autores, contagens, sínteses | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx`, `apps/web/src/views/tasks/Parts.tsx` | ok |  |
| Ver decisões, regras e fluxos, conhecimento da tarefa | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx`, `apps/web/src/views/tasks/Parts.tsx` | ok |  |
| Ver canvases, specs e pendentes da tarefa | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx`, `apps/web/src/views/tasks/Parts.tsx` | ok |  |
| Ver as relações entre os nós da tarefa | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx` | ok |  |
| Navegar pelo índice de seções da tarefa | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx`, `apps/web/src/styles/tasks.css` | ok |  |
| Copiar o Markdown da tarefa | `pagina-tarefa.js` | `apps/web/src/views/tasks/TaskPage.tsx` | ok |  |

### Tela: Canvas, leitor (`knowledge/viewer/canvas.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver a galeria de canvases (título, estado, revisão, tags, nós) | `leitor/galeria.js` | `apps/web/src/views/canvas/CanvasGallery.tsx` | ok |  |
| Buscar canvases na galeria | `leitor/galeria.js` | `apps/web/src/views/canvas/CanvasGallery.tsx` | ok |  |
| Filtrar a galeria por nó ou tag, com chips removíveis | `leitor/galeria.js` | `apps/web/src/views/canvas/CanvasGallery.tsx` | ok |  |
| Abrir um canvas (cabeçalho com estado, revisão, autor, tags) | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Ver "Explica:" com os nós ligados, título e status | `leitor/app.js`, `leitor/nucleo.js` | `apps/web/src/views/canvas/CanvasReader.tsx`, `apps/web/src/components/NodeRef.tsx` | ok |  |
| Ver aviso de canvas desatualizado e apoio suspeito (nós com divergência) | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Ler em modo contínuo, com índice de seções | `leitor/app.js`, `leitor/leitura.js` | `apps/web/src/views/canvas/CanvasReader.tsx`, `apps/web/src/views/canvas/ReadingIndex.tsx`, `apps/web/src/views/canvas/useReading.ts` | ok |  |
| Modo Foco: uma seção por vez, com ←/→ | `leitor/app.js` | `apps/web/src/views/canvas/ReadingIndex.tsx`, `apps/web/src/views/canvas/useReading.ts` | ok |  |
| Progresso de leitura e "Continuar em…" | `leitor/app.js` | `apps/web/src/views/canvas/ReadingIndex.tsx`, `apps/web/src/canvas/reading.ts` | ok |  |
| Abrir direto numa seção pela URL (`#secao=`) | `leitor/leitura.js` | `apps/web/src/views/canvas/useReading.ts` | ok |  |
| Destaques semânticos (termos por papel) com legenda | `leitor/semantica.js` | `apps/web/src/canvas/semantics.ts`, `apps/web/src/components/Highlight.tsx`, `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Ver "Sobre este canvas": histórico de revisões e fontes do canvas | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx`, `apps/web/src/views/canvas/Sources.tsx` | ok |  |
| Abrir uma revisão guardada (`?rev=`) | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Ver diferenças entre duas revisões (r de → r para) | `leitor/diferencas.js` | `apps/web/src/views/canvas/Diff.tsx` | ok |  |
| Comparar dois canvases lado a lado (colunas alinhadas, abas no celular) | `leitor/diferencas.js`, `leitor/app.js` | `apps/web/src/views/canvas/Diff.tsx` | ok |  |
| Atualização ao vivo (sondagem a cada 3 s e aviso de nova revisão) | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Exportar o canvas em HTML autocontido, do documento, da seção ou do bloco | `leitor/exportar.js` | `apps/web/src/canvas/export.ts`, `apps/web/src/components/ExportMenu.tsx` | ok |  |
| Exportar em SVG ou PNG (documento, seção, bloco, ou imagem de um diagrama) | `leitor/exportar.js` | `apps/web/src/canvas/export.ts`, `apps/web/src/components/ExportMenu.tsx` | ok |  |
| Exportar em Markdown (rota `.md` do baak) | `leitor/exportar.js` | `apps/web/src/canvas/export.ts`, `apps/web/src/components/ExportMenu.tsx` | ok |  |
| Imprimir ou salvar como PDF (abre sanfonas e fontes antes) | `leitor/exportar.js` | `apps/web/src/styles/canvas.css`, `apps/web/src/views/canvas/CanvasReader.tsx` | ok |  |
| Tocar o roteiro passo a passo sobre o diagrama (tocar, pausar, voltar, avançar, velocidade, cena, ramificar, comentários, câmera) | `leitor/roteiro.js`, `leitor/roteiro-estado.js` | `apps/web/src/views/canvas/ScriptPlayer.tsx`, `apps/web/src/canvas/script.ts`, `apps/web/src/canvas/script-apply.ts` | ok |  |
| Exportar o roteiro como vídeo WebM | `leitor/exportar-video.js` | `apps/web/src/canvas/export.ts`, `apps/web/src/views/canvas/ScriptPlayer.tsx` | ok |  |
| Ler a documentação profunda: índice, capítulos, níveis, cobertura, alegações e evidências | `leitor/deep.js` | `apps/web/src/views/canvas/Deep.tsx` | ok |  |
| Ver o canvas no celular (descrição recolhida, índice como folha, barras que somem ao rolar) | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx`, `apps/web/src/views/canvas/ReadingIndex.tsx`, `apps/web/src/styles/canvas.css` | ok |  |
| Bloco `markdown` (Markdown sanitizado) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `cabecalho` | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `destaque` (título, subtítulo, importância) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `aviso` (variantes) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `lista` (ordenada ou não) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `checklist` com marcação e progresso | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `tabela` (legenda, região rolável) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `codigo` (arquivo, linguagem, linhas, copiar) | `leitor/blocos.js` | `apps/web/src/components/CodeBlock.tsx`, `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `metrica` (valor, variação, tendência) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `cartoes` (com link para nó) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `etapas` | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `comparacao` (colunas, destaque) | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `abas` | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `sanfona` | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `arvore` | `leitor/blocos.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `grade` (composição automática de colunas) | `leitor/blocos.js`, `leitor/composicao.js` | `apps/web/src/canvas/composition.ts`, `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `grafo` (recorte do grafo com vizinhos, profundidade e relações) | `leitor/blocos.js`, `leitor/diagrama.js` | `apps/web/src/components/Diagram.tsx`, `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `diagrama` com layout automático, zoom, tela cheia, seleção de nó, lista textual e selo de procedência | `leitor/diagrama.js`, `leitor/layout.js` | `apps/web/src/components/Diagram.tsx`, `apps/web/src/canvas/layout.ts` | ok |  |
| Bloco `visual`, padrão `barras` | `leitor/visuais.js`, `graficos.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Bloco `visual`, padrão `pizza` | `leitor/visuais.js`, `graficos.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Bloco `visual`, padrões `linhas` e `area` | `leitor/visuais.js`, `graficos.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Bloco `visual`, padrões `dispersao` e `histograma` | `leitor/visuais.js`, `graficos.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/components/Charts.tsx` | ok |  |
| Gráfico alimentado por medições (`medicoes` do bloco `visual`) | `medicoes.js`, `leitor/visuais.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/canvas/measurements.ts` | ok |  |
| Bloco `visual`, padrão `matriz` | `leitor/visuais.js` | `apps/web/src/components/Visuals.tsx` | ok |  |
| Bloco `visual`, padrão `espectro` | `leitor/visuais.js` | `apps/web/src/components/Visuals.tsx` | ok |  |
| Bloco `visual`, padrão `linha-tempo` | `leitor/visuais.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `visual`, padrão `antes-depois` | `leitor/visuais.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `visual`, padrão `sequencia` | `leitor/visuais.js` | `apps/web/src/components/Visuals.tsx` | ok |  |
| Bloco `visual`, padrão `codigo-anotado` | `leitor/visuais.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `visual`, padrão `anatomia` | `leitor/visuais.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `visual`, padrão `vista-explodida` | `leitor/visuais.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |
| Bloco `visual`, padrões `maquina-estados`, `arvore-decisao`, `fluxo-dados` e `causa-efeito` | `leitor/visuais.js`, `leitor/diagrama.js` | `apps/web/src/components/Visuals.tsx`, `apps/web/src/components/Diagram.tsx` | ok |  |
| Ver o selo de procedência (inferido, hipotético) em nós e arestas | `leitor/diagrama.js`, `leitor/visuais.js` | `apps/web/src/components/Diagram.tsx`, `apps/web/src/components/Visuals.tsx` | ok |  |
| Abrir um nó do grafo a partir de um bloco | `leitor/nucleo.js` | `apps/web/src/components/CanvasBlocks.tsx` | ok |  |

### Tela: Changes e specs (`knowledge/viewer/changes.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver a lista de Changes agrupada por estado, da mais recente à mais antiga | `changes.js` | `apps/web/src/views/changes/ChangesList.tsx` | ok |  |
| Buscar Change por título ou id | `changes.js` | `apps/web/src/views/changes/ChangesList.tsx` | ok |  |
| Filtrar Changes por estado | `changes.js` | `apps/web/src/views/changes/ChangesList.tsx` | ok |  |
| Ver os indicadores (Changes, tarefas concluídas, capacidades) e o pipeline por fase do ciclo, clicável | `changes.js` | `apps/web/src/views/changes/ChangesList.tsx` | ok |  |
| Ver a prévia lateral de uma Change (objetivo, progresso, revisão, capacidades) | `changes.js` | `apps/web/src/views/changes/ChangesList.tsx` | ok |  |
| Ver alertas (canvas desatualizado, conflito bloqueante, verificação desatualizada) | `changes.js` | `apps/web/src/views/changes/Chrome.tsx`, `apps/web/src/views/changes/model.ts` | ok |  |
| Abrir uma Change: estado, id, revisão, objetivo | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver o ciclo de vida com a fase atual | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver a ficha (progresso, aprovação, verificação, conflitos, apresentação) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ler as seções da Change (escopo, requisitos, decisões, tarefas, fluxo, progresso) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx`, `apps/web/src/canvas/normative.ts` | ok |  |
| Ver o impacto de uma Change (nós, specs e Changes afetados) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver a conformidade e a verificação cenário a cenário | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver tarefas da Change (DAG, nível, status) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Navegar pelo índice lateral de seções, que acompanha a rolagem | `changes.js` | `apps/web/src/views/changes/Reading.tsx` | ok |  |
| Trocar a revisão exibida da Change | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Comparar duas revisões da Change (antes e depois, normativo) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver a auditoria da Change (operações, sessão, tarefa) | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx` | ok |  |
| Ver as specs vigentes por domínio, com busca e aviso de autoridade (OpenSpec ou baak) | `changes.js` | `apps/web/src/views/changes/Specs.tsx` | ok |  |
| Abrir uma spec: requisitos, cenários (WHEN, THEN), força normativa, nós ligados, histórico, removidos | `changes.js` | `apps/web/src/views/changes/Specs.tsx` | ok |  |
| Abrir o canvas da Change e o nó citado a partir de requisitos e seções | `changes.js` | `apps/web/src/views/changes/ChangePage.tsx`, `apps/web/src/components/NodeRef.tsx` | ok |  |

### Tela: Roadmap (`knowledge/viewer/roadmap.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Ver o roadmap por fase: linha de Changes (nó por Change) com raias | `roadmap.js` | `apps/web/src/views/roadmap/Timeline.tsx` | ok |  |
| Ver os capítulos (fases) com andamento e saltar à primeira Change da fase | `roadmap.js` | `apps/web/src/views/roadmap/RoadmapView.tsx` | ok |  |
| Filtrar por estado e por "Prontas para começar" | `roadmap.js` | `apps/web/src/views/roadmap/RoadmapView.tsx` | ok |  |
| Selecionar uma Change: foco (título, capítulo, progresso) e conexões de dependência e dependentes | `roadmap.js` | `apps/web/src/views/roadmap/Stage.tsx`, `apps/web/src/views/roadmap/Timeline.tsx` | ok |  |
| Ver o detalhe da Change (aguarda N dependências, pronta, dependências e dependentes navegáveis, abrir Change) | `roadmap.js` | `apps/web/src/views/roadmap/Detail.tsx` | ok |  |
| Navegar: anterior, seguinte, "ir ao agora", posição | `roadmap.js` | `apps/web/src/views/roadmap/Dock.tsx` | ok |  |
| Assistir (reprodução automática pela linha) e Espaço | `roadmap.js` | `apps/web/src/views/roadmap/RoadmapView.tsx`, `apps/web/src/views/roadmap/Dock.tsx` | ok |  |
| Arrastar a linha, setas ← →, scrub com marcas | `roadmap.js` | `apps/web/src/views/roadmap/Timeline.tsx`, `apps/web/src/views/roadmap/Dock.tsx` | ok |  |
| No celular: deslizar pela linha, doca com folha de detalhes, dica de gesto | `roadmap.js` | `apps/web/src/views/roadmap/Dock.tsx`, `apps/web/src/views/roadmap/Timeline.tsx` | ok |  |
| Ver a Change "fase" como campo da Change (commit recente) | `roadmap.js` | `apps/web/src/api.ts`, `apps/web/src/views/roadmap/Stage.tsx` | ok |  |

### Tela: Configuração dos harnesses (`knowledge/viewer/config.html`)

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| Abrir o painel local de modelos por harness (sessão com token) | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o `baak config panel` recusa a origem do `baak serve`: falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com a URL `/#/p/<projeto>/config?t=<token>`; hoje o painel abre `/#t=<token>`, lido como link antigo de tarefa |
| Ver abas por harness (versão, delegação, comandos, avisos, limitações) | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Editar provedor, modelo e esforço dos 5 papéis, com perfil próprio por projeto | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Validar combinações suportadas | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Salvar o perfil (revisão esperada, conflito 409) | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Ver o preview do plano (arquivos, diff, conflitos) | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Aplicar no harness, com "substituir arquivos que não são do baak" | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Reverter a última aplicação | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |
| Atualizar catálogos de modelos | `config.js` | `apps/web/src/views/Config.tsx`, `apps/web/src/views/config/*` | parcial | o painel recusa a origem do `baak serve` (de outra origem o navegador bloqueia): falta servir o build em `/` (`config_panel.rs`, hoje só `config.html`) com `/#/p/<projeto>/config?t=<token>` |

### Tela: Transversal

| Ação | Viewer (JS) | React | Estado | O que falta |
|---|---|---|---|---|
| **Celular:** navegação inferior (Início, Grafo, Explorar, Detalhes, Canvas, Tarefas, Changes) | `movel.js`, `index.html` | `apps/web/src/components/Shell.tsx`, `apps/web/src/screens.tsx` | ok |  |
| **Celular:** folhas sob demanda, uma por vez, com véu e foco | `movel.js` | `apps/web/src/layers.ts`, `apps/web/src/components/ui.tsx` | ok |  |
| **Celular:** prévia do nó selecionado com ações e botão "Detalhes" | `movel.js` | `apps/web/src/views/graph/Mobile.tsx` | ok |  |
| **Celular:** arrastar prévia e topo da folha (meia altura, cheia, fechar) | `movel.js` | `apps/web/src/components/ui.tsx`, `apps/web/src/views/graph/Mobile.tsx` | ok |  |
| **Celular:** toque longo no nó abre o menu de ações | `movel.js` | `apps/web/src/views/graph/engine.ts`, `apps/web/src/views/graph/Dialogs.tsx` | ok |  |
| **Celular:** toque tolerante (nó mais próximo; aproxima no aglomerado) | `movel.js` | `apps/web/src/views/graph/engine.ts` | ok |  |
| **Celular:** pinça para zoom no grafo | `movel.js` | `apps/web/src/views/graph/engine.ts` | ok |  |
| **Celular:** botão Voltar do aparelho fecha a folha, a busca ou o menu | `movel.js` | `apps/web/src/layers.ts`, `apps/web/src/views/graph/Dialogs.tsx` | ok |  |
| **Celular:** controles do grafo enxutos e enquadramento legível (rótulos só em hubs abaixo de 0,6) | `movel.js` | `apps/web/src/views/graph/Stage.tsx`, `apps/web/src/views/graph/engine.ts` | ok |  |
| **Celular:** áreas seguras (notch) e viewport | `index.html` | `apps/web/src/styles.css` | ok |  |
| **Celular:** paisagem (altura curta): barra inferior em linha, cabeçalho que rola com a página, folhas até o topo | `app.css` | `apps/web/src/styles.css`, `apps/web/src/styles/roadmap.css` | ok |  |
| **Celular:** janela estreita (768 a 1023 px, ex.: iPhone em paisagem de 844 px): painéis do grafo viram gavetas | `app.css` (D19) | `apps/web/src/styles/graph.css`, `apps/web/src/views/graph/state.ts` | ok |  |
| **Celular:** alvos de toque de pelo menos 44 px e textos de pelo menos 11 px em todas as telas | `app.css`, `canvas.css`, `inicio.css` | `apps/web/src/styles.css`, `apps/web/src/styles/*.css` | ok |  |
| **Celular:** paleta sobe com o teclado virtual | `movel.js`, `palette.js` | `apps/web/src/views/graph/Dialogs.tsx` | ok |  |
| **Offline e PWA:** instalar como app (manifest, ícones, tela cheia) | — (novo no port) | `apps/web/vite.config.ts` | ok |  |
| **Offline e PWA:** abrir offline com as últimas respostas da API | — (novo no port) | `apps/web/src/sw.ts` | ok |  |
| **Offline e PWA:** aviso de "sem rede" e "dados guardados" com data | — (novo no port) | `apps/web/src/offline.ts`, `apps/web/src/sw.ts`, `apps/web/src/components/Shell.tsx` | ok |  |
| **Offline e PWA:** atualizar o app sozinho | — (novo no port) | `apps/web/vite.config.ts`, `apps/web/src/sw.ts` | ok |  |
| **Tema:** escolher entre os 8 temas (grafite, forja, ultravioleta, ácido, papel, pergaminho, algodão-doce, maresia) | `temas.js`, `tema.js`, `app.js` | `apps/web/src/themes.css`, `apps/web/src/theme.ts`, `apps/web/src/components/ThemePicker.tsx` | ok |  |
| **Tema:** lembrar a escolha e aplicar em todas as telas | `temas.js` | `apps/web/src/theme.ts` | ok |  |
| **Tema:** tema próprio por canvas no leitor avulso | `leitor/app.js` | `apps/web/src/views/canvas/CanvasReader.tsx`, `apps/web/src/components/ThemePicker.tsx` | ok |  |
| **Atalhos:** Ctrl+K abre a paleta | `comandos.js` | `apps/web/src/views/GraphView.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| **Atalhos:** `/` vai para a busca e `?` abre a ajuda de atalhos e gestos | `comandos.js` | `apps/web/src/views/graph/commands.ts`, `apps/web/src/views/graph/Dialogs.tsx` | ok |  |
| **Atalhos:** f, i, d, p (focar, impacto, dependências, caminho) | `comandos.js` | `apps/web/src/views/graph/commands.ts` | ok |  |
| **Atalhos:** 0, +, −, c, r (zoom, ajustar, centralizar, redefinir) e l, m, `[`, `]`, u | `comandos.js` | `apps/web/src/views/graph/commands.ts` | ok |  |
| **Atalhos:** setas entre vizinhos, Enter leva ao inspector, Esc limpa a seleção | `comandos.js` | `apps/web/src/views/GraphView.tsx`, `apps/web/src/views/graph/engine.ts` | ok |  |
| **Paleta:** buscar nós (mesma busca da CLI) e canvases, com recentes | `palette.js` | `apps/web/src/views/graph/Dialogs.tsx` | ok |  |
| **Paleta:** executar ações (`>`), trocar modo, layout e lente | `palette.js`, `comandos.js` | `apps/web/src/views/graph/Dialogs.tsx`, `apps/web/src/views/graph/commands.ts` | ok |  |
| **Navegação:** menu entre Início, Grafo, Buscar, Tarefas, Changes e Roadmap | `index.html`, `inicio.html` | `apps/web/src/components/Shell.tsx`, `apps/web/src/screens.tsx` | ok |  |
| **Navegação:** links antigos (`#sel=`, `#c=`, `#t=`) abrem o grafo | `inicio.html` | `apps/web/src/router.ts`, `apps/web/src/App.tsx` | ok |  |
| **Navegação:** URL compartilhável por tela | `estado.js` | `apps/web/src/router.ts` | ok |  |
| **Multiprojeto:** listar e escolher o projeto | `home.html` | `apps/web/src/views/Lists.tsx` | ok |  |
| **Multiprojeto:** trocar de projeto pelo cabeçalho | — | `apps/web/src/components/Shell.tsx` | ok |  |
| **Multiprojeto:** servir um projeto só (`BAAK_PROJETO`: raiz é o início do projeto) | `servidor.py` | — | falta | o `baak serve` atende todos os projetos; não há modo de um projeto só como o `BAAK_PROJETO` do `servidor.py` (hoje `BAAK_PROJETO` só escolhe o projeto da CLI) |
| **Idioma:** textos da interface em português | todas as telas | `apps/web/src/i18n.ts` | ok |  |
| **Acessibilidade:** anúncios a leitores de tela (`aria-live`) e ir ao conteúdo | `ui.js`, páginas | `apps/web/src/components/ui.tsx`, `apps/web/src/components/Shell.tsx` | ok |  |

### Rotas HTTP

| Rota | Usada por | Python | Rust | Estado | O que falta |
|---|---|---|---|---|---|
| `GET /projetos.json` | Projetos (`home.html`) | `servidor.py` `resumo_projetos` | `/projetos.json`, `/live/projetos.json`, `GET /api/projects` | ok | |
| `GET /`, `/projetos/`, `/<p>/`, `*.html` | navegador | páginas montadas com o nome do projeto | SPA React via `ServeDir` e `index.html` de fallback; viewer antigo em `/live/<p>/*.html` | ok | o React usa hash routing; páginas `.html` antigas só existem em `/live/` |
| `GET /<p>/inicio.json` | Início | `inicio.painel` | `/live/<p>/inicio.json`, `GET /api/projects/{p}/home` | ok | |
| `GET /<p>/diario.json?desde&ate&dominio&tarefa&por&natureza&operacao` | modo Mudanças, Início | `diario.consultar` | `routes/journal.rs` em `/live/<p>/diario.json` | ok | |
| `GET /<p>/tarefas.json` | Tarefas, Início | `relatorio_tarefa.listar` | `/live/<p>/tarefas.json`, `GET /api/projects/{p}/tasks` | ok | |
| `GET /<p>/tarefa/<id>.json` | Tarefas | `relatorio_tarefa.montar` | `/live/<p>/tarefa/<id>.json`, `GET /api/projects/{p}/tasks/{id}` | ok | |
| `GET /<p>/tarefa/<id>.md?base=` | Copiar Markdown | `relatorio_tarefa.markdown` | `/live/<p>/tarefa/<id>.md`, `GET /api/projects/{p}/tasks/{id}.md`; `baak_engine::task_report::markdown` pública | ok | |
| `GET /<p>/fonte.json?item&indice` | fontes do inspector e do canvas | `fonte_previa.previa` (só loopback, `BAAK_FONTES_REMOTAS`) | `/live/<p>/fonte.json`, `GET /api/projects/{p}/source`; caminho contido e segredos mascarados | ok | |
| `GET /<p>/graph.json` | Grafo, leitor | `graph.json` do disco | `/live/<p>/graph.json` e `/api/projects/{p}/graph` | ok | |
| `GET /<p>/schema.json` | Grafo, leitor | `schema.json` | `/live/<p>/schema.json` e `/api/projects/{p}/schema` | ok | |
| `GET /<p>/canvas/indice.json` | galeria, inspector, trilhas | `canvas.listar` | `routes/canvas.rs` (derivado do banco) | ok | |
| `GET /<p>/canvas/textos.json` | busca | `servico.textos_canvases` | `routes/canvas.rs` | ok | |
| `GET /<p>/canvas/<id>.json` | leitor, Changes | arquivo do canvas | `routes/canvas.rs` (documento `legacy/canvas`) | ok | |
| `GET /<p>/canvas/<id>.md?escopo&secao&base` | exportar Markdown | `canvas_markdown` | `/live/<p>/canvas/<id>.md`, `GET /api/projects/{p}/canvas/{id}.md`; `scope`/`section` e aliases legados | ok | |
| `GET /<p>/canvas/<id>/diff.json?de&para` | diferenças entre revisões | `canvas_diff` | `routes/canvas.rs` (`baak_core::canvas_diff`) | ok | |
| `GET /<p>/canvas/<id>/revisoes.json` | seletor de revisões | lista de revisões | `routes/canvas.rs` | ok | |
| `GET /<p>/canvas/<id>/revisao/<n>.json` | revisão guardada | arquivo de revisão | `routes/canvas.rs` | ok | |
| `GET /<p>/roadmap.json` | Roadmap | `roadmap.painel` | `/live/<p>/roadmap.json`, `GET /api/projects/{p}/roadmap` | ok | |
| `GET /<p>/changes/indice.json` | Changes | `servico.listar` | `/live/<p>/changes/indice.json`, `GET /api/projects/{p}/changes` | ok | |
| `GET /<p>/changes/<id>.json?revisao` | Change | `servico.visao` | `/live/<p>/changes/<id>.json`, `GET /api/projects/{p}/changes/{id}` (`revision`/`revisao`) | ok | |
| `GET /<p>/changes/<id>/diff.json?de&para` | comparar revisões | `servico.diff` | `/live/<p>/changes/<id>/diff.json`, `GET /api/projects/{p}/changes/{id}/diff` (`from`/`to`, `de`/`para`) | ok | |
| `GET /<p>/specs/indice.json` | specs vigentes | `servico.spec_listar` | `/live/<p>/specs/indice.json`, `GET /api/projects/{p}/specs` | ok | |
| `GET /<p>/specs/<cap>.json` | spec | `servico.spec_obter` | `/live/<p>/specs/<cap>.json`, `GET /api/projects/{p}/specs/{cap}` (capacidade hierárquica; `requirement`/`requisito`) | ok | |
| Arquivos estáticos do viewer (`*.js`, `*.css`, `vendor/`) | viewer antigo | `SimpleHTTPRequestHandler` | `routes/viewer.rs` em `/live/<p>/` e `/snapshot/<p>/` | ok | rotas de dados legadas atendidas por `/live/` |
| `POST/PUT/DELETE/PATCH` | — | 405 "visualizador somente leitura" | só `GET` e `HEAD` (CORS só loopback e Tauri, `Host` conferido, `BAAK_ALLOWED_HOSTS`) | ok | |
| `GET /api/health` | React | — (novo) | `routes/api.rs` | ok | |
| `GET /api/projects`, `GET /api/projects/{p}` | React | — (novo) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/schema` e `/graph` | React | — (novo) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/nodes/{id}` e `/neighbors?depth` | React (sem uso nas telas) | — (novo) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/search?q&limit&types&tags&domains&obsolete&mode&natures&repos&statuses&authors&task` | Busca | `busca.py` no navegador (corpus de `textos.json`) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/pending` | Revisão, Home | — (novo; `baak pendentes`) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/journal?limit&since&until` | Home, Diário | — (novo) | `routes/api.rs` | ok | |
| `GET /api/projects/{p}/documents?kind` e `/document?kind&id` | Canvases, Changes (React) | — (novo) | `routes/api.rs` | ok | |
| Painel de configuração: `GET /`, `/config.js`, `/config.css`, `GET /api/ping` | painel `baak config` | `harness/painel.py` | `config_panel.rs` | ok | iniciado por `baak config panel`; `baak config open` e `baak_config_open` o reaproveitam |
| Painel de configuração: `GET /api/estado?atualizar=1` | painel | `harness/painel.py` | `config_panel.rs` + `panel::state` (token e `Host` conferidos) | ok | |
| Painel de configuração: `POST /api/validar`, `salvar`, `preview`, `aplicar`, `reverter` | painel | `harness/painel.py` | `config_panel.rs` + `panel::action` (token, `Host`, `Origin`, JSON e 64 KiB conferidos) | ok | |

### Desktop (Tauri) e site estático

| Ação | Referência | Port | Estado | O que falta |
|---|---|---|---|---|
| Abrir o baak numa janela desktop com a UI React | — (novo no port, DIRETRIZES) | `apps/desktop/src-tauri` | falta | `lib.rs` tem 1 linha vazia e `Cargo.toml` não declara `tauri`; sem `tauri.conf.json`, comandos, janela nem build |
| Servidor embutido ou sidecar para a janela | — (novo) | `crates/baak-server/src/security.rs` | parcial | CORS e `Host` já aceitam `tauri://localhost` e `tauri.localhost`; falta iniciar o servidor a partir do app |
| Gerar o snapshot estático multiprojeto (`viewer/dist`, um subdiretório por projeto) | `viewer/build.sh` | `viewer/build.sh` (cópia) | parcial | o script já roda com a CLI Rust (`baak canvas listar|textos --json`); o build ainda não cobre o app React |
| Publicar o snapshot no Cloudflare (Wrangler Static Assets) | `viewer/wrangler.toml`, `viewer/README.md` | `viewer/wrangler.toml` (cópia) | falta | sem build do React com dados estáticos; hoje publicaria o viewer antigo |
| Ver o snapshot da importação em modo só leitura (`/snapshot/<p>/`) | — (novo) | `crates/baak-server/src/routes/live.rs` | parcial | serve o viewer antigo com os dados importados; não é o React |
| Servir o app web construído (`apps/web/dist`) pelo `baak serve` | — (novo) | `crates/baak-cli/src/commands/serve.rs` | ok | `--web` ou `BAAK_WEB_DIR`, com fallback de SPA |
| Acessar de fora por túnel (celular) | `servidor.py` (`--host`) | `crates/baak-server/src/security.rs` | ok | `BAAK_ALLOWED_HOSTS` e `Host` conferido |
| Escutar em todas as interfaces por padrão (`0.0.0.0:8765`) | `servidor.py` | `crates/baak-cli/src/commands/serve.rs` | parcial | padrão `127.0.0.1:7420`; `--addr` ou `BAAK_ADDR` trocam |


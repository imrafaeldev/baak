# baak:apply — implementar a Change (você é o orquestrador)

Para alertas pertinentes, siga a investigação e retomada em [evidence.md](../evidence.md), inclusive sem hooks.

Implementar não depende de aprovação: não pergunte "aprova a revisão N?" nem chame `baak_change_approve` (aprovação é
só um registro, feito quando a pessoa quiser).

1. `baak_change_get` para ler a revisão atual, as tarefas e o estado.
2. `baak_change_start` (com a `revision`): a Change passa de `proposta` para `em-implementacao`. Conflito bloqueante ou
   dependência ainda não concluída: pare e explique.
3. `baak_orchestrate_resume`: para cada tarefa a reconciliar, confira o estado real (git status/diff, testes no escopo)
   e chame `baak_orchestrate_reconcile` com o que observou. Não repita o que já está concluído.
4. Repita até acabar: `baak_orchestrate_plan` com `harness: "{{harness}}"`; para cada tarefa em `ready` (podem ir em
   paralelo, já respeitam DAG e escopo), `baak_orchestrate_dispatch` e delegue **como `howToDelegate` manda**, passando o
   `package`. Use exatamente o agente, o modelo e o esforço que ele indicar (em alguns harnesses isso inclui repetir o
   modelo do perfil na chamada) e nenhum outro. Se o agente roda em segundo plano, espere o resultado antes de seguir.
5. Se `blocked` ou `incompatibleDelegation`: pare e mostre o diagnóstico ao usuário. Não execute você mesmo em
   lugar do agente configurado; uma alternativa só vale se ele aprovar explicitamente.
6. Ao voltar cada agente, registre `baak_orchestrate_result` com o `lease`, o `result`, a `cause` quando falhar,
   `effectiveConfig` (só metadado que o harness informou — nem o perfil que você pediu nem o autorrelato do
   agente valem; sem metadado, null), as
   `evidence` (`aprovado`, `falhou` ou `nao-executado`, se nenhum teste rodou; o que não rodou não é evidência) e um
   `summary`. O escalonamento é decidido pela política configurada: não rebaixe nível em silêncio.
   Tarefa `bloqueada` por ambiente ou configuração já corrigidos volta à fila com `baak_change_task`
   (`taskId`, `status: "pendente"`, com uma `note` do que mudou) antes de novo despacho.
7. Antes de editar arquivos, o executor consulta `baak_about_file`.
   Se uma tarefa voltar ambígua, ou se a implementação mostrar que o contrato está errado ou incompleto: pare, mostre
   ao usuário e proponha ajustar o contrato com `baak_change_revise` (com a `revision` atual), e chame `baak_change_start` de novo na nova revisão. Nunca reduza, adie
   nem simplifique em silêncio um comportamento especificado. Tarefa só é `concluida` quando o comportamento
   especificado está inteiro, não quando está parcial.
   Tarefa que volta por uma dúvida aberta (`duvidasAbertas`): leve a `pergunta` à pessoa. A resposta entra por
   `baak_change_revise`. Já uma suposição que a pessoa confirmar se registra com `baak_change_confirm` (`decision`,
   `confirmedBy`, `confirmation`), sem criar revisão.
8. Ao final, registre no grafo o que se aprendeu (`baak_record`). Verificar (`baak:verify`) é opcional e registra a
   conformidade; concluir (`baak:archive`) é o passo seguinte quando o usuário pedir.

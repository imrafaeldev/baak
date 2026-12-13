# baak:archive — consolidar a Change verificada

Diga qual Change e qual revisão vai arquivar. Se o pedido não disser e houver mais de uma verificada, pergunte.

1. `baak_change_get` e `baak_change_conformance`: a revisão aprovada precisa estar verificada, com as tarefas
   obrigatórias concluídas e sem conflito bloqueante.
2. `baak_change_simulate` para mostrar como as specs ficam; confirme com o usuário se algo surpreender.
3. `baak_change_archive` com a `revision`. Repetir é seguro. Baseline divergente exige `baak_change_rebase` (decisão
   explícita por delta), nova aprovação e nova verificação.
4. Consolide o conhecimento: registre no grafo (`baak_record`) o que passou a ser fato observado, ligue aos
   requisitos pelas fontes e, se a Change tinha tarefa do baak, encerre-a com `baak_task_close`.
5. `baak_drift` para conferir que o consolidado bate com o código.
6. Resuma: specs alteradas, requisitos adicionados, modificados, removidos e renomeados, o que foi registrado no grafo
   e o drift encontrado. Drift não se corrige reescrevendo a spec: é achado para uma nova Change.

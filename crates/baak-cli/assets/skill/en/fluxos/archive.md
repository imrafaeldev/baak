# baak:archive — conclude the Change and consolidate it into the specs

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

Say which Change and which revision you will conclude. If the request does not say and more than one is in
implementation, ask.

1. `baak_change_get` and `baak_change_next`: the Change must be `em-implementacao`, without a blocking conflict and with its
   dependencies concluded. The `notes` (pending tasks, scenarios without evidence, no approval or verification) do not
   prevent concluding: show them to the user first, so they can decide, along with any open question and effect outside
   the contract.
2. `baak_change_simulate` to show how the specs will look; confirm with the user if anything is surprising.
3. `baak_change_archive` with the `revision`: the Change becomes `concluida`. Repeating it is safe. A divergent baseline
   needs `baak_change_rebase` (an explicit decision per delta).
4. Consolidate the knowledge: record in the graph (`baak_record`) what became an observed fact, link it to the
   requirements through the sources and, if the Change had a baak task, close it with `baak_task_close`. First read
   `decisions` in the conclusion's response: do not record again the decisions in `criadas`, check the node pointed out
   in `existentes` and see the reason in `foraDoGrafo`.
5. `baak_drift` to check that what was consolidated matches the code.
6. Summarize: changed specs, requirements added, modified, removed and renamed, what was recorded in the graph and the
   drift found. Drift is not fixed by rewriting the spec: it is a finding for a new Change.

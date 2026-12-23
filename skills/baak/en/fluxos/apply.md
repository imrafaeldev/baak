# baak:apply — implement the Change (you are the orchestrator)

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

Implementing does not depend on approval: do not ask "do you approve revision N?" and do not call `baak_change_approve`
(approval is only a record, made whenever the person wants).

1. `baak_change_get` to read the current revision, the tasks and the state.
2. `baak_change_start` (with the `revision`): the Change moves from `proposta` to `em-implementacao`. A blocking conflict or
   a dependency not concluded yet: stop and explain.
3. `baak_orchestrate_resume`: for each task to reconcile, check the real state (git status/diff, tests in the scope)
   and call `baak_orchestrate_reconcile` with what you observed. Do not repeat what is already concluded.
4. Repeat until done: `baak_orchestrate_plan` with `harness: "{{harness}}"`; for each task in `ready` (they can run in
   parallel, they already respect the DAG and the scope), `baak_orchestrate_dispatch` and delegate **as `howToDelegate`
   says**, passing the `package`. Use exactly the agent, model and effort it indicates (in some harnesses this includes
   repeating the profile's model in the call) and nothing else. If the agent runs in the background, wait for the result
   before moving on.
5. If `blocked` or `incompatibleDelegation`: stop and show the diagnosis to the user. Do not run it yourself in place of
   the configured agent; an alternative only applies if they explicitly approve it.
6. When each agent comes back, record `baak_orchestrate_result` with the `lease`, the `result`, the `cause` when it fails,
   `effectiveConfig` (only metadata the harness reported — neither the profile you asked for nor the agent's own report
   counts; without metadata, null), the `evidence` (`aprovado`, `falhou` or `nao-executado`, if no test ran; what did not run is not evidence)
   and a `summary`. Escalation is decided by the configured policy: do not downgrade a level silently.
   A task `bloqueada` by an environment or configuration that is already fixed goes back to the queue with
   `baak_change_task` (`taskId`, `status: "pendente"`, with a `note` of what changed) before a new dispatch.
7. Before editing files, the executor calls `baak_about_file`.
   If a task comes back ambiguous, or if the implementation shows the contract is wrong or incomplete: stop, show it to
   the user and propose adjusting the contract with `baak_change_revise` (with the current `revision`), then call
   `baak_change_start` again on the new revision. Never silently reduce, postpone or simplify a specified behavior. A task
   is only `concluida` when the specified behavior is whole, not when it is partial.
   A task that comes back because of an open question (`duvidasAbertas`): take the `pergunta` to the person. The answer
   goes in through `baak_change_revise`. An assumption the person confirms is recorded with `baak_change_confirm`
   (`decision`, `confirmedBy`, `confirmation`), without creating a revision.
8. At the end, record in the graph what was learned (`baak_record`). Verifying (`baak:verify`) is optional and records
   conformance; concluding (`baak:archive`) is the next step when the user asks for it.

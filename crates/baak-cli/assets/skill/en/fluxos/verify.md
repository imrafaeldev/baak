# baak:verify — prove it, scenario by scenario

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

This flow proves; it does not fix code or edit the contract. If the request does not say which Change to verify and
there is more than one candidate, ask which.

1. `baak_change_conformance`: each scenario is `aprovado`, `falhou`, `nao-verificado` or `desatualizado`.
   A proof with a changed or removed source leaves the scenario `desatualizado` until it is redone or superseded by a
   valid proof recorded later (for example, the new command after renaming files); the superseded one shows
   `superada: true`.
2. For what is not approved, produce real proof:
   - test: run it through the CLI, which records the command, the output and the exit code:
     `baak change evidence <id> --revision N --scenario <ref> --environment local --source codigo:<repo>:<file> --run -- <command>`
     (or record with `baak_change_evidence` the command you ran and the result you observed). Prefer `--run`: a proof
     only declared and without output (`semSaida`) is weaker. `nao-executado` (no test ran) proves nothing;
   - inspection: `tipo: inspecao` with sources (file and lines) and a justification;
   - no way to prove it: say so. An exception only exists with a justification and the user's explicit approval
     (`tipo: excecao`, `aprovadoPor`, `confirmacao`, inside the `evidence` object) and keeps showing as a scenario without
     proof.
3. Code that diverges from the spec is a finding, not a reason to rewrite the spec. `baak_drift` shows current
   divergences.
4. Also compare the diff with the contract the other way around: what the code does and no requirement, scenario or
   decision asks for goes in `effects` of `baak_change_verify`, as `{descricao, fontes: ["codigo:<repo>:<file>:N-M"]}`.
   `baak_change_verify` (with the `revision`) records the result; it does not change the Change state. If it fails: show
   what is missing, do not force it.
5. For each test used as proof, say which error it would catch. A passing test does not prove what it does not
   exercise: point out to the user what depends on human review.
6. Summarize: approved, failed and unproven scenarios, exceptions and effects outside the contract.
   The next step is `baak:archive` (conclude), when the user asks for it.

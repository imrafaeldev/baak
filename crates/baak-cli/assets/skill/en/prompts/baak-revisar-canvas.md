# Review a canvas

Check whether the canvas still tells the truth:

1. The attached resource brings the current canvas (with its revision) and the nodes it cites.
2. Fix what changed: `canvas_get` for the details, `canvas_diff` to see what each revision changed.
3. Outdated (a source or node changed)? Adjust the content and update with `review: true` (and the current `revision`).
4. Sources cited in code: check the excerpt before keeping the claim.
5. At the end, `canvas_validate` with `strict: true`; the canvas state (`canvas_get`, after `baak_maintenance`) must go back to `atual`.

Never erase another agent's work: `CANVAS_REVISAO_CONFLITANTE` brings a summary of what changed since your revision
and the authors — reapply on top of the current version.

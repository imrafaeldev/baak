# baak:explore — investigate and discuss, without implementing

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

In this flow you **do not edit code, do not create or revise Changes and do not change specs**. It is reading and conversation; the only write allowed is in step 6.

1. `baak_context` with `query` = the idea in a few words (and `files`, if you know them).
2. `baak_spec_list` / `baak_spec_get`: what the product already MUST do on the subject.
3. `baak_change_list`: active Changes that touch the same requirement (`baak_change_get` by section).
4. Anchor the conversation in the code: read the relevant sources, not just the graph, and confirm in them everything
   that comes as suspect, expired or divergent (`baak_drift`). What is not clear gets investigated further; do not pretend
   to understand.
5. Discuss: what exists, what is missing, alternatives, risks and open questions. Question the assumptions, including
   the user's and your own. Separate observed fact (graph and code) from current requirement (spec) and from proposal
   (Change). If a diagram explains it better, use a canvas.
6. You may record only observed facts in the graph (`baak_record`) and explanatory canvases. An answer to a design
   question is not a request to create a Change.
7. When there is a decision that should become a change, suggest `baak:propose` — do not start it on your own.

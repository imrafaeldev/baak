---
name: baak
description: Consult workspace knowledge before code exploration and record findings at task close. Use for graph evidence, Specs, Changes and canvas explanations.
---

# Baak workflow

1. Confirm the project before writing. Explicit project or `BAAK_PROJECT` wins, followed by registered roots and authorized Git discovery. Use `baak_projects` if uncertain.
2. Reuse the supplied briefing or call `baak_context` with a short query and known files. Narrow by group or task. Reuse an etag via `ifNoneMatch` only with its retained answer. Check `truncated` before expanding with `baak_show`, `baak_neighbors` or `baak_search`.
3. Assess each fact and relation used. Verify consequential claims at the source. Without a file hook call `baak_about_file` before editing. Treat alerts, conflicts and inactive items as investigation only. See [evidence.md](evidence.md) for repair, groups, cross-project reads, adaptive ranking and deltas.
4. Read applicable Specs and Changes before changing behavior. Never approve for the user outside `baak:apply` (calling apply is the approval: `baak_change_start` approves implicitly) and never rewrite requirements to match code. Load [changes.md](changes.md) and the relevant flow under `fluxos/` for contract work.
5. Search before creating. Update existing facts. Record durable findings with sources and meaningful links in one atomic `baak_record`. For tracked tasks use `baak_task_dossier`, `baak_task_report`, then `baak_task_close`. For code changes without durable learning, use `baak_nothing_to_record` with reason, host and session.

Never include credentials. A secret warning requires explicit confirmation without repeating the value.

For visual explanations reuse or create a linked canvas, validate strictly and return the `canvas_open` URL. Read [visual-review.md](visual-review.md) and [canvas.md](canvas.md) then.

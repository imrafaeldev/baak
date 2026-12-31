---
name: baak
description: Consult workspace knowledge before code exploration and record findings at task close. Use for graph evidence, Specs, Changes and canvas explanations.
---

# Baak workflow

1. Confirm the project before writing. Explicit project or `BAAK_PROJECT` wins, followed by registered roots and authorized Git discovery. Use `baak_projects` if uncertain.
2. Reuse the supplied briefing or call `baak_context` with a short query and known files. Narrow by group or task. Reuse an etag via `ifNoneMatch` only with its retained answer. Check `truncated` before expanding with `baak_show`, `baak_neighbors` or `baak_search`. When the session notice shows `active work`, resume with `baak_context task=<id>`: `work` brings the linked Changes, the featured one's next step and blockers, knowledge to review and recent sessions.
3. Assess each fact and relation used. Verify consequential claims at the source. Without a file hook call `baak_about_file` before editing. Treat alerts, conflicts and inactive items as investigation only. Read `failedAttempts` before choosing an approach: do not repeat what already failed without saying what changed. See [evidence.md](evidence.md) for repair, groups, cross-project reads, adaptive ranking and deltas.
Before answering or concluding, take up relevant alerts and follow the investigation in [evidence.md](evidence.md); do the same without hooks.

4. Read applicable Specs and Changes before changing behavior. Never approve for the user outside `baak:apply` (calling apply is the approval: `baak_change_start` approves implicitly) and never rewrite requirements to match code. Create a Change inside its Work item by passing `task` to `baak_change_create` (or link it with `baak_task_link` `changes`). Load [changes.md](changes.md) and the relevant flow under `fluxos/` for contract work.
5. Search before creating. Update existing facts. Record durable findings with sources and meaningful links in one atomic `baak_record`. An approach tried and abandoned is a finding too: record it as `failed-attempt`. For tracked tasks use `baak_task_dossier`, `baak_task_report`, then `baak_task_close`. For code changes without durable learning, use `baak_nothing_to_record` with reason, host and session. Before writing, read [escrita.md](escrita.md).

Never include credentials. A secret warning requires explicit confirmation without repeating the value.

For visual explanations reuse or create a linked canvas, validate strictly and return the `canvas_open` URL. Read [visual-review.md](visual-review.md) and [canvas.md](canvas.md) then.

Tool, parameter, code and field names are the same in English and Portuguese; only the text meant for people changes language.

To investigate local engineering changes, with or without a Change, follow [baak:review](fluxos/review.md).

<div align="center">

<img src="apps/web/public/icon-192.png" width="72" height="72" alt="">

# Baak

**Connect what your system does to what you change.**

A shared, source-linked view of your system for developers and their coding agents:
how it works, what a change should do, and what proves the result.

[![Release][release-badge]][latest]
[![CI][ci-badge]][ci]
[![License][license-badge]](LICENSE)

[**Download**][latest] · [Quickstart](docs/quickstart.en.md) · [Documentation](docs/README.md) ·
[FAQ](docs/faq.en.md) · [Português (Brasil)](README.pt-BR.md)

<a href="docs/assets/baak-features.en.mp4">
  <img src="docs/assets/baak-features.en.webp" width="100%" alt="Baak in motion: the 3D graph of a shop, a rule waiting for a review, a Canvas playing step by step and the roadmap in lanes">
</a>

<sub>A sample shop in Baak. [Watch the full video](docs/assets/baak-features.en.mp4) (54 s, no sound) or [open the shop on your machine](#try-the-sample-shop).</sub>

</div>

## Why Baak

Coding agents start every session from zero. They read the same files again, miss the decision made last month and leave
what they learned in a closed chat.

Baak, a *Base of AI-Assisted Knowledge*, keeps it in one place that you and your agents share:

- **Every fact points to its source.** A rule cites the file and the lines it came from.
- **When the source changes, the fact asks for a review.** Your agent is told not to trust it yet.
- **Each scenario of a change keeps its evidence.** The command, its output and the revision it covered.

## Start in three steps

1. **Install.** Get the [latest release][latest] for Linux (`.deb`, `.rpm`), Windows (`.exe`) or macOS (`.dmg`). It brings
   the app and the `baak` command. No Rust, Node.js, Docker or online account needed.
2. **Choose a folder.** Open Baak and use **Choose folder** to turn your code into a project.
3. **Connect your agent.** Use **Connect agents…** in the tray menu, or run `baak install`. Then start a new session.

The [quickstart](docs/quickstart.en.md) goes from there to your first recorded fact.

> [!NOTE]
> The installers are not signed yet, so Windows and macOS show a warning the first time. See
> [how to open them](docs/install.en.md#unsigned-installers).
>
> Up to version 0.12.1 the app opens in Portuguese. The [quickstart](docs/quickstart.en.md#1-install-and-open) shows how to switch it to English.

## What your agent sees

Before exploring the code, the agent asks Baak about the task. This is real output from the sample shop, shortened:

```console
$ baak context "retry a payment"
```

```jsonc
{
  "nodes": [
    {
      "id": "decision:payments-the-idempotency-key-comes-from-the-order",
      "title": "The idempotency key comes from the order",
      "summary": "The browser may lose its own key; the order id survives a page reload.",
      "source": "workspace:docs/decisions/payments.md"
    }
    // … Checkout, Payment step, POST /payments, and the relations between them
  ],
  "attention": [
    {
      "id": "business-rule:payments-a-retried-payment-charges-once",
      "status": "suspect",
      "divergences": ["source changed: workspace:services/payments/charge.py"],
      "nextAction": "Run baak_review_acquire, check the sources, then record the outcome …"
    }
    // …
  ]
}
```

Someone changed `charge.py` after the rule was written. So the rule does not come mixed with the facts that still hold: it
comes under `attention`, with the file to check.

Hooks bring this to the agent when a session starts, and ask it to record what it learned at the end. In Cursor, the skill
does that part.

## From a question to the evidence

You ask for a change in your own words. The agent uses Baak to plan it, build it and prove it:

| You ask | What stays in Baak |
|---|---|
| `baak:explore` why are some orders charged twice? | Nothing changes in the code. The agent reads the facts and their sources |
| `baak:propose` charge once when a payment is retried | A **Change**: the requirement before and after, scenarios and tasks |
| `baak:apply` | The code, with the progress of each task |
| `baak:verify` | The evidence of each scenario: the test that ran and its output |
| `baak:archive` | The **Spec**, updated with the new behavior |

<img src="docs/assets/change.en.webp" width="100%" alt="Evidence of a Change in Baak: two scenarios approved, each with the command that ran">

If the code behind a piece of evidence changes later, the scenario shows as outdated. `baak:review` also
[reviews local Git changes](docs/engineering-review.md), with or without a Change.

> [!TIP]
> These flows become commands in your agent after you
> [choose the models and apply the profiles](docs/operations.en.md#agents-and-mcp).

## See it your way

| | |
|---|---|
| <img src="docs/assets/graph-3d.en.webp" alt="3D graph of the sample shop"> | <img src="docs/assets/graph-en.webp" alt="2D graph with a suspect rule selected and its details"> |
| **3D graph.** Fly through the system, or watch it grow day by day. Exports to MP4. | **2D graph.** Search, filter, follow a path or see what a change would reach. |
| <img src="docs/assets/canvas.en.webp" alt="Canvas with a diagram and its script"> | <img src="docs/assets/lanes.en.webp" alt="Roadmap in lanes with three phases"> |
| **Canvas.** Explain a flow step by step, linked to the code and the facts. | **Roadmap.** Changes in lanes, on a line or by dependency. |

### Try the sample shop

With Baak installed, this opens the shop of the video in a temporary folder and removes it when you press Ctrl+C. It needs
Python 3 and Git, and does not touch your projects:

```sh
git clone --depth 1 https://github.com/imrafaeldev/baak.git
python3 baak/scripts/demo_shop.py
```

## Works with your agents

| Agent | Tools (MCP) and skill | Context at the start, record at the end |
|---|---|---|
| Claude Code | ✅ | hooks |
| Codex | ✅ | hooks, after you approve them once in `/hooks` |
| OpenCode | ✅ | plugin |
| Cursor | ✅ | follows the skill |

`baak install --dry-run` shows every file before touching it, `baak install` makes a backup, and `baak uninstall` removes only
what it added. Other MCP clients can start `baak mcp` over stdio.

## How it compares

These projects solve nearby problems, and you can combine some of them. Taken from their READMEs on December 30, 2026:

| | Focus | Where the knowledge comes from | Choose it when |
|---|---|---|---|
| **Baak** | Facts, Specs and evidence of each change, linked | Written by you and your agents, with a source | You want one view of what the system does, what should change and what proves it |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | Specs and change proposals | Markdown files in the repository | You want specs as plain files, versioned with the code |
| [Graphicle](https://github.com/Graphicle-AI/graphicle) | Code graph and memory | Parsed from the code, plus reviewed memories | You want functions and callers mapped with no manual work |
| [projectmem](https://github.com/riponcm/projectmem) | Failed attempts and fixes | Logged by the agent, in the repository | You want a warning before a fix that already failed |
| [claude-mem](https://github.com/thedotmack/claude-mem) | Memory between sessions | A second agent takes notes while the first works | You want sessions remembered without recording anything |

Baak does not parse your whole code base: a new project starts empty, and grows as you and your agents work.
[More on the differences](docs/comparison.en.md).

## Questions

<details>
<summary><b>Does my code or data leave my computer?</b></summary>

By default, no. Baak runs on your machine with a local SQLite file and no online account. It counts which facts are used, only
in your own database (`BAAK_TELEMETRY=0` turns that off), and sends no usage data to us. Data goes elsewhere when you choose
it: a hosted database, or an external embeddings service. Your coding agent has its own privacy terms, and it reads what Baak
answers.

</details>

<details>
<summary><b>Why not just a CLAUDE.md or AGENTS.md?</b></summary>

Keep them: they are good for short instructions. They do not notice when the code they describe changes, and the agent loads
all of them every time. Baak brings only what matters to the task and marks what may be out of date.
[Concepts](docs/concepts.en.md#why-not-just-a-claudemd).

</details>

<details>
<summary><b>Does it work for a team?</b></summary>

Yes, by sharing a PostgreSQL or Turso database. Neon and Supabase have not been validated with real databases yet. See
[operating Baak](docs/operations.en.md#managed-postgresql-neon-and-supabase).

</details>

<details>
<summary><b>What happens if I uninstall it?</b></summary>

`baak uninstall` takes Baak out of your agents. Your data stays in `.local/share/baak`, in your home folder, until you delete it.

</details>

More answers in the [FAQ](docs/faq.en.md) and in [troubleshooting](docs/troubleshooting.en.md).

## Documentation

- **Start:** [Quickstart](docs/quickstart.en.md) · [Installation](docs/install.en.md)
- **Understand:** [Concepts and glossary](docs/concepts.en.md) · [Comparison](docs/comparison.en.md)
- **Use:** [Engineering review](docs/engineering-review.md) · [Operations](docs/operations.en.md) · [Languages](docs/i18n.en.md)
- **Look up:** [Commands and MCP tools](docs/reference.en.md) · [All documents](docs/README.md)

## Contributing

Bug reports and ideas are welcome in the [issues](https://github.com/imrafaeldev/baak/issues). To build Baak or send a change,
read [CONTRIBUTING](CONTRIBUTING.md). To report a vulnerability, read [SECURITY](SECURITY.md).

---

<div align="center">

In Dutch, a *baak* is a beacon: the mark that tells ships where they are.

<sub>[MIT](LICENSE) © 2026 · Made by <b><a href="https://lvitecnologia.com">LVI Tecnologia</a></b></sub>

</div>

[latest]: https://github.com/imrafaeldev/baak/releases/latest
[release-badge]: https://img.shields.io/github/v/release/imrafaeldev/baak?color=4C8DFF
[ci-badge]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml/badge.svg?branch=main
[ci]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml
[license-badge]: https://img.shields.io/badge/license-MIT-555

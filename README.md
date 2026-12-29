<div align="center">

<img src="apps/web/public/icon-192.png" width="72" height="72" alt="">

# Baak

**Connect what your system does to what you change.**

A shared, source-linked knowledge base for developers and their coding agents.

[![Release][release-badge]](docs/releases/v0.12.1.md)
[![CI][ci-badge]][ci]
![Rust][rust-badge]
![MCP][mcp-badge]
[![License][license-badge]](LICENSE)

[How it works](#-how-it-works) · [Get started](#-get-started) · [Agents](#-connect-your-agents) ·
[Documentation](#-documentation) · [Português (Brasil)](README.pt-BR.md)

<p>
  <img src="docs/assets/graph-en.webp" width="100%" alt="Baak graph showing how checkout connects to payment, order, refund, and retry logic">
  <br>
  <em>A sample checkout system in the Baak web viewer</em>
</p>

</div>

---

## 💡 What Baak is

Coding agents start every session from zero. They read the same files again, miss the decision made last month and
leave what they learned in a closed chat.

Baak, a *Base of AI-Assisted Knowledge*, keeps that knowledge in one place:

- 🧠 **Agents check it before exploring** the code and record what they found when they finish.
- 🔗 **Every fact points to its source.** When the source changes, the fact is marked for review.
- 👀 **You see the same thing they do**, in a web viewer with the graph, the changes and visual explanations.

> [!NOTE]
> In Dutch, a *baak* is a beacon: the mark that tells ships where they are.

## 🧩 How it works

```mermaid
flowchart LR
    sources["📄 Sources<br/><sub>code, tests, docs, Git</sub>"]

    subgraph baak["Baak"]
        graph_["Knowledge graph<br/><sub>what the system does</sub>"]
        spec["Spec<br/><sub>what it should do</sub>"]
        change["Change<br/><sub>how that will evolve</sub>"]
        canvas["Canvas<br/><sub>visual explanation</sub>"]
        graph_ --> change
        spec --> change
        change -->|archive| spec
        graph_ --> canvas
    end

    agents["🤖 Coding agents"]
    people["🧑‍💻 Developers"]

    sources --> graph_
    agents <-->|MCP or CLI| baak
    people <-->|web viewer| baak
```

| Piece | What it holds |
|---|---|
| **Knowledge graph** | Components, dependencies, business rules and decisions, each linked to its source |
| **Spec** | The behavior the product must have today, with scenarios |
| **Change** | A versioned proposal to change that behavior, with tasks, scenarios to check and evidence |
| **Canvas** | A visual explanation linked to the graph, for flows and architecture |

### See it in a real change

Baak's own project selector needed a lighter API response without breaking existing callers. The
[Change walkthrough](docs/demo-project-selector.md) rebuilds that shipped change on your machine: follow the dependency
from the browser to the API, read the scenarios and see the two HTTP checks recorded as evidence.

<p align="right"><a href="#baak">↑ back to top</a></p>

## 🚀 Get started

### Install the app

The installer brings the app, the local service and the `baak` command. You don't need Rust or Node.js.

| System | File |
|---|---|
| Debian 12+, Ubuntu 22.04+ | `.deb` |
| Fedora | `.rpm` |
| Windows 10 and 11 | `.exe` |
| macOS 11+ | `.dmg` |

Follow the [installation guide](docs/install.en.md), open **Baak** and use **Choose folder** to create a project from
your code.

> [!IMPORTANT]
> The installers are not signed yet, so Windows and macOS show a warning the first time. The guide explains
> [how to open them](docs/install.en.md#unsigned-installers).

### Or run it from the source

You need **Rust 1.89+** and **Node.js 22+**.

```sh
# 1. Clone the repository
git clone https://github.com/imrafaeldev/baak.git
cd baak

# 2. Build the web viewer and the command
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli

# 3. Create a project and start the server
target/debug/baak project create baak --root . --database-url sqlite:baak.db
target/debug/baak serve --database-url sqlite:baak.db
```

Open [127.0.0.1:7420](http://127.0.0.1:7420), create your viewer account, and select **baak**. The server stores the
account in `viewer-auth.json` in the Baak configuration directory and verifies passwords with Argon2id. First access
also applies to installations that previously set `BAAK_AUTH_USER` and `BAAK_AUTH_PASSWORD`. Project data stays in
`baak.db`, a local SQLite file that Git ignores.

When the server listens on the network or has `BAAK_ALLOWED_HOSTS` set, enter the setup code printed in the server log.
Open the setup page on the server itself or over HTTPS. For local development, `BAAK_AUTH_MODE=off` skips sign-in on a
loopback listener with no extra allowed hosts.

<p align="right"><a href="#baak">↑ back to top</a></p>

## 🤖 Connect your agents

Baak works with **Claude Code**, **Codex**, **Cursor** and **OpenCode**. In the app, use **Connect agents…** in the tray
menu. In the terminal:

```sh
baak install --dry-run   # shows what would change
baak install             # registers the MCP server, the skill and the hooks, with a backup
```

`baak uninstall` undoes it. The [quickstart](docs/quickstart.en.md) covers a build from the source and how to check the
connection.

Use these workflows to investigate, implement and review a change. Reviews also work without a Change.

| Flow | Use it to |
|---|---|
| `baak:explore` | Investigate and discuss an idea without changing code |
| `baak:propose` | Create the Change, with its tasks and a Canvas |
| `baak:apply` | Implement the tasks, delegating each one to an agent |
| `baak:review` | [Review local Git changes](docs/engineering-review.md) with the graph and Specs in **Work → Reviews** |
| `baak:verify` | Record the evidence, scenario by scenario |
| `baak:archive` | Conclude the Change and update the Specs |
| `baak:config` | Choose the models and efforts for each agent |

> [!TIP]
> The flows become commands in your agent after you choose the models in `baak config open` and
> [apply the profiles](docs/operations.en.md#agents-and-mcp).

## 📚 Documentation

| | Document | Read it to |
|---|---|---|
| ⭐ | [Quickstart](docs/quickstart.en.md) | Create a project and connect the first agent. **Start here** |
| 📦 | [Installation](docs/install.en.md) | Install the app on Linux, Windows or macOS |
| 🔧 | [Operations](docs/operations.en.md) | Configure agents, SQLite, PostgreSQL or Turso, and offline use |
| 🔎 | [Change walkthrough](docs/demo-project-selector.md) | Follow a real change from start to finish |
| 🧪 | [Context and evidence](docs/contexto-baak.md) | Understand context, evidence and benchmarks (in Portuguese) |
| 🌎 | [Languages](docs/i18n.en.md) | Change the language, or work on a translation |
| 📝 | [Release notes](docs/releases/v0.12.1.md) | See what is new and how to install |

## 🏗️ Inside the repository

<details>
<summary><kbd>Folders and crates</kbd></summary>

<br>

```text
baak/
├── apps/
│   ├── web/            # web viewer, installable and with offline editing (React)
│   └── desktop/        # desktop app and installers (Tauri)
├── crates/
│   ├── baak-core/      # domain model and validation
│   ├── baak-store/     # SQLite, Turso and PostgreSQL
│   ├── baak-engine/    # use cases, search and context
│   ├── baak-server/    # HTTP API and web viewer host
│   ├── baak-mcp/       # MCP server for agents
│   ├── baak-legacy/    # import of the old JSON format
│   └── baak-cli/       # the baak command
├── skills/baak/        # what agents read to use Baak
├── scripts/            # checks, demo and benchmarks
└── docs/               # guides and release notes
```

</details>

Before sending a change, read [`AGENTS.md`](AGENTS.md) and run the checks:

```sh
python3 scripts/private_names.py --install   # once per clone
cargo test --locked --workspace
python3 scripts/doc_links.py
```

> [!CAUTION]
> This repository is public. Names of real clients, companies or projects never go into code, tests, docs or commits.

---

<div align="center">

<sub>[MIT](LICENSE) © 2026 · Made by <b><a href="https://lvitecnologia.com">LVI Tecnologia</a></b> 🧡</sub>

<a href="#baak">↑ back to top</a>

</div>

[release-badge]: https://img.shields.io/badge/release-0.12.1-4C8DFF
[ci-badge]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml/badge.svg?branch=main
[ci]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml
[rust-badge]: https://img.shields.io/badge/Rust-1.89+-B7410E?logo=rust&logoColor=white
[mcp-badge]: https://img.shields.io/badge/MCP-server-8A2BE2
[license-badge]: https://img.shields.io/badge/license-MIT-555

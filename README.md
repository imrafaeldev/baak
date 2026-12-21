<p align="center">
  <img src="apps/web/public/icon-192.png" width="80" height="80" alt="">
</p>

<h1 align="center">Knowledge Base</h1>

<p align="center">A knowledge graph for coding agents.</p>

<p align="center">
  <strong>English</strong> · <a href="README.pt-BR.md">Português (Brasil)</a>
</p>

Baak gives agents a shared place to record what they learn about a codebase and
retrieve it in later sessions. Use the Rust CLI or MCP server to work with
knowledge, and the React web app to explore projects, graphs, and canvases.

## What you can do

- **Give agents project context.** Retrieve relevant facts, relationships, and
  source references through MCP or the CLI.
- **Keep track of where facts came from.** Attach file evidence and review
  context alerts when the underlying source changes.
- **Explore the graph in the browser.** Search project knowledge and follow
  relationships across nodes.

## Run locally

Install **Rust 1.88+** and **Node.js 22+**, then run these commands from the
repository root.

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli

target/debug/baak project create knowledge-base --root . --database-url sqlite:knowledge-base.db
target/debug/baak serve --database-url sqlite:knowledge-base.db
```

Open [127.0.0.1:7420](http://127.0.0.1:7420) and select **knowledge-base**.
The commands create a local SQLite database in the repository directory.

## Documentation

- [Connect Codex and record your first fact](docs/quickstart.en.md)
- [Context, evidence, and benchmarks (Português)](docs/contexto-baak.md)
- [Setup, databases, and offline use (Português)](docs/operacao.md)

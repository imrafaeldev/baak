<p align="center">
  <img src="apps/web/public/icon-192.png" width="56" height="56" alt="">
</p>

<h1 align="center">Knowledge Base</h1>

<p align="center">Give coding agents a shared memory of your codebase.</p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="docs/quickstart.en.md">Connect Codex</a> ·
  <a href="README.pt-BR.md">Português (Brasil)</a>
</p>

<p align="center">
  <img src="docs/assets/graph-en.webp" width="100%" alt="Baak graph showing how checkout connects to payment, order, refund, and retry logic">
  <br>
  <sub>A sample checkout system in the Baak web viewer</sub>
</p>

Baak is a knowledge graph for coding agents. Record and retrieve what agents
learn through the Rust CLI or MCP, then explore it in the React web app.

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

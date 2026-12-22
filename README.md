<p align="center">
  <img src="apps/web/public/icon-192.png" width="56" height="56" alt="">
</p>

<h1 align="center">Baak</h1>

<p align="center">Connect what your system does to what you change.</p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="docs/demo-project-selector.md">See a Change walkthrough</a> ·
  <a href="README.pt-BR.md">Português (Brasil)</a>
</p>

<p align="center">
  <img src="docs/assets/graph-en.webp" width="100%" alt="Baak graph showing how checkout connects to payment, order, refund, and retry logic">
  <br>
  <sub>A sample checkout system in the Baak web viewer</sub>
</p>

Baak is an engineering knowledge platform for teams using coding agents.
It gives developers and coding agents a shared view of how software works,
what a change should do, and what evidence supports the result.

The knowledge graph connects components, dependencies, business rules and
decisions to their sources. A Spec records expected behavior. A versioned
Change describes how that behavior should evolve and gives the team
scenarios to check. Developers can explore the graph and read
source-linked explanations in Canvas. Agents can investigate, update
records and report results through the CLI or MCP while working in their
own coding environments.

## See it in a real change

Baak's own project selector needed a lightweight API response while keeping
the full response for existing callers. The [Change walkthrough](docs/demo-project-selector.md)
recreates that shipped change in a local demo. Follow the dependency from
the browser to the API, inspect the acceptance scenarios, and see the
results of two HTTP checks attached to the Change.

## Run locally

To use Baak without building it, [download the installer](docs/install.en.md) for Debian,
Fedora, Windows or macOS. To run it from the source:

Install **Rust 1.89+** and **Node.js 22+**, then run these commands from the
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

- [Connect a coding agent](docs/quickstart.en.md) · [Agent integrations and MCP](docs/operations.en.md#agents-and-mcp)
- [Setup, databases, and offline use](docs/operations.en.md)
- [Languages, glossary, and translation checks](docs/i18n.en.md)
- [Context, evidence, and benchmarks (Português)](docs/contexto-baak.md)
- [Release notes](docs/releases/v0.5.0.md)

## License

[MIT](LICENSE) © 2026 [LVI Tecnologia](https://lvitecnologia.com)

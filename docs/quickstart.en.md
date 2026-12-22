# Getting started with Baak

[Back to the README](../README.md) · [Português (Brasil)](quickstart.pt-BR.md)

Baak is a knowledge graph for agents, with a command-line interface, an MCP
server, and a web application. This guide starts with a local SQLite database.

## Build and start

Install Rust 1.89 or later and Node.js 22 or later. From the repository root,
build the web application and the CLI:

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli
```

Create a project and start the server:

```sh
DB_DIR="$(mktemp -d)"
DB_URL="sqlite:$DB_DIR/example.db"
printf 'SQLite file: %s\n' "$DB_DIR/example.db"
BAAK_LANG=en-US target/debug/baak wizard
```

In the wizard, choose `sqlite`, enter the path printed by `printf`, leave agent
profiles unchanged, and confirm. Then create the project and start the server:

```sh
target/debug/baak project create example --root "$DB_DIR"
target/debug/baak serve
```

Open <http://127.0.0.1:7420> and select the `example` project. The web interface
uses the English setup preference. Keep `DB_URL` available when connecting an
MCP client to this project. Keep the SQLite file while the MCP registration
points to it.

## Connect Codex

From the repository root, preview the integration changes before applying them:

```sh
BAAK_LANG=en-US target/debug/baak install --targets codex --project example \
  --database-url "$DB_URL" --dry-run
```

To register the MCP server, skill, and hooks, run the same command without
`--dry-run`. The installer preserves an existing user-managed `baak` entry and
reports the result. Start a new Codex session so it loads the MCP registration.
In Codex, ask it to check the MCP connection and call `baak_context` with project
`example` and a short query. The response should identify the project context.

Ask Codex to record this example fact in project `example` using `baak_record`:

> The example project has a knowledge graph.

Ask it to call `baak_context` for that fact. Then open the project's Search page
and search for a distinctive phrase from the fact. The fact's content remains
exactly as entered. The web interface can also be used to inspect the result.

If Codex cannot connect, check the installer output for a preserved existing
registration, check that the executable and database paths still exist, and
start a new Codex session after correcting the configuration. To exercise the
MCP protocol independently with a disposable database, run:

```sh
python3 scripts/test_i18n_mcp.py target/debug/baak
```

The command uses a separate disposable SQLite file and synthetic fact, checks
the MCP handshake, tool list, record and context calls, then confirms that the
web search returns the same fact.

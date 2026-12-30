# Contributing to Baak

Thank you for helping. Bug reports, ideas, documentation and code are all welcome, in English or Portuguese.

- [Report a bug or suggest something](#report-a-bug-or-suggest-something)
- [Build from the source](#build-from-the-source)
- [Before sending a change](#before-sending-a-change)
- [Where things are](#where-things-are)
- [Documentation](#documentation)

## Report a bug or suggest something

Look for a similar [issue](https://github.com/imrafaeldev/baak/issues) first, then
[open one](https://github.com/imrafaeldev/baak/issues/new/choose). For a bug, include your system, the output of
`baak --version` and the steps to see it. For a security problem, follow [SECURITY](SECURITY.md) instead of opening an issue.

For a large change, open an issue before writing code, so we can agree on the direction.

## Build from the source

You need **Rust 1.89+**, **Node.js 22+** and **Python 3**.

```sh
git clone https://github.com/imrafaeldev/baak.git
cd baak
python3 scripts/private_names.py --install   # once per clone

npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli
```

To run your build next to an installed Baak, use another port and a database of its own:

```sh
export BAAK_CONFIG_DIR="$(mktemp -d)"
export BAAK_AUTH_MODE=off   # no sign-in, only for local development
target/debug/baak --database-url sqlite:dev.db project add .
target/debug/baak --database-url sqlite:dev.db serve --addr 127.0.0.1:7430
```

Open <http://127.0.0.1:7430>. To see it with data, run the sample shop with your build:

```sh
python3 scripts/demo_shop.py --baak target/debug/baak
```

For the desktop app and its installers, see [Build the installers](docs/install.en.md#build-the-installers).

### Access to the viewer

Without `BAAK_AUTH_MODE=off`, the first visit creates the viewer account. It is stored in `viewer-auth.json` in the configuration
directory, with the password hashed with Argon2id. When the server listens on the network or has `BAAK_ALLOWED_HOSTS` set, enter the
setup code printed in the server log, on the server itself or over HTTPS. `BAAK_AUTH_MODE=off` only works on a loopback listener with
no extra allowed hosts.

## Before sending a change

1. Create a branch and keep the change about one subject.
2. Add or update a test when the behavior changes.
3. Run the checks of what you touched:

```sh
cargo test --locked --workspace              # Rust
npm --prefix apps/web run typecheck          # web app
python3 scripts/i18n_check.py --check        # texts of the server and the command
npm --prefix apps/web run test:i18n          # texts of the web app
python3 scripts/doc_links.py                 # links of the documentation
```

4. Write the commit message in English, saying what changes and why.

Do not run `cargo fmt` on the whole workspace: it mixes unrelated lines into your change.

> [!CAUTION]
> This repository is public. Names of real clients, companies, projects or people never go into code, tests, docs, pictures or commits.
> Use a neutral shop: `shop`, `SHOP-123`, orders, payments. The rules are in [AGENTS.md](AGENTS.md).

## Where things are

```text
baak/
├── apps/
│   ├── web/            # viewer, installable and with offline editing (React)
│   └── desktop/        # desktop app and installers (Tauri)
├── crates/
│   ├── baak-core/      # domain model and validation
│   ├── baak-store/     # SQLite, Turso and PostgreSQL
│   ├── baak-engine/    # use cases, search and context
│   ├── baak-server/    # HTTP API and viewer host
│   ├── baak-mcp/       # MCP server for agents
│   ├── baak-legacy/    # import of the old JSON format
│   └── baak-cli/       # the baak command
├── skills/baak/        # what agents read to use Baak
├── scripts/            # checks, demos and benchmarks
└── docs/               # guides and release notes
```

## Documentation

Start with [the index](docs/README.md). Most guides exist in English and Portuguese: when you change one, change the other, or say in
the pull request that the translation is missing.

- `docs/reference.*.md` are generated. After changing a command or a tool, run
  `python3 scripts/gen_reference.py --baak target/debug/baak`.
- The video and the pictures of the README come from the sample shop. `scripts/record_demo.mjs` explains how to record them again.
- Translations of the screens are described in [Languages](docs/i18n.en.md#adding-or-changing-text).

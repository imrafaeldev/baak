# Operating Baak

[Back to the README](../README.md) · [Português (Brasil)](operacao.md)

- [Agents and MCP](#agents-and-mcp)
- [Initial setup](#initial-setup)
- [Managed PostgreSQL](#managed-postgresql-neon-and-supabase)
- [Load diagnostics](#load-diagnostics)
- [Accounts and roles in the viewer](#accounts-and-roles-in-the-viewer)
- [Read cache and offline use](#read-cache-and-offline-use)
- [Languages](i18n.en.md)

## Agents and MCP

Use `baak mcp` to start the MCP server over stdio. Run `baak --help` to see the
available commands. Help, messages and the skill follow the configured
language; see [Languages](i18n.en.md).

Local administration lives at `#/admin`, under **More → This installation**.
The old address `#/p/<project>/config` opens the same screen. It applies to the
machine, not to a project. The steps are separate:

1. **Register the MCP server:** `baak install` registers the server, the skill and
   the hooks in the harnesses, with a backup. `baak uninstall` undoes it.
2. **Test the connection:** `baak config open` opens the local panel on loopback.
   `baak config doctor` checks the applied configuration.
3. **Apply profiles:** choose models and efforts per role. Then run
   `baak config preview` and `baak config apply`. `baak config revert` undoes it.

## Initial setup

On first use without a configured database, `baak serve` shows the wizard in the
web interface automatically, even when the default SQLite file already exists
and is empty. A database with projects, or an explicit URL, goes straight to the
application. When the wizard finishes, the application opens with the chosen
database. Run the initial setup on the machine that runs Baak. After that, the
application can be reached over the network.

After `baak install` in an interactive terminal, the wizard can also run in the
CLI. To open it again, run `baak wizard`; to open the local panel directly, run
`baak wizard --web`. Non-interactive commands do not ask questions.

To use the terminal wizard in English, set the language before opening it:
`BAAK_LANG=en-US baak wizard`. The choice is saved in `setup.json` and carried to the
MCP integration when `baak install` registers the harness.

The wizard tests the connection before saving. For a new SQLite file, it checks
that the nearest existing parent directory is writable; the file and the
migrations are created when the database is opened. For a remote database in
the CLI, give the URL in `BAAK_SETUP_DATABASE_URL` and, when needed, the Turso
token in `BAAK_SETUP_DATABASE_TOKEN`; do not put credentials on the command line.
In the web interface, the example follows the selected database and the URL
stays visible while you edit it. The Turso token is typed in a masked field.

The chosen address and token are stored in `setup.json` in the user's private
configuration directory (`BAAK_CONFIG_DIR`, or `XDG_CONFIG_HOME/baak`, or
`~/.config/baak`), with mode 0600. The wizard refuses to save them inside a Git
repository. `--database-url` and `BAAK_DATABASE_URL` still take precedence over
this configuration. Switching databases **does not migrate data**.

The chosen profiles need all five roles filled in and must be applied to the
agent files of each harness. The wizard shows a preview before applying and
does not replace third-party files without permission. If a profile is left
pending, reopen `baak wizard --web`, complete it and apply it in the panel; then
select **Check profiles and finish**. While profiles are pending, the new
database does not become the active configuration. Configuring models does not
guarantee access to a model or provider. Neon and Supabase have not been
validated with real databases in this project yet; use only endpoints verified
in your environment.

## Managed PostgreSQL: Neon and Supabase

Set the PostgreSQL URL in `BAAK_DATABASE_URL` or in the Baak wizard. Use a database
dedicated to Baak and keep the credentials out of the repository and the command
line.

- **Neon.** Copy the URL from **Connect** and keep `channel_binding=require`.
  Use `sslmode=verify-full` to verify the certificate and the server name.
  Channel binding uses the PostgreSQL client with OpenSSL. To build on Linux,
  install the OpenSSL development files.
  [Connecting securely to Neon](https://neon.com/docs/connect/connect-securely)
- **Supabase.** In **Connect**, copy the direct URL or, on IPv4-only networks,
  the session-mode pooler URL. Use `sslmode=verify-full` and
  `sslrootcert=/path/to/certificate.cer` with the certificate from the dashboard.
  [Connecting to Postgres on Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)

```sh
export BAAK_DATABASE_URL='<secure-postgresql-url-from-the-provider>'
cargo run --locked -p baak-cli -- migrate
cargo run --locked -p baak-cli -- serve
```

Startup applies migrations and changes the given database; back it up before
using an existing database. A URL that points to another database does not
move data automatically. The `migrate` command hides the URL in its output.

**Validation status.** Migration, persistence and rollback were exercised on a
local PostgreSQL with `sslmode=verify-full`. Validation against the hosted Neon
and Supabase endpoints is pending. The shared Supabase pooler in transaction
mode does not accept the prepared statements Baak uses.
[Transaction mode limitations](https://supabase.com/docs/guides/database/connecting-to-postgres#transaction-mode-limitations)

### Opt-in tests on dedicated databases

Set `BAAK_TEST_NEON_DATABASE_URL` or `BAAK_TEST_SUPABASE_DATABASE_URL` in the
environment, without sharing their values, and run the matching command. For
Turso, also set `BAAK_TEST_TURSO_DATABASE_URL` and `BAAK_TEST_TURSO_DATABASE_TOKEN`:

```sh
cargo test -p baak-store postgres_backend::tests::neon -- --ignored
cargo test -p baak-store postgres_backend::tests::supabase -- --ignored
cargo test -p baak-store connection_tests::turso_dedicated_database -- --ignored
```

The tests apply migrations, create and remove a test project and check
persistence and rollback. A failure can leave test data behind. Use only
dedicated disposable databases, never production. The default suite does not
run these tests nor require provider credentials.

## Load diagnostics

The project picker uses `GET /api/projects?light=true` to show the projects
without waiting for the indicators; `GET /api/projects` keeps the full answer.
To investigate PostgreSQL latency, start the server with
`BAAK_LOG=baak_store=debug,baak_server=debug`. Read logs show the time waiting for the
pool (`pool_ms`), the query and fetch (`sql_ms`), decoding (`decode_ms`) and the
number of rows. The HTTP response build time (`response_ms`) includes the route
work and serialization, but not sending to the browser. `json_encode_us`
measures the final JSON encoding per request; it does not include building the
JSON values before it nor the network transfer. On the graph route,
`graph_value_us` also measures turning the graph into a JSON value. Logs do not
include query parameters.

## Where the repositories of a project live

A source such as `code:shop-wallet:README.md` is looked up in `<root>/shop-wallet`.
When the repositories sit together in a folder of the root, say which one:

```bash
baak project set-layout shop --repos-dir repos --docs-dir docs/handbook --platform "Shop platform"
```

`--docs-dir` and `--platform` are used by `baak seed`, which creates a node for each
repository and for each section of the documentation. The command replaces the
previous layout; without options, it goes back to the default.

## Code names in texts

Files, folders, functions, tables and constants mentioned in the project's texts
are set in code type and, when baak finds them, link to their definition. The
search runs `git grep` over the tracked files of the repositories up to three
levels below the project root; there is no index to refresh, and files outside
Git do not show up.

A located path becomes a label with just the file or folder name (`main.go` and
other common names keep their parent folder). The full path is still there in
copied text, in the link tooltip and in the panel. Paths baak cannot find are
shown in full.

The panel shows the place, the GitHub or GitLab link and what the graph knows
about the file. The code excerpt follows the source preview rule: it is only
sent when the server listens on loopback. `BAAK_FONTES_REMOTAS=1` allows it
otherwise; use it only if everyone who can reach the server may read the code.

## References and structure in texts

Cards, pull requests, commits, routes, tables, requirements, rules (`RN-05`) and
acronyms mentioned in texts open a panel with what baak knows about them. There is
nothing to configure:

- the address of the cards comes from the Jira or Linear links already recorded
  as sources;
- the repository of a pull request comes from the sources and from the `origin` of
  the local repositories. A number without a repository only becomes a link when a
  single repository fits;
- the explanation of an acronym comes from the node whose title starts with it,
  such as "GMV (gross merchandise value)", or that has it as an alias. Without a
  node, a general glossary of technical acronyms applies;
- the explanation of a rule comes from the line of code that defines it, and
  follows the excerpt rule: only on loopback or with `BAAK_FONTES_REMOTAS=1`.

The screen also organizes what is already written, without changing the recorded
text: labels such as "Cause:" become blocks, enumerations become lists, caveats
are gathered at the top and fragments repeated across scenarios show once.
`SHALL`, `MUST` and `DEVE` show as one word, in the screen language; the original
stays in the tooltip. The skill guide `escrita.md` tells agents how to write for
this.

## Record and review on screen

- **First record.** In an empty project, Home offers to create a node, connect an
  agent or see an example. A node asks for title, summary and source. The
  identifier comes from the title and can be changed before saving.
- **Knowledge review.** The queue is under **Activity**. Open an item, check the
  source and record the decision, with a note if you like. The write carries the version the
  screen showed: if another person or an agent changed the item meanwhile, the
  server refuses it and the screen shows the new version to compare. This write
  needs a connection. The terminal path is still available.
- **State of a canvas.** Search, Library and the reader show two separate facts:
  the version of the text and how many supporting nodes need checking.
- **Requests to the agent.** A copied request carries a code, such as
  `pedido-1a2b3c4d`. The agent repeats it in the note of the canvas revision, and
  Home shows the request as done once it finds the code. Tracking stays in this
  browser and does not keep the text of the request.

## Accounts and roles in the viewer

The first account created in the viewer manages the others. Each person has a role:

| Role | What it does |
|---|---|
| `reader` | Sees everything and changes nothing |
| `writer` | Also changes the projects: facts, reviews, Changes, saved queries |
| `admin` | Also manages the accounts and the database connections |

On screen, open the account button at the top right. In a terminal of the machine that serves the viewer:

```sh
baak accounts add rita --role reader     # shows a generated password, only once
baak accounts role rita writer
baak accounts password rita              # generates another password and ends their sessions
baak accounts remove rita
```

To choose the password, use `--password-stdin`: it never goes in the arguments. Changing a role, resetting a password or removing
someone takes effect on the next request, without restarting the server. Each person can change their own password on screen. The
first account is always `admin` and cannot be removed.

**The role protects the viewer, not the database.** Whoever has the URL and the token of the database writes from the terminal or
through an agent, without going through the accounts. To prevent that, give people the address of the viewer and not the database
credentials, or create a read-only user in the database itself. The account name does not authenticate the MCP server either.

The accounts live in `viewer-auth.json` in the configuration folder, with Argon2 password hashes. An earlier version of Baak opens
this file, but only recognizes the first account.

## Read cache and offline use

To use the editor, open a project in the PWA and select **Edit → Download to
edit offline**. The projects screen also offers **Make available offline**. The
first download needs a connection. Install or open the PWA over HTTPS or
localhost so the service worker can run. Come back on the same origin.

- Use **New edit** or open the inspector of a node or edge. The form keeps the
  draft on the device and allows undo and redo during the session. A node has
  its own fields for tags, aliases and sources. Blocks and contracts use JSON,
  which is also available as an advanced mode.
- **Save locally** writes the operation to IndexedDB. The list shows pending
  items, conflicts and errors that need fixing. **Export pending edits** saves a
  JSON file with the draft and the queue. The file can contain private data.
- You can edit nodes, edges, tags, aliases, sources, domains, canvases, tasks,
  measurements and Changes, and register metrics. Invalidating a node or edge
  keeps its history. Closing a task and cancelling a Change also follow the
  engine rules.
- Specs change through the deltas of the contract. In **Change flow**, check
  the revision before recording a human decision. Flow actions use the
  revision, hash and state the user saw. Approval requires identification and
  explicit confirmation. A Change can conclude without approval or
  verification: they are records, and the screen shows what is missing.
- Reopen the project online to finish sending. The tab receives notices over
  SSE, polls the server every 30 seconds and retries after failures.
  Independent operations go in batches; dependent ones wait for confirmation.
  If two clients change the same field to different values, choose the version
  you want. Other changes are merged automatically. A concurrent removal or an
  ID collision requires reviewing the record.
- **Sign out** turns off offline reopening and removes the copies without
  pending work. Copies with a queue or a draft stay on the device for the same
  account. Protection depends on the browser profile. Clearing site data or
  losing the device can destroy changes not yet confirmed.

Local storage keeps the confirmed version apart from the edits. Text search
runs in a Web Worker and may order results differently from the server. The
copy includes the current canvases and up to 10,000 initial journal entries.
Derived reports, such as the Home totals, may reflect the last download. Use
**Update offline copy** to refresh them. The PWA does not download every source
file nor the full revision history.

### Server

Migration 3 creates a per-database identity and the read generation. Migration
4 creates ordered per-project events, operation receipts and device positions
in SQLite and PostgreSQL. Triggers record engine writes, including CLI and MCP.
The endpoints live under `/api/projects/{project}/sync/` and include `status`,
`pull`, `events`, `push` and `ack`. Writes require an origin matching the host,
the `X-Baak-Sync: 1` header and the configured session. The server keeps events
for 30 days and receipts for 90 days, cleaning up on ack. An expired cursor
requires a new copy and keeps the queue. A resend uses the same ID and content
to recover the receipt of an interrupted send.

The HTTP cache keeps up to 32 MiB of JSON in memory. For PostgreSQL and Turso,
the second level uses SQLite in `$XDG_CACHE_HOME/baak/http/responses.sqlite` or
`~/.cache/baak/http/responses.sqlite`. The content limit is 128 MiB and 1,024
entries. Use `BAAK_READ_CACHE_PATH` to choose another private file, or an empty
string to turn the disk level off. Search queries stay in memory.
`BAAK_SEARCH_CACHE_MIB` sets the estimated budget of the search indexes (512 MiB
by default). The `X-Baak-Read-Cache` header reports `miss`, `memory` or `sqlite`.
Responses carry an ETag and accept If-None-Match. Cached answers are kept per
language (`x-baak-locale`).

The server reuses the check of the remote revision for up to 750 ms. A PWA push
or pull invalidates it. Home, Changes and search also use one-minute windows.
The first search builds the project index and can be much slower than the next
ones.

### Validation

Run from the repository root, with Playwright's Chromium installed.

```sh
cargo test --workspace
cargo build -p baak-cli
npm --prefix apps/web run build
apps/web/node_modules/.bin/vitest run --root apps/web
node apps/web/tests/offline.mjs
```

The browser test creates a temporary SQLite database, uses a free local port
and checks offline reload, concurrent editing, per-field resolution,
dependencies and a lost answer after the write. See the
[performance measurements](../apps/web/tests/performance.md).

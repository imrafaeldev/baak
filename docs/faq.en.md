# Frequently asked questions

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](faq.pt-BR.md)

## Privacy

### Does my code or data leave my computer?

By default, no. The service runs on your machine and answers only on it. Projects are kept in a SQLite file in your home folder.
Baak has no online account and sends no usage data to us.

Data goes elsewhere when you choose it:

- you use a PostgreSQL or Turso database hosted by someone else;
- you turn on embeddings with an external address, which also needs `BAAK_EMBEDDINGS_REMOTO=1`;
- you open the service to your network.

Your coding agent is a separate program. What it reads from Baak follows the privacy terms of that agent and its model.

### What does Baak count about usage?

It counts which facts were returned, read and used, to show the health of the graph. The counts stay in your own database.
`BAAK_TELEMETRY=0` turns them off.

### Can secrets end up in the graph?

Agents are told not to record them, and Baak refuses a write that looks like a secret unless a person confirms it. No filter
catches everything, so treat the database as you treat your source code.

### Where are my files?

In `.local/share/baak` (data) and `.config/baak` (settings) in your home folder, on every system. Copy the first one to make a
backup, with Baak closed.

## Use

### Do I have to record everything by hand?

No. After you connect an agent, it consults Baak before exploring and records what it found at the end of a task. You review
what matters in the viewer.

### Is there a cost?

Baak is free and open source, under the MIT license. Your agent has its own cost, and what it reads from Baak counts as context
like any other text.

### Does it save tokens?

It can, because the agent receives a short briefing instead of reading the same files again. We do not publish a saving:
the [measurements we have](context-and-evidence.en.md#first-stage-trial) compare versions of Baak, not a session with and without it.
You can [measure it with your agent](measuring-with-and-without-baak.en.md): the report shows right answers, time and tokens in both cases.

### Which agents work?

Claude Code, Codex, Cursor and OpenCode have an automatic setup. Any other MCP client can start `baak mcp` over stdio. See the
[quickstart](quickstart.en.md#3-connect-your-agent).

### Can I use it with a language other than Go, Rust or TypeScript?

Yes. Facts cite files and lines of any language. Only the optional extraction depends on the format.

### Can a team share a project?

Yes, with a shared PostgreSQL or Turso database. Each person runs Baak on their machine, pointing to it. Neon and Supabase have
not been validated with real databases yet. See [operations](operations.en.md#managed-postgresql-neon-and-supabase).

People who only need to look things up can use someone else's viewer, with a
[reader account](operations.en.md#accounts-and-roles-in-the-viewer).

### Does it work offline?

Yes. The service is local, and the viewer can also [keep a copy to edit offline](operations.en.md#read-cache-and-offline-use).

## Installation

### Why does the system warn about the installer?

The installers are not signed with a paid certificate yet. The [installation guide](install.en.md#unsigned-installers) shows how
to open them, and `SHA256SUMS.txt` in each release lets you check the file.

### How do I change the language?

Use the palette button at the top right, then **Idioma** or **Language**. For the terminal and the agents, see
[Languages](i18n.en.md#choosing-the-language).

### How do I remove it?

Run `baak uninstall` to take Baak out of the agents, then remove the app as any other. Your data stays until you delete the folders
[above](#where-are-my-files).

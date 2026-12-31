# Quickstart

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](quickstart.pt-BR.md)

In a few minutes you install Baak, connect your coding agent, record one fact about your project and see what happens when
the code behind it changes.

- [1. Install and open](#1-install-and-open)
- [2. Choose a folder](#2-choose-a-folder)
- [3. Connect your agent](#3-connect-your-agent)
- [4. Record the first fact](#4-record-the-first-fact)
- [5. Recover it in a new session](#5-recover-it-in-a-new-session)
- [6. Change the code](#6-change-the-code)
- [The same path in the terminal](#the-same-path-in-the-terminal)
- [If you already write decisions down](#if-you-already-write-decisions-down)
- [Next steps](#next-steps)

## 1. Install and open

Download the installer for your system from the [latest release](https://github.com/imrafaeldev/baak/releases/latest) and open
**Baak**. The [installation guide](install.en.md) has the steps for each system and what to do about the warning of an
unsigned installer.

The first screen creates a **local account**, which protects the viewer on this computer. The user name and password stay on
your machine.

> [!NOTE]
> Up to version 0.12.1 the first screens open in Portuguese. After it, they follow your browser and have a language picker.
> *Criar conta* is **Create account**, *Usuário* is **User**, *Senha* is
> **Password** and *Confirme a senha* is **Confirm the password**. Once inside, use the palette button at the top right and
> pick **English** under **Idioma**.

## 2. Choose a folder

Use **Choose folder** (*Escolher pasta*) and pick the folder of your code. Baak creates a project with its name and does not
change your files. A new project starts empty: it grows as you and your agents record what you learn.

## 3. Connect your agent

In the tray menu, use **Connect agents…**. Or, in the terminal:

```sh
baak install --dry-run   # shows which files would change
baak install             # registers Baak in the agents found on this computer
```

Both work for Claude Code, Codex, Cursor and OpenCode, and keep a backup of each file they change. To pick only some, add
`--targets claude,codex`.

Then **start a new session** of the agent. Open sessions only see Baak after a restart.

- **Codex** asks you to approve the new hooks once, in `/hooks`.
- **Cursor** gets the tools and the skill. It has no session hooks, so ask it to use Baak when it matters.

To check the connection, run `baak doctor`.

## 4. Record the first fact

In a session opened in the folder of your project, paste this:

> Find one business rule in this project that you can confirm in the code. Record it in Baak with the file and the lines as
> its source, and tell me the id.

Open the project in Baak and look at the graph: the rule is there, with the link to the code.

## 5. Recover it in a new session

Close the agent, open a new session in the same folder and ask about the subject of the rule:

> Before you open any file, what does Baak know about *subject of the rule*?

The answer should bring the rule and its source.

## 6. Change the code

Edit one of the lines the rule cites, then check the sources:

```sh
baak verify-sources
```

The rule becomes **suspect**. In the graph it shows a warning, and the next time an agent asks about the subject it comes apart,
as something to confirm before trusting. Ask the agent to review it: it compares the rule with the code and records the
outcome. Undo your edit when you are done.

## The same path in the terminal

You don't need an agent to see it work. In the folder of a Git repository, with a file of yours in place of
`src/charge.py`:

```sh
baak project add .
baak add-node --by me --type business-rule \
  --title "A retried payment charges once" \
  --summary "For 24 hours a repeated request returns the first charge." \
  --source code:workspace:src/charge.py:1-5
baak context "retry a payment"
```

Change one of those lines and run:

```sh
baak verify-sources
baak pending
```

The rule comes back as `suspect`, with the cause: `source changed: workspace:src/charge.py`.

`workspace` is the root of the project. When the project folder holds several repositories, use the name of the repository
instead.

## If you already write decisions down

`baak suggest` reads the decision records of the project (Markdown in folders named `adr`, `adrs`, `decisions` or `decision-records`) and prints
a batch with one fact for each. It writes nothing. Read the batch, remove what no longer holds, then record it:

```sh
baak suggest > batch.json
baak record --from-json batch.json --by me
```

## Next steps

- [Open the sample shop](../README.md#try-the-sample-shop) to see a project with history, Changes and a Canvas.
- [Learn the concepts](concepts.en.md): fact, source, Spec, Change, evidence and Canvas.
- [Turn on the `baak:*` flows](operations.en.md#agents-and-mcp) to propose, build and prove a change.
- [Something went wrong?](troubleshooting.en.md)

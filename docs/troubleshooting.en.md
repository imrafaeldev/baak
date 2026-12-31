# Troubleshooting

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](troubleshooting.pt-BR.md)

Start with `baak doctor`: it checks each agent and whether the service answers.

## The agent does not see Baak

1. Start a new session. A session that was already open does not load new tools.
2. Run `baak doctor`. If the agent shows `"mcp": "absent"`, run `baak install` again.
3. In **Codex**, open `/hooks` and approve the hooks of Baak.
4. In **Cursor**, there are no session hooks. Ask the agent to use Baak.
5. If you already had an entry called `baak` of your own, the installer keeps it. `baak install --force` replaces it.

## The agent uses the wrong project, or asks which one

Baak finds the project by the folder where the session is open. Open the agent inside the folder of the project, or check the
registered folders with `baak project list`. To register one, run `baak project add <folder>`.

## The answer of the context is empty

A new project starts empty, so this is expected until something is recorded. If there are facts, try the words used in their
titles, or `baak search`. `gaps` in the answer lists the terms that found nothing.

## A fact is suspect and I did not touch it

The file it cites changed, or it depends on another fact that became suspect. `baak pending` shows the cause of each one. Check
the source and record the outcome in **Activity**, or ask your agent to review it.

If everything became suspect after you changed branches, check that you are on the branch the facts describe before reviewing.

## The source was not found when recording

The path is read from the project root. In `code:workspace:src/charge.py:1-5`, `workspace` is the root itself. If the project folder
holds several repositories, use the name of the repository.

## `AUTHOR_MISSING` in the terminal

Every write needs an author. Add `--by <name>` or set `BAAK_AGENT`.

## The app opens in Portuguese

Use the palette button at the top right and pick **English** under **Idioma**. The account screens come before that button:
after version 0.12.1 they have a picker of their own, and for older versions the
[quickstart](quickstart.en.md#1-install-and-open) has their translation.

## I forgot the password of the viewer

Quit Baak, rename `viewer-auth.json` in `.config/baak`, in your home folder, and open Baak again to create another account. The
projects are not affected.

If the account still exists, there is no need to rename anything: run `baak accounts password <user>` and use the password it shows.

## The tray icon does not show up

GNOME only shows tray icons with the *AppIndicator* extension. Without it, open Baak again to bring the window back, and use the
menu of the app icon to quit.

## The service does not start

Another program may be using port 7420. A Baak that is already running is reused. The message on the screen gives the path of
the log. In the terminal, `baak serve --addr 127.0.0.1:7421` starts on another port.

## The system blocks the installer

See [unsigned installers](install.en.md#unsigned-installers).

## Still stuck?

[Open an issue](https://github.com/imrafaeldev/baak/issues/new/choose) with your system, the output of `baak --version` and
`baak doctor`, and what you expected. Remove private names and paths first.

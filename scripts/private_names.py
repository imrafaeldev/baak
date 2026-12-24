#!/usr/bin/env python3
"""Keeps private names (clients, their repositories, their task numbers) out of this public repository.

The names are never written here: they live in `<git dir>/info/private-names`, one case-insensitive regular
expression per line (`#` starts a comment), which no commit can carry and every worktree shares.

  --install       installs the hooks that block a commit, a commit message or a push with a private name
  --all           checks every tracked file (default)
  --staged        checks what the next commit adds
  --message FILE  checks a commit message
  --push REMOTE   checks the commits about to be pushed (reads the refs a pre-push hook gets on stdin)
"""
import os
import re
import shutil
import subprocess
import sys

MARK = "scripts/private_names.py"
HOOKS = {"pre-commit": "--staged", "commit-msg": '--message "$1"', "pre-push": '--push "$1"'}
SHIM = """#!/bin/sh
# Installed by {mark} --install
script="$(git rev-parse --show-toplevel)/{mark}"
[ -f "$script" ] || script="$(git rev-parse --path-format=absolute --git-common-dir)/hooks/private_names.py"
exec python3 "$script" {mode}
"""


def git(*args):
    out = subprocess.run(["git", "-c", "core.quotepath=off", *args], capture_output=True, check=True)
    return out.stdout.decode("utf-8", "replace")


def git_dir():
    return git("rev-parse", "--path-format=absolute", "--git-common-dir").strip()


def names_file():
    return os.path.join(git_dir(), "info", "private-names")


def load():
    try:
        lines = open(names_file(), encoding="utf-8").read().splitlines()
    except FileNotFoundError:
        lines = []
    rules = [line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#")]
    if not rules:
        sys.exit(
            f"nomes privados: a lista {names_file()} não existe ou está vazia.\n"
            "  crie o arquivo com uma expressão regular por linha; sem ela nada pode ser conferido"
        )
    return re.compile("|".join(f"(?:{rule})" for rule in rules), re.IGNORECASE)


def added(patch):
    """(place, text) of what a patch adds: lines, file names and, in a log, the commit messages."""
    place, inside, header = "", False, ""
    for line in patch.split("\n"):
        if line.startswith("\x01"):
            place, inside = f"commit {line[1:]}", False
        elif line.startswith("diff --git "):
            inside, header = True, line
        elif not inside:
            yield place, line
        elif line.startswith("new file mode "):
            # the only line that names an empty or a binary file being added
            yield header.split(" b/", 1)[-1], header
        elif line.startswith("+++ b/"):
            place = line[6:]
            yield place, place
        elif line.startswith(("rename to ", "copy to ")):
            yield line.split(" to ", 1)[1], line
        elif line.startswith("+"):
            yield place, line[1:]


def tracked():
    for path in git("ls-files", "-z").split("\0"):
        if path:
            yield path, path
            if os.path.isfile(path) and not os.path.islink(path):
                for number, line in enumerate(open(path, encoding="utf-8", errors="replace"), 1):
                    yield f"{path}:{number}", line


def pushed(remote, refs):
    for ref in refs:
        parts = ref.split()
        if len(parts) == 4:
            yield "ref", parts[2]
            if set(parts[1]) != {"0"}:
                log = ["log", "-p", "-U0", "-m", "--no-color", "--no-ext-diff", "--format=%x01%h%n%an%n%ae%n%B"]
                yield from added(git(*log, parts[1], "--not", f"--remotes={remote}"))


def install():
    hooks = os.path.join(git_dir(), "hooks")
    if subprocess.run(["git", "config", "core.hooksPath"], capture_output=True).stdout.strip():
        sys.exit("nomes privados: core.hooksPath já está definido; chame este script nos hooks dessa pasta")
    os.makedirs(hooks, exist_ok=True)
    for name in HOOKS:
        path = os.path.join(hooks, name)
        if os.path.exists(path) and MARK not in open(path, encoding="utf-8", errors="replace").read():
            sys.exit(f"nomes privados: {path} já existe e não é deste script; nada foi alterado")
    # for the worktrees whose branch does not have this script yet
    shutil.copyfile(os.path.abspath(__file__), os.path.join(hooks, "private_names.py"))
    for name, mode in HOOKS.items():
        path = os.path.join(hooks, name)
        with open(path, "w", encoding="utf-8") as out:
            out.write(SHIM.format(mark=MARK, mode=mode))
        os.chmod(path, 0o755)
    print(f"hooks instalados em {hooks}: {', '.join(HOOKS)}")


def main(argv):
    mode = argv[0] if argv else "--all"
    if mode == "--install":
        install()
        load()
        return 0
    private = load()
    os.chdir(git("rev-parse", "--show-toplevel").strip())
    if mode == "--all":
        texts = tracked()
    elif mode == "--staged":
        texts = added(git("diff", "--cached", "-U0", "--no-color", "--no-ext-diff"))
    elif mode == "--message" and len(argv) == 2:
        texts = (("mensagem do commit", line) for line in open(argv[1], encoding="utf-8", errors="replace"))
    elif mode == "--push" and len(argv) == 2:
        texts = pushed(argv[1], sys.stdin.read().splitlines())
    else:
        sys.exit(__doc__)
    found = [(place, match.group(0)) for place, text in texts if (match := private.search(text))]
    for place, name in found[:20]:
        print(f"{place}: nome privado {name!r}", file=sys.stderr)
    if found:
        print(
            f"nomes privados: {len(found)} ocorrência(s). Este repositório é público: use um exemplo neutro "
            '(uma loja, "shop-wallet", "SHOP-123").',
            file=sys.stderr,
        )
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

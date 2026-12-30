#!/usr/bin/env python3
"""Writes docs/reference.en.md and docs/reference.pt-BR.md from the help of `baak` and the tool list of its MCP server.

  python3 scripts/gen_reference.py [--baak target/debug/baak] [--check]

--check writes nothing and fails when the files are out of date with that `baak`.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

DOCS = Path(__file__).resolve().parents[1] / "docs"
TEXTS = {
    "en-US": {
        "file": "reference.en.md", "title": "Commands and MCP tools", "head": "[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](reference.pt-BR.md)",
        "intro": "Generated from `baak {version}` by `scripts/gen_reference.py`. Do not edit by hand.\n\n`baak <command> --help` shows every option. The output is JSON, except where the product of the command is text.",
        "commands": "Commands", "command": "Command", "does": "What it does", "inside": "Inside `baak {name}`", "tools": "MCP tools",
        "tools_intro": "`baak mcp` serves these {count} tools over stdio. Agents see the full description of each one, with its parameters.", "tool": "Tool",
        "sections": {"canvas_": "Canvas", "baak_change_": "Changes", "baak_spec_": "Specs", "baak_engineering_review_": "Engineering review", "baak_orchestrate_": "Orchestration", "baak_task": "Work items", "baak_config_": "Configuration", "": "Knowledge"},
    },
    "pt-BR": {
        "file": "reference.pt-BR.md", "title": "Comandos e ferramentas MCP", "head": "[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](reference.en.md)",
        "intro": "Gerado do `baak {version}` por `scripts/gen_reference.py`. Não edite à mão.\n\n`baak <comando> --help` mostra todas as opções. A saída é JSON, a não ser quando o produto do comando é texto.",
        "commands": "Comandos", "command": "Comando", "does": "O que faz", "inside": "Dentro de `baak {name}`", "tools": "Ferramentas MCP",
        "tools_intro": "`baak mcp` oferece estas {count} ferramentas por stdio. Os agentes veem a descrição completa de cada uma, com os parâmetros.", "tool": "Ferramenta",
        "sections": {"canvas_": "Canvas", "baak_change_": "Changes", "baak_spec_": "Specs", "baak_engineering_review_": "Revisão de engenharia", "baak_orchestrate_": "Orquestração", "baak_task": "Trabalhos", "baak_config_": "Configuração", "": "Conhecimento"},
    },
}


def cell(text):
    """One table cell; <x> would be read as HTML."""
    return re.sub(r"\s+", " ", text).strip().replace("|", "\\|").replace("<", "&lt;") or "—"


def sentence(text):
    """The first sentence, without breaking at 'e.g.' or inside parentheses."""
    depth = 0
    for i, char in enumerate(text):
        depth += (char == "(") - (char == ")")
        if char == "." and depth <= 0 and (i + 1 == len(text) or re.match(r"\s+[A-ZÀ-Ú'`]", text[i + 1:])):
            return text[:i + 1]
    return text


def table(first, second, rows):
    return "\n".join([f"| {first} | {second} |", "| --- | --- |", *(f"| `{name}` | {cell(text)} |" for name, text in rows)])


def reference(binary, lang, home):
    env = {key: value for key, value in os.environ.items() if not key.startswith("BAAK_")}
    env.update(BAAK_LANG=lang, BAAK_CONFIG_DIR=str(home / "config"), COLUMNS="1000", NO_COLOR="1")
    text = TEXTS[lang]

    def listing(*command):
        out = subprocess.run([binary, *command, "--help"], env=env, capture_output=True, text=True, check=True).stdout
        block = re.search(r"^(?:Commands|Comandos):\n(.*?)\n\n", out, re.S | re.M)
        found = re.findall(r"^  (\S+)(?: +(.*))?$", block.group(1), re.M) if block else []
        return [(name, about) for name, about in found if name != "help"]

    server = subprocess.Popen([binary, "mcp", "--database-url", f"sqlite:{home / 'reference.db'}"], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        hello = {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "reference", "version": "1"}}
        for message in ({"id": 1, "method": "initialize", "params": hello}, {"method": "notifications/initialized"}, {"id": 2, "method": "tools/list"}):
            server.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        server.stdin.flush()
        tools = next(reply["result"]["tools"] for reply in map(json.loads, server.stdout) if reply.get("id") == 2)
    finally:
        server.kill()
        server.wait()

    commands = listing()
    version = subprocess.run([binary, "--version"], env=env, capture_output=True, text=True, check=True).stdout.split()[1]
    parts = [f"# {text['title']}", text["head"], text["intro"].format(version=version), f"- [{text['commands']}](#{text['commands'].lower()})\n- [{text['tools']}](#{text['tools'].lower().replace(' ', '-')})",
             f"## {text['commands']}", table(text["command"], text["does"], commands)]
    for name, subcommands in ((name, listing(name)) for name, _ in commands):
        if not subcommands:
            continue
        parts += [f"### {text['inside'].format(name=name)}", table(text["command"], text["does"], [(f"{name} {sub}", about) for sub, about in subcommands])]
    parts += [f"## {text['tools']}", text["tools_intro"].format(count=len(tools))]
    sections = {prefix: [] for prefix in text["sections"]}
    for tool in tools:
        prefix = next(prefix for prefix in sections if tool["name"].startswith(prefix))
        sections[prefix].append((tool["name"], sentence(tool["description"])))
    for prefix in ["", *(prefix for prefix in sections if prefix)]:
        parts += [f"### {text['sections'][prefix]}", table(text["tool"], text["does"], sections[prefix])]
    return "\n\n".join(parts) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--baak", default=shutil.which("baak"), help="the baak command (default: the installed one)")
    parser.add_argument("--check", action="store_true", help="only compare")
    options = parser.parse_args()
    if not options.baak:
        parser.error("baak not found: use --baak")
    stale = []
    with tempfile.TemporaryDirectory(prefix="baak-reference-") as temp:
        for lang, text in TEXTS.items():
            page, path = reference(str(Path(options.baak).resolve()), lang, Path(temp)), DOCS / text["file"]
            if options.check:
                if not path.exists() or path.read_text(encoding="utf-8") != page:
                    stale.append(path.name)
            else:
                path.write_text(page, encoding="utf-8")
    if stale:
        sys.exit(f"Out of date: {', '.join(stale)}. Run python3 scripts/gen_reference.py")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Checks the links of the README files and docs/: relative files exist, #anchors match a heading, and the
repository paths quoted in backticks (scripts/, apps/, crates/, docs/, skills/) exist."""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)|href=\"([^\"]+)\"")
PATH = re.compile(r"`((?:scripts|apps|crates|docs|skills|\.github)/[^`\s*<>]+)`")


def slug(heading):
    text = re.sub(r"`|\*|_", "", heading.strip().lower())
    text = re.sub(r"[^\w\- ]", "", text, flags=re.UNICODE)
    return text.replace(" ", "-")


def anchors(path, cache={}):
    if path not in cache:
        found, seen = set(), {}
        in_code = False
        for line in open(path, encoding="utf-8"):
            if line.startswith("```"):
                in_code = not in_code
            if in_code:
                continue
            m = re.match(r"#{1,6}\s+(.*)", line)
            if m:
                base = slug(m.group(1))
                n = seen.get(base, 0)
                seen[base] = n + 1
                found.add(base if n == 0 else f"{base}-{n}")
        cache[path] = found
    return cache[path]


def main():
    files = sorted(glob.glob(os.path.join(ROOT, "README*.md")) + glob.glob(os.path.join(ROOT, "docs", "**", "*.md"), recursive=True))
    problems = []
    for doc in files:
        rel = os.path.relpath(doc, ROOT)
        text = open(doc, encoding="utf-8").read()
        prose = re.sub(r"```.*?```", "", text, flags=re.S)
        for m in LINK.finditer(prose):
            target = m.group(1) or m.group(2)
            if re.match(r"[a-z]+:", target) or target.startswith("//"):
                continue
            path, _, anchor = target.partition("#")
            dest = os.path.normpath(os.path.join(os.path.dirname(doc), path)) if path else doc
            if not os.path.exists(dest):
                problems.append(f"{rel}: link para arquivo inexistente: {target}")
                continue
            if anchor and dest.endswith(".md") and anchor not in anchors(dest):
                problems.append(f"{rel}: âncora inexistente: {target}")
        for m in PATH.finditer(prose):
            path = m.group(1).rstrip(".,;:")
            if not glob.glob(os.path.join(ROOT, path)):
                problems.append(f"{rel}: caminho citado não existe: {path}")
    for p in problems:
        print(p)
    if problems:
        return 1
    print(f"links ok em {len(files)} documentos")
    return 0


if __name__ == "__main__":
    sys.exit(main())

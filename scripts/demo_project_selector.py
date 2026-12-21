#!/usr/bin/env python3
"""Replay Baak's shipped lightweight project list in an isolated SQLite project."""

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "project-selector-demo"
CHANGE = "lightweight-project-selector"
BASELINE = "project-selector-baseline"
CANVAS = "project-selector-architecture"
CAPABILITY = "api/project-catalog"
REQUIREMENT = "project-list-response"
API_PATH = "crates/baak-server/src/routes/api.rs"
VIEW_PATH = "apps/web/src/views/home/ProjectsView.tsx"
API_SOURCE = f"code:workspace:{API_PATH}:130-160"
VIEW_SOURCE = f"code:workspace:{VIEW_PATH}"
VIEW = "module:project-selector"
API = "endpoint:project-catalog"

SCENARIOS = {
    "default-summary": {
        "id": "default-summary",
        "nome": "Preserve the default summary",
        "passos": [
            "WHEN a caller requests GET /api/projects without light",
            "THEN the response includes the project name and its node and canvas counts",
        ],
    },
    "light-list": {
        "id": "light-list",
        "nome": "Return a lightweight list on request",
        "passos": [
            "WHEN a caller requests GET /api/projects?light=true",
            "THEN the response includes the same project name and omits node and canvas counts",
        ],
    },
}


def scenario_ref(scenario):
    return f"{CAPABILITY}#{REQUIREMENT}#{scenario}"


def contract(change, title, scenarios):
    baseline = change == BASELINE
    return {
        "esquema": 1,
        "id": change,
        "titulo": title,
        "motivacao": "Retrospective reconstruction for an isolated demonstration.",
        "objetivo": "Provide a project list while preserving the existing summary response.",
        "escopo": ["Project catalog endpoint and web project selector"],
        "naoObjetivos": ["Changes to other endpoints or guarantees about external callers"],
        "design": (
            "Keep the default summary. Use the optional light query for the initial list."
            if not baseline else "The project list returns names and summary counts."
        ),
        "decisoes": [],
        "deltas": [{
            "id": "project-list-shape",
            "capacidade": CAPABILITY,
            "operacao": "adicionar" if baseline else "modificar",
            "requisito": REQUIREMENT,
            **({"nome": "Project list response"} if baseline else {}),
            "conteudo": {
                "enunciado": (
                    "The API MUST return project names and summary counts by default. "
                    "With light=true it MUST return project names without summary counts."
                    if not baseline else
                    "The API MUST return project names and summary counts by default."
                ),
                "cenarios": [SCENARIOS[name] for name in scenarios],
                "nos": [API],
                "fontes": [API_SOURCE],
            },
        }],
        "tarefas": [{
            "id": "check-response",
            "titulo": "Check the response against the acceptance scenarios",
            "escopo": ["crates/baak-server/src/routes/api.rs"],
            "cenarios": [scenario_ref(name) for name in scenarios],
            "criterios": ["Run a real HTTP check for each scenario and retain its result."],
        }],
    }


def seed_graph(baak):
    view_source = {"kind": "code", "repo": "workspace", "path": VIEW_PATH}
    api_source = {"kind": "code", "repo": "workspace", "path": API_PATH, "lines": [130, 160]}
    baak("record", "--from-json", "-", payload={"operations": [
        {"op": "create_node", "type": "module", "id": VIEW,
         "title": "Web project selector",
         "summary": "Requests the lightweight catalog and the full project summaries.",
         "sources": [view_source]},
        {"op": "create_node", "type": "endpoint", "id": API,
         "title": "GET /api/projects",
         "summary": "Returns full summaries by default and project metadata with light=true.",
         "sources": [api_source]},
        {"op": "link", "from": VIEW, "to": API, "type": "calls",
         "description": "The selector loads lightweight project metadata and summary counts separately.",
         "sources": [view_source, api_source]},
    ]})


def seed_canvas(baak):
    canvas = {
        "versao": 1,
        "titulo": "How the project selector loads its first list",
        "descricao": "The web selector uses the light response for project names and the default response for counts.",
        "nos": [VIEW, API],
        "fontes": [VIEW_SOURCE, API_SOURCE],
        "blocos": [
            {"id": "two-responses", "tipo": "visual", "padrao": "sequencia",
             "titulo": "One endpoint, two response shapes",
             "dados": {
                 "participantes": [{"id": "browser", "rotulo": "Project selector"},
                                    {"id": "api", "rotulo": "Project catalog API"}],
                 "mensagens": [
                     {"id": "light-request", "de": "browser", "para": "api",
                      "rotulo": "GET /api/projects?light=true", "natureza": "pedido"},
                     {"id": "light-response", "de": "api", "para": "browser",
                      "rotulo": "Project names and metadata", "natureza": "resposta"},
                     {"id": "full-request", "de": "browser", "para": "api",
                      "rotulo": "GET /api/projects", "natureza": "pedido"},
                     {"id": "full-response", "de": "api", "para": "browser",
                      "rotulo": "Project summaries with counts", "natureza": "resposta"},
                 ],
             }},
            {"id": "reading", "tipo": "markdown",
             "texto": "The sequence groups each request with its response. "
                      "The selector starts both queries independently. "
                      "This demo covers the selector and local HTTP contract. "
                      "Other consumers and timing are outside its coverage."},
            {"id": "dependency", "tipo": "grafo", "nos": [VIEW, API], "profundidade": 1},
        ],
    }
    baak("canvas", "validate", "--strict", "--from-json", "-", payload=canvas)
    baak("canvas", "create", "--id", CANVAS, "--from-json", "-", payload=canvas)


def probe(origin, scenario):
    path = "/api/projects?light=true" if scenario == "light-list" else "/api/projects"
    body = subprocess.check_output(["curl", "-fsS", "--max-time", "5", origin + path])
    projects = json.loads(body)
    project = next(project for project in projects if project["name"] == PROJECT)
    counts = ("nodes", "canvases")
    valid = (
        all(key not in project for key in counts) if scenario == "light-list"
        else all(type(project.get(key)) is int and project[key] >= 0 for key in counts)
    )
    if not valid:
        raise SystemExit(f"{path}: unexpected response shape: {project!r}")
    evidence = {key: project[key] for key in ("name", *counts) if key in project}
    print(f"PASS {path}: {json.dumps(evidence)}")


def replay_change(baak, origin, change, title, scenarios):
    revision = ("--revision", "1")
    baak("change", "create", "--from", "-", payload=contract(change, title, scenarios))
    if change == CHANGE:
        baak("change", "publish-canvas", change, *revision, "--narrative", "-", payload=[{
            "id": "walkthrough",
            "tipo": "markdown",
            "texto": "This Change reconstructs a shipped behavior for the demo. "
                     f"[Open the architecture Canvas](#/p/{PROJECT}/canvas/{CANVAS}) "
                     "to see how the selector uses both responses.",
        }])
    baak("change", "classify", change, "check-response", "--level", "simples",
       "--reason", "A local, read-only HTTP contract check.", *revision)
    baak("change", "start", change, *revision)
    for scenario in scenarios:
        baak("change", "evidence", change, *revision, "--scenario", scenario_ref(scenario),
           "--task", "check-response", "--environment", "local SQLite demo",
           "--source", API_SOURCE, "--run", "--", sys.executable, str(Path(__file__).resolve()),
           "--probe", origin, scenario)
    baak("change", "task", change, "check-response", "concluida", *revision)
    report = json.loads(baak("change", "verify", change, *revision))
    verified = report["verification"]
    if verified["resultado"] != "aprovado" or verified["resumo"]["aprovado"] != len(scenarios):
        raise SystemExit(json.dumps(report, indent=2))
    completion = json.loads(baak("change", "archive", change, *revision))
    if completion["state"] != "concluida":
        raise SystemExit(json.dumps(completion, indent=2))
    print(f"{change}: {len(scenarios)} HTTP scenarios verified and consolidated", flush=True)


def run_demo(baak_binary, port, check):
    with tempfile.TemporaryDirectory(prefix="baak-project-selector-") as temp:
        temp = Path(temp)
        env = {key: value for key, value in os.environ.items() if not key.startswith("BAAK_")}
        env.update(BAAK_CONFIG_DIR=str(temp / "config"), BAAK_LANG="en-US", BAAK_AGENT="project-selector-demo")
        database = [str(baak_binary), "--database-url", f"sqlite:{temp / 'demo.db'}"]
        if port == 0:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"

        def baak(*args, payload=None):
            result = subprocess.run(
                [*database, "--project", PROJECT, *args], cwd=temp, env=env,
                input=json.dumps(payload) if payload is not None else None,
                text=True, stdout=subprocess.PIPE,
            )
            if result.returncode:
                raise SystemExit(f"baak {' '.join(args)} failed:\n{result.stdout}")
            return result.stdout

        baak("project", "create", PROJECT, "--root", str(ROOT))
        seed_graph(baak)
        seed_canvas(baak)
        web = ROOT / "apps/web/dist"
        with (temp / "server.log").open("w+") as log, subprocess.Popen(
            [*database, "serve", "--addr", f"127.0.0.1:{port}", "--web", str(web)],
            cwd=temp, env=env, stdout=log, stderr=log,
        ) as server:
            try:
                for _ in range(50):
                    if server.poll() is not None:
                        break
                    try:
                        with urlopen(f"{origin}/api/projects", timeout=0.5) as response:
                            if any(project["name"] == PROJECT for project in json.load(response)):
                                break
                    except URLError:
                        time.sleep(0.1)
                else:
                    raise RuntimeError("Baak demo server did not become ready.")
                if server.poll() is not None:
                    log.seek(0)
                    raise RuntimeError(log.read())
                replay_change(baak, origin, BASELINE, "Baseline project summaries", ["default-summary"])
                replay_change(baak, origin, CHANGE, "Load the project selector with a lightweight list",
                              ["default-summary", "light-list"])
                print(f"Change: {origin}/#/p/{PROJECT}/changes/{CHANGE}", flush=True)
                print(f"Canvas: {origin}/#/p/{PROJECT}/canvas/{CANVAS}", flush=True)
                print(f"Spec:   {origin}/#/p/{PROJECT}/specs/{CAPABILITY}", flush=True)
                if not check:
                    print("Press Ctrl+C to stop the demo.", flush=True)
                    server.wait()
            finally:
                if server.poll() is None:
                    server.terminate()
                    server.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baak", type=Path, default=ROOT / "target/debug/baak")
    parser.add_argument("--port", type=int, default=0, help="Loopback port, chosen automatically by default.")
    parser.add_argument("--check", action="store_true", help="Replay and verify, then exit.")
    parser.add_argument("--probe", nargs=2, metavar=("ORIGIN", "SCENARIO"), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.probe:
        probe(*args.probe)
    else:
        if not args.baak.is_file() or not (ROOT / "apps/web/dist/index.html").exists():
            parser.error("Build the Baak CLI and web app first. See docs/demo-project-selector.md.")
        try:
            run_demo(args.baak.resolve(), args.port, args.check)
        except KeyboardInterrupt:
            pass

"""Exercise the first-fact MCP protocol in an isolated SQLite project."""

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


binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/baak").resolve()

with tempfile.TemporaryDirectory(prefix="baak-i18n-mcp-") as directory:
    root = Path(directory)
    env = {**os.environ, "HOME": str(root / "home"),
           "XDG_CONFIG_HOME": str(root / "xdg-config"), "XDG_DATA_HOME": str(root / "xdg-data"),
           "CODEX_HOME": str(root / "home" / ".codex"),
           "BAAK_CONFIG_DIR": str(root / "config"), "BAAK_PROJECT": "example",
           "BAAK_AGENT": "quickstart-test", "BAAK_LANG": "en-US"}
    for key in list(env):
        if key.startswith("BAAK_") and key not in {"BAAK_CONFIG_DIR", "BAAK_PROJECT", "BAAK_AGENT", "BAAK_LANG"}:
            env.pop(key)
    config_dir = root / "config"
    config_dir.mkdir(parents=True, exist_ok=True)
    database_url = "sqlite:" + str(root / "example.db")
    (config_dir / "setup.json").write_text(json.dumps({
        "revision": 1, "complete": True, "database_url": database_url,
        "database_token": None, "pending_harnesses": [], "active_database": None,
        "language": "en-US",
    }))
    command = [str(binary)]
    subprocess.run([str(binary), "install", "--targets", "codex", "--project", "example",
                    "--database-url", database_url],
                   cwd=root, env=env, check=True, stdout=subprocess.DEVNULL)
    codex_config = root / "home" / ".codex" / "config.toml"
    assert 'BAAK_LANG = "en-US"' in codex_config.read_text()
    subprocess.run(command + ["project", "create", "example", "--root", str(root)],
                   cwd=root, env=env, check=True, stdout=subprocess.DEVNULL)
    with subprocess.Popen(command + ["mcp"], cwd=root, env=env, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
        def request(number, method, params):
            message = {"jsonrpc": "2.0", "id": number, "method": method, "params": params}
            print(json.dumps(message), file=process.stdin, flush=True)
            reply = json.loads(process.stdout.readline())
            assert "error" not in reply, reply
            return reply["result"]

        initialized = request(1, "initialize", {"protocolVersion": "2025-03-26",
                                                   "capabilities": {}, "clientInfo": {
                                                       "name": "baak-first-fact-test", "version": "1"}})
        assert initialized["protocolVersion"]
        assert "Before exploring code" in initialized["instructions"]
        english_tools = request(2, "tools/list", {})["tools"]
        def contract(value):
            if isinstance(value, dict):
                return {key: contract(child) for key, child in value.items() if key != "description"}
            if isinstance(value, list):
                return [contract(child) for child in value]
            return value

        schemas = {tool["name"]: contract(tool["inputSchema"]) for tool in english_tools}
        descriptions = {tool["name"]: tool["description"] for tool in english_tools}
        assert "Atomic batch" in descriptions["baak_record"]
        assert {"baak_record", "baak_context"} <= schemas.keys()
        operation = {"op": "create_node", "type": "concept", "title": "Example fact",
                     "summary": "The example project has a knowledge graph.",
                     "sources": [{"kind": "conversation", "reference": "quickstart fixture"}],
                     "isolatedAllowed": "Standalone quickstart example"}
        recorded = request(3, "tools/call", {"name": "baak_record", "arguments": {
            "project": "example", "operations": [operation]}})
        assert not recorded.get("isError"), recorded
        context = request(4, "tools/call", {"name": "baak_context", "arguments": {
            "project": "example", "query": "Example fact"}})
        assert not context.get("isError"), context
        assert "Example fact" in json.dumps(context), context
        print(json.dumps({"jsonrpc": "2.0", "id": 8, "method": "unknown/method", "params": {}}),
              file=process.stdin, flush=True)
        english_error = json.loads(process.stdout.readline())["error"]["code"]
        assert english_error == -32601

    # A fresh MCP process inherits the saved installation preference when BAAK_LANG is absent.
    (config_dir / "setup.json").write_text(json.dumps({
        "revision": 1, "complete": True, "database_url": database_url,
        "database_token": None, "pending_harnesses": [], "active_database": None,
        "language": "en-US",
    }))
    env.pop("BAAK_LANG")
    with subprocess.Popen(command + ["mcp"], cwd=root, env=env, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
        print(json.dumps({"jsonrpc": "2.0", "id": 5, "method": "initialize", "params": {
            "protocolVersion": "2025-03-26", "capabilities": {},
            "clientInfo": {"name": "baak-restart-test", "version": "1"}}}),
              file=process.stdin, flush=True)
        initialized = json.loads(process.stdout.readline())["result"]
        assert "Before exploring code" in initialized["instructions"]

    # An explicit process preference wins over the saved installation language.
    env["BAAK_LANG"] = "pt-BR"
    with subprocess.Popen(command + ["mcp"], cwd=root, env=env, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
        print(json.dumps({"jsonrpc": "2.0", "id": 6, "method": "initialize", "params": {
            "protocolVersion": "2025-03-26", "capabilities": {},
            "clientInfo": {"name": "baak-portuguese-test", "version": "1"}}}),
              file=process.stdin, flush=True)
        initialized = json.loads(process.stdout.readline())["result"]
        assert "Antes de explorar código" in initialized["instructions"]
        print(json.dumps({"jsonrpc": "2.0", "id": 7, "method": "tools/list", "params": {}}),
              file=process.stdin, flush=True)
        portuguese_tools = json.loads(process.stdout.readline())["result"]["tools"]
        assert {tool["name"]: contract(tool["inputSchema"]) for tool in portuguese_tools} == schemas
        portuguese_descriptions = {tool["name"]: tool["description"] for tool in portuguese_tools}
        assert "Lote atômico" in portuguese_descriptions["baak_record"]
        assert "Fatos e relações ativos" in portuguese_descriptions["baak_context"]
        print(json.dumps({"jsonrpc": "2.0", "id": 8, "method": "unknown/method", "params": {}}),
              file=process.stdin, flush=True)
        portuguese_error = json.loads(process.stdout.readline())["error"]["code"]
        assert portuguese_error == english_error

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    # The viewer asks for an account by default; this check only reads the search route.
    env["BAAK_AUTH_MODE"] = "off"
    with subprocess.Popen(command + ["serve", "--addr", f"127.0.0.1:{port}"],
                          cwd=root, env=env, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL) as server:
        try:
            url = f"http://127.0.0.1:{port}/api/projects/example/search?q=Example%20fact"
            for attempt in range(100):
                try:
                    with urlopen(url, timeout=1) as response:
                        results = json.load(response)
                    break
                except URLError:
                    if server.poll() is not None or attempt == 99:
                        raise
                    time.sleep(0.1)
            assert "Example fact" in json.dumps(results), results
        finally:
            server.terminate()
            server.wait(timeout=10)

print("MCP first-fact round trip and web search passed")

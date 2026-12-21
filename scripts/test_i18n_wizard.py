"""Exercise the interactive SQLite setup in both supported languages on a PTY."""

import json
import os
from pathlib import Path
import pty
import select
import subprocess
import sys
import tempfile
import time


binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/baak").resolve()
for language, phrases in (
    ("en-US", ("Step 1 of 3", "SQLite path:", "Confirm? [y/N]", "Setup complete.")),
    ("pt-BR", ("Etapa 1 de 3", "Caminho SQLite:", "Confirmar? [s/N]", "Configuração concluída.")),
):
    with tempfile.TemporaryDirectory(prefix="baak-wizard-i18n-") as directory:
        root = Path(directory)
        env = {**os.environ, "HOME": str(root / "home"), "CODEX_HOME": str(root / "home" / ".codex"),
               "XDG_CONFIG_HOME": str(root / "xdg-config"),
               "XDG_DATA_HOME": str(root / "xdg-data"), "BAAK_LANG": language,
               "BAAK_CONFIG_DIR": str(root / "config")}
        for key in list(env):
            if key.startswith("BAAK_") and key not in {"BAAK_LANG", "BAAK_CONFIG_DIR"}:
                env.pop(key)
        master, slave = pty.openpty()
        process = subprocess.Popen([str(binary), "wizard"], cwd=root, env=env,
                                   stdin=slave, stdout=slave, stderr=slave)
        os.close(slave)
        answer = "y" if language == "en-US" else "s"
        os.write(master, f"sqlite\n{root / 'example.db'}\n\n\n\n{answer}\n".encode())
        output = bytearray()
        deadline = time.monotonic() + 30
        try:
            while time.monotonic() < deadline:
                ready, _, _ = select.select([master], [], [], 0.2)
                if not ready:
                    continue
                try:
                    chunk = os.read(master, 4096)
                except OSError:
                    break
                if not chunk:
                    break
                output.extend(chunk)
            else:
                raise TimeoutError(f"wizard timed out for {language}")
            assert process.wait(timeout=5) == 0, output.decode(errors="replace")
            text = output.decode(errors="replace")
            for phrase in phrases:
                assert phrase in text, (language, phrase, text)
            setup = json.loads((root / "config/setup.json").read_text())
            assert setup["complete"] is True and setup["language"] == language
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            os.close(master)

print("Interactive SQLite setup passed in pt-BR and en-US")

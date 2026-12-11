import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from baak_apoio import RAIZ_REAL, SCRIPT


class InstalacaoTest(unittest.TestCase):
    def test_selecao_de_projeto_e_isolamento(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            repo = base / "repo"
            (repo / "data" / "shop").mkdir(parents=True)
            (repo / "data" / "shop" / "schema.json").write_bytes(
                (RAIZ_REAL / "knowledge/schema.json").read_bytes())
            checkout = base / "shop"
            checkout.mkdir()
            env = dict(os.environ, BAAK_REPO=str(repo))
            env.pop("BAAK_RAIZ", None)
            env.pop("BAAK_DADOS", None)
            env.pop("BAAK_PROJETO", None)

            def executar(cwd, extra=None):
                return subprocess.run([sys.executable, str(SCRIPT), "validar"], cwd=cwd,
                                      env=dict(env, **(extra or {})),
                                      capture_output=True, text=True)
            # o nome da raiz das fontes seleciona data/<projeto>
            self.assertEqual(executar(checkout).returncode, 0)
            # BAAK_PROJETO troca o projeto de qualquer diretório
            self.assertEqual(executar(base, {"BAAK_PROJETO": "shop"}).returncode, 0)
            # projeto inexistente falha sem traceback
            erro = executar(base, {"BAAK_PROJETO": "inexistente"})
            self.assertEqual(erro.returncode, 1)
            self.assertIn("esquema não encontrado", erro.stderr)
            self.assertNotIn("Traceback", erro.stderr)

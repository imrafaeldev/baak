import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from baak_apoio import RAIZ_REAL, SCRIPT


class InstalarTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp(prefix="baak-home-"))
        self.env = dict(os.environ, HOME=str(self.home))

    def tearDown(self):
        shutil.rmtree(self.home)

    def baak(self, *args, esperar=0):
        r = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, env=self.env, cwd=self.home)
        self.assertEqual(r.returncode, esperar, r.stdout + r.stderr)
        return r

    def backups(self, caminho):
        return sorted(p.name for p in caminho.parent.glob(caminho.name + ".bak-baak-*"))

    def test_codex_idempotente_com_backup_e_desinstalacao(self):
        cfg = self.home / ".codex" / "config.toml"
        cfg.parent.mkdir(parents=True)
        cfg.write_text('model = "x"\n\n[mcp_servers.outro]\ncommand = "y"\n', encoding="utf-8")
        self.baak("instalar", "--alvos", "codex")
        self.baak("instalar", "--alvos", "codex")
        texto = cfg.read_text(encoding="utf-8")
        self.assertEqual(texto.count("[mcp_servers.baak]"), 1)
        self.assertIn('BAAK_AGENTE = "codex"', texto)
        self.assertIn("[mcp_servers.outro]", texto)
        self.assertEqual(len(self.backups(cfg)), 1)
        self.assertTrue((self.home / ".codex" / "skills" / "baak" / "SKILL.md").is_file())
        import tomllib
        dados = tomllib.loads(texto)
        self.assertEqual(dados["mcp_servers"]["baak"]["args"], [str(SCRIPT), "mcp"])
        self.baak("desinstalar", "--alvos", "codex")
        texto = cfg.read_text(encoding="utf-8")
        self.assertNotIn("mcp_servers.baak", texto)
        self.assertIn("[mcp_servers.outro]", texto)
        self.assertFalse((self.home / ".codex" / "skills" / "baak").exists())

    def test_cursor_preserva_entrada_do_usuario(self):
        cfg = self.home / ".cursor" / "mcp.json"
        cfg.parent.mkdir(parents=True)
        cfg.write_text(json.dumps({"mcpServers": {"baak": {"command": "meu-baak"}}}), encoding="utf-8")
        r = self.baak("instalar", "--alvos", "cursor")
        self.assertIn("--forcar", r.stdout)
        self.assertEqual(json.loads(cfg.read_text())["mcpServers"]["baak"], {"command": "meu-baak"})
        self.baak("instalar", "--alvos", "cursor", "--forcar")
        e = json.loads(cfg.read_text())["mcpServers"]["baak"]
        self.assertEqual((e["env"]["BAAK_AGENTE"], e["env"]["BAAK_GERENCIADO"]), ("cursor", "1"))

    def test_claude_usuario_projeto_skill_e_opencode(self):
        (self.home / ".claude").mkdir()
        (self.home / ".claude.json").write_text(json.dumps({"numStartups": 3}), encoding="utf-8")
        (self.home / ".config" / "opencode").mkdir(parents=True)
        self.baak("instalar")  # alvos detectados: claude e opencode
        u = json.loads((self.home / ".claude.json").read_text())
        self.assertEqual(u["numStartups"], 3)
        self.assertEqual(u["mcpServers"]["baak"]["type"], "stdio")
        self.assertEqual((self.home / ".claude" / "skills" / "baak" / "SKILL.md").read_text(), (RAIZ_REAL / "skills" / "baak" / "SKILL.md").read_text())
        oc = json.loads((self.home / ".config" / "opencode" / "opencode.json").read_text())
        self.assertEqual(oc["mcp"]["baak"]["command"], [sys.executable, str(SCRIPT), "mcp"])
        proj = self.home / "projeto"
        proj.mkdir()
        self.baak("instalar", "--alvos", "claude", "--projeto", str(proj))
        self.assertEqual(json.loads((proj / ".mcp.json").read_text())["mcpServers"]["baak"]["env"]["BAAK_AGENTE"], "claude")

    def test_simular_nao_escreve(self):
        (self.home / ".cursor").mkdir()
        r = self.baak("instalar", "--alvos", "cursor", "--simular")
        self.assertIn("simulação", r.stdout)
        self.assertFalse((self.home / ".cursor" / "mcp.json").exists())
        self.assertFalse((self.home / ".cursor" / "skills").exists())

    def test_doutor_detecta_skill_desatualizada(self):
        (self.home / ".claude").mkdir()
        self.baak("instalar", "--alvos", "claude")
        r = json.loads(self.baak("doutor", "--json").stdout)
        claude = next(a for a in r["alvos"] if a["alvo"] == "claude")
        self.assertTrue(r["mcpResponde"])
        self.assertEqual((claude["mcp"], claude["apontaParaEsteCheckout"], claude["skill"], claude["ok"]), ("gerenciado", True, "atualizada", True))
        (self.home / ".claude" / "skills" / "baak" / "SKILL.md").write_text("velha", encoding="utf-8")
        r = self.baak("doutor", esperar=1)
        self.assertIn("skill desatualizada", r.stdout)
        self.baak("instalar", "--alvos", "claude")
        self.baak("doutor")

    def test_alvo_invalido(self):
        r = self.baak("instalar", "--alvos", "vscode", esperar=1)
        self.assertIn("alvo desconhecido", r.stderr)


class DadosTest(InstalarTest):
    def test_dados_fixa_o_projeto_e_doutor_aceita(self):
        (self.home / ".codex").mkdir()
        proj = self.home / "baak"
        proj.mkdir()
        self.baak("instalar", "--alvos", "claude,codex", "--projeto", str(proj), "--dados", "shop")
        self.assertEqual(json.loads((proj / ".mcp.json").read_text())["mcpServers"]["baak"]["env"]["BAAK_PROJETO"], "shop")
        self.assertIn('BAAK_PROJETO = "shop"', (self.home / ".codex" / "config.toml").read_text())
        r = json.loads(self.baak("doutor", "--projeto", str(proj), "--json").stdout)
        for a in r["alvos"]:
            if a["alvo"] in ("claude", "codex"):
                self.assertTrue(a["apontaParaEsteCheckout"], a)


class HooksInstalarTest(InstalarTest):
    """Hooks e plugin de sessão (spec integracao-agentes, "Hooks e plugin de sessão instalados por host")."""

    def test_claude_hooks_no_settings_com_terceiros(self):
        st = self.home / ".claude" / "settings.json"
        st.parent.mkdir(parents=True)
        st.write_text(json.dumps({"model": "opus",
                                  "hooks": {"PreToolUse": [{"matcher": "Bash",
                                                            "hooks": [{"type": "command", "command": "lint"}]}]}}), encoding="utf-8")
        self.baak("instalar", "--alvos", "claude")
        dados = json.loads(st.read_text(encoding="utf-8"))
        self.assertEqual(dados["model"], "opus")  # terceiros intactos
        self.assertEqual(dados["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "lint")
        for evento in ("SessionStart", "PostToolUse", "Stop"):
            self.assertTrue(any("baak.py hook" in h["command"] for e in dados["hooks"][evento] for h in e["hooks"]),
                            evento)
        self.assertTrue(any(e["matcher"] == "Read" and any("sobre --hook" in h["command"] for h in e["hooks"])
                            for e in dados["hooks"]["PostToolUse"]))
        self.assertTrue(any(e["matcher"] == "Edit|Write" and any("sobre --hook" in h["command"] for h in e["hooks"])
                            for e in dados["hooks"]["PreToolUse"]))
        self.assertTrue(any(e["matcher"] == "Edit|Write|MultiEdit|NotebookEdit"
                            for e in dados["hooks"]["PostToolUse"]))
        self.assertTrue(self.backups(st))  # backup antes de tocar
        # idempotente e removível sem tocar nos de terceiros
        self.baak("instalar", "--alvos", "claude")
        self.baak("desinstalar", "--alvos", "claude")
        dados = json.loads(st.read_text(encoding="utf-8"))
        self.assertEqual(sorted(dados["hooks"]), ["PreToolUse"])
        self.assertEqual(dados["model"], "opus")

    def test_claude_hooks_por_projeto(self):
        proj = self.home / "projeto"
        self.baak("instalar", "--alvos", "claude", "--projeto", str(proj))
        st = proj / ".claude" / "settings.json"
        dados = json.loads(st.read_text(encoding="utf-8"))
        self.assertTrue(any("baak.py hook" in h["command"] for h in dados["hooks"]["SessionStart"][0]["hooks"]))
        self.baak("desinstalar", "--alvos", "claude", "--projeto", str(proj))
        # sem entradas do baak: o arquivo sobrevive sem os hooks
        self.assertNotIn("hooks", json.loads(st.read_text(encoding="utf-8")))

    def test_codex_hooks_mescla_e_preserva_terceiros(self):
        hk = self.home / ".codex" / "hooks.json"
        hk.parent.mkdir(parents=True)
        hk.write_text(json.dumps({"hooks": {"PostToolUse": [{"matcher": ".*",
                                                             "hooks": [{"type": "command", "command": "auditor"}]}],
                                           "Stop": [{"hooks": [{"type": "command", "command": "sirene"}]}]}}), encoding="utf-8")
        r = self.baak("instalar", "--alvos", "codex")
        self.assertIn("/hooks", r.stdout)  # aviso de aprovação
        dados = json.loads(hk.read_text(encoding="utf-8"))
        self.assertEqual(dados["hooks"]["PostToolUse"][0]["hooks"][0]["command"], "auditor")  # terceiro intacto
        self.assertEqual(dados["hooks"]["Stop"][0]["hooks"][0]["command"], "sirene")
        comandos_baak = [h["command"] for ev in ("SessionStart", "PostToolUse", "Stop") for e in dados["hooks"][ev]
                       for h in e["hooks"] if "baak.py hook" in h["command"]]
        self.assertEqual(len(comandos_baak), 3)
        self.assertEqual(dados["hooks"]["PostToolUse"][1]["matcher"], "Edit|Write")
        self.assertTrue(all(h.get("statusMessage", "").startswith("baak:") for ev in ("SessionStart", "PostToolUse", "Stop")
                            for e in dados["hooks"][ev] for h in e["hooks"] if "baak.py hook" in h["command"]))
        self.baak("instalar", "--alvos", "codex")  # idempotente
        dados2 = json.loads(hk.read_text(encoding="utf-8"))
        self.assertEqual(len(str(dados2)), len(str(dados)))
        self.baak("desinstalar", "--alvos", "codex")
        dados = json.loads(hk.read_text(encoding="utf-8"))
        self.assertEqual({ev: [e for e in lst if not any("baak.py hook" in h["command"] for h in e.get("hooks", []))]
                          for ev, lst in dados["hooks"].items()},
                         {"PostToolUse": [{"matcher": ".*", "hooks": [{"type": "command", "command": "auditor"}]}],
                          "Stop": [{"hooks": [{"type": "command", "command": "sirene"}]}]})

    def test_opencode_plugin_gerado_e_removido(self):
        plugins = self.home / ".config" / "opencode" / "plugins"
        plugins.mkdir(parents=True)
        (plugins / "outro.js").write_text("export default () => ({});\n", encoding="utf-8")
        self.baak("instalar", "--alvos", "opencode")
        baakjs = plugins / "baak.js"
        texto = baakjs.read_text(encoding="utf-8")
        self.assertIn("Gerado pelo baak (baak instalar", texto)
        self.assertIn("hook ${tipo} --host opencode", texto)
        self.assertEqual((plugins / "outro.js").read_text(encoding="utf-8"), "export default () => ({});\n")
        self.baak("desinstalar", "--alvos", "opencode")
        self.assertFalse(baakjs.exists())
        self.assertTrue((plugins / "outro.js").is_file())

    def test_doutor_hooks_por_host(self):
        self.baak("instalar", "--alvos", "claude,codex,opencode")
        r = json.loads(self.baak("doutor", "--json").stdout)
        por_alvo = {a["alvo"]: a for a in r["alvos"]}
        self.assertEqual(por_alvo["claude"]["hooks"]["estado"], "instalado")
        self.assertTrue(por_alvo["claude"]["hooks"]["responde"])  # evento de exemplo responde
        self.assertTrue(por_alvo["claude"]["hooks"]["sobreArquivoResponde"])
        self.assertIn("/hooks", por_alvo["codex"]["hooks"]["dica"])
        self.assertEqual(por_alvo["opencode"]["hooks"]["estado"], "instalado")
        self.assertEqual(por_alvo["cursor"]["hooks"]["dica"], "o ciclo de consultar/registrar depende só da skill")
        # BAAK_HOOKS=0: diagnóstico informa que estão desligados
        self.env["BAAK_HOOKS"] = "0"
        r = json.loads(self.baak("doutor", "--json").stdout)
        por_alvo = {a["alvo"]: a for a in r["alvos"]}
        self.assertEqual(por_alvo["claude"]["hooks"]["estado"], "desligado")

    def test_doutor_plugin_sem_gancho_de_compactacao(self):
        pacote = self.home / ".config" / "opencode" / "node_modules" / "@opencode-ai" / "plugin"
        (pacote / "dist").mkdir(parents=True)
        (pacote / "package.json").write_text(json.dumps({"version": "1.10.0"}), encoding="utf-8")
        (pacote / "dist" / "index.d.ts").write_text(
            '"experimental.chat.system.transform": (ctx) => void\n"tool.execute.after": (ctx) => void\n'
            '"session.idle": (ctx) => void\n', encoding="utf-8")  # sem session.compacting
        self.baak("instalar", "--alvos", "opencode")
        r = json.loads(self.baak("doutor", "--json").stdout)
        oc = next(a for a in r["alvos"] if a["alvo"] == "opencode")
        self.assertEqual(oc["hooks"]["versaoPlugin"], "1.10.0")
        self.assertIn("compactação", oc["hooks"]["faltando"])
        self.assertIn("compactar", oc["hooks"]["dica"])

"""Relatório de tarefa (dados e Markdown) por API, CLI e MCP."""

import json
import subprocess
import sys
from unittest.mock import patch

from baak_apoio import SCRIPT, WorkspaceTeste
from baaklib import ErroBaak, relatorio_tarefa


class RelatorioTarefaTeste(WorkspaceTeste):
    def setUp(self):
        super().setUp()
        self._env = patch.dict("os.environ", {"BAAK_REPO": str(self.tmp), "BAAK_RAIZ": str(self.tmp),
                                              "BAAK_PROJETO": "teste", "BAAK_AGORA": "2026-01-01T00:00:00Z"})
        self._env.start()
        self.baak("adicionar-no", "--tipo", "decisao", "--titulo", "Decisão segura",
                "--resumo", "Manter validação.", "--fonte", "conversa:decisao", "--tarefa", "SHOP-582",
                "--por", "agente")
        self.baak("adicionar-no", "--tipo", "regra-negocio", "--titulo", "Regra de saque",
                "--resumo", "Exige aprovação.", "--fonte", "conversa:regra", "--tarefa", "SHOP-582",
                "--por", "agente")
        self.baak("adicionar-no", "--tipo", "conceito", "--titulo", "Hipótese antiga",
                "--resumo", "Será revalidada.", "--fonte", "conversa:conceito", "--tarefa", "SHOP-582",
                "--por", "agente", agora="2020-01-01T00:00:00Z")

    def tearDown(self):
        self._env.stop()
        super().tearDown()

    def test_dados_agrupam_contam_registro_canvas_e_pendentes(self):
        grafo = self.grafo()
        grafo["tarefas"] = {"shop-582": {"estado": "encerrada", "sinteses": ["decisao:sintese"]}}
        canvas = {"id": "shop582-resumo", "titulo": "Resumo SHOP-582", "tags": ["tarefa-shop-582"],
                  "estado": "atual", "revisao": 1, "fontes": [], "criadoEm": "2025-01-01T00:00:00Z",
                  "criadoPor": "canvas-bot"}
        d = relatorio_tarefa.montar(grafo, [canvas], "SHOP-582")
        self.assertEqual(len(d["decisoes"]), 1)
        self.assertEqual(len(d["regrasEFluxos"]), 1)
        self.assertEqual(len(d["conhecimento"]), 1)
        self.assertEqual([x["id"] for x in d["pendentes"]], ["conceito:hipotese-antiga"])
        self.assertEqual(d["registro"]["estado"], "encerrada")
        self.assertEqual(d["autores"], ["agente", "canvas-bot"])
        self.assertEqual(d["periodo"]["desde"], "2020-01-01T00:00:00Z")
        self.assertEqual(d["canvases"][0]["id"], "shop582-resumo")

    def test_tarefa_desconhecida_lista_tarefas_existentes(self):
        with self.assertRaises(ErroBaak) as ctx:
            relatorio_tarefa.montar(self.grafo(), [], "inexistente")
        self.assertIn("shop-582", str(ctx.exception))

    def test_markdown_e_cli_sao_texto_sem_html_com_links(self):
        texto = self.baak("tarefa", "relatorio", "shop-582").stdout
        self.assertIn("# Tarefa shop-582", texto)
        self.assertIn("## Decisões (1)", texto)
        self.assertIn("http://127.0.0.1:8765/teste/tarefa.html?t=shop-582", texto)
        self.assertNotIn("<html", texto.lower())
        cli_json = json.loads(self.baak("tarefa", "relatorio", "shop-582", "--json").stdout)
        self.assertEqual(cli_json["markdown"], texto)

    def test_mcp_tool_gera_o_mesmo_markdown(self):
        env = dict(self.env)
        entrada = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                              "params": {"name": "baak_tarefa_relatorio", "arguments": {"tarefa": "shop-582"}}}) + "\n"
        r = subprocess.run([sys.executable, str(SCRIPT), "mcp"], input=entrada, capture_output=True,
                           text=True, env=env, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        resposta = json.loads(r.stdout.splitlines()[0])["result"]
        dados = json.loads(resposta["content"][0]["text"])
        self.assertIn("# Tarefa shop-582", dados["markdown"])


class VinculosTarefaTeste(RelatorioTarefaTeste):
    """Uma tarefa tem N nós, N canvases e N specs: vincular, desvincular, relatório e índice."""

    def setUp(self):
        super().setUp()
        from baaklib import toon
        self.baak("adicionar-no", "--tipo", "conceito", "--titulo", "Conceito avulso",
                "--resumo", "Fora da tarefa.", "--fonte", "conversa:avulso", "--por", "agente")
        specs = self.dados / "specs" / "reporting"
        specs.mkdir(parents=True)
        for cap, nos in (("reporting/periodos", ["decisao:decisao-segura"]), ("reporting/totais", [])):
            spec = {"esquema": 1, "capacidade": cap, "proposito": f"Propósito de {cap}", "revisao": 1,
                    "requisitos": [{"id": "req-a", "nome": "Requisito A", "revisao": 1, "nos": nos}],
                    "removidos": [], "historico": []}
            (self.dados / "specs" / f"{cap}.toon").write_text(toon.codificar(spec), encoding="utf-8")
        self.baak("canvas", "criar", "--id", "explica-saque", "--de-json", "-", "--por", "agente",
                entrada=json.dumps({"versao": 1, "titulo": "Explica saque",
                                    "blocos": [{"id": "a", "tipo": "markdown", "texto": "Fluxo do saque."}]}))

    def test_vincular_n_nos_canvases_specs_e_desvincular(self):
        r = self.baak_json("tarefa", "vincular", "shop-582", "--no", "conceito:conceito-avulso",
                         "--canvas", "explica-saque", "--spec", "reporting/totais,reporting/periodos",
                         "--por", "agente")
        self.assertEqual(r["nos"]["vinculados"], ["conceito:conceito-avulso"])
        self.assertEqual(r["canvases"]["vinculados"], ["explica-saque"])
        self.assertEqual(r["specs"]["atuais"], ["reporting/totais", "reporting/periodos"])
        self.assertEqual(self.grafo()["tarefas"]["shop-582"]["specs"], ["reporting/totais", "reporting/periodos"])
        self.assertIn("tarefa-shop-582", self.no("conceito:conceito-avulso")["tags"])

        dados = json.loads(self.baak("tarefa", "relatorio", "shop-582", "--json").stdout)["dados"]
        self.assertEqual(dados["contagens"]["specs"], 2)
        self.assertEqual(dados["contagens"]["canvases"], 1)
        periodos = next(s for s in dados["specs"] if s["capacidade"] == "reporting/periodos")
        self.assertTrue(periodos["vinculada"])
        self.assertEqual(periodos["citam"][0]["nos"], ["decisao:decisao-segura"])

        # idempotente: repetir não muda nada
        r2 = self.baak_json("tarefa", "vincular", "shop-582", "--spec", "reporting/totais", "--por", "agente")
        self.assertEqual(r2["specs"]["vinculadas"], [])

        r3 = self.baak_json("tarefa", "vincular", "shop-582", "--sem-spec", "reporting/totais", "--sem-canvas",
                          "explica-saque", "--sem-no", "conceito:conceito-avulso", "--por", "agente")
        self.assertEqual(r3["specs"]["atuais"], ["reporting/periodos"])
        self.assertEqual(r3["canvases"]["desvinculados"], ["explica-saque"])
        self.assertNotIn("tarefa-shop-582", self.no("conceito:conceito-avulso")["tags"])
        self.assertEqual(self.baak("validar").returncode, 0)

    def test_spec_derivada_dos_nos_sem_vinculo(self):
        dados = json.loads(self.baak("tarefa", "relatorio", "shop-582", "--json").stdout)["dados"]
        self.assertEqual([(s["capacidade"], s["vinculada"]) for s in dados["specs"]], [("reporting/periodos", False)])
        self.assertIn("## Specs (1)", self.baak("tarefa", "relatorio", "shop-582").stdout)

    def test_erros_saem_todos_de_uma_vez_e_nada_e_gravado(self):
        antes = self.bytes_grafo()
        r = self.baak("tarefa", "vincular", "shop-582", "--no", "conceito:nao-existe", "--canvas", "nao-existe",
                    "--spec", "reporting/nao-existe", "--json", "--por", "agente", esperar=1)
        erro = json.loads(r.stdout or r.stderr)
        self.assertEqual(erro["codigo"], "VINCULO_INVALIDO")
        self.assertEqual({e["codigo"] for e in erro["erros"]},
                         {"NO_INEXISTENTE", "CANVAS_INEXISTENTE", "SPEC_INEXISTENTE"})
        self.assertEqual(self.bytes_grafo(), antes)

    def test_indice_traz_specs_pendentes_e_destaque(self):
        self.baak("tarefa", "vincular", "shop-582", "--spec", "reporting/totais", "--por", "agente")
        from baaklib import canvas as mod_canvas, armazenamento
        indice = relatorio_tarefa.listar(self.grafo(), mod_canvas.todos(self.tmp),
                                         relatorio_tarefa.specs_do_dir(self.dados))
        linha = indice[0]
        self.assertEqual(linha["contagens"]["specs"], 2)
        self.assertEqual(linha["contagens"]["pendentes"], 1)
        self.assertEqual(linha["destaque"], "Decisão segura")

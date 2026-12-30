// grafo-conhecimento/consultas (F10, consultas-salvas-e-simulacao): uma busca salva na tela Busca reabre igual pela CLI,
// pelo HTTP e pelo MCP (`baak_search` com `saved`), com revisão e instante do cálculo; aberta no Grafo, destaca os
// resultados sem esmaecer o resto; o bloco `consulta` do Canvas, vivo, mostra o resultado atual e quando foi calculado,
// e, congelado, o resultado guardado com a revisão e a comparação com o atual; offline, o bloco distingue cobertura
// parcial, resultado vazio e falta de dados. A simulação descartável mostra o cenário em conflito e os consumidores sem
// gravar nada, Descartar devolve a seleção, e Converter em proposta entrega um rascunho validado sem criar a Change.
// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-consultas-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "consultas";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
});
const runJson = (args, input) => JSON.parse(run(args, input).toString());
// leituras não recebem autor
const read = (args) => JSON.parse(execFileSync(baak, [...args, ...db, "--project", project], { stdio: ["pipe", "pipe", "pipe"] }).toString());
const API = "endpoint:catalogo-de-projetos";
const UI = "module:seletor-web";
const SCENARIO = "catalogo/resposta#contadores#padrao";
const results = [];
const ok = (msg) => results.push(msg);
const ids = (items) => items.map((i) => i.id).sort();

/** Uma sessão MCP por stdio: initialize e uma ou mais tools/call. */
async function mcp(calls) {
  const child = spawn(baak, ["mcp", ...db, "--project", project], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, BAAK_AGENT: "agente" } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let n = 0;
  const ask = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    assert.ok(!reply.error, JSON.stringify(reply.error));
    return reply.result;
  };
  try {
    await ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "consultas", version: "1" } });
    const out = [];
    for (const [name, args] of calls) {
      const result = await ask("tools/call", { name, arguments: { project, ...args } });
      assert.ok(!result.isError, JSON.stringify(result));
      out.push(JSON.parse(result.content[0].text));
    }
    return out;
  } finally {
    child.kill();
  }
}

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "consultas" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "endpoint", id: API, title: "Catálogo de projetos", summary: "GET /api/projects com os contadores nodes e canvases.", sources: conv },
      { op: "create_node", type: "module", id: UI, title: "Seletor web", summary: "Lista os projetos e os contadores.", sources: conv },
      { op: "create_node", type: "concept", id: "concept:cache-de-leitura", title: "Cache de leitura", summary: "Guarda respostas.", sources: conv, isolatedAllowed: "fixture" },
      { op: "link", from: UI, type: "calls", to: API, description: "o seletor lê os contadores" },
    ],
  });
  // a spec que exige os contadores na resposta padrão (consolidada por uma Change concluída)
  const contract = {
    esquema: 1, id: "contadores", titulo: "Contadores no catálogo", objetivo: "Fixture", escopo: ["Teste"], naoObjetivos: ["Produção"],
    design: "Fixture", decisoes: [], dependencias: [],
    deltas: [{
      id: "d1", capacidade: "catalogo/resposta", operacao: "adicionar", requisito: "contadores", nome: "Contadores na resposta padrão",
      conteudo: { enunciado: "O catálogo DEVE devolver nodes e canvases na resposta padrão.", cenarios: [{ id: "padrao", nome: "Resposta padrão", obrigatorio: true, passos: ["WHEN peço GET /api/projects", "THEN cada projeto traz nodes e canvases"] }], nos: [API], fontes: [], depende: [] },
    }],
    tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: [SCENARIO], escopo: ["x"], criterios: ["y"] }],
  };
  run(["change", "create", "--from", "-"], contract);
  run(["change", "start", "contadores", "--revision", "1"]);
  execFileSync(baak, ["change", "evidence", "contadores", ...db, "--project", project, "--by", "agente", "--revision", "1", "--scenario", SCENARIO,
    "--kind", "teste", "--environment", "ci", "--task", "t1", "--source", "README.md", "--run", "--", "true"], { stdio: "ignore" });
  run(["change", "task", "contadores", "t1", "concluida", "--revision", "1"]);
  run(["change", "verify", "contadores", "--revision", "1"]);
  run(["change", "archive", "contadores", "--revision", "1"]);
  // consultas que o servidor conhece antes da cópia offline: uma vazia com cobertura completa
  runJson(["query", "save", "zzzinexistente", "--title", "Nada aqui", "--id", "nada", "--nature", "node"]);

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const apiJson = async (path) => (await fetch(`${origin}/api/projects/${project}${path}`)).json();

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));

  // ---------------------------------------------------------------- salvar na Busca e reabrir pela CLI, HTTP e MCP
  await page.goto(`${origin}/#/p/${project}/search?q=contadores`);
  await page.locator(".pb-lista li").first().waitFor();
  await page.getByRole("button", { name: "Salvar consulta" }).click();
  await page.getByLabel("Título da consulta").fill("Quem lê os contadores");
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  const savedLine = page.locator(".pb-salva[data-consulta]");
  await savedLine.waitFor();
  const QID = await savedLine.getAttribute("data-consulta");
  assert.equal(QID, "quem-le-os-contadores");
  const cli = read(["query", "run", QID]);
  const http = await apiJson(`/queries/${QID}/run`);
  const [viaMcp] = await mcp([["baak_search", { saved: QID }]]);
  assert.deepEqual(ids(cli.itens), ids(http.itens));
  assert.deepEqual(ids(viaMcp.itens), ids(cli.itens));
  assert.ok(ids(cli.itens).includes(API) && ids(cli.itens).includes(UI), JSON.stringify(cli.itens));
  assert.ok(cli.revisao > 0 && /^\d{4}-\d\d-\d\dT/.test(cli.calculadoEm), "revisão e instante do cálculo");
  assert.equal(cli.consulta.termos, "contadores");
  assert.equal(cli.consulta.criadaPor, "pwa");
  ok("consulta-salva#salvar-reabrir: salva na Busca, a CLI, o HTTP e o MCP devolvem os mesmos itens com revisão e calculadoEm");

  // ---------------------------------------------------------------- no grafo: destaque sem esmaecer
  await page.goto(`${origin}/#/p/${project}/graph?consulta=${QID}`);
  const line = page.locator(`.consulta-grafo[data-consulta="${QID}"][data-estado="ok"]`);
  await line.waitFor();
  const nodeItems = cli.itens.filter((i) => i.natureza === "node").length;
  await page.waitForFunction((n) => document.querySelector(".grafo-mapa")?.dataset.consulta === String(n), nodeItems);
  assert.equal(await page.locator(".grafo-mapa").getAttribute("data-esmaecidos"), "0", "o restante do projeto continua visível");
  assert.match(await line.textContent(), /Quem lê os contadores/);
  await line.getByRole("button", { name: "Limpar consulta" }).click();
  await page.waitForFunction(() => document.querySelector(".grafo-mapa")?.dataset.consulta === "0");
  ok("consulta-salva#no-grafo: os resultados ficam destacados, nada esmaece, e Limpar desfaz");

  // ---------------------------------------------------------------- canvas com blocos vivo e congelado
  const frozenItems = cli.itens.map(({ id, titulo, tipo, natureza }) => ({ id, titulo, tipo, natureza }));
  const canvas = runJson(["canvas", "create", "--from-json", "-"], {
    titulo: "Quem lê os contadores", versao: 1, nos: [API, UI], fontes: ["conversa:consultas"],
    blocos: [
      { id: "viva", tipo: "consulta", consulta: QID, modo: "vivo" },
      { id: "guardada", tipo: "consulta", consulta: QID, modo: "congelado", resultado: { revisao: cli.revisao, calculadoEm: cli.calculadoEm, itens: frozenItems } },
      { id: "vazia", tipo: "consulta", consulta: "nada" },
    ],
  }).id;
  // um congelado sem resultado é recusado pelo validador, com o caminho do campo
  assert.throws(
    () => run(["canvas", "create", "--from-json", "-"], { titulo: "x", versao: 1, blocos: [{ id: "q", tipo: "consulta", consulta: QID, modo: "congelado" }] }),
    (e) => /resultado/.test(String(e.stderr)),
  );
  const canvasUrl = `${origin}/#/p/${project}/canvas/${canvas}`;
  await page.goto(canvasUrl);
  const live = page.locator('.consulta-bloco[data-modo="vivo"][data-consulta="' + QID + '"]');
  await live.and(page.locator('[data-estado="ok"]')).waitFor();
  // recalcula na leitura: a resposta de outra tela, em cache, dá lugar à da revisão atual
  const current = (await apiJson("/graph")).revision;
  await live.locator(`.consulta-meta[data-revisao="${current}"]`).waitFor();
  assert.match(await live.locator(".consulta-meta").textContent(), /^Calculada .+ sobre a revisão \d+, no servidor\.$/);
  // o vivo é o resultado de agora: o mesmo da CLI neste instante (o canvas novo também casa com "contadores")
  assert.deepEqual((await live.locator(".consulta-itens li").evaluateAll((els) => els.map((e) => e.dataset.item))).sort(), ids(read(["query", "run", QID]).itens));
  ok("bloco-de-consulta#vivo: o bloco vivo mostra o resultado atual, a revisão e quando foi calculado");

  // o grafo muda: um nó novo entra na consulta
  run(["record", "--from-json", "-"], {
    operations: [{ op: "create_node", type: "concept", id: "concept:contadores-do-painel", title: "Contadores do painel", summary: "Os contadores do painel inicial.", sources: conv, isolatedAllowed: "fixture" }],
  });
  await page.reload();
  const frozen = page.locator('.consulta-bloco[data-modo="congelado"]');
  await frozen.waitFor();
  assert.equal(Number(await frozen.locator(".consulta-meta").getAttribute("data-revisao")), cli.revisao);
  assert.match(await frozen.locator(".consulta-meta").textContent(), new RegExp(`congelado na revisão ${cli.revisao}`));
  assert.equal(await frozen.locator(".consulta-itens li").count(), frozenItems.length);
  await frozen.getByRole("button", { name: "Comparar com o atual" }).click();
  const diff = frozen.locator("[data-entraram]");
  await diff.waitFor();
  // entraram o nó novo e o próprio canvas (o título casa com "contadores"); nada saiu
  assert.equal(await diff.getAttribute("data-entraram"), "2");
  await frozen.locator(`li[data-marca="entrou"][data-item="${canvas}"]`).waitFor();
  assert.equal(await diff.getAttribute("data-sairam"), "0");
  await frozen.locator('li[data-marca="entrou"]').getByText("Contadores do painel").waitFor();
  ok("bloco-de-consulta#congelado: o resultado guardado mantém a revisão e a comparação mostra o que entrou depois");

  // vazio com cobertura completa (online)
  const empty = page.locator('.consulta-bloco[data-consulta="nada"]');
  await empty.and(page.locator('[data-estado="vazio"]')).waitFor();
  await empty.getByText("o resultado está vazio, com a cobertura completa").waitFor();
  assert.equal(await empty.locator(".consulta-cobertura").count(), 0);

  // offline: cópia baixada; uma consulta salva depois dela não tem dados; a da Busca pede naturezas que a cópia não cobre
  await page.goto(`${origin}/#/p/${project}/home`);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.getByRole("button", { name: "Editar", exact: true }).first().click();
  await page.getByRole("button", { name: "Baixar para editar offline", exact: true }).click();
  await page.locator(".baak-sync").getByText("Nova edição").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog.baak-sync[open]").waitFor({ state: "detached" });
  runJson(["query", "save", "painel", "--title", "Depois da cópia", "--id", "depois"]);
  run(["canvas", "update", canvas, "--revision", "1", "--from-json", "-"], {
    blocos: [
      { id: "viva", tipo: "consulta", consulta: QID, modo: "vivo" },
      { id: "vazia", tipo: "consulta", consulta: "nada" },
    ],
  });
  await context.setOffline(true);
  const off = await context.newPage();
  off.setDefaultTimeout(12000);
  await off.goto(canvasUrl, { waitUntil: "domcontentloaded" });
  // a cópia guarda o canvas como estava ao baixar (com o bloco congelado): o vivo é o que conta aqui
  const partial = off.locator(`.consulta-bloco[data-modo="vivo"][data-consulta="${QID}"]`);
  await partial.and(off.locator('[data-estado="parcial"]')).waitFor();
  const missing = await partial.locator(".consulta-cobertura").getAttribute("data-indisponiveis");
  assert.ok(missing.includes("requirement") && missing.includes("evidence"), missing);
  assert.match(await partial.locator(".consulta-meta").textContent(), /na cópia offline/);
  assert.ok((await partial.locator(".consulta-itens li").count()) >= 2, "a cobertura parcial ainda mostra o que a cópia tem");
  const emptyOff = off.locator('.consulta-bloco[data-consulta="nada"]');
  await emptyOff.and(off.locator('[data-estado="vazio"]')).waitFor();
  assert.equal(await emptyOff.locator(".consulta-cobertura").count(), 0, "vazio não é parcial");
  // uma consulta que a cópia não tem: sem dados, não vazio
  await off.goto(`${origin}/#/p/${project}/graph?consulta=depois`, { waitUntil: "domcontentloaded" });
  await off.locator('.consulta-grafo[data-consulta="depois"][data-estado="sem-dados"]').waitFor();
  await off.close();
  await context.setOffline(false);
  ok("bloco-de-consulta#cobertura: offline, parcial diz quais naturezas faltam, vazio diz que está vazio e sem cópia vira sem-dados");

  // ---------------------------------------------------------------- simulação descartável
  const before = { revision: (await apiJson("/graph")).revision, journal: (await apiJson("/journal?limit=500")).length, changes: read(["change", "list"]), specs: await apiJson("/specs") };
  await page.goto(`${canvasUrl}?sel=${encodeURIComponent(API)}`);
  const card = page.locator(`[data-previa] [data-objeto="${API}"]`);
  await card.waitFor();
  await card.getByRole("button", { name: "Simular" }).click();
  const sim = card.locator(".po-simulacao");
  await sim.getByRole("button", { name: "Simular", exact: true }).click();
  const result = sim.locator(".po-simulacao-resultado");
  await result.waitFor();
  await result.locator(`[data-cenario="${SCENARIO}"][data-conflito="true"]`).waitFor();
  await result.locator(`[data-consumidor="${UI}"]`).waitFor();
  assert.ok((await result.locator(".po-sim-lacunas li").count()) >= 1, "lacunas declaradas");
  assert.equal(await result.getAttribute("data-gravado"), "false");
  // a mesma simulação pelo MCP e pela CLI, com os campos
  const [viaMcpSim] = await mcp([["baak_change_simulate", { whatIf: { object: API, operation: "alterar", fields: ["nodes"] } }]]);
  const cliSim = read(["what-if", API, "--operation", "change", "--field", "nodes"]);
  assert.deepEqual(viaMcpSim.cenarios, cliSim.cenarios);
  assert.deepEqual(cliSim.cenarios[0].campos, ["nodes"]);
  ok("simulacao-descartavel#simular: o cenário que exige nodes e canvases fica em conflito, com o consumidor e as lacunas, igual no MCP e na CLI");

  // converter: rascunho validado, nada gravado
  await result.getByRole("button", { name: "Converter em proposta" }).click();
  const draft = result.locator('.po-rascunho[data-valido="true"][data-gravado="false"]');
  await draft.waitFor();
  assert.match(await draft.locator(".po-rascunho-comando").textContent(), /^baak change create --from /);
  const parsed = JSON.parse(await draft.locator(".po-rascunho-json").textContent());
  assert.ok(parsed.deltas?.length >= 1 && parsed.titulo, "rascunho de contrato");
  assert.deepEqual(read(["change", "list"]), before.changes, "nenhuma Change criada ao converter");
  ok("simulacao-descartavel#converter: o rascunho vem validado por baak_change_create simulate e nada é gravado");

  // descartar: a seleção inicial volta e nada mudou
  await sim.getByRole("button", { name: "Descartar" }).click();
  await card.locator(".po-simulacao").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("sel")), API);
  assert.equal((await apiJson("/graph")).revision, before.revision, "revisão do grafo igual");
  assert.equal((await apiJson("/journal?limit=500")).length, before.journal, "diário igual");
  assert.deepEqual(await apiJson("/specs"), before.specs, "specs iguais");
  assert.deepEqual(read(["change", "list"]), before.changes, "Changes iguais");
  ok("simulacao-descartavel#descartar: a revisão, as specs e as Changes são as mesmas e a seleção inicial volta");

  assert.deepEqual(failures, []);
  await context.close();

  // ---------------------------------------------------------------- en-US
  {
    const en = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await en.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
    const p = await en.newPage();
    p.setDefaultTimeout(8000);
    await p.goto(canvasUrl);
    await p.locator(`.consulta-bloco[data-consulta="${QID}"] .consulta-meta`).getByText(/^Computed .+ at revision \d+, on the server\.$/).waitFor();
    await p.locator('.consulta-bloco[data-consulta="nada"]').getByText("the result is empty, with full coverage").waitFor();
    await p.goto(`${origin}/#/p/${project}/search?q=contadores`);
    await p.getByRole("button", { name: "Save query" }).waitFor();
    ok("en-US: live block, empty result and Save query");
    await en.close();
  }

  for (const r of results) console.log("OK", r);
  console.log(`consultas: ${results.length} cenários`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

// visualizador/selecao#caminho-entre-dois e agentes/delegacao (F9, acoes-e-agentes-a-partir-da-selecao): com um objeto
// fixado e outro selecionado, a prévia explica os caminhos registrados (igual ao HTTP, ao MCP baak_neighbors com `to` e à
// CLI `baak neighbors --to`), declara o limite quando não há caminho e oferece Conectar só com verbos válidos, conferindo a
// aresta depois; "Perguntar a um agente" monta o pacote que o baak_context com `selection` também devolve, e a retomada
// marca o que mudou; a evidência de um cenário aparece junto ao nó citado e, quando a Change ganha revisão nova, fica
// desatualizada sem provar a revisão nova.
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

const temp = mkdtempSync(join(tmpdir(), "baak-acoes-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "acoes";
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
const SVC = "service:servidor";
const RULE = "business-rule:nomes-antes-dos-totais";
const SCENARIO = "seletor/lista#nomes-primeiro#c1";
const results = [];
const ok = (msg) => results.push(msg);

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
    await ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "acoes", version: "1" } });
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
  const conv = [{ kind: "conversation", reference: "acoes" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "endpoint", id: API, title: "Catálogo de projetos", summary: "GET /api/projects com totais.", sources: conv },
      { op: "create_node", type: "module", id: UI, title: "Seletor web", summary: "Lista os projetos.", sources: conv },
      { op: "create_node", type: "service", id: SVC, title: "Servidor", summary: "baak serve.", sources: conv },
      { op: "create_node", type: "business-rule", id: RULE, title: "Nomes antes dos totais", summary: "A lista fica utilizável antes dos contadores.", sources: conv, isolatedAllowed: "fixture" },
      { op: "link", from: UI, type: "calls", to: API, description: "o seletor chama o catálogo" },
      { op: "link", from: SVC, type: "exposes", to: API, description: "o servidor expõe o catálogo" },
      { op: "link", from: UI, type: "depends-on", to: SVC, description: "o seletor depende do servidor" },
    ],
  });
  const canvas = runJson(["canvas", "create", "--from-json", "-"], {
    titulo: "Seletor e catálogo", versao: 1, nos: [API, UI, RULE], fontes: ["conversa:acoes"],
    blocos: [{ id: "quem", tipo: "cartoes", itens: [
      { titulo: "Catálogo", texto: "O resumo com totais.", no: API },
      { titulo: "Seletor", texto: "Quem lê.", no: UI },
      { titulo: "Regra", texto: "Nomes primeiro.", no: RULE },
    ] }],
  }).id;
  const contract = (design) => ({
    esquema: 1, id: "nomes-primeiro", titulo: "Nomes antes dos totais", objetivo: "Fixture das ações", escopo: ["Teste"], naoObjetivos: ["Produção"],
    design, decisoes: [], dependencias: [],
    deltas: [{
      id: "d1", capacidade: "seletor/lista", operacao: "adicionar", requisito: "nomes-primeiro", nome: "Nomes primeiro",
      conteudo: { enunciado: "O seletor DEVE mostrar os nomes antes dos totais.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN os totais atrasam", "THEN os nomes já aparecem"] }], nos: [UI], fontes: [], depende: [] },
    }],
    tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: [SCENARIO], escopo: ["x"], criterios: ["y"] }],
  });
  run(["change", "create", "--from", "-"], contract("Fixture"));
  run(["change", "start", "nomes-primeiro", "--revision", "1"]);
  // o agente registra a evidência executando o teste (aqui, `true`)
  execFileSync(baak, ["change", "evidence", "nomes-primeiro", ...db, "--project", project, "--by", "agente", "--revision", "1", "--scenario", SCENARIO,
    "--kind", "teste", "--environment", "ci", "--task", "t1", "--source", "apps/web/src/components/AgentHandoff.tsx", "--run", "--", "true"], { stdio: "ignore" });

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const apiJson = async (path) => (await fetch(`${origin}/api/projects/${project}${path}`)).json();
  const tasksBefore = await apiJson("/tasks");

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const card = (id) => page.locator(`[data-previa] [data-objeto="${id}"]`);
  const mention = (id) => page.locator(`main a.no-link[data-no="${id}"]`).first();
  const canvasUrl = `${origin}/#/p/${project}/canvas/${canvas}`;

  // ---------------------------------------------------------------- caminho entre dois, igual nas três vias
  await page.goto(canvasUrl);
  await mention(UI).click();
  await card(UI).getByRole("button", { name: "Fixar" }).click();
  await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("fixo") === id, UI);
  await mention(API).click();
  const path = card(API).locator(".po-caminho[data-caminho='sim']");
  await path.waitFor();
  const lists = path.locator("ol.po-passos");
  assert.equal(await lists.count(), 2);
  assert.deepEqual(
    (await lists.nth(0).locator("li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()),
    ["Seletor web", "→ chama Catálogo de projetos"],
  );
  assert.deepEqual(
    (await lists.nth(1).locator("li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()),
    ["Seletor web", "→ depende de Servidor", "→ expõe Catálogo de projetos"],
  );
  // o passo contra a aresta é lido pela inversa: do catálogo ao seletor, "é chamado por"
  const http = await apiJson(`/paths?from=${encodeURIComponent(UI)}&to=${encodeURIComponent(API)}`);
  const back = await apiJson(`/paths?from=${encodeURIComponent(API)}&to=${encodeURIComponent(UI)}`);
  assert.equal(back.paths[0].steps[0].reading, "called-by");
  assert.equal(back.paths[0].steps[0].along, false);
  const [viaMcp] = await mcp([["baak_neighbors", { id: UI, to: API }]]);
  const viaCli = read(["neighbors", UI, "--to", API]);
  assert.deepEqual(viaMcp.paths, http.paths, "MCP = HTTP");
  assert.deepEqual(viaCli.paths, http.paths, "CLI = HTTP");
  ok("caminho-entre-dois#caminho: dois caminhos com o verbo de cada passo; HTTP, MCP (baak_neighbors to) e CLI iguais");

  // ---------------------------------------------------------------- sem caminho: o limite, nunca "não relacionados"
  await card(UI).getByRole("button", { name: "Desafixar" }).first().click();
  await mention(RULE).click();
  await card(RULE).getByRole("button", { name: "Fixar" }).click();
  await mention(API).click();
  const none = card(API).locator(".po-caminho[data-caminho='nenhum']");
  await none.waitFor();
  await none.locator("[data-lacuna='SEM_CAMINHO_NO_LIMITE']").getByText("nenhum caminho registrado até 3 saltos (isso não quer dizer que não haja relação)").waitFor();
  const [noneMcp] = await mcp([["baak_neighbors", { id: RULE, to: API }]]);
  assert.deepEqual(noneMcp.gaps.map((g) => g.code), ["SEM_CAMINHO_NO_LIMITE"]);
  assert.equal(noneMcp.maxHops, 3);
  ok("caminho-entre-dois#sem-caminho: declara o limite de 3 saltos, igual no MCP");

  // ---------------------------------------------------------------- Conectar: verbos válidos, descrição e conferência
  const connectButton = none.getByRole("button", { name: "Conectar" });
  await connectButton.focus();
  await page.keyboard.press("Enter");
  const form = card(API).locator(".po-conectar");
  await form.waitFor();
  const verbs = await form.locator("select[name='verbo'] option").evaluateAll((els) => els.map((e) => e.value));
  // o catálogo decide: de uma regra a um endpoint cabem estes verbos (os demais esperam outros tipos)
  assert.deepEqual(verbs, ["depends-on", "part-of", "replaces", "related-to"]);
  const [catalog] = [await apiJson("/schema")];
  const accepts = (list, t) => !list.length || list.includes(t);
  const expected = catalog.relations.filter((r) => accepts(r.from, "business-rule") && accepts(r.to, "endpoint")).map((r) => r.id);
  assert.deepEqual(verbs, expected, "os mesmos do catálogo em /schema");
  const copy = form.getByRole("button", { name: "Copiar comando" });
  assert.ok(await copy.isDisabled(), "sem descrição não copia");
  await form.getByText("Escreva a descrição: baak link a exige.").waitFor();
  await form.locator("select[name='verbo']").selectOption("related-to");
  await form.getByLabel("Descrição (obrigatória)").fill("o catálogo atende à regra dos nomes primeiro");
  const command = await form.locator("pre.comando code").textContent();
  assert.equal(command, `baak link '${RULE}' 'related-to' '${API}' --description 'o catálogo atende à regra dos nomes primeiro' --project 'acoes' --by "$USER"`);
  await copy.click();
  await form.getByText("Comando copiado.").first().waitFor();
  await form.getByRole("button", { name: "Já rodei: conferir" }).click();
  await form.getByText("A relação ainda não existe.").waitFor();
  run(["link", RULE, "related-to", API, "--description", "o catálogo atende à regra dos nomes primeiro"]);
  await form.getByRole("button", { name: "Já rodei: conferir" }).click();
  await card(API).getByText('A relação "relacionado a" foi gravada.').first().waitFor();
  await card(API).locator(".po-caminho[data-caminho='sim']").waitFor();
  ok("caminho-entre-dois#conectar: só verbos aceitos, descrição obrigatória, aresta conferida depois de rodar (teclado)");

  // ---------------------------------------------------------------- Perguntar a um agente: o pacote = baak_context selection
  await card(RULE).getByRole("button", { name: "Desafixar" }).first().click();
  await mention(UI).click();
  await card(UI).getByRole("button", { name: "Fixar" }).click();
  await mention(API).click();
  await card(API).getByRole("button", { name: "Perguntar a um agente" }).click();
  const agent = card(API).locator(".po-agente");
  const question = "Por que o seletor espera os totais do catálogo?";
  await agent.getByLabel("Pergunta").fill(question);
  await agent.getByRole("button", { name: "Montar pacote" }).click();
  await page.waitForFunction(() => document.querySelector(".po-agente")?.getAttribute("data-estado") === "ok");
  const prompt = await agent.locator(".po-prompt code").textContent();
  assert.match(prompt, new RegExp(`^Pergunta: ${question.replace("?", "\\?")}`));
  assert.ok(prompt.includes(`- ${API} — Catálogo de projetos`) && prompt.includes(`- ${UI} — Seletor web`), prompt);
  assert.ok(prompt.includes(`${origin}/#/p/acoes/graph?sel=${API}&fixo=${UI}`), "link navegável completo");
  assert.ok(prompt.includes("baak_context"), "diz como retomar");
  await agent.getByRole("button", { name: "Copiar prompt" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), prompt, "o prompt copiado é o mostrado");
  const webPackage = await apiJson(`/handoff?sel=${encodeURIComponent(`${API},${UI}`)}&pergunta=${encodeURIComponent(question)}`);
  const [viaContext] = await mcp([["baak_context", { selection: [API, UI], question }]]);
  for (const k of ["selection", "objects", "path", "sources", "gaps", "link", "revision", "question"]) {
    assert.deepEqual(viaContext[k], webPackage[k], `pacote igual em ${k}`);
  }
  assert.ok(Array.isArray(viaContext.gaps), "lacunas sempre presentes");
  ok("pacote-da-selecao#montar: prompt com referências navegáveis e link, copiado; baak_context selection devolve o mesmo pacote");

  // ---------------------------------------------------------------- retomar: o que mudou desde a consulta
  await sleep(1100);
  run(["update-node", UI, "--summary", "Lista os nomes e depois os totais.", "--note", "nomes primeiro"]);
  const [resumed] = await mcp([["baak_context", { selection: [API, UI], question, since: webPackage.consultedAt }]]);
  assert.ok(resumed.revision > webPackage.revision);
  assert.ok(resumed.changedSince.some((c) => c.id === UI && c.operations.includes("update")), JSON.stringify(resumed.changedSince));
  // a lista vem em ordem de id; o que foi gravado no mesmo segundo da consulta também aparece (nunca falta)
  assert.match(resumed.prompt, /Mudou desde a consulta anterior:\n(- .*\n)*- module:seletor-web \(update\)/);
  ok("pacote-da-selecao#retomar: a mesma seleção com since marca o que mudou e a revisão nova");

  // ---------------------------------------------------------------- evidência na origem e revisão concorrente
  await page.goto(canvasUrl);
  await page.reload();
  await mention(UI).click();
  const evidence = card(UI).locator(`.po-evidencias li[data-evidencia]`);
  await evidence.first().waitFor();
  assert.equal(await evidence.getAttribute("data-atual"), "sim");
  assert.match(await evidence.textContent(), new RegExp(`${SCENARIO}.*aprovado · revisão 1 · ci.*atual`, "s"));
  assert.equal(await evidence.locator("a").getAttribute("href"), `#/p/${project}/changes/nomes-primeiro`);
  ok("resultado-na-origem#aparece: a prévia do nó citado mostra a evidência com revisão, ambiente e link para a Change");

  run(["change", "revise", "nomes-primeiro", "--revision", "1", "--from", "-"], contract("Fixture revisada: os totais chegam depois"));
  await page.reload();
  await evidence.first().waitFor();
  await page.waitForFunction(() => document.querySelector(".po-evidencias li[data-evidencia]")?.getAttribute("data-atual") === "nao");
  assert.match(await evidence.textContent(), /desatualizada/);
  await evidence.getByText("Prova da revisão 1; a Change está na revisão 2, que ainda não tem esta prova.").waitFor();
  const conformance = read(["change", "conformance", "nomes-primeiro"]);
  assert.equal(conformance.revisao, 2);
  assert.ok(conformance.semProva.includes(SCENARIO), "o cenário fica sem prova na revisão nova");
  assert.equal(conformance.verificavel, false, "nenhum aceite indevido");
  ok("resultado-na-origem#revisao-concorrente: a evidência fica na revisão 1, desatualizada, e a revisão 2 segue sem prova");

  // nada foi criado na navegação (Trabalho, Change)
  assert.deepEqual(await apiJson("/tasks"), tasksBefore);
  await context.close();

  // ---------------------------------------------------------------- en-US
  {
    const en = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await en.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
    const p = await en.newPage();
    p.setDefaultTimeout(8000);
    await p.goto(`${canvasUrl}?fixo=${encodeURIComponent(UI)}&sel=${encodeURIComponent(API)}`);
    await p.locator(`[data-previa] [data-objeto="${API}"] .po-caminho`).getByText("calls").first().waitFor();
    await p.locator(`[data-previa] [data-objeto="${API}"]`).getByRole("button", { name: "Ask an agent" }).waitFor();
    await p.locator(`[data-previa] [data-objeto="${UI}"] .po-evidencias`).getByText("stale").waitFor();
    ok("en-US: path, Ask an agent and stale evidence");
    await en.close();
  }

  for (const r of results) console.log("OK", r);
  console.log(`acoes-agentes: ${results.length} cenários`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

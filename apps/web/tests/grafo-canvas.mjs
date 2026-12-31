// Do Grafo ao Canvas e de volta: um recorte de dois objetos vira pedido à IA; o pedido sobrevive à falha do modelo e ao
// recarregar; uma revisão publicada no meio não é sobrescrita; a explicação leva de volta ao mapa; e as outras telas
// abrem o mesmo pedido com o contexto delas. O modelo local é imitado. Run from the repository root after building
// baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-grafo-canvas-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "shop";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const url = `${origin}/#/p/${project}/`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
}).toString();
const CHECKOUT = "module:checkout";
const PAYMENT = "endpoint:payments";
const done = [];

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const sources = [{ kind: "conversation", reference: "grafo-canvas" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "module", id: CHECKOUT, title: "Tela de compra", summary: "Fecha o pedido e pede o pagamento.", sources },
      { op: "create_node", type: "endpoint", id: PAYMENT, title: "Pagamentos", summary: "Cobra o pedido uma única vez.", sources },
      { op: "link", from: CHECKOUT, type: "consumes", to: PAYMENT, description: "a compra pede a cobrança" },
    ],
  });
  const contract = {
    esquema: 1, id: "cobranca-unica", titulo: "Cobrança única", objetivo: "Não cobrar duas vezes", escopo: ["Pagamentos"], naoObjetivos: ["Estorno"],
    design: "Chave por pedido", decisoes: [], dependencias: [],
    deltas: [{
      id: "d1", capacidade: "pagamentos/cobranca", operacao: "adicionar", requisito: "unica", nome: "Cobrança única",
      conteudo: { enunciado: "A loja DEVE cobrar cada pedido uma vez.", cenarios: [{ id: "repetida", nome: "Pedido repetido", obrigatorio: true, passos: ["WHEN o pedido chega duas vezes", "THEN só uma cobrança existe"] }], nos: [PAYMENT], fontes: [], depende: [] },
    }],
    tarefas: [{ id: "t1", titulo: "Chave por pedido", obrigatoria: true, depende: [], cenarios: ["pagamentos/cobranca#unica#repetida"], escopo: ["x"], criterios: ["y"] }],
  };
  run(["change", "create", "--from", "-"], contract);

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" }, stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const graph = async () => (await fetch(`${origin}/api/projects/${project}/graph`)).json();
  const canvasOf = async (id) => (await fetch(`${origin}/live/${project}/canvas/${id}.json`)).json();
  const before = await graph();

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await context.route("**/api/viewer/tours", (route) => route.fulfill({ status: 503 }));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let response; // nula: o modelo local está fora do ar
  let asked;
  await page.route("http://127.0.0.1:11434/api/chat", (route) => {
    asked = route.request().postData();
    return response ? route.fulfill({ json: { message: { content: JSON.stringify(response) } } }) : route.abort();
  });
  const ai = page.locator("dialog.baak-ai");
  const close = () => ai.getByRole("button", { name: "Fechar", exact: true }).click();
  const published = ai.getByText("Abrir Canvas");
  const publish = () => ai.getByRole("button", { name: "Aprovar e publicar" }).click();

  // ------------------------------------------------------------------ dois objetos do mapa, com a relação entre eles
  const cut = JSON.stringify([CHECKOUT, PAYMENT]);
  await page.goto(`${url}graph?${new URLSearchParams({ sel: CHECKOUT, recorte: cut })}`);
  await page.locator(".invest-open").getByText(/2/).waitFor();
  if (await page.locator(".invest-open").getAttribute("aria-expanded") !== "true") await page.locator(".invest-open").click();
  const tray = page.locator(".invest-tools");
  await tray.getByText(/2 objetos.*1 relaç/).waitFor();
  await tray.locator(".canvas-ai-open").click();
  const question = "Explique por que a compra não é cobrada duas vezes";
  await ai.locator("textarea").fill(question);

  // o modelo fora do ar não perde o pedido, nem ao recarregar a página
  await ai.getByRole("button", { name: "Gerar prévia" }).click();
  await ai.getByRole("alert").waitFor();
  assert.equal(await ai.locator("textarea").inputValue(), question);
  await page.reload();
  await tray.locator(".canvas-ai-open").click();
  assert.equal(await ai.locator("textarea").inputValue(), question, "o pedido volta depois de recarregar");
  done.push("pedido mantido com o modelo fora do ar e depois de recarregar");

  response = { titulo: "Cobrança do pedido", texto: "A tela de compra pede a cobrança e o pagamento cobra o pedido uma única vez." };
  await ai.getByRole("button", { name: "Gerar prévia" }).click();
  await publish();
  await published.waitFor();
  for (const id of [CHECKOUT, PAYMENT]) assert.ok(asked.includes(id), `o pedido leva ${id}`);
  const id = (await published.getAttribute("href")).split("?")[0].split("/").pop();
  const created = await canvasOf(id);
  assert.deepEqual([...created.nos].sort(), [CHECKOUT, PAYMENT].sort());
  assert.equal(created.blocos.find((b) => b.tipo === "diagrama").arestas.length, 1, "a relação do recorte vira a seta");
  done.push("recorte de dois objetos publicado com a relação entre eles");

  // ------------------------------------------------------------------ revisão publicada por outro no meio do pedido
  await published.click();
  await page.locator(".leitor-avulso[data-canvas]").waitFor();
  await page.locator(".doc-acoes .canvas-ai-open").click();
  await ai.locator("select").selectOption("explicacao");
  await ai.locator("textarea").fill("Diga o que acontece com pedidos repetidos");
  response = { texto: "Um pedido repetido não gera outra cobrança." };
  await ai.getByRole("button", { name: "Gerar prévia" }).click();
  await ai.getByText("Versão atual").waitFor();
  run(["canvas", "update", id, "--revision", String(created.revisao), "--from-json", "-"], { titulo: "Cobrança do pedido, revista" });
  await publish();
  await ai.getByRole("alert").getByText(/revisão mudou/).waitFor();
  assert.equal((await canvasOf(id)).blocos[0].texto, created.blocos[0].texto, "a revisão de outra pessoa não é sobrescrita");
  await ai.getByRole("button", { name: /Retomar pedido sobre a revisão/ }).click();
  await ai.getByRole("button", { name: "Gerar prévia" }).click();
  await publish();
  await published.waitFor();
  const revised = await canvasOf(id);
  assert.equal(revised.titulo, "Cobrança do pedido, revista");
  assert.equal(revised.blocos[0].texto, response.texto);
  assert.deepEqual(revised.blocos.slice(1), created.blocos.slice(1), "os outros blocos ficam iguais");
  assert.deepEqual(revised.nos, created.nos);
  await close();
  done.push("revisão concorrente preservada e pedido retomado sobre ela");

  // ------------------------------------------------------------------ de volta ao mapa
  await page.locator(".doc-acoes a[href*='/graph?']").first().click();
  await page.locator(".canvas-encaixado").waitFor();
  assert.ok(created.nos.includes(new URLSearchParams(decodeURIComponent(page.url()).split("?")[1]).get("sel")));
  done.push("volta do canvas ao mapa com o objeto selecionado");

  // ------------------------------------------------------------------ as outras telas levam o contexto delas
  const screens = {
    "Busca": ["search?q=pagamentos", PAYMENT],
    "Change": ["changes/cobranca-unica", "cobranca-unica"],
    "Roadmap": ["roadmap?sel=cobranca-unica", "cobranca-unica"],
    "Diário": ["journal", ""],
  };
  for (const [name, [path, mark]] of Object.entries(screens)) {
    await page.goto(url + path);
    if (name === "Roadmap" && !(await page.locator(".baak-investigate").first().isVisible().catch(() => false)))
      await page.getByRole("button", { name: /Cobrança única/ }).first().click();
    if (name === "Diário") {
      const event = page.locator(".journal-event-title");
      await event.first().waitFor({ state: "attached" });
      // o evento pode estar dentro de um grupo recolhido
      await event.first().evaluate((el) => { for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true; });
      await event.first().click();
    }
    await page.locator(".baak-investigate .canvas-ai-open").first().click();
    await ai.locator("textarea").waitFor();
    await ai.locator("textarea").fill("Explique");
    response = { titulo: "Resposta", texto: "O pagamento cobra o pedido uma única vez." };
    asked = "";
    await ai.getByRole("button", { name: "Gerar prévia" }).click();
    await ai.locator(".baak-ai-preview").waitFor();
    assert.ok(asked.includes(mark), `${name}: o pedido leva ${mark}`);
    await close();
  }
  done.push(`pedido aberto com o contexto em ${Object.keys(screens).join(", ")}`);

  const after = await graph();
  assert.deepEqual([after.nodes.length, after.edges.length], [before.nodes.length, before.edges.length], "o Grafo não muda");
  assert.deepEqual(await (await fetch(`${origin}/api/projects/${project}/tasks`)).json(), [], "nenhum Trabalho criado");
  console.log("OK • " + done.join("; "));
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

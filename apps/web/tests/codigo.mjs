// Nomes de código citados em textos: grafia própria, link para a definição, painel com trecho e conhecimento, Voltar
// no celular, prosa intocada e trecho negado quando o servidor não o libera.
// Run from the repository root after building baak-cli and the web app (BAAK_WEB aponta outra pasta compilada).
// BAAK_FOTOS=<pasta> guarda capturas.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-codigo-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const root = join(temp, "raiz");
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, "--project", "codigo", ...db, "--by", "test"], { input: input && JSON.stringify(input), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });
const file = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

const ARQUIVO = "internal/repository/order_summary_projection.go";
const DESIGN = `Em deriveOrderSummary (${ARQUIVO}) há dois pontos que zeram Values[2] e Values[3]: quando stageRank > 0 e quando há ORDER_COMPLETED. O case QUEUED continua como está, com entrada/saida e o GitHub.

Os já decididos só mudam com a reconstrução por cmd/order-summary-rebuild, a partir de order_stage_facts. O nome nome_que_nao_existe só ganha a grafia, e \`stageRank\` entre crases também leva ao código.`;

let server;
let browser;
try {
  file(`projetos/billing/${ARQUIVO}`, "package repository\n\n// deriva a projeção\nfunc deriveOrderSummary(id string) error {\n\tvar stageRank int\n\tif stageRank > 0 {\n\t\treturn nil\n\t}\n\treturn nil\n}\n\nfunc outra() {}\n");
  file("projetos/billing/cmd/order-summary-rebuild/main.go", "package main\n\nconst done = \"ORDER_COMPLETED\"\n");
  file("projetos/billing/migrations/1.sql", "create table order_stage_facts (id uuid);\n");
  file("projetos/web/src/a.ts", "export function deriveOrderSummary() {}\n");
  for (const repo of ["billing", "web"]) for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "x"], ["remote", "add", "origin", `git@github.com:acme/${repo}.git`]])
    execFileSync("git", ["-C", join(root, "projetos", repo), ...args]);
  execFileSync(baak, ["project", "create", "codigo", "--root", root, ...db], { stdio: "ignore" });
  run(["add-node", "--type", "concept", "--id", "concept:projecao", "--title", "Projeção de pedidos", "--summary", "Calculada por deriveOrderSummary.", "--source", `code:projetos/billing:${ARQUIVO}`, "--no-domain"]);
  run(["change", "create", "--from", "-"], {
    id: "pedidos", titulo: "Corrige contadores", objetivo: "Manter os contadores de order_stage_facts.", escopo: ["Alterar stageRank"], naoObjetivos: ["Nada além"], design: DESIGN, decisoes: [],
    deltas: [{ id: "d1", capacidade: "teste/pedidos", operacao: "adicionar", requisito: "req", nome: "Req", conteudo: { enunciado: "O sistema DEVE contar.", cenarios: [{ id: "c1", nome: "C", passos: ["WHEN ocorre", "THEN conta"] }] } }],
    tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: ["teste/pedidos#req#c1"], escopo: ["x"], criterios: ["y"] }],
  });
  server = spawn(baak, ["serve", "--web", process.env.BAAK_WEB ?? "apps/web/dist", "--addr", addr, ...db], { env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_EDITOR: "vscode" }, stdio: "ignore" });
  for (let n = 0; n < 100 && !(await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)); n++) await sleep(100);

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "pt-BR", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const asked = [];
  page.on("request", (r) => { if (/\/code\?/.test(r.url())) asked.push(r.url()); });
  const shot = (name) => process.env.BAAK_FOTOS && page.screenshot({ path: join(process.env.BAAK_FOTOS, `${name}.png`) });
  const panel = page.locator("[data-painel-codigo]");
  const link = (text) => page.locator(".ch-conteudo a.ref-cod", { hasText: text }).first();

  await page.goto(`${origin}/#/p/codigo/changes/pedidos`);
  await link("deriveOrderSummary").waitFor();
  const names = await page.evaluate(() => {
    const own = (sel) => [...new Set([...document.querySelectorAll(`.ch-conteudo ${sel}`)].map((e) => e.textContent))];
    return { links: own("a.ref-cod"), plain: own("code.ref-cod"), text: document.querySelector(".ch-conteudo").textContent };
  });
  for (const name of ["deriveOrderSummary", ARQUIVO, "stageRank", "ORDER_COMPLETED", "cmd/order-summary-rebuild", "order_stage_facts"]) assert.ok(names.links.includes(name), `sem link: ${name}`);
  assert.deepEqual(names.plain.sort(), ["Values[2]", "Values[3]", "nome_que_nao_existe"]);
  assert.ok(names.text.includes(DESIGN.split("\n")[0]), "o texto mudou");
  assert.equal(asked.length, 1, `um pedido por página: ${asked.length}`);
  // o caminho vira etiqueta: à vista só o fim; no texto, na cópia e para o leitor de tela, inteiro
  const label = await link(ARQUIVO).evaluate((e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const copied = getSelection().toString();
    getSelection().removeAllRanges();
    const folder = e.querySelector(".ref-pasta").getBoundingClientRect();
    return { copied, name: e.getAttribute("aria-label"), hidden: folder.width, kind: e.dataset.tipo, lines: e.getClientRects().length };
  });
  assert.deepEqual(label, { copied: ARQUIVO, name: ARQUIVO, hidden: 0, kind: "file", lines: 1 });
  assert.equal(await link("cmd/order-summary-rebuild").getAttribute("data-tipo"), "dir");
  assert.equal(await page.locator(".ch-conteudo code.ref-caminho").count(), 0);
  assert.match(await link("stageRank").evaluate((e) => getComputedStyle(e).fontFamily), /Mono/);
  await link("deriveOrderSummary").scrollIntoViewIfNeeded();
  await shot("codigo-texto");

  // a definição do repositório citado, com o trecho, o remoto e o conhecimento; a do outro repositório fica à mão
  await link("deriveOrderSummary").click();
  await panel.locator(".pc-trecho").waitFor();
  assert.equal(await panel.locator(".pc-endereco").innerText(), `${ARQUIVO}:4`);
  assert.equal(await panel.locator(".citada").count(), 7);
  assert.match(await panel.locator("a", { hasText: "Abrir no repositório" }).getAttribute("href"), /^https:\/\/github\.com\/acme\/billing\/blob\/[0-9a-f]{40}\/internal\/repository\/.*#L4/);
  await panel.locator("a", { hasText: "Projeção de pedidos" }).waitFor();
  await shot("codigo-painel");
  await panel.locator("a", { hasText: "src/a.ts:1" }).click();
  await panel.locator(".pc-endereco", { hasText: "src/a.ts:1" }).waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "deriveOrderSummary");

  // pasta: lista e entra no arquivo
  await link("cmd/order-summary-rebuild").click();
  await panel.locator("a", { hasText: "main.go" }).click();
  await panel.locator(".pc-trecho").waitFor();

  // o endereço reabre o painel
  await page.reload();
  await panel.locator(".pc-trecho").waitFor();

  // celular: folha que o Voltar fecha; sem acesso ao trecho, o lugar e o repositório continuam
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR", isMobile: true, hasTouch: true, serviceWorkers: "block" });
  const small = await phone.newPage();
  small.setDefaultTimeout(8000);
  await small.route(/\/code\/place\?/, async (route) => {
    const response = await route.fetch();
    const { excerpt, editor, lines, ...rest } = await response.json();
    await route.fulfill({ response, json: { ...rest, excerptAllowed: false } });
  });
  await small.goto(`${origin}/#/p/codigo/changes/pedidos`);
  const first = small.locator(".ch-conteudo .md a.ref-cod", { hasText: "deriveOrderSummary" }).first();
  await first.waitFor();
  await first.scrollIntoViewIfNeeded();
  if (process.env.BAAK_FOTOS) await small.screenshot({ path: join(process.env.BAAK_FOTOS, "codigo-celular.png") });
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "a página rola de lado");
  // a etiqueta não parte no meio nem passa da margem do texto
  const chips = await small.locator(".ref-caminho").evaluateAll((all) => all.map((e) => ({ lines: e.getClientRects().length, over: e.getBoundingClientRect().right - e.closest("p, li").getBoundingClientRect().right })));
  assert.ok(chips.length && chips.every((c) => c.lines === 1 && c.over <= 0.5), JSON.stringify(chips));
  await first.tap();
  await small.getByText("O trecho só aparece no computador em que o baak roda").waitFor();
  assert.equal(await small.locator(".pc-trecho").count(), 0);
  await small.getByText("Abrir no repositório").waitFor();
  if (process.env.BAAK_FOTOS) await small.screenshot({ path: join(process.env.BAAK_FOTOS, "codigo-celular-painel.png") });
  await small.goBack();
  await small.locator("[data-painel-codigo]").waitFor({ state: "detached" });
  assert.match(small.url(), /changes\/pedidos/);

  assert.deepEqual(errors, []);
  console.log("codigo: ok");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

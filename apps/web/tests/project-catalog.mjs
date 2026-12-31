// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-project-catalog-"));
const binary = resolve("target/debug/baak");
const home = join(temp, "home");
const secondary = join(temp, "secondary.db");
const postgres = process.env.BAAK_TEST_CATALOG_POSTGRES_URL;
const secondaryUrl = postgres ?? `sqlite:${secondary}`;
const checkout = join(temp, "shop");
const worktree = join(temp, "shop-worktree");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("BAAK_")));
Object.assign(env, {
  HOME: home,
  XDG_CONFIG_HOME: join(temp, "xdg-config"),
  XDG_DATA_HOME: join(temp, "data"),
  BAAK_CONFIG_DIR: join(temp, "config"),
  BAAK_DEFAULT_DATABASE: "1",
  BAAK_AUTH_MODE: "off",
  BAAK_LANG: "pt-BR",
  BAAK_READ_CACHE_PATH: "",
});
mkdirSync(home, { recursive: true });
mkdirSync(checkout);
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const address = `127.0.0.1:${socket.address().port}`;
await new Promise((done) => socket.close(done));
const base = `http://${address}`;
const web = resolve("apps/web/dist");
const run = (...args) => execFileSync(binary, args, { env, cwd: temp, encoding: "utf8" });
const actors = new Set();

function child(args, cwd = temp, extra = {}) {
  const process = spawn(binary, args, { cwd, env: { ...env, ...extra }, stdio: ["pipe", "pipe", "inherit"] });
  actors.add(process);
  process.on("exit", () => actors.delete(process));
  return process;
}

async function stop(process) {
  if (process.exitCode !== null || process.signalCode !== null) return;
  const done = once(process, "exit");
  process.kill();
  await done;
}

async function serve() {
  const process = child(["serve", "--addr", address, "--web", web]);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(base + "/api/health").then((response) => response.ok, () => false)) return process;
    assert.equal(process.exitCode, null);
    await sleep(100);
  }
  throw new Error("Viewer did not start");
}

async function mcp(cwd = checkout) {
  const process = child(["mcp"], cwd, { BAAK_APP_URL: base });
  const replies = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params) {
    const requestId = ++id;
    process.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }) + "\n");
    for (;;) {
      const { value, done } = await replies.next();
      assert.ok(!done, "MCP closed its response stream");
      const response = JSON.parse(value);
      if (response.id === requestId) return response.result;
    }
  }
  const initialization = await rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.match(initialization.instructions, /PROJECT_SELECTION_REQUIRED/);
  return {
    process,
    call: (name, args = {}) => rpc("tools/call", { name, arguments: args }).then((value) => value.structuredContent),
  };
}

async function json(path) {
  const response = await fetch(base + path);
  assert.ok(response.ok, `${path} returned ${response.status}`);
  return response.json();
}

let browser;
try {
  run("project", "create", "shop");
  run("project", "create", "shop-orders");
  run("--database-url", secondaryUrl, "project", "create", "shop");
  run("--database-url", secondaryUrl, "project", "create", "shop-wallet");
  execFileSync("git", ["init", "-q", checkout]);
  execFileSync("git", ["-C", checkout, "-c", "user.name=Test", "-c", "user.email=test@example.test",
    "commit", "-q", "--allow-empty", "-m", "Fixture"]);
  execFileSync("git", ["-C", checkout, "worktree", "add", "-q", "--detach", worktree]);
  const server = await serve();
  const agent = await mcp();
  const unresolved = await agent.call("baak_context");
  assert.equal(unresolved.error.code, "PROJECT_SELECTION_REQUIRED");
  assert.match(unresolved.projectSelection.question, /Qual projeto/);
  assert.ok(unresolved.projectSelection.candidates.some(({ project }) => project === "shop"));
  assert.deepEqual((await json("/api/projects?light=true")).map((p) => p.name), ["primeiros-passos", "shop", "shop-orders"]);

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await page.goto(base + "/#/");
  await page.getByRole("button", { name: "Adicionar projeto", exact: true }).click();
  await page.getByRole("button", { name: "Adicionar conexão", exact: true }).click();
  await page.getByLabel("Nome da conexão").fill("shop-archive");
  await page.getByLabel("URL do banco ou caminho absoluto do arquivo SQLite").fill(postgres ?? secondary);
  await page.getByRole("button", { name: "Testar e salvar conexão" }).click();
  await page.getByLabel("Projeto no banco").getByRole("option", { name: "shop", exact: true }).waitFor({ state: "attached" });

  const suggested = await agent.call("baak_context");
  assert.ok(suggested.projectSelection.candidates.some((candidate) =>
    candidate.project === "shop-archive--shop" && candidate.registered === false));

  await page.getByLabel("Projeto no banco").selectOption("shop");
  await page.getByLabel("Caminho absoluto do checkout").fill(checkout);
  await page.getByRole("button", { name: "Vincular projeto" }).click();
  await page.waitForURL("**/#/p/shop-archive--shop/home");

  const node = (title) => ({
    title, id: "concept:payment", type: "concept", summary: "Payment fixture.",
    sources: [{ kind: "conversation", reference: "fixture" }], noDomain: true, by: "tester",
  });
  const write = await agent.call("baak_add_node", node("Archive payment"));
  assert.equal(write.error, undefined, JSON.stringify(write));
  const defaultWrite = await agent.call("baak_add_node", { ...node("Default payment"), project: "shop" });
  assert.equal(defaultWrite.error, undefined, JSON.stringify(defaultWrite));
  const branchAgent = await mcp(worktree);
  assert.equal((await branchAgent.call("baak_projects")).default, "shop-archive--shop");
  assert.equal((await json("/api/projects/shop/nodes/concept%3Apayment")).title, "Default payment");
  assert.equal((await json("/api/projects/shop-archive--shop/nodes/concept%3Apayment")).title, "Archive payment");
  const defaultSync = await json("/api/projects/shop/sync/status");
  const archiveSync = await json("/api/projects/shop-archive--shop/sync/status");
  assert.notEqual(defaultSync.database, archiveSync.database);
  await page.goto(base + "/#/");
  for (const project of ["shop", "shop-archive--shop"]) {
    const card = page.locator(".projeto").filter({ has: page.getByText(project, { exact: true }) });
    await card.getByRole("button", { name: "Disponibilizar offline" }).click();
    await card.getByRole("button", { name: "Atualizar cópia offline" }).waitFor();
  }
  // sem service worker, o código da tela só existe sem rede se já tiver sido aberto (aqui, com o outro projeto)
  await page.evaluate(() => { location.hash = "#/p/shop/graph?vista=lista"; });
  await page.getByText("Default payment", { exact: true }).filter({ visible: true }).first().waitFor();
  await page.context().setOffline(true);
  await page.evaluate(() => { location.hash = "#/p/shop-archive--shop/graph?vista=lista"; });
  await page.getByText("Archive payment", { exact: true }).filter({ visible: true }).first().waitFor();
  await page.context().setOffline(false);
  const wrong = await fetch(base + `/api/projects/shop-archive--shop/sync/pull?cursor=0&database=${defaultSync.database}`);
  assert.equal(wrong.status, 409);
  await page.goto(base + "/#/p/shop-archive--shop/graph?vista=lista&sel=concept%3Apayment");
  await page.getByText("Archive payment", { exact: true }).filter({ visible: true }).first().waitFor();

  const exported = join(temp, "shop-export");
  run("--project", "shop", "export", exported);

  await page.goto(base + "/#/");
  await page.getByRole("button", { name: "Adicionar projeto", exact: true }).click();
  await page.getByRole("button", { name: "Importar JSON", exact: true }).click();
  await page.getByLabel("Arquivo JSON", { exact: true }).setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"unrelated":true}'),
  });
  await page.getByRole("button", { name: "Ver prévia da importação" }).click();
  await page.getByRole("alert").getByText(/Selecione um graph.json/).waitFor();
  await page.getByLabel("Arquivo JSON", { exact: true }).setInputFiles(join(exported, "graph.json"));
  await page.getByLabel("Nome do projeto", { exact: true }).fill("shop");
  await page.getByRole("button", { name: "Ver prévia da importação" }).click();
  await page.getByRole("alert").getByText(/shop/).waitFor();
  await page.getByLabel("Nome do projeto", { exact: true }).fill("shop-graph");
  await page.getByRole("button", { name: "Ver prévia da importação" }).click();
  await page.getByRole("status").getByText(/Nós 1/).waitFor();
  assert.ok(!(await json("/api/projects?light=true")).some((p) => p.name === "shop-graph"));
  await page.getByRole("button", { name: "Confirmar importação" }).click();
  await page.waitForURL("**/#/p/shop-graph/home");
  assert.equal((await json("/api/projects/shop-graph/nodes/concept%3Apayment")).title, "Default payment");

  const mobile = await browser.newContext({ viewport: { width: 390, height: 850 }, serviceWorkers: "block" });
  await mobile.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
  const english = await mobile.newPage();
  await english.goto(base + "/#/");
  await english.getByRole("button", { name: "Add a project", exact: true }).click();
  await english.getByRole("button", { name: "Import JSON", exact: true }).click();
  await english.getByLabel("Baak export folder").setInputFiles(exported);
  await english.getByLabel("Database connection").selectOption("shop-archive");
  await english.getByLabel("Project name", { exact: true }).fill("shop-copy");
  await english.getByRole("button", { name: "Preview import" }).click();
  await english.getByRole("status").getByText(/Journal entries 1/).waitFor();
  const screenshot = process.env.BAAK_TEST_CATALOG_SCREENSHOT;
  if (screenshot) await english.screenshot({ path: screenshot, fullPage: true });
  await english.getByRole("button", { name: "Confirm import" }).click();
  await english.waitForURL("**/#/p/shop-archive--shop-copy/home");
  assert.equal((await json("/api/projects/shop-archive--shop-copy/nodes/concept%3Apayment")).title, "Default payment");

  // Only the local, same-origin viewer can administer connections.
  assert.equal((await fetch(base + "/api/catalog", { headers: { Origin: "http://localhost:9999" } })).status, 403);

  // Start again with a missing origin. The registry still owns the checkout and the
  // default database stays usable. Restoring the file lets both long-running processes retry.
  if (!postgres) {
    await Promise.all([stop(server), stop(agent.process), stop(branchAgent.process)]);
    renameSync(secondary, secondary + ".unavailable");
    await serve();
    const restarted = await mcp();
    assert.equal((await restarted.call("baak_context")).error.code, "CONNECTION_UNAVAILABLE");
    assert.ok((await restarted.call("baak_projects")).unavailableProjects.includes("shop-archive--shop"));
    assert.equal((await json("/api/projects/shop/nodes/concept%3Apayment")).title, "Default payment");
    renameSync(secondary + ".unavailable", secondary);
    assert.equal((await restarted.call("baak_projects")).default, "shop-archive--shop");
    assert.equal((await json("/api/projects/shop-archive--shop/nodes/concept%3Apayment")).title, "Archive payment");
  }
  console.log("Project catalog verified in Chromium and MCP stdio");
} finally {
  if (browser) await browser.close();
  await Promise.all([...actors].map(stop));
  rmSync(temp, { recursive: true, force: true });
}

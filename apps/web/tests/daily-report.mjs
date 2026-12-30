import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const fixture = mkdtempSync(join(tmpdir(), "baak-daily-"));
const executable = "target/debug/baak";
const project = "shop";
const root = join(fixture, "shop");
const db = ["--database-url", `sqlite:${join(fixture, "shop.db")}`];
const fake = join(fixture, "orca");
const calls = join(fixture, "launches.jsonl");
const now = "2026-06-04T11:02:00Z";
const text = "Ontem avancei na confirmação dos pagamentos e registrei a integração com os pedidos.";
const env = { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "",
  BAAK_NOW: now, BAAK_ORCA_BIN: fake, BAAK_DAILY_FIXTURE_CALLS: calls };

async function waitUntil(check, attempts = 150) {
  for (let i = 0; i < attempts; i++) {
    const result = await check().catch(() => null);
    if (result) return result;
    await sleep(200);
  }
  throw new Error("Timed out waiting for daily report fixture");
}

const servers = [];
async function startServer(overrides = {}) {
  const port = createServer().listen(0, "127.0.0.1");
  await once(port, "listening");
  const address = `127.0.0.1:${port.address().port}`;
  await new Promise((resolve) => port.close(resolve));
  const server = spawn(executable, ["serve", ...db, "--addr", address, "--web", "apps/web/dist"], {
    env: { ...env, ...overrides }, stdio: "inherit",
  });
  servers.push(server);
  const origin = `http://${address}`;
  await waitUntil(() => fetch(`${origin}/api/health`).then((r) => r.ok));
  return { server, origin };
}

const stop = async (server) => {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, "exit");
  server.kill();
  await exited;
};

function seed(at, id, title) {
  execFileSync(executable, ["add-node", "--type", "concept", "--id", id, "--title", title,
    "--summary", "Dados fictícios para validar a janela do Daily Report.", "--source", "conversation:daily-fixture",
    "--no-domain", "--by", "shop-editor", "--project", project, ...db], { env: { ...env, BAAK_NOW: at } });
}

async function get(origin) {
  const response = await fetch(`${origin}/api/projects/${project}/daily-report`);
  assert.ok(response.ok);
  return response.json();
}

let browser;
try {
  mkdirSync(root);
  execFileSync(executable, ["project", "create", project, "--root", root, ...db], { env });
  seed("2026-06-03T10:59:00Z", "concept:old-item", "Fora da janela");
  seed("2026-06-03T11:02:00Z", "concept:payments", "Confirmação dos pagamentos");
  seed("2026-06-04T11:00:00Z", "concept:orders", "Integração com os pedidos");
  writeFileSync(fake, `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const arg = (key) => args[args.indexOf(key) + 1];
if (arg("--environment") !== "local") process.exit(1);
const kind = args[1];
let result;
if (kind === "installed") result = { agents: [{ id: "demo", name: "Agent de teste" }] };
if (kind === "models") result = { models: [{ id: "demo-model", label: "Modelo de teste" }] };
if (kind === "launch") {
  fs.appendFileSync(process.env.BAAK_DAILY_FIXTURE_CALLS, JSON.stringify({
    agent: arg("--agent"), model: arg("--model"), worktree: arg("--worktree"),
    prompt: arg("--prompt"), surface: arg("--surface")
  }) + "\\n");
  result = { outcome: { kind: "structured", sessionId: "fixture-session" }, prompt: { outcome: "journaled" } };
}
if (kind === "read" && args[2] === "fixture-session") result = {
  state: "done", entries: [{ kind: "message", role: "assistant", text: JSON.stringify({ report: ${JSON.stringify(text)} }) }],
};
if (!result) process.exit(1);
process.stdout.write(JSON.stringify({ ok: true, result }));
`, { mode: 0o700 });

  const first = await startServer();
  assert.equal((await get(first.origin)).configured, false);
  browser = await chromium.launch({ args: ["--no-sandbox", "--accept-lang=pt-BR"] });
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 850 }, locale: "pt-BR", serviceWorkers: "block" });
  const page = await desktop.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(`${first.origin}/#/p/${project}/journal`);
  await page.getByRole("heading", { name: "Daily Report" }).waitFor();
  await page.getByRole("button", { name: "Configurar Daily Report" }).click();
  const dialog = page.getByRole("dialog", { name: "Configurar Daily Report" });
  await dialog.getByLabel("Gerar todos os dias").check();
  await dialog.getByLabel("Pronto até").fill("08:07");
  await dialog.getByLabel("Fuso horário").fill("America/Bahia");
  await dialog.getByLabel("Agente do Orca").selectOption("demo");
  await dialog.getByLabel("Modelo", { exact: true }).selectOption("demo-model");
  const artifacts = process.env.BAAK_DAILY_ARTIFACTS;
  if (artifacts) {
    mkdirSync(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, "daily-report-config.png") });
  }
  await dialog.getByRole("button", { name: "Salvar agendamento" }).click();
  await dialog.waitFor({ state: "hidden" });
  await waitUntil(async () => (await get(first.origin)).settings.enabled);

  // Two Baak processes sharing one project must claim the same date only once.
  const [second, third] = await Promise.all([startServer(), startServer()]);
  await waitUntil(async () => (await get(second.origin)).stage === "reading");
  await Promise.all([stop(second.server), stop(third.server)]);
  // A new process reads the previously launched chat and saves the report.
  const fourth = await startServer();
  const ready = await waitUntil(async () => {
    const state = await get(fourth.origin);
    return state.stage === "ready" && state;
  });
  const persisted = ready.report;
  assert.equal(persisted.text, text);
  assert.equal(persisted.eventCount, 2);
  assert.equal(Date.parse(persisted.through) - Date.parse(persisted.from), 24 * 60 * 60 * 1000);
  assert.equal(new Date(persisted.from).toISOString(), "2026-06-03T11:02:00.000Z");
  assert.equal(persisted.model, "demo-model");
  const [launch] = readFileSync(calls, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);
  assert.equal(launch.worktree, `path:${root}`);
  assert.equal(launch.surface, "chat");
  assert.ok(launch.prompt.includes("Confirmação dos pagamentos") && launch.prompt.includes("Integração com os pedidos"));
  assert.ok(!launch.prompt.includes("Fora da janela"));
  assert.ok(launch.prompt.includes("first person"));

  await page.reload();
  await page.locator("blockquote").getByText(text).waitFor();
  await page.getByRole("button", { name: "Copiar relato" }).waitFor();
  const quote = await page.getByRole("heading", { name: "Daily Report" }).boundingBox();
  const timeline = await page.getByRole("heading", { name: "Linha do tempo" }).boundingBox();
  assert.ok(quote.y < timeline.y);
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, "daily-report-desktop.png") });
    const mobile = await browser.newContext({ viewport: { width: 390, height: 820 }, locale: "pt-BR", serviceWorkers: "block" });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(`${first.origin}/#/p/${project}/journal`);
    await mobilePage.getByText(text).waitFor();
    assert.ok(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await mobilePage.screenshot({ path: join(artifacts, "daily-report-mobile.png") });
    await mobile.close();
  }
  await desktop.close();
  console.log("OK • configuração no Diário, janela exata, projeto local, concorrência e retomada do chat após reinício");
} finally {
  await browser?.close();
  await Promise.all(servers.map(stop));
  rmSync(fixture, { recursive: true, force: true });
}

// Épico C (escrita): estados de sincronização (EDT-04). Run from the repository root after building baak-cli and the
// web app. Cada seção usa fixtures descartáveis num banco temporário.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-escrita-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "escrita";
execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const api = `${origin}/api/projects/${project}`;
const seed = (args, input) =>
  execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
    input: input && JSON.stringify(input),
    stdio: ["pipe", "pipe", "ignore"],
  });

let server;
let browser;
const done = [];
try {
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_USER: "", BAAK_AUTH_PASSWORD: "", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const { database } = await (await fetch(`${api}/sync/status`)).json();
  // outra pessoa escrevendo pelo servidor, fora do navegador
  async function remote(entity, entityId, action, base, patch) {
    const operations = [{ entity, entityId, operationId: crypto.randomUUID(), action, base, patch, dependencies: [] }];
    const res = await fetch(`${api}/sync/push`, {
      method: "POST",
      headers: { origin, "x-baak-sync": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ database, deviceId: "outra-pessoa", operations }),
    });
    const result = (await res.json()).results[0].result;
    assert.equal(result.status, "applied", JSON.stringify(result));
  }
  const graph = async () => (await fetch(`${api}/graph`)).json();
  const nodeOf = async (id) => (await graph()).nodes.find((n) => n.id === id);
  await remote("nodes", "concept:base", "create", null, {
    type: "concept",
    title: "Base da escrita",
    summary: "Nó de partida dos testes de escrita",
    noDomain: true,
    sources: [{ kind: "conversation", reference: "Teste de escrita" }],
  });

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.setDefaultTimeout(12000);
  const dialog = page.locator(".baak-sync");
  const indicator = page.locator(".baak-sync-indicador");
  const button = (name) => dialog.getByRole("button", { name, exact: true });

  // ------------------------------------------------------------------ EDT-04
  await page.goto(`${origin}/#/p/${project}/home`);
  assert.equal(await indicator.count(), 0, "sem cópia local não há indicador de sincronização");
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await button("Baixar para editar offline").click();
  await button("Nova edição").waitFor();
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();

  // rascunho → fila, sem rede
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await button("Nova edição").click();
  await dialog.getByText("Rascunho local", { exact: true }).waitFor();
  await indicator.filter({ hasText: "Rascunho local" }).waitFor();
  await dialog.getByLabel("Identificador", { exact: true }).fill("concept:novo-offline");
  await dialog.getByLabel("Título", { exact: true }).fill("Criado sem rede");
  await dialog.getByLabel("Resumo", { exact: true }).fill("Nó criado sem conexão");
  await button("Salvar localmente").click();
  await dialog.getByText(/Salvo neste dispositivo\. Aguarda envio/).waitFor();
  const queued = dialog.locator("article[data-estado=fila]");
  await queued.getByText("Aguarda envio", { exact: true }).waitFor();
  await indicator.filter({ hasText: "Sem rede · 1 aguarda envio" }).waitFor();
  assert.equal(await dialog.getByText("Confirmada no projeto", { exact: true }).count(), 0);

  // recarregar sem rede mantém a fila e o indicador abre o diálogo na fila
  await page.reload({ waitUntil: "domcontentloaded" });
  await indicator.filter({ hasText: "1 aguarda envio" }).click();
  await page.waitForFunction(() => document.activeElement?.textContent === "Fila de sincronização");
  await queued.waitFor();

  // reconectar com o servidor sem responder: "enviada", nunca "confirmada"
  await page.route("**/sync/push", (route) => route.abort());
  await context.setOffline(false);
  await dialog.locator("article[data-estado=enviada]").getByText("Enviada, aguarda confirmação").waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "1 aguarda confirmação" }).waitFor();
  assert.equal(await dialog.getByText("Confirmada no projeto", { exact: true }).count(), 0);
  assert.equal(await nodeOf("concept:novo-offline"), undefined, "o servidor ainda não recebeu");
  await page.unroute("**/sync/push");
  await button("Sincronizar").click();
  const receipts = dialog.locator(".recibos");
  await receipts.getByRole("link", { name: "concept:novo-offline" }).waitFor({ timeout: 20000 });
  await receipts.getByText("Confirmada no projeto").first().waitFor();
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  assert.equal((await nodeOf("concept:novo-offline"))?.title, "Criado sem rede");

  // conflito por campo: a mesma alteração local e remota no título
  await context.setOffline(true);
  await button("Nova edição").click();
  await dialog.getByLabel("Operação", { exact: true }).selectOption("update");
  const record = dialog.getByLabel("Registro");
  await record.selectOption(await record.locator("option").filter({ hasText: "concept:base" }).getAttribute("value"));
  await dialog.getByLabel("Título", { exact: true }).fill("Título deste dispositivo");
  await button("Salvar localmente").click();
  await indicator.filter({ hasText: "1 aguarda envio" }).waitFor();
  const before = await nodeOf("concept:base");
  await remote("nodes", "concept:base", "update", before, { title: "Título de outra pessoa" });
  await context.setOffline(false);
  await dialog.locator("article[data-estado=conflito]").getByText("Conflito", { exact: true }).waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "1 em conflito" }).waitFor();
  assert.equal(await dialog.locator("fieldset").count(), 1, "um conflito, no campo título");
  await dialog.locator("input[type=radio]").first().check();
  await button("Aplicar escolhas").click();
  await receipts.getByRole("link", { name: "concept:base" }).waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  assert.equal((await nodeOf("concept:base")).title, "Título deste dispositivo");

  // duas abas: a mesma fila e os mesmos recibos, também depois de recarregar
  const other = await context.newPage();
  other.on("pageerror", (error) => failures.push(error.message));
  await other.goto(`${origin}/#/p/${project}/home`);
  const otherIndicator = other.locator(".baak-sync-indicador");
  await otherIndicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  await context.setOffline(true);
  await button("Nova edição").click();
  await dialog.getByLabel("Identificador", { exact: true }).fill("concept:duas-abas");
  await dialog.getByLabel("Título", { exact: true }).fill("Visto nas duas abas");
  await dialog.getByLabel("Resumo", { exact: true }).fill("Criado com duas abas abertas");
  await button("Salvar localmente").click();
  await otherIndicator.filter({ hasText: "1 aguarda envio" }).waitFor();
  await context.setOffline(false);
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor({ timeout: 20000 });
  await Promise.all([page.reload(), other.reload()]);
  const listed = async (p) => {
    await p.locator(".baak-sync-indicador").filter({ hasText: "Tudo confirmado" }).click();
    const items = p.locator(".baak-sync .recibos li");
    await items.filter({ hasText: "concept:duas-abas" }).waitFor();
    return items.allInnerTexts();
  };
  const mine = await listed(page);
  assert.deepEqual(await listed(other), mine, "as duas abas mostram os mesmos recibos");
  assert.equal(mine.length, 3);
  assert.ok(mine[0].includes("concept:duas-abas") && mine[0].startsWith("Confirmada no projeto"));
  await other.close();
  await page.keyboard.press("Escape");
  done.push("estados de rascunho, fila, envio, confirmação, conflito e duas abas");

  assert.deepEqual(failures, []);
  console.log(`OK • ${done.join("; ")}`);
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

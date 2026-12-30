// grafo-conhecimento/ontologia#leitura-nos-dois-sentidos: no Inspector do Grafo, a relação que chega ao nó é lida pela
// inversa do catálogo ("é consumido por"), a que sai continua com o verbo, nos dois idiomas, sem id cru de verbo.
// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-ontologia-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "ontologia";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
});
const EVENT = "event:pedido-criado";
const BILLING = "service:faturamento";
const ORDERS = "service:pedidos";

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "ontologia" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "event", id: EVENT, title: "Pedido criado", summary: "Evento de pedido novo.", sources: conv },
      { op: "create_node", type: "service", id: BILLING, title: "Faturamento", summary: "Fatura pedidos.", sources: conv },
      { op: "create_node", type: "service", id: ORDERS, title: "Pedidos", summary: "Recebe pedidos.", sources: conv },
      { op: "link", from: BILLING, type: "consumes", to: EVENT, description: "o faturamento escuta pedidos novos" },
      { op: "link", from: ORDERS, type: "publishes", to: EVENT, description: "pedidos publica o evento" },
    ],
  });
  // a rota /schema traz o catálogo resolvido
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const schema = await (await fetch(`${origin}/api/projects/${project}/schema`)).json();
  const consumes = schema.relations.find((r) => r.id === "consumes");
  assert.equal(consumes.inverse, "consumed-by");
  assert.ok(consumes.to.includes("event"));

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const cases = [
    { locale: "pt-BR", tab: "Relações", incoming: ["é consumido por", "é publicado por"], outgoing: "consome" },
    { locale: "en-US", tab: "Relations", incoming: ["is consumed by", "is published by"], outgoing: "consumes" },
  ];
  for (const c of cases) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: c.locale });
    // a preferência explícita de idioma fica em localStorage (baak.locale), como no seletor de idioma
    await context.addInitScript((locale) => localStorage.setItem("baak.locale", locale), c.locale);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    // chegada: o evento recebe consumes e publishes
    await page.goto(`${origin}/#/p/${project}/graph?sel=${encodeURIComponent(EVENT)}`);
    const inspector = page.locator(".detalhe-no").first();
    await inspector.getByRole("tab", { name: c.tab }).click();
    const lines = inspector.locator("ul.relations li button[data-leitura]");
    await lines.first().waitFor();
    const texts = await lines.allTextContents();
    for (const text of c.incoming) assert.ok(texts.some((t) => t.includes(text)), `${c.locale}: ${text} em ${texts}`);
    assert.ok(texts.every((t) => !/consumed-by|published-by|consumes|publishes/.test(t) || c.locale === "en-US"), `${c.locale}: id cru em ${texts}`);
    assert.ok(texts.every((t) => !/-by\b/.test(t)), `${c.locale}: id de inversa cru em ${texts}`);
    assert.equal(await inspector.locator('button[data-leitura="inversa"]').count(), 2);
    // a que sai do nó continua com o verbo
    await page.goto(`${origin}/#/p/${project}/graph?sel=${encodeURIComponent(BILLING)}`);
    const billing = page.locator(".detalhe-no").first();
    await billing.getByRole("tab", { name: c.tab }).click();
    const verb = billing.locator('ul.relations li button[data-leitura="verbo"]').first();
    await verb.waitFor();
    assert.ok((await verb.textContent()).includes(c.outgoing), `${c.locale}: ${await verb.textContent()}`);
    await context.close();
  }
  console.log("ontologia: leitura nos dois sentidos ok (pt-BR, en-US)");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

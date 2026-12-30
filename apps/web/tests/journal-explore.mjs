import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const dir = mkdtempSync(join(tmpdir(), "baak-journal-"));
const database = join(dir, "db");
const baak = process.env.BAAK_TEST_BINARY ?? "target/debug/baak";
const db = ["--database-url", `sqlite:${database}`];
const project = "shop";
const port = createServer().listen(0, "127.0.0.1");
await once(port, "listening");
const address = `127.0.0.1:${port.address().port}`;
port.close();
const origin = `http://${address}`;
const journal = `${origin}/#/p/${project}/journal`;
const api = `${origin}/api/projects/${project}/journal`;
const node = (id, title, summary) => ({
  op: "create_node", type: "concept", id: `concept:${id}`, title, summary,
  sources: [{ kind: "conversation", reference: "shop-fixture" }],
  isolatedAllowed: "Journal test fixture",
});

function record(operations) {
  execFileSync(baak, ["record", "--project", project, "--by", "shop-assistant", ...db, "--from-json", "-"], {
    input: JSON.stringify({ operations }),
  });
}

const stamp = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
function seed(count, id, at) {
  execFileSync("python3", ["-c", `
import json, sqlite3, sys
db, project, count, item, at = sys.argv[1:]
conn = sqlite3.connect(db)
for i in range(int(count)):
    ident = item if item else f"concept:shop-record-{i}"
    entry = dict(at=at, operation="update", nature="node", id=ident,
                 by="shop-editor", task="SHOP-123", session="shop-session")
    conn.execute("INSERT INTO journal(project, at, operation, nature, item_id, agent, session, task, body) VALUES(?,?,?,?,?,?,?,?,?)",
                 (project, at, "update", "node", ident, "shop-editor", "shop-session", "SHOP-123", json.dumps(entry)))
conn.commit()
`, database, project, String(count), id, at]);
}
async function get(url) {
  const response = await fetch(url);
  assert.ok(response.ok, `${response.status} ${await response.clone().text()}`);
  return response.json();
}
const query = (params) => `${api}/explore?${new URLSearchParams(params)}`;
let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db]);
  record([
    node("orders", "Checkout e pedidos", "Acompanhar pedidos da loja após o pagamento."),
    node("payments", "Confirmação de pagamentos", "Registrar a liquidação após a confirmação do provedor."),
    { op: "link", from: "concept:orders", to: "concept:payments", type: "depends-on", description: "O pedido depende da confirmação." },
  ]);
  record([
    node("delivery", "Roteiro de entrega", "Organizar a expedição e as rotas."),
    node("refunds", "Política de reembolso", "Documentar condições de devolução."),
  ]);
  seed(11_980, "", stamp(5));
  seed(1, "concept:payments", stamp(51));
  seed(2, "concept:orders", stamp(2));
  seed(3, "concept:payments", stamp(3));
  server = spawn(baak, ["serve", ...db, "--addr", address, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "inherit",
  });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error("Fixture server failed");
    if (await fetch(`${origin}/api/health`).then((r) => r.ok).catch(() => false)) break;
    await sleep(50);
  }

  const recentQuery = query({ since: "7d", zone: "America/Sao_Paulo" });
  const first = await get(recentQuery);
  assert.equal(first.total, 11_990);
  assert.equal(first.scopeTotal, first.total);
  assert.equal(first.events.length, 100);
  assert.equal(first.buckets.reduce((n, b) => n + b.count, 0), first.total);
  assert.equal(first.operations.link, 1);
  assert.equal(Object.values(first.days).reduce((sum, n) => sum + n, 0), first.total);
  assert.equal(first.facets.tasks["SHOP-123"], 11_985);
  assert.equal(new Set(first.events.slice(0, 5).map((e) => e.data.batchId)).size, 2);
  assert.ok(first.events.slice(0, 5).every((e) => e.batchSize === 2 || e.batchSize === 3));
  assert.equal(first.events.slice(5).filter((e) => e.data.batchId).length, 0);
  const relation = first.events.find((e) => e.data.nature === "edge");
  assert.deepEqual(relation.relation, ["Checkout e pedidos", "depends-on", "Confirmação de pagamentos"]);

  const older = await get(query({ q: "confirmação pagamentos", agent: "shop-editor", task: "SHOP-123", operation: "update" }));
  assert.equal(older.total, 4);
  assert.ok(older.events.some((e) => e.data.at < stamp(40)));
  const precise = await get(query({ since: stamp(60), until: stamp(40), q: "shop-session", zone: "Pacific/Auckland" }));
  assert.equal(precise.total, 1);
  assert.equal(precise.events[0].day, new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Pacific/Auckland", dateStyle: "short",
  }).format(new Date(precise.events[0].data.at)));
  const follow = await get(query({ objeto: "concept:orders", focus: "SHOP-123" }));
  assert.equal(follow.total, 2);
  assert.equal(follow.scopeTotal, 4);
  const bucket = await get(query({ since: "7d", zone: "America/Sao_Paulo", bucket: first.buckets[0].key }));
  assert.equal(bucket.total, 11_980);

  const legacy = await get(`${api}?since=7d&limit=500`);
  assert.equal(legacy.length, 500);
  const timings = async (url) => {
    const samples = [];
    let bytes;
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      const response = await fetch(url);
      const text = await response.text();
      assert.ok(response.ok);
      bytes = Buffer.byteLength(text);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    return { medianMs: Number(samples[4].toFixed(1)), bytes };
  };
  console.log("Journal HTTP on local SQLite", {
    legacy500: await timings(`${api}?since=7d&limit=501`),
    explore100: await timings(recentQuery),
  });

  const selected = older.events.at(-1).key;
  const restored = await get(query({ event: selected }));
  assert.equal(restored.selected?.key, selected);
  assert.ok(!restored.events.some((e) => e.key === selected));

  // A backdated event written between pages has a higher sequence and stays outside this traversal.
  seed(1, "concept:backdated-order", stamp(5));
  const page2 = await get(`${recentQuery}&cursor=${encodeURIComponent(first.next)}`);
  assert.equal(page2.total, first.total);
  assert.equal(page2.events.length, 100);
  const ids = new Set(first.events.map((e) => e.key));
  assert.ok(page2.events.every((e) => !ids.has(e.key) && e.data.id !== "concept:backdated-order"));

  browser = await chromium.launch({ args: ["--no-sandbox", "--accept-lang=pt-BR"] });
  const artifact = process.env.BAAK_JOURNAL_ARTIFACTS;
  if (artifact) mkdirSync(artifact, { recursive: true });
  for (const [width, height, theme] of [[1280, 800, "grafite"], [820, 1024, "papel"], [390, 820, "grafite"], [390, 820, "papel"]]) {
    const context = await browser.newContext({ viewport: { width, height }, locale: "pt-BR",
      timezoneId: "America/Sao_Paulo", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await context.addInitScript((theme) => localStorage.setItem("baak.tema", theme), theme);
      const baseline = process.env.BAAK_JOURNAL_BASELINE;
      if (artifact && baseline && theme === "grafite") {
        const before = await context.newPage();
        try {
          await before.route("**/*", async (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path === "/" || path.startsWith("/assets/")) {
              await route.fulfill({ path: join(baseline, path === "/" ? "index.html" : path) });
            } else {
              await route.continue();
            }
          });
          await before.goto(journal);
          await before.locator(".diario li").first().waitFor();
          await before.screenshot({ path: join(artifact, `diario-antes-${width}.png`) });
        } finally {
          await before.close();
        }
      }
      const page = await context.newPage();
      await page.goto(journal);
      await page.getByRole("heading", { name: "Linha do tempo" }).waitFor();
      await page.getByText(/100 de 11.991 eventos exibidos/).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const batch = page.locator(".journal-batch summary").filter({ hasText: "Lote de 3 eventos" });
      // the timeline starts above the fold and reads from oldest (top) to newest
      const firstDay = await page.locator(".journal-day > summary").first().boundingBox();
      assert.ok(firstDay.y < height - (width < 768 ? 65 : 0));
      const shown = await page.locator(".journal-timeline li:not(.journal-batch) time").evaluateAll((all) => all.map((t) => t.dateTime));
      assert.ok(shown.length > 1);
      assert.deepEqual(shown.map(Date.parse), shown.map(Date.parse).sort((a, b) => a - b));
      if (artifact) await page.screenshot({ path: join(artifact, `diario-${width}-${theme}.png`) });
      await batch.click();
      await page.getByRole("button", { name: "Checkout e pedidos", exact: true }).first().click();
      await page.locator(".journal-history li").filter({ visible: true }).first().waitFor();
      if (artifact && theme === "grafite") await page.screenshot({ path: join(artifact, `diario-detalhes-${width}.png`) });
      if (width < 768) {
        await page.getByRole("dialog", { name: "Detalhes do evento" }).getByRole("button", { name: "Fechar", exact: true }).click();
        await page.getByRole("button", { name: "Filtros", exact: true }).click();
        const filters = page.getByRole("dialog", { name: "Filtros" });
        await filters.getByLabel("Operação", { exact: true }).selectOption("link");
        await filters.getByRole("button", { name: "Aplicar", exact: true }).click();
        await page.getByText("1 de 1 eventos exibidos").waitFor();
      } else {
        await page.getByRole("complementary", { name: "Detalhes do evento" }).getByRole("button", { name: "Fechar", exact: true }).click();
        await page.getByRole("button", { name: "Carregar eventos anteriores" }).click();
        await page.getByText(/200 de 11.991 eventos exibidos/).waitFor();
      }
      if (width === 1280) {
        await page.goto(journal);
        await page.keyboard.press("/");
        const search = page.getByRole("searchbox", { name: "Buscar no Diário" });
        assert.equal(await search.evaluate((el) => document.activeElement === el), true);
        await search.fill("shop-session");
        await search.press("Enter");
        await page.getByText(/100 de 11.986 eventos exibidos/).waitFor();
        await page.getByLabel("Período", { exact: true }).selectOption("custom");
        const oldDay = new Intl.DateTimeFormat("sv-SE", {
          timeZone: "America/Sao_Paulo", dateStyle: "short",
        }).format(new Date(stamp(51)));
        await page.getByLabel("Data inicial", { exact: true }).fill(oldDay);
        await page.getByLabel("Data final", { exact: true }).fill(oldDay);
        await page.getByRole("button", { name: "Aplicar", exact: true }).click();
        await page.getByText("1 de 1 eventos exibidos").waitFor();
        await page.reload();
        await page.getByText("1 de 1 eventos exibidos").waitFor();
      }
      await page.goto(`${journal}?periodo=all&evento=${selected}`);
      await page.locator(".journal-history li").filter({ visible: true }).first().waitFor();
      assert.equal(await page.getByLabel("Período", { exact: true }).inputValue(), "all");
    } finally {
      await context.close();
    }
  }
  console.log("OK • exact SQLite totals, full-period search, stable cursor, scope, batch integrity and responsive exploration");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(dir, { recursive: true, force: true });
}

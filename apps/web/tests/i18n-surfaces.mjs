// I18N-06: every web surface in en-US and pt-BR (produto/internacionalizacao#interface-e-artefatos).
// Run from the repository root after `cargo build` and `npm run build` in apps/web.
//
// The fixture project has only English authored content, so any Portuguese left on an English screen is a
// coverage failure of the interface (labels, accessibility names, empty states, errors, generated metadata).
// Covered: Home, projects, graph (inspector, help, palette, list), Library and reader (export menu, Markdown and
// HTML export), Changes, Specs, Roadmap, work items, To review, Journal, Search, Administration, theme picker,
// offline editing and sync queue, sign-in, legacy viewer pages, a narrow layout, and reopening offline.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-i18n-surfaces-"));
const env = { ...process.env, HOME: join(temp, "home"), XDG_CONFIG_HOME: join(temp, "xdg"), BAAK_CONFIG_DIR: join(temp, "config"), BAAK_READ_CACHE_PATH: "", BAAK_AUTH_MODE: "off" };
const KEEP = ["BAAK_CONFIG_DIR", "BAAK_READ_CACHE_PATH", "BAAK_AUTH_MODE"];
for (const key of Object.keys(env)) if (key.startsWith("BAAK_") && !KEEP.includes(key)) delete env[key];
mkdirSync(env.HOME, { recursive: true });
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "atlas";
const port = async () => {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const value = socket.address().port;
  socket.close();
  return value;
};
const seed = (args, input, task) => {
  try {
    return execFileSync(baak, [...args, ...db, "--project", project, "--by", "test", ...(task ? ["--task", task] : [])], {
      env, input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "pipe"],
    }).toString();
  } catch (e) {
    throw new Error(`${args.slice(0, 2).join(" ")}: ${e.stdout}${e.stderr?.toString().split("\n").filter((l) => !l.includes("INFO")).join("\n")}`);
  }
};

/** Portuguese that must not survive on an English screen: accented letters and common function words. */
const PORTUGUESE = /[ãõçáéíóúâêôàÃÕÇÁÉÍÓÚÂÊÔ]|(?<![\w.:/-])(não|para|com|sem|uma|nenhum|nenhuma|está|são|você|dos|das|nós|já|até|há|ou|que|mais|seu|sua|pelo|pela|deste|desta|neste|nesta|ainda|todos|todas|entre|sobre|cada|abrir|fechar|buscar|carregando|voltar|limpar|filtros|tarefas|relações|fontes|revisão|mudanças)(?![\w-])/i;
/** Texts that are the same in both languages by design (language names, theme ids in URLs are not text). */
const SAME = ["Português"];

const texts = (page) =>
  page.evaluate(() => {
    const out = [document.title];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const parent = n.parentElement;
      if (!parent || parent.closest("script,style,code,pre,kbd,samp")) continue;
      const text = n.textContent.trim();
      if (text) out.push(text);
    }
    for (const el of document.querySelectorAll("[aria-label],[title],[placeholder],[alt],[aria-description],[aria-roledescription],[aria-valuetext]"))
      for (const a of ["aria-label", "title", "placeholder", "alt", "aria-description", "aria-roledescription", "aria-valuetext"]) {
        const v = el.getAttribute(a);
        if (v && !el.closest("code,pre")) out.push(v);
      }
    return out;
  });

const collected = [];
async function englishOnly(page, where) {
  const found = (await texts(page)).filter((t) => !SAME.includes(t) && PORTUGUESE.test(t));
  if (process.env.COLLECT) {
    if (found.length) collected.push(`## ${where}`, ...new Set(found.map((t) => t.slice(0, 140))));
    return;
  }
  assert.deepEqual(found.map((t) => t.slice(0, 120)), [], `Portuguese on the English ${where}`);
}

const settle = async (page) => {
  await page.locator("main h1, [role=main] h1, h1").first().waitFor({ timeout: 15000 });
  await page.waitForFunction(() => !/Carregando|Loading/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  await sleep(400);
};

let server;
let guarded;
let browser;
const report = [];
try {
  execFileSync(baak, ["project", "create", project, ...db], { env, stdio: "ignore" });
  seed(["add-node", "--type", "service", "--id", "service:billing", "--title", "Billing", "--summary", "Charges customers every month.", "--no-domain", "--source", "conversation:fixture"], undefined, "work-a");
  seed(["add-node", "--type", "module", "--id", "module:invoices", "--title", "Invoices", "--summary", "Builds invoice documents.", "--no-domain", "--source", "conversation:fixture"], undefined, "work-a");
  seed(["add-node", "--type", "concept", "--id", "concept:retry-policy", "--title", "Retry policy", "--summary", "How failed charges are retried.", "--no-domain", "--source", "conversation:fixture"]);
  seed(["link", "service:billing", "depends-on", "module:invoices", "--description", "Billing renders invoices", "--source", "conversation:fixture"]);
  seed(["link", "service:billing", "applies-rule", "concept:retry-policy", "--description", "Failed charges follow the policy", "--source", "conversation:fixture"]);
  const canvas = JSON.parse(seed(["canvas", "create", "--from-json", "-"], {
    titulo: "Billing overview", versao: 1, nos: ["service:billing", "module:invoices"], fontes: ["conversation:billing-review"], tags: ["payments"],
    blocos: [
      { id: "intro", tipo: "markdown", texto: "Billing charges customers and renders invoices." },
      { id: "warn", tipo: "aviso", variante: "atencao", texto: "Retries stop after three attempts." },
      { id: "latency", tipo: "metrica", rotulo: "Latency", valor: "120 ms", tendencia: "baixa" },
      { id: "states", tipo: "visual", padrao: "maquina-estados", titulo: "Charge states", dados: {
        estados: [{ id: "pending", rotulo: "Pending", inicial: true }, { id: "paid", rotulo: "Paid" }],
        transicoes: [{ id: "settle", de: "pending", para: "paid", rotulo: "settle" }] } },
    ],
  }, "work-a")).id;
  seed(["task", "link", "work-a", "--canvas", canvas]);
  const contract = (id, titulo, dependencias = []) => ({
    esquema: 1, id, titulo, objetivo: "Retry failed charges safely", escopo: ["Billing"], naoObjetivos: ["Refunds"], design: "Exponential backoff",
    decisoes: [{ id: "backoff", titulo: "Backoff", texto: "Double the wait each time." }], dependencias,
    deltas: [{ id: "d1", capacidade: `billing/${id}`, operacao: "adicionar", requisito: "retries", nome: "Charge retries",
      conteudo: { enunciado: "Billing MUST retry a failed charge.", cenarios: [{ id: "retry", nome: "Retry", obrigatorio: true, passos: ["WHEN a charge fails", "THEN billing retries it"] }], nos: ["service:billing"], fontes: [], depende: [] } }],
    tarefas: [{ id: "t1", titulo: "Implement retries", obrigatoria: true, depende: [], cenarios: [`billing/${id}#retries#retry`], escopo: ["src/billing.rs"], criterios: ["Retries are bounded"] }],
  });
  seed(["change", "create", "--from", "-"], contract("charge-retries", "Charge retries"), "work-a");
  seed(["change", "classify", "charge-retries", "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
  seed(["change", "start", "charge-retries", "--revision", "1"]);
  seed(["change", "archive", "charge-retries", "--revision", "1"]);
  seed(["change", "create", "--from", "-"], contract("invoice-export", "Invoice export", ["charge-retries"]), "work-a");
  seed(["change", "create", "--from", "-"], contract("ledger-sync", "Ledger sync", ["invoice-export"]));
  seed(["change", "classify", "ledger-sync", "t1", "--level", "medio", "--reason", "fixture", "--revision", "1"]);

  const addr = `127.0.0.1:${await port()}`;
  const origin = `http://${addr}`;
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], { env, stdio: "ignore" });
  for (let n = 0; n < 80 && !(await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)); n++) await sleep(100);

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "America/Sao_Paulo", acceptDownloads: true });
  await context.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const at = (view, arg = "", query = "") => `${origin}/#/p/${project}/${view}${arg ? `/${encodeURIComponent(arg)}` : ""}${query ? `?${query}` : ""}`;
  const visit = async (url, where) => {
    await page.goto(url);
    await settle(page);
    assert.equal(await page.locator(".baak-login-shell").count(), 0, `${where}: signed out`);
    assert.equal(await page.locator("html").getAttribute("lang"), "en-US", where);
    await englishOnly(page, where);
  };

  // every screen, with its empty states and accessible names
  const screens = [
    [`${origin}/#/`, "projects"],
    [at("home"), "Home"],
    [at("graph"), "graph"],
    [at("graph", "", "sel=service%3Abilling"), "graph inspector"],
    [at("graph", "", "modo=impacto&sel=service%3Abilling"), "impact analysis"],
    [at("graph", "", "analise=pergunta&pergunta=services%20without%20a%20domain%20zzz"), "graph question"],
    [at("graph", "", "analise=rastro"), "graph agent trail"],
    [at("graph", "", "analise=pontes"), "graph missing links"],
    [at("graph", "", "sel=service%3Abilling&analise=ese&simular=remover%3Aservice%3Abilling"), "graph what-if"],
    [at("graph", "", "analise=tempo"), "graph over time"],
    [at("graph", "", "sel=service%3Abilling&local=1&layout=bussola"), "graph compass"],
    [at("canvas"), "Library"],
    [at("canvas", canvas), "canvas reader"],
    [at("changes"), "Changes"],
    [at("changes", "charge-retries"), "concluded Change"],
    [at("changes", "ledger-sync"), "proposed Change"],
    [at("specs"), "Specs"],
    [at("specs", "billing/charge-retries"), "spec page"],
    [at("roadmap"), "Roadmap"],
    [at("tasks"), "work items"],
    [at("tasks", "work-a"), "work item page"],
    [at("pending"), "To review (empty)"],
    [at("journal"), "Journal"],
    [at("search", "", "q=billing"), "Search"],
    [at("search", "", "q=zzzz-nothing"), "Search without results"],
    [`${origin}/#/admin`, "Administration"],
  ];
  for (const [url, where] of screens) await visit(url, where);
  report.push(`${screens.length} screens`);

  // dates and time zone are independent of the interface language
  await page.goto(at("journal"));
  await settle(page);
  const journal = await page.locator("main").innerText();
  assert.match(journal, /America\/Sao_Paulo time/, "zone named in English, chosen separately");
  assert.match(journal, /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/, "English dates");
  assert.match(journal, /\b1 event\b|\b\d+ events\b/, "English plural");

  // The list uses the server's exact count even before all pages are fetched.
  const journalApi = (url) => url.pathname === `/api/projects/${project}/journal/explore`;
  await context.route(journalApi, async (route) => {
    const cursor = new URL(route.request().url()).searchParams.has("cursor");
    const at = new Date().toISOString();
    const day = at.slice(0, 10);
    const events = Array.from({ length: cursor ? 21 : 100 }, (_, i) => {
      const key = String(i + (cursor ? 100 : 0));
      return { key, day, batchSize: 1, data: { at, operation: "create", id: `concept:entry-${key}`, nature: "node" } };
    });
    await route.fulfill({ json: { events, total: 121, scopeTotal: 121, end: at, next: cursor ? null : "next",
      granularity: "day", distinctObjects: 121, distinctAgents: 0, distinctTasks: 0, objects: [], agents: [],
      operations: { create: 121 }, days: { [day]: 121 }, buckets: [{ key: day, count: 121, operations: { create: 121 } }],
      facets: { operations: {}, natures: {}, agents: {}, tasks: {} } } });
  });
  await page.reload();
  await page.getByText("100 of 121 events shown").waitFor();
  await page.getByRole("button", { name: "Load earlier events" }).click();
  await page.getByText("121 of 121 events shown").waitFor();
  await englishOnly(page, "journal with more than one page");
  await context.unroute(journalApi);
  report.push("journal pagination");

  // dialogs and menus
  await page.goto(at("graph", "", "sel=service%3Abilling"));
  await settle(page);
  await page.locator(".grafo-mapa").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press("?");
  await page.getByRole("dialog").first().waitFor();
  await englishOnly(page, "graph shortcuts dialog");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").first().waitFor();
  await page.keyboard.type("bill");
  await sleep(500);
  await englishOnly(page, "command palette");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Choose theme|Theme/ }).first().click();
  await page.getByRole("dialog").first().waitFor();
  await englishOnly(page, "theme picker");
  await page.keyboard.press("Escape");

  // offline editing: the dialog before the local copy, then the queue and the guided Canvas form
  await page.goto(at("home"));
  await settle(page);
  await page.locator(".baak-edit").click();
  await page.locator("dialog.baak-sync").waitFor();
  await englishOnly(page, "local editing (no copy)");
  await page.getByRole("button", { name: "Download to edit offline" }).click();
  await page.getByRole("heading", { name: "Sync queue" }).waitFor();
  await page.getByRole("button", { name: "New edit" }).click();
  await englishOnly(page, "local editing form");
  // a Canvas is written by the AI only: by hand it can be removed, never created or edited
  await page.getByLabel("Entity").selectOption("canvases");
  assert.deepEqual(await page.getByLabel("Operation").locator("option").evaluateAll((all) => all.map((o) => o.value)), ["delete"]);
  await englishOnly(page, "Canvas removal form");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.locator("dialog.baak-sync").evaluate((d) => d.close());
  report.push("dialogs, palette, theme, sync");

  // exports: generated metadata in English, authored content intact
  await page.goto(at("canvas", canvas));
  await settle(page);
  await page.locator(".doc-acoes .canvas-ai-open").click();
  await page.getByText("What should AI do?").waitFor();
  await englishOnly(page, "Canvas AI");
  await page.locator("dialog.baak-ai").getByText("Close").click();
  const exported = async (format) => {
    const more = page.locator(".doc-acoes").getByRole("button", { name: "More", exact: true });
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await englishOnly(page, "export menu");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: new RegExp(format) }).first().click()]);
    return readFileSync(await download.path(), "utf8");
  };
  const md = await exported("Markdown");
  assert.match(md, /_Canvas `[^`]+`, revision 1\. \[Open in the viewer\]/, md);
  assert.match(md, /> \*\*Warning:\*\* Retries stop after three attempts\./, "callout label localized, text intact");
  assert.match(md, /## Sources/);
  assert.match(md, /States:\n- \*\*Pending\*\* \(initial state\)/);
  assert.doesNotMatch(md, PORTUGUESE, "no Portuguese in the English Markdown");
  const html = await exported("HTML");
  assert.match(html, /<html lang="en-US"/);
  assert.match(html, /Exported from baak on .* · canvas .* · revision 1/);
  assert.match(html, /Billing charges customers and renders invoices\./);
  report.push("Markdown and HTML exports");

  // legacy viewer pages open the same screen in the web app
  await page.goto(`${origin}/live/${project}/canvas.html?id=${canvas}`);
  await page.waitForURL(new RegExp(`#/p/${project}/canvas/${canvas}`));
  await settle(page);
  await englishOnly(page, "legacy canvas page");
  await page.goto(`${origin}/live/${project}/index.html`);
  await page.waitForURL(new RegExp(`#/p/${project}/graph`));
  report.push("legacy pages redirect");

  // narrow layout: mobile navigation, no horizontal overflow
  const narrow = await context.newPage();
  await narrow.setViewportSize({ width: 390, height: 844 });
  for (const [view, arg] of [["home"], ["graph"], ["changes"], ["canvas", canvas], ["roadmap"]]) {
    await narrow.goto(at(view, arg));
    await settle(narrow);
    await englishOnly(narrow, `narrow ${view}`);
    const overflow = await narrow.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `narrow ${view} overflows by ${overflow}px`);
  }
  await narrow.getByRole("button", { name: /Navigation|Menu/ }).first().click().catch(() => {});
  await englishOnly(narrow, "narrow navigation");
  // the header has no room for the language picker: it lives in the theme dialog
  await narrow.keyboard.press("Escape");
  assert.equal(await narrow.locator(".topo").getByLabel("Language").isVisible(), false, "no language picker in the narrow header");
  await narrow.locator(".topo").getByRole("button", { name: "Choose theme" }).click();
  const themeDialog = narrow.getByRole("dialog");
  await themeDialog.getByLabel("Language").waitFor();
  await englishOnly(narrow, "narrow theme and language dialog");
  await themeDialog.getByRole("button", { name: /Close/ }).first().click();
  await narrow.close();
  report.push("narrow layout");

  // reopening offline: the cached app answers in English with the offline notice
  await page.goto(at("changes"));
  await settle(page);
  await page.evaluate(() => navigator.serviceWorker?.ready);
  await sleep(500);
  await context.setOffline(true);
  await page.reload();
  await settle(page);
  await page.getByText(/Showing (data saved|saved data)|did not respond/).first().waitFor();
  await englishOnly(page, "offline Changes");
  await context.setOffline(false);
  report.push("offline reopening");

  // pt-BR still works, with lang and the Portuguese catalog
  const pt = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await pt.addInitScript(() => localStorage.setItem("baak.locale", "pt-BR"));
  const pg = await pt.newPage();
  for (const [view, expected] of [["canvas", "Biblioteca"], ["changes", "Changes"], ["specs", "Requisitos"], ["roadmap", "Roadmap"], ["journal", "Diário"], ["tasks", "Trabalhos"]]) {
    await pg.goto(at(view));
    await settle(pg);
    assert.equal(await pg.locator("html").getAttribute("lang"), "pt-BR");
    await pg.getByRole("heading", { name: expected }).first().waitFor();
    const body = (await texts(pg)).join("\n");
    assert.doesNotMatch(body, /undefined|\[object |NaN/, `broken text on pt-BR ${view}`);
  }
  const ptMarkdown = await pg.evaluate(async ([p, id]) => (await fetch(`/api/projects/${p}/canvas/${id}.md?lang=pt-BR`)).text(), [project, canvas]);
  assert.match(ptMarkdown, /revisão 1\. \[Abrir no visualizador\]/);
  await pt.close();
  report.push("pt-BR");

  // First access and subsequent sign-in on a protected installation.
  const guardedAddr = `127.0.0.1:${await port()}`;
  guarded = spawn(baak, ["serve", ...db, "--addr", guardedAddr, "--web", "apps/web/dist"], { env: { ...env, BAAK_AUTH_MODE: "setup", BAAK_AUTH_USER: "legacy-user", BAAK_AUTH_PASSWORD: "legacy-password" }, stdio: "ignore" });
  for (let n = 0; n < 80 && !(await fetch(`http://${guardedAddr}/api/health`).then((r) => r.status < 500, () => false)); n++) await sleep(100);
  const login = await context.newPage();
  await login.goto(`http://${guardedAddr}/`);
  await login.getByRole("heading", { name: "Create account" }).waitFor();
  await englishOnly(login, "first access");
  await login.getByLabel("Username", { exact: true }).fill("shop");
  await login.getByLabel("Password", { exact: true }).fill("fixture-password");
  await login.getByLabel("Confirm password", { exact: true }).fill("different-password");
  await login.getByRole("button", { name: "Create account" }).click();
  await login.getByRole("alert").filter({ hasText: "The passwords do not match." }).waitFor();
  await login.getByLabel("Confirm password", { exact: true }).fill("fixture-password");
  const setupResponse = login.waitForResponse(`http://${guardedAddr}/api/auth/setup`);
  await login.getByRole("button", { name: "Create account" }).click();
  assert.equal((await setupResponse).status(), 200);
  await login.locator(".baak-login-shell").waitFor({ state: "hidden" });
  assert.deepEqual(await login.request.get(`http://${guardedAddr}/api/auth/session`).then(r => r.json()), { authenticated: true, account: "shop", role: "admin" });

  // without a saved preference the account screens follow the browser and offer the choice
  for (const [language, tag, title] of [["en-GB", "en-US", "Sign in"], ["de-DE", "en-US", "Sign in"], ["pt-BR", "pt-BR", "Entrar"]]) {
    const visitor = await browser.newContext({ locale: language, serviceWorkers: "block" });
    const first = await visitor.newPage();
    await first.goto(`http://${guardedAddr}/`);
    await first.getByRole("heading", { name: title }).waitFor();
    assert.equal(await first.locator("html").getAttribute("lang"), tag, language);
    const english = tag === "en-US";
    await first.getByLabel(english ? "Language" : "Idioma").selectOption(english ? "pt-BR" : "en-US");
    await first.getByRole("heading", { name: english ? "Entrar" : "Sign in" }).waitFor();
    await visitor.close();
  }
  report.push("first access follows the browser");

  await context.clearCookies();
  await login.reload();
  await login.getByRole("heading", { name: "Sign in" }).waitFor();
  await login.getByLabel("Username").fill("shop");
  await login.getByLabel("Password").fill("wrong");
  await login.getByRole("button", { name: "Sign in" }).click();
  await login.getByRole("alert").filter({ hasText: "Invalid username or password." }).waitFor();
  await englishOnly(login, "sign-in");
  report.push("first access", "sign-in");

  assert.deepEqual(errors, [], "no page errors");
  console.log(`OK • en-US without Portuguese on ${report.join(", ")}; dates in English with the São Paulo zone; pt-BR intact`);
} finally {
  if (process.env.COLLECT) console.log(collected.join("\n"));
  await browser?.close();
  server?.kill();
  guarded?.kill();
  rmSync(temp, { recursive: true, force: true });
}

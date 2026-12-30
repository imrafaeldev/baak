// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

const root = mkdtempSync(join(tmpdir(), "baak-tours-"));
const binary = resolve(process.env.BAAK_BINARY ?? "target/debug/baak");
const web = resolve("apps/web/dist");
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("BAAK_")));
const servers = new Set();
const credentials = { user: "shop-reader", password: "practice-account" };
const screens = ["home", "search", "graph", "canvas", "tasks", "changes", "reviews", "roadmap", "specs", "pending", "journal"];
const screenshots = process.env.BAAK_TOUR_SCREENSHOTS;

function environment(name, overrides = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  return {
    ...baseEnv, XDG_DATA_HOME: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "xdg"),
    BAAK_CONFIG_DIR: join(dir, "config"), BAAK_DEFAULT_DATABASE: "1", BAAK_READ_CACHE_PATH: "",
    BAAK_LANG: "pt-BR", BAAK_AGENT: "test", ...overrides,
  };
}

function cli(env, ...args) {
  return execFileSync(binary, args, { cwd: root, env, encoding: "utf8" });
}

async function stop(server) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, "exit");
  server.kill();
  await exited;
}

async function serve(env, address) {
  if (!address) {
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    address = `127.0.0.1:${socket.address().port}`;
    await new Promise((done) => socket.close(done));
  }
  const service = spawn(binary, ["serve", "--addr", address, "--web", web], {
    cwd: root, env, stdio: ["ignore", "ignore", "pipe"],
  });
  servers.add(service);
  let output = "";
  service.stderr.on("data", (chunk) => { output += chunk; });
  service.on("exit", () => servers.delete(service));
  const origin = `http://${address}`;
  await expect.poll(async () => {
    assert.equal(service.exitCode, null, output);
    return fetch(origin + "/api/health").then((response) => response.ok, () => false);
  }, { timeout: 15_000 }).toBe(true);
  return { origin, address, service };
}

async function api(request, origin, path) {
  const response = await request.get(origin + path);
  assert.ok(response.ok(), `${path} returned ${response.status()}: ${await response.text()}`);
  return response.json();
}

async function login(context, origin, initial = false) {
  const response = await context.request.post(origin + "/api/auth/" + (initial ? "setup" : "login"), {
    data: credentials, headers: { Origin: origin },
  });
  assert.ok(response.ok(), await response.text());
}

let browser;
try {
  browser = await chromium.launch();
  const env = environment("installed");
  let viewer = await serve(env);
  const { origin } = viewer;
  const desktop = await browser.newContext({ locale: "pt-BR", viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await login(desktop, origin, true);
  const page = await desktop.newPage();
  const panel = page.locator(".viewer-tour");
  const { exampleProject, scope } = await api(desktop.request, origin, "/api/viewer/tours");
  assert.equal(scope, "account");
  assert.equal(exampleProject, "primeiros-passos");
  assert.deepEqual((await api(desktop.request, origin, "/api/projects?light=true")).map(({ name }) => name), [exampleProject]);
  await page.goto(origin + "/#/");
  await page.getByRole("link", { name: /^Primeiros passos/ }).click();
  await expect(panel.getByRole("heading")).toHaveText("Como usar Início");
  await expect(page.locator(".tour-target")).toHaveCount(1);
  if (screenshots) await page.screenshot({ path: join(screenshots, "tour-desktop.png") });
  await panel.getByRole("button", { name: "Avançar" }).click();
  await panel.getByRole("button", { name: "Concluir" }).click();
  await panel.getByRole("button", { name: "Ver outros tutoriais" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(screens.length);
  await panel.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(panel.getByRole("heading")).toHaveText("Como usar Buscar");
  await panel.getByRole("heading").press("Escape");
  await expect(panel).toHaveCount(0);

  for (const screen of screens.slice(2, -1)) {
    const detail = screen === "canvas" ? "/shipping-walkthrough" : "";
    await page.goto(`${origin}/#/p/${exampleProject}/${screen}${detail}`);
    await expect(panel.getByText(/Passo 1 de [23]/)).toBeVisible();
    await panel.getByRole("button", { name: "Fechar tutorial" }).click();
    await expect(panel).toHaveCount(0);
  }
  const secondSession = await browser.newContext({ serviceWorkers: "block" });
  await login(secondSession, origin);
  const otherWindow = await secondSession.newPage();
  const journal = `${origin}/#/p/${exampleProject}/journal`;
  await Promise.all([page.goto(journal), otherWindow.goto(journal)]);
  const countTours = async (windows) => (await Promise.all(windows.map((tab) =>
    tab.locator(".viewer-tour").count()))).reduce((sum, count) => sum + count, 0);
  await expect.poll(() => countTours([page, otherWindow])).toBe(1);
  await delay(450);
  assert.equal(await countTours([page, otherWindow]), 1);
  await secondSession.close();

  const p = "/api/projects/" + exampleProject;
  const graph = await api(desktop.request, origin, p + "/graph");
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.edges.length, 3);
  assert.equal((await api(desktop.request, origin, p + "/tasks")).length, 1);
  const work = await api(desktop.request, origin, p + "/tasks/shop-123");
  assert.match(JSON.stringify(work), /verify-shipping-threshold/);
  assert.match(JSON.stringify(await api(desktop.request, origin, p + "/specs/shop/shipping")), /free-shipping/);
  assert.match(JSON.stringify(await api(desktop.request, origin, p + "/roadmap")), /verify-shipping-threshold/);
  assert.match(JSON.stringify(await api(desktop.request, origin, p + "/pending")), /old-shipping-price/);
  assert.match(JSON.stringify(await api(desktop.request, origin, p + "/journal")), /free-shipping/);
  const reviews = await api(desktop.request, origin, p + "/engineering-reviews");
  const review = await api(desktop.request, origin, p + "/engineering-reviews/" + reviews.reviews[0].id);
  assert.equal(review.findings.length, 1);
  assert.ok(review.findings[0].evidence.length);
  const captured = await api(desktop.request, origin, p + "/engineering-reviews/" + review.id + "/context");
  assert.match(JSON.stringify(captured), /shipping.py/);

  cli(env, "project", "create", "shop");
  await page.goto(origin + "/#/p/shop/home");
  await expect(page.getByRole("button", { name: "Tutorial desta aba" })).toBeVisible();
  await delay(480);
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Tutorial desta aba" }).click();
  await panel.getByRole("button", { name: "Avançar" }).click();
  await panel.getByRole("button", { name: "Concluir" }).click();
  await panel.getByRole("link", { name: "Praticar em Primeiros passos" }).click();
  await expect(page).toHaveURL(new RegExp(`/${exampleProject}/home$`));
  await expect(panel).toHaveCount(0);

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  await mobile.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
  await login(mobile, origin);
  const phone = await mobile.newPage();
  await phone.goto(origin + "/#/p/shop/graph");
  const mobileHelp = phone.getByRole("button", { name: "Tutorial for this tab" });
  await expect(mobileHelp).toBeVisible();
  await delay(480);
  await expect(phone.locator(".viewer-tour")).toHaveCount(0);
  await mobileHelp.click();
  await expect(phone.locator(".viewer-tour h2")).toHaveText("How to use Graph");
  const bounds = await phone.locator(".viewer-tour").boundingBox();
  const nav = await phone.locator(".nav-movel").boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  assert.ok(bounds.y + bounds.height < nav.y, "the tutorial leaves the navigation reachable");
  if (screenshots) await phone.screenshot({ path: join(screenshots, "tour-mobile.png") });

  cli(env, "--project", exampleProject, "add-node", "--type", "concept", "--title", "Practice edit",
    "--summary", "A fact added while practising in the example project.", "--source", "conversation:practice");
  await stop(viewer.service);
  viewer = await serve(env, viewer.address);
  assert.match(JSON.stringify(await api(desktop.request, origin, p + "/graph")), /Practice edit/);
  assert.equal((await api(desktop.request, origin, "/api/projects?light=true")).filter(({ name }) => name === exampleProject).length, 1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Tutorial desta aba" })).toBeVisible();
  await delay(480);
  await expect(panel).toHaveCount(0);

  const collisionEnv = environment("existing", { BAAK_AUTH_MODE: "off", BAAK_LANG: "en-US" });
  cli(collisionEnv, "project", "create", exampleProject);
  const collision = await serve(collisionEnv);
  const guest = await browser.newContext({ serviceWorkers: "block" });
  const second = await api(guest.request, collision.origin, "/api/viewer/tours");
  assert.deepEqual(second, { scope: "browser", exampleProject: "primeiros-passos-2" });
  const originals = await api(guest.request, collision.origin, "/api/projects");
  assert.equal(originals.find(({ name }) => name === exampleProject).nodes, 0);
  assert.equal(originals.find(({ name }) => name === second.exampleProject).nodes, 4);
  const windows = await Promise.all([guest.newPage(), guest.newPage()]);
  await Promise.all(windows.map((tab) => tab.goto(`${collision.origin}/#/p/${second.exampleProject}/home`)));
  await expect.poll(() => countTours(windows)).toBe(1);
  await delay(450);
  assert.equal(await countTours(windows), 1);

  if (process.env.BAAK_TEST_TOURS_POSTGRES_URL) {
    const remoteUrl = process.env.BAAK_TEST_TOURS_POSTGRES_URL;
    const remoteEnv = environment("remote", { BAAK_DATABASE_URL: remoteUrl, BAAK_AUTH_MODE: "off" });
    cli(remoteEnv, "--database-url", remoteUrl, "project", "create", "shop");
    const configured = await serve(remoteEnv);
    const remote = await api(guest.request, configured.origin, "/api/viewer/tours");
    assert.equal(remote.exampleProject, "local-examples--primeiros-passos");
    assert.equal((await api(guest.request, configured.origin, `/api/projects/${remote.exampleProject}/graph`)).nodes.length, 4);
    assert.doesNotMatch(cli(remoteEnv, "--database-url", remoteUrl, "project", "list"), /primeiros-passos/);
    await stop(configured.service);
    delete remoteEnv.BAAK_DATABASE_URL;
    const local = await serve(remoteEnv);
    assert.equal((await api(guest.request, local.origin, "/api/viewer/tours")).exampleProject, exampleProject);
    assert.deepEqual((await api(guest.request, local.origin, "/api/projects?light=true")).map(({ name }) => name), [exampleProject]);
    assert.equal((await api(guest.request, local.origin, `/api/projects/${remote.exampleProject}/graph`)).nodes.length, 4);
  }
  console.log("Viewer tours and editable SQLite example passed.");
} finally {
  await browser?.close();
  await Promise.all([...servers].map(stop));
  rmSync(root, { recursive: true, force: true });
}

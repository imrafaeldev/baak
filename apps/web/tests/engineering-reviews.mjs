// Run at the repository root after building baak-cli and apps/web.
// BAAK_FOTOS saves screenshots of the desktop and mobile review.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, devices } from "playwright";

const date = "2026-11-08T15:00:00Z";
const project = "shop";
const repo = "shop-wallet";
const path = "src/payments.ts";
const formerPath = "src/charge.ts";
const node = "service:payments";
const neighbor = "concept:duplicate-payments";
const spec = "payments/retries";
const reviewId = "wallet-review";
const firstRun = "run-1";
const currentRun = "run-2";
const findingId = "duplicate-charge";
const title = "Wallet retry contract";
const findingTitle = "Retry can charge twice";
const corrective = "repair-wallet-retries";
const fileRef = { repo, path };
const changeId = "wallet-retries";
const line = { repo, path: formerPath, side: "old", layer: "staged", line: 7 };
const proof = { ...line, kind: "snapshot", description: "The old branch returned the original charge." };
const finding = {
  ...line, id: findingId, title: findingTitle, description: "A second request can create a duplicate charge.",
  status: "hypothesis", severity: "high", category: "behavior", confidence: 0.9, evidence: [proof],
  counterEvidence: [], solution: "Reuse the original charge when a retry has the same key.",
  specs: [spec + "#once"], nodes: [node], validations: [],
};
const relation = { id: `${node}|depends-on|${neighbor}`, from: node, to: neighbor, type: "depends-on", status: "active", description: "Payment retries depend on idempotency." };
const impact = {
  nodes: [
    { id: node, type: "service", title: "Wallet payments", summary: "Creates charges for orders.", status: "active", distance: 0,
      path: [node], relations: [], uncertain: false, sources: [{ kind: "code", repo, path, lines: "7-8", state: "ok", commit: "f23082153b3d" }] },
    { id: neighbor, type: "concept", title: "Payment idempotency", summary: "Prevents duplicate charges.", status: "active", distance: 1,
      path: [node, neighbor], relations: [relation.id], uncertain: false, sources: [] },
  ],
  relations: [relation],
  specs: [{ id: spec + "#once", capability: spec, requirement: "once", title: "Charge a retry once",
    statement: "Retries preserve the existing charge.", scenarios: [{ id: "retry", title: "Same request key", steps: ["WHEN a request repeats", "THEN the original charge is returned"] }] }],
  changes: [{ id: changeId, title, tasks: [] }],
  truncated: false,
};
const captured = {
  ...fileRef, oldPath: formerPath, status: "renamed", redacted: false, hunkCount: 1, stagedHunkCount: 0,
  impact, nextHunkOffset: null, stagedHunks: [],
  hunks: [{ header: "@@ -7,2 +7,2 @@", lines: [
    { kind: "remove", oldLine: 7, newLine: null, text: "return originalCharge;", redacted: false },
    { kind: "add", oldLine: null, newLine: 7, text: "return createCharge();", redacted: false },
    { kind: "context", oldLine: 8, newLine: 8, text: "}", redacted: false },
  ] }],
};
captured.stagedHunks = captured.hunks;
captured.stagedHunkCount = 1;
const secondFile = { ...captured, path: "src/reconciliation.ts", oldPath: null, status: "modified" };
const comparison = { added: [], changed: [], removed: [], addedFindings: [], persistedFindings: [], missingFindings: [], pendingResolution: [], reopenedFindings: [] };
const historical = { id: firstRun, status: "submitted", createdAt: "2026-11-07T15:00:00Z", comparison, findings: [] };
const latest = {
  id: currentRun, status: "submitted", createdAt: date,
  snapshot: { repositories: [{ repo, base: "f23082153b3d" }], totalFiles: 2 }, context: { graphRevision: 2 },
  comparison: { ...comparison, previousRunId: firstRun, changed: [fileRef], addedFindings: [findingId] },
  findings: [finding],
};
const review = {
  id: reviewId, title, target: { kind: "working_tree", repos: [repo] }, modes: ["code", "architecture", "spec"], profile: "standard",
  changeId, status: "open", createdAt: date, updatedAt: date, latestRunId: currentRun, latestRunStatus: "submitted", runCount: 2,
  findingCount: 1, confirmedCount: 0, stale: false, runs: [historical, latest], findings: [finding], events: [], proposals: [],
};

const temp = mkdtempSync(join(tmpdir(), "baak-engineering-ui-"));
const env = { ...process.env, HOME: join(temp, "home"), XDG_CONFIG_HOME: join(temp, "xdg"),
  BAAK_CONFIG_DIR: join(temp, "config"), BAAK_READ_CACHE_PATH: "", BAAK_AUTH_MODE: "off" };
const keep = new Set(["BAAK_CONFIG_DIR", "BAAK_READ_CACHE_PATH", "BAAK_AUTH_MODE"]);
for (const key of Object.keys(env)) if (key.startsWith("BAAK_") && !keep.has(key)) delete env[key];
mkdirSync(env.HOME, { recursive: true });
const args = ["--database-url", "sqlite:" + join(temp, "trial.db")];
const baak = "target/debug/baak";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
await new Promise((done) => socket.close(done));
const origin = `http://${addr}`;
const home = `${origin}/#/p/${project}`;
const index = home + "/reviews";
const details = index + "/" + reviewId;
const api = `/api/projects/${project}/engineering-reviews`;
const shots = process.env.BAAK_FOTOS;
let server;
let browser;
try {
  // Reuse the Git + MCP fixture so the browser exercises the actual wire format too.
  const saved = execFileSync("python3", ["-B", "-c", `
import sys
from pathlib import Path
sys.path.insert(0, "scripts")
from test_engineering_review import Shop, seed_review
shop = Shop(Path(sys.argv[1]), Path(sys.argv[2]).resolve())
shop.setup()
print(seed_review(shop)[0])
`, temp, baak], { env, encoding: "utf8" }).trim();
  server = spawn(baak, ["serve", "--web", process.env.BAAK_WEB ?? "apps/web/dist", "--addr", addr, ...args], { env, stdio: "ignore" });
  for (let tries = 0; !(await fetch(origin + "/api/health").then((response) => response.ok, () => false)); tries++) {
    assert.ok(tries < 100, "Web server did not start");
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });

  const endpoint = origin + api + "/" + saved;
  const capturedReview = await fetch(endpoint);
  assert.equal(capturedReview.status, 200);
  assert.equal(capturedReview.headers.get("cache-control"), "no-store");
  for (const headers of [{ origin }, { origin: "https://example.invalid", "x-baak-sync": "1" }]) {
    const denied = await fetch(endpoint + "/propose", { method: "POST", headers });
    assert.equal(denied.status, 403);
  }
  const live = await browser.newPage({ serviceWorkers: "block" });
  live.setDefaultTimeout(10000);
  await live.goto(index + "/" + saved + "?view=diff");
  await live.locator(".reviews-line-finding", { hasText: "Transfers above the payment ceiling" }).first().waitFor();
  await live.goto(index + "/" + saved + "?view=plan");
  await live.locator(".reviews-checkbox input").check();
  const request = live.waitForResponse((response) => response.url() === endpoint + "/propose");
  await live.locator(".reviews-plan-bar .primario").click();
  const created = await request;
  assert.equal(created.status(), 200);
  const proposal = await created.json();
  await live.locator(".reviews-notice a").first().click();
  await live.waitForURL(home + "/changes/" + proposal.id);
  const persisted = await (await fetch(endpoint)).json();
  assert.equal(persisted.proposals[0].changeId, proposal.id);
  await live.close();

  async function setup(options, locale) {
    const context = await browser.newContext({ ...options, locale, serviceWorkers: "block" });
    await context.addInitScript((language) => localStorage.setItem("baak.locale", language), locale);
    const state = structuredClone(review);
    if (locale === "en-US") state.status = "finished";
    const requests = [];
    const errors = [];
    const summary = () => ({ ...state, stale: null, findings: [], runs: [{ id: currentRun, status: "submitted", createdAt: date }] });
    await context.route(`**${api}**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const params = url.searchParams;
      const body = request.method() === "POST" ? request.postDataJSON() : undefined;
      requests.push({ path: url.pathname, params, body });
      const reply = (json) => route.fulfill({ json });
      if (url.pathname === api) return reply({ reviews: [summary()], total: 1, nextOffset: null });
      const run = state.runs.find(({ id }) => id === params.get("runId")) ?? state.runs[1];
      if (url.pathname.endsWith("/context")) {
        const files = (run.id === firstRun ? [] : [secondFile, captured]).filter((file) =>
          (!params.has("repo") || params.get("repo") === file.repo) &&
          (!params.has("path") || [file.path, file.oldPath].includes(params.get("path"))));
        return reply({ review: summary(), run, stale: null, files, totalFiles: files.length, nextOffset: null });
      }
      if (url.pathname.endsWith("/validate")) {
        state.runs[1].findings[0].status = body.decision;
        state.runs[1].findings[0].validations.push({ ...body, at: date });
        state.confirmedCount++;
        return reply(state);
      }
      if (url.pathname.endsWith("/propose")) {
        state.proposals.push({ ...body, changeId: corrective });
        return reply({ id: corrective, title: "Repair wallet retries" });
      }
      assert.equal(url.pathname, api + "/" + reviewId);
      return reply(state);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(String(error)));
    return { context, page, requests, errors };
  }

  const desktop = await setup({ viewport: { width: 1440, height: 1000 } }, "pt-BR");
  const page = desktop.page;
  await page.goto(home);
  const nav = page.getByRole("navigation", { name: "Seções" });
  await nav.locator("summary").filter({ hasText: "Trabalho" }).click();
  await nav.getByRole("link", { name: "Revisões de código", exact: true }).click();
  await page.getByRole("heading", { name: "Histórico de revisões" }).waitFor();
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await page.getByRole("heading", { name: title }).waitFor();
  const mapNode = page.getByRole("button", { name: "Payment idempotency", exact: true }).first();
  await mapNode.click();
  assert.equal(await mapNode.getAttribute("aria-pressed"), "true");
  await page.getByRole("heading", { name: "Lacunas do recorte" }).waitFor();
  await page.getByRole("heading", { name: "Comparação com a execução anterior" }).waitFor();
  if (shots) await page.screenshot({ path: join(shots, "reviews-overview-desktop.png") });
  await page.getByRole("button", { name: "Abrir execução anterior" }).click();
  assert.equal(await page.getByLabel("Execução", { exact: true }).inputValue(), firstRun);
  await page.getByText("Nenhuma execução anterior para comparar.").waitFor();
  await page.getByLabel("Execução", { exact: true }).selectOption(currentRun);
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.locator(".reviews-file-title").getByText(`${repo}/${path}`, { exact: true }).waitFor();
  await page.getByRole("tab", { name: "Visão geral" }).click();
  await page.getByRole("button", { name: findingTitle, exact: true }).click();
  const marker = page.locator('[data-current-finding="true"]');
  await marker.waitFor();
  assert.match(await marker.locator("..").innerText(), /return originalCharge/);
  await page.getByRole("button", { name: "Lado a lado" }).click();
  await page.locator(".reviews-code-split").waitFor();
  assert.equal(await page.locator(".reviews-code-split").count(), 1, "identical staging and target hunks appear once");
  await page.getByRole("columnheader", { name: "Antes" }).waitFor();
  await page.getByRole("columnheader", { name: "Depois" }).waitFor();
  assert.match(await marker.locator("..").innerText(), /return originalCharge/);
  const resize = page.getByRole("separator", { name: "Redimensionar painel de arquivos" });
  await resize.focus();
  await resize.press("ArrowRight");
  assert.equal(await resize.getAttribute("aria-valuenow"), "246");
  if (shots) await page.screenshot({ path: join(shots, "reviews-diff-desktop.png") });

  const findingPanel = page.locator(".reviews-finding");
  await findingPanel.getByText("Evidências", { exact: false }).first().click();
  await findingPanel.getByText(proof.description).waitFor();
  await findingPanel.getByRole("button", { name: "Ver contexto" }).click();
  await page.getByRole("heading", { name: findingTitle }).waitFor();
  await page.getByText(`${repo}/${path}:7-8`, { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Caminho no grafo" }).waitFor();
  const reqLink = page.getByRole("link", { name: "Charge a retry once" });
  assert.equal(await reqLink.getAttribute("href"), `#/p/${project}/specs/${spec}?req=once`);
  await page.getByRole("button", { name: "Ver no diff" }).click();
  await marker.waitFor();
  await findingPanel.locator("summary", { hasText: "Registrar decisão humana" }).click();
  await page.getByLabel("Responsável pela decisão").fill("Reviewer");
  await page.getByLabel("Fundamentação da decisão").fill("Compared the rerun with the original return path.");
  await page.getByLabel("Evidência verificada pela pessoa").fill("The old branch preserved the original charge.");
  await page.getByRole("button", { name: "Registrar decisão humana" }).click();
  await findingPanel.getByText("Decisão registrada.").waitFor();
  const validation = desktop.requests.find(({ path: url }) => url.endsWith("/validate")).body;
  assert.deepEqual([validation.runId, validation.findingId, validation.decision], [currentRun, findingId, "confirmed"]);
  assert.equal(validation.evidence.find(({ kind }) => kind === "snapshot").path, formerPath);
  await findingPanel.locator("summary", { hasText: "Histórico de decisões" }).click();
  await findingPanel.getByText("Reviewer", { exact: true }).waitFor();
  await findingPanel.getByRole("button", { name: "Ver no plano" }).click();
  const propose = page.getByRole("button", { name: "Criar Change corretiva" });
  assert.equal(await propose.isEnabled(), false);
  await page.getByRole("checkbox", { name: "Selecionar correção" }).check();
  await page.getByRole("tab", { name: "Contexto" }).click();
  await page.getByRole("heading", { name: findingTitle }).waitFor();
  await page.getByRole("tab", { name: "Plano de ação" }).click();
  assert.equal(await page.getByRole("checkbox", { name: "Selecionar correção" }).isChecked(), true);
  assert.equal(desktop.requests.some(({ path: url }) => url.endsWith("/propose")), false);
  await propose.click();
  await page.getByRole("link", { name: "Abrir Change corretiva" }).waitFor();
  assert.deepEqual(desktop.requests.find(({ path: url }) => url.endsWith("/propose")).body, { runId: currentRun, findings: [findingId] });
  await page.reload();
  await page.getByRole("link", { name: corrective }).waitFor();
  assert.equal(await page.locator(".reviews-plan-entry").getAttribute("data-selected"), "true");
  for (const [key, value] of [["change", changeId], ["spec", spec], ["node", node]]) {
    await page.goto(index + "?" + new URLSearchParams({ [key]: value }));
    await page.getByRole("link", { name: new RegExp(title) }).waitFor();
    assert.ok(desktop.requests.some(({ params }) => params.get(key) === value));
    await page.getByRole("link", { name: "Limpar filtros" }).waitFor();
  }
  assert.deepEqual(desktop.errors, []);

  const mobile = await setup(devices["Pixel 7"], "en-US");
  await mobile.page.goto(details);
  await mobile.page.getByRole("tab", { name: "Overview" }).waitFor();
  await mobile.page.getByRole("button", { name: findingTitle, exact: true }).click();
  await mobile.page.locator('[data-current-finding="true"]').waitFor();
  assert.equal(await mobile.page.getByRole("separator", { name: "Resize files panel" }).isVisible(), false);
  assert.equal(await mobile.page.locator(".reviews-mobile-files select").inputValue(), JSON.stringify([repo, path]));
  if (shots) await mobile.page.screenshot({ path: join(shots, "reviews-diff-mobile.png") });
  await mobile.page.getByRole("button", { name: "Side by side" }).click();
  await mobile.page.locator(".reviews-code-split").waitFor();
  assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "The page must not scroll horizontally on mobile");
  await mobile.page.locator(".reviews-finding").getByRole("button", { name: "View context" }).click();
  await mobile.page.getByRole("heading", { name: "Captured sources" }).first().waitFor();
  await mobile.page.getByRole("button", { name: "Show in diff" }).click();
  const mobileFinding = mobile.page.locator(".reviews-finding");
  await mobileFinding.locator("summary", { hasText: "Record human decision" }).click();
  await mobile.page.getByLabel("Decision maker").fill("Reviewer");
  await mobile.page.getByLabel("Decision rationale").fill("Checked the changed return path.");
  await mobile.page.getByLabel("Evidence verified by the reviewer").fill("The new branch creates another charge.");
  await mobile.page.getByRole("button", { name: "Record human decision" }).click();
  await mobileFinding.getByText("Decision recorded.").waitFor();
  await mobile.page.getByRole("tab", { name: "Action plan" }).click();
  assert.equal(await mobile.page.locator(".reviews-plan-entry").getAttribute("data-selected"), "true");
  await mobile.page.getByRole("checkbox", { name: "Select fix" }).check();
  assert.equal(await mobile.page.getByRole("button", { name: "Create corrective Change" }).isEnabled(), true);
  assert.deepEqual(mobile.errors, []);
  console.log("Engineering reviews passed in pt-BR desktop and en-US mobile.");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

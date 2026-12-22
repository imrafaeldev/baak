// Estilos de traçado das arestas no Grafo (grafo-conhecimento/visualizador-exploracao#estilos-de-tracado).
// Run from the repository root after building baak-cli and the web app (`npm run build` em apps/web).
// Um projeto pequeno real (par em sentidos opostos e uma aresta isolada) e um grafo sintético de 3.000 nós e 10.000
// arestas servido no formato da rota `/graph/page`, num banco temporário descartável.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-arestas-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args) => execFileSync(baak, [...args, ...db, "--by", "test"], { stdio: ["ignore", "pipe", "ignore"] });

/** Lê do motor (cytoscape no contêiner do palco) o traçado de cada aresta e o desvio do meio em relação à reta. */
const geometry = (pg) =>
  pg.evaluate(() => {
    const cy = document.querySelector(".grafo-cy")._cyreg.cy;
    const out = {};
    cy.edges().forEach((e) => {
      const a = e.source().position();
      const b = e.target().position();
      const m = e.midpoint();
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const off = Math.abs((b.x - a.x) * (a.y - m.y) - (a.x - m.x) * (b.y - a.y)) / len;
      out[e.id()] = { curve: e.style("curve-style"), off: Math.round(off * 10) / 10, bend: off / len, mid: e.renderedMidpoint() };
    });
    return out;
  });
const view = (pg) =>
  pg.evaluate(() => {
    const cy = document.querySelector(".grafo-cy")._cyreg.cy;
    return {
      zoom: Math.round(cy.zoom() * 1000) / 1000,
      pan: [Math.round(cy.pan().x), Math.round(cy.pan().y)],
      pos: Object.fromEntries(cy.nodes().map((n) => [n.id(), [Math.round(n.position("x")), Math.round(n.position("y"))]])),
      selected: cy.$(":selected").map((x) => x.id()),
    };
  });
const choose = async (pg, style) => {
  await pg.evaluate(() => { document.querySelector("#sec-visao").open = true; });
  await pg.locator("#g-arestas").selectOption(style);
};
const settle = (pg) => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** Espera a câmera e o layout pararem (animação de centralizar e layout de forças) antes de comparar a visão. */
const steady = async (pg) => {
  let last = JSON.stringify(await view(pg));
  for (let n = 0; n < 40; n++) {
    await sleep(250);
    const now = JSON.stringify(await view(pg));
    if (now === last) return JSON.parse(now);
    last = now;
  }
  throw new Error("a visão não parou");
};

let server;
let browser;
try {
  // projeto pequeno: alfa ↔ beta nos dois sentidos e beta → gama isolada
  execFileSync(baak, ["project", "create", "arestas", ...db], { stdio: "ignore" });
  const node = (id, type, title, summary) =>
    run(["add-node", "--project", "arestas", "--type", type, "--id", id, "--title", title, "--summary", summary, "--source", "conversation:arestas", "--no-domain"]);
  node("concept:alfa", "concept", "Alfa", "Conceito que depende do serviço.");
  node("service:beta", "service", "Serviço Beta", "Serviço que chama dois lados.");
  node("module:gama", "module", "Módulo Gama", "Módulo chamado pelo serviço.");
  const link = (from, kind, to) => run(["link", "--project", "arestas", from, kind, to, "--description", `${from} ${kind} ${to}`]);
  link("concept:alfa", "depends-on", "service:beta");
  link("service:beta", "calls", "concept:alfa");
  link("service:beta", "calls", "module:gama");
  execFileSync(baak, ["project", "create", "grande", ...db], { stdio: "ignore" });

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_USER: "", BAAK_AUTH_PASSWORD: "", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch();
  const failures = [];
  const done = [];
  const pair = ["concept:alfa|depends-on|service:beta", "service:beta|calls|concept:alfa"];
  const lone = "service:beta|calls|module:gama";

  // ------------------------------------------------------------------ comparar os traçados na mesma visão
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => failures.push(e.message));
    pg.setDefaultTimeout(10000);
    await pg.goto(`${origin}/#/p/arestas/graph?sel=module:gama`);
    await pg.waitForFunction(() => document.querySelector(".grafo-cy")?._cyreg?.cy?.edges().length === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "automatico", "padrão: Automático");
    const before = await steady(pg);
    assert.deepEqual(before.selected, ["module:gama"]);
    const seen = {};
    for (const style of ["retas", "suaves", "curvas"]) {
      await choose(pg, style);
      await pg.waitForFunction((want) => document.querySelector(".grafo-cy")._cyreg.cy.edges()[0].style("curve-style") === want,
        style === "retas" ? "straight" : "unbundled-bezier");
      await settle(pg);
      seen[style] = await geometry(pg);
      assert.deepEqual(await view(pg), before, `${style}: posições, zoom, enquadramento e seleção intactos`);
    }
    assert.ok(Object.values(seen.retas).every((e) => e.curve === "straight" && e.off < 0.5), `Retas são retas: ${JSON.stringify(seen.retas)}`);
    // arco raso nas Suaves, mais marcado nas Curvas, inclusive na aresta isolada
    assert.ok(seen.suaves[lone].bend >= 0.034, `Suaves curva a aresta isolada: ${seen.suaves[lone].bend} do comprimento`);
    assert.ok(seen.curvas[lone].off > seen.suaves[lone].off * 1.8, `Curvas mais curvas que Suaves: ${seen.suaves[lone].off} → ${seen.curvas[lone].off}`);
    // o par em sentidos opostos fica separado nos modos curvos e cada relação pode ser selecionada pelo próprio traçado
    for (const style of ["suaves", "curvas"]) {
      const [a, b] = pair.map((id) => seen[style][id].mid);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 10, `${style}: o par não se sobrepõe (${JSON.stringify([a, b])})`);
    }
    // depois das comparações: enquadrar tudo e escolher cada relação do par pelo meio do próprio traçado
    await pg.getByRole("button", { name: "Ajustar à tela", exact: true }).first().click();
    const box = await pg.locator(".grafo-cy").boundingBox();
    for (const id of pair) {
      // cada relação a partir da visão sem seleção; a câmera pode ter se movido: o meio é lido de novo, parado
      await pg.keyboard.press("Escape");
      await pg.waitForFunction(() => !new URLSearchParams(location.hash.split("?")[1]).get("sel"));
      await steady(pg);
      const m = (await geometry(pg))[id].mid;
      assert.ok(m.x > 0 && m.x < box.width && m.y > 0 && m.y < box.height, `${id} à vista: ${JSON.stringify(m)}`);
      await pg.mouse.click(box.x + m.x, box.y + m.y);
      await pg.waitForFunction((want) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === want, id);
    }
    await ctx.close();
  }
  done.push("Retas, Suaves e Curvas na mesma visão: reta, arco raso e arco marcado (também na aresta isolada), o par em sentidos opostos separado e cada relação selecionável, sem mexer em posições, zoom, enquadramento e seleção");

  // ------------------------------------------------------------------ lembrar a escolha; valor inválido vale Automático
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => failures.push(e.message));
    pg.setDefaultTimeout(10000);
    await pg.goto(`${origin}/#/p/arestas/graph`);
    await pg.waitForFunction(() => document.querySelector(".grafo-cy")?._cyreg?.cy?.edges().length === 3);
    const auto = await geometry(pg);
    await choose(pg, "suaves");
    await pg.reload();
    await pg.waitForFunction(() => document.querySelector(".grafo-cy")?._cyreg?.cy?.edges().length === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "suaves", "o seletor lembra Suaves");
    assert.ok(Object.values(await geometry(pg)).every((e) => e.curve === "unbundled-bezier"), "as arestas voltam em Suaves");
    await pg.evaluate(() => localStorage.setItem("baak.grafo:tracado", JSON.stringify("zigue-zague")));
    await pg.reload();
    await pg.waitForFunction(() => document.querySelector(".grafo-cy")?._cyreg?.cy?.edges().length === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "automatico", "valor inválido: Automático");
    const fallback = await geometry(pg);
    assert.deepEqual(Object.values(fallback).map((e) => e.curve), Object.values(auto).map((e) => e.curve), "com o comportamento do Automático");
    await ctx.close();
  }
  done.push("Suaves sobrevive à recarga no seletor e nas arestas; uma preferência inválida vale Automático, com o mesmo traçado do padrão");

  // ------------------------------------------------------------------ grafo grande: 3.000 nós e 10.000 arestas
  {
    const N = 3000;
    const E = 10000;
    const at = "2026-12-01T00:00:00Z";
    const cycle = { createdAt: at, validatedAt: at, nextReviewAt: "2027-12-01T00:00:00Z", level: 1, stableStreak: 0, reviews: 0, status: "active", history: [] };
    const nodes = Array.from({ length: N }, (_, i) => ({
      id: `concept:n${i}`, type: "concept", title: `Nó ${i}`, summary: `Nó sintético ${i}.`, tags: [],
      sources: [{ kind: "conversation", reference: "grande", at }], domainOrigin: "none", cycle, provenance: { createdBy: "test" },
    }));
    // mulberry32: inteiros de 32 bits (Math.imul), sem perda de precisão nem ciclo curto
    let seed = 7;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const edges = [];
    const ids = new Set();
    while (edges.length < E) {
      const a = Math.floor(rand() * N);
      const b = (a + 1 + Math.floor(rand() * 40)) % N;
      const id = `concept:n${a}|depends-on|concept:n${b}`;
      if (ids.has(id)) continue;
      ids.add(id);
      edges.push({ id, from: `concept:n${a}`, type: "depends-on", to: `concept:n${b}`, description: "sintética", proximity: 0.5, sources: [], cycle, provenance: { createdBy: "test" } });
    }
    const page = JSON.stringify({ revision: 1, nodes, edges, tasks: {}, totalNodes: N, nextOffset: null });
    const full = JSON.stringify({ revision: 1, nodes, edges, tasks: {} });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    await ctx.addInitScript(() => localStorage.setItem("baak.grafo:tracado", JSON.stringify("curvas")));
    await ctx.route("**/api/projects/grande/graph/page**", (r) => r.fulfill({ contentType: "application/json", body: page }));
    await ctx.route(/\/api\/projects\/grande\/graph(\?.*)?$/, (r) => r.fulfill({ contentType: "application/json", body: full }));
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => failures.push(e.message));
    pg.setDefaultTimeout(30000);
    await pg.goto(`${origin}/#/p/grande/graph`);
    await pg.waitForFunction(() => (document.querySelector(".grafo-cy")?._cyreg?.cy?.nodes().length ?? 0) > 100);
    await settle(pg);
    const stats = await pg.evaluate(async () => {
      const cy = document.querySelector(".grafo-cy")._cyreg.cy;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
      const curves = new Set(cy.edges().map((e) => e.style("curve-style")));
      // pan: 40 passos, um por quadro
      const pans = [];
      let t = await frame();
      for (let i = 0; i < 40; i++) {
        cy.panBy({ x: i % 2 ? -25 : 25, y: 10 });
        const now = await frame();
        pans.push(now - t);
        t = now;
      }
      pans.sort((a, b) => a - b);
      // seleção: do toque no nó mais ligado até o quadro pintado com ele selecionado
      const target = cy.nodes().max((n) => n.degree()).ele;
      const start = performance.now();
      target.emit("tap");
      while (!target.selected() && performance.now() - start < 2000) await frame();
      await frame();
      const select = performance.now() - start;
      return {
        visible: cy.nodes().length, edges: cy.edges().length, curves: [...curves],
        hideEdgesOnViewport: cy.options().hideEdgesOnViewport ?? cy._private.hideEdgesOnViewport,
        textureOnViewport: cy.options().textureOnViewport ?? cy._private.textureOnViewport,
        panP95: Math.round(pans[Math.floor(pans.length * 0.95)] * 10) / 10, select: Math.round(select * 10) / 10, selected: target.id(),
      };
    });
    assert.deepEqual(stats.curves, ["unbundled-bezier"], `modo curvo presente com a visão parada: ${stats.curves}`);
    assert.ok(stats.visible <= 600 && stats.visible > 100, `recorte padrão no grafo grande: ${stats.visible} nós`);
    assert.equal(stats.hideEdgesOnViewport, true, "pan e zoom escondem arestas durante o movimento");
    assert.equal(stats.textureOnViewport, true, "pan e zoom usam textura");
    assert.ok(stats.select <= 250, `seleção em até 250 ms: ${stats.select} ms`);
    await pg.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, stats.selected);
    done.push(`Grafo de ${N} nós e ${E} arestas em Curvas: ${stats.visible} nós e ${stats.edges} arestas no recorte, todas curvas com a visão parada, otimizações de pan/zoom ativas, pan p95 ${stats.panP95} ms e seleção em ${stats.select} ms`);
    await ctx.close();
  }

  assert.deepEqual(failures, [], "sem erros de página");
  console.log(`OK • arestas: ${done.join("; ")}`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

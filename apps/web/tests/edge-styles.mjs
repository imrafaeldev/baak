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

/** Lê do motor (no elemento do palco) o meio de cada aresta e o desvio dele em relação à reta. */
const geometry = (pg) =>
  pg.evaluate(() => {
    const map = document.querySelector(".grafo-mapa").graphEngine;
    const { pan, zoom } = map.camera();
    const out = {};
    map.els.edges.forEach((e) => {
      const a = e.source;
      const b = e.target;
      const mid = map.screenPosition(e.id);
      const m = { x: (mid.x - pan.x) / zoom, y: (mid.y - pan.y) / zoom };
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const off = Math.abs((b.x - a.x) * (a.y - m.y) - (a.x - m.x) * (b.y - a.y)) / len;
      out[e.id] = { curve: off < 0.5 ? "reta" : "curva", off: Math.round(off * 10) / 10, bend: off / len, mid };
    });
    return out;
  });
const view = (pg) =>
  pg.evaluate(() => {
    const map = document.querySelector(".grafo-mapa").graphEngine;
    const { pan, zoom } = map.camera();
    return {
      zoom: Math.round(zoom * 1000) / 1000,
      pan: [Math.round(pan.x), Math.round(pan.y)],
      pos: Object.fromEntries([...map.els.nodes.values()].map((n) => [n.id, [Math.round(n.x), Math.round(n.y)]])),
      selected: map.els.all().filter((x) => x.selected).map((x) => x.id),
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
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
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
    await pg.waitForFunction(() => document.querySelector(".grafo-mapa")?.graphEngine?.els.edges.size === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "automatico", "padrão: Automático");
    const before = await steady(pg);
    assert.deepEqual(before.selected, ["module:gama"]);
    const seen = {};
    for (const style of ["retas", "suaves", "curvas"]) {
      await choose(pg, style);
      await pg.waitForFunction((want) => localStorage.getItem("baak.grafo:tracado") === JSON.stringify(want), style);
      await settle(pg);
      seen[style] = await geometry(pg);
      assert.deepEqual(await view(pg), before, `${style}: posições, zoom, enquadramento e seleção intactos`);
    }
    assert.ok(Object.values(seen.retas).every((e) => e.curve === "reta"), `Retas são retas: ${JSON.stringify(seen.retas)}`);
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
    const box = await pg.locator(".grafo-mapa").boundingBox();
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
    await pg.waitForFunction(() => document.querySelector(".grafo-mapa")?.graphEngine?.els.edges.size === 3);
    const auto = await geometry(pg);
    await choose(pg, "suaves");
    await pg.reload();
    await pg.waitForFunction(() => document.querySelector(".grafo-mapa")?.graphEngine?.els.edges.size === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "suaves", "o seletor lembra Suaves");
    assert.ok(Object.values(await geometry(pg)).every((e) => e.curve === "curva"), "as arestas voltam em Suaves");
    await pg.evaluate(() => localStorage.setItem("baak.grafo:tracado", JSON.stringify("zigue-zague")));
    await pg.reload();
    await pg.waitForFunction(() => document.querySelector(".grafo-mapa")?.graphEngine?.els.edges.size === 3);
    assert.equal(await pg.locator("#g-arestas").inputValue(), "automatico", "valor inválido: Automático");
    const fallback = await geometry(pg);
    assert.deepEqual(Object.values(fallback).map((e) => e.curve), Object.values(auto).map((e) => e.curve), "com o comportamento do Automático");
    await ctx.close();
  }
  done.push("Suaves sobrevive à recarga no seletor e nas arestas; uma preferência inválida vale Automático, com o mesmo traçado do padrão");

  // ------------------------------------------------------------------ inicialização e perda de WebGL
  for (const mode of ["no-webgl", "init-error", "context-loss", "slow-webgl"]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await ctx.addInitScript((mode) => {
      const get = HTMLCanvasElement.prototype.getContext;
      let calls = 0;
      HTMLCanvasElement.prototype.getContext = function (type, options) {
        if (type !== "webgl2") return get.call(this, type, options);
        if (mode === "no-webgl" || (++calls > 1 && mode === "init-error")) return null;
        const gl = get.call(this, type, options);
        // Simula a identificação de hardware para exercitar a inicialização do Sigma no Chromium headless.
        if (gl) {
          const parameter = gl.getParameter.bind(gl);
          gl.getParameter = (name) => name === gl.RENDERER || name === 0x9246 ? "Test GPU" : parameter(name);
        }
        return gl;
      };
    }, mode);
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => failures.push(e.message));
    await pg.goto(`${origin}/#/p/arestas/graph?sel=module:gama`);
    const stage = pg.locator(".grafo-mapa");
    if (mode === "context-loss" || mode === "slow-webgl") {
      await pg.waitForFunction(() => document.querySelector(".grafo-mapa")?.dataset.renderer === "webgl");
      await stage.evaluate(async (box, mode) => {
        if (mode === "context-loss") {
          const gl = [...box.querySelectorAll("canvas")].map((canvas) => canvas.getContext("webgl2")).find(Boolean);
          gl.getExtension("WEBGL_lose_context").loseContext();
          return;
        }
        // A câmera solicita um quadro por passo. A cadência simulada de 15 FPS é sustentada por vários quadros.
        for (let i = 0; i < 18 && box.dataset.renderer === "webgl"; i++) {
          box.graphEngine.panBy(i % 2 ? 10 : -10, 0);
          await new Promise((r) => setTimeout(r, 66));
        }
      }, mode);
    }
    await pg.waitForFunction(() => {
      const stage = document.querySelector(".grafo-mapa");
      const canvas = stage?.querySelector("canvas");
      if (stage?.dataset.renderer !== "canvas" || !canvas?.width) return false;
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      return data.some((v, i) => i % 4 === 3 && v > 0);
    });
    assert.deepEqual((await view(pg)).selected, ["module:gama"], `${mode}: seleção preservada`);
    assert.equal(await stage.locator("canvas").count(), 1, `${mode}: só o Canvas 2D fica no palco`);
    await ctx.close();
  }
  done.push("Canvas 2D desenha e mantém a seleção sem WebGL, após falha de inicialização, após perda do contexto e com cadência lenta sustentada");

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
    await pg.waitForFunction(() => (document.querySelector(".grafo-mapa")?.graphEngine?.els.nodes.size ?? 0) > 100);
    await settle(pg);
    const stats = await pg.evaluate(async () => {
      const map = document.querySelector(".grafo-mapa").graphEngine;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
      // pan: 40 passos, um por quadro
      const pans = [];
      let t = await frame();
      for (let i = 0; i < 40; i++) {
        map.panBy(i % 2 ? -25 : 25, 10);
        const now = await frame();
        pans.push(now - t);
        t = now;
      }
      pans.sort((a, b) => a - b);
      return {
        visible: map.els.nodes.size, slow: map.renderer.slow, edges: map.els.edges.size, hidden: [...map.els.edges.keys()].filter((id) => map.look(id).hidden).length,
        panP95: Math.round(pans[Math.floor(pans.length * 0.95)] * 10) / 10,
      };
    });
    // os nomes das comunidades se acomodam quando a câmera para
    await steady(pg);
    const spot = await pg.evaluate(() => {
      const stage = document.querySelector(".grafo-mapa");
      const map = stage.graphEngine;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      // o nó mais ligado à vista, longe dos controles, e o relógio do toque até o quadro pintado com ele selecionado
      const { left, top, width, height } = stage.getBoundingClientRect();
      const free = [...map.els.nodes.values()].filter((n) => {
        const p = map.screenPosition(n.id);
        // longe das beiradas e sem um nome de comunidade por cima
        return p.x > width * 0.2 && p.x < width * 0.8 && p.y > height * 0.2 && p.y < height * 0.8 && stage.contains(document.elementFromPoint(left + p.x, top + p.y));
      });
      const target = free.reduce((x, n) => (n.degree > x.degree ? n : x));
      window.selection = new Promise((resolve) => {
        stage.addEventListener("pointerdown", async () => {
          const start = performance.now();
          while (!map.els.all().some((e) => e.selected) && performance.now() - start < 2000) await frame();
          await frame();
          resolve({ select: Math.round((performance.now() - start) * 10) / 10, selected: map.els.all().find((e) => e.selected)?.id });
        }, { capture: true, once: true });
      });
      const p = map.screenPosition(target.id);
      return { x: left + p.x, y: top + p.y };
    });
    const bent = Object.values(await geometry(pg)).filter((e) => e.curve === "curva").length;
    await pg.mouse.click(spot.x, spot.y);
    const { select, selected } = await pg.evaluate(() => window.selection);
    assert.equal(bent, stats.edges, "modo curvo em todas as arestas");
    // sem placa de vídeo (o Chromium dos testes imita uma), o recorte padrão é menor
    assert.equal(stats.visible, stats.slow ? 600 : 2000, `recorte padrão no grafo grande: ${stats.visible} nós`);
    assert.equal(stats.hidden, 0, "nenhuma aresta some por causa do movimento");
    assert.ok(stats.panP95 <= 150, `mover o mapa inteiro, mesmo sem placa de vídeo: p95 de ${stats.panP95} ms por quadro`);
    assert.ok(select <= 250, `seleção em até 250 ms: ${select} ms`);
    await pg.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, selected);
    done.push(`Grafo de ${N} nós e ${E} arestas em Curvas: ${stats.visible} nós e ${stats.edges} arestas no recorte, todas curvas e à vista durante o movimento, pan p95 ${stats.panP95} ms e seleção em ${select} ms`);
    await ctx.close();
  }

  assert.deepEqual(failures, [], "sem erros de página");
  console.log(`OK • arestas: ${done.join("; ")}`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

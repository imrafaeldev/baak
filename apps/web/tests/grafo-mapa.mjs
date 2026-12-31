// Mapa 2D desenhado na placa de vídeo: grupos, gestos de toque, "todos os nós" no meio da acomodação e o aviso de quem
// não tem WebGL 2. Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-grafo-mapa-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();

/** Grafo no formato das rotas do servidor: `count` conceitos da loja em estrelas de oito, em três domínios. */
function graph(count) {
  const at = "2026-12-01T00:00:00Z";
  const cycle = { createdAt: at, validatedAt: at, nextReviewAt: "2027-12-01T00:00:00Z", level: 1, stableStreak: 0, reviews: 0, status: "active", history: [] };
  const provenance = { createdBy: "test" };
  const id = (i) => `concept:item-${i}`;
  const domains = ["pedidos", "pagamentos", "entregas"];
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: id(i), type: "concept", title: `Item ${i}`, summary: `Item ${i} da loja.`, tags: [], sources: [{ kind: "conversation", reference: "loja", at }],
    domain: domains[Math.floor(i / 8) % 3], domainOrigin: "declared", cycle, provenance,
  }));
  const pairs = nodes.flatMap((_, i) => (i % 8 ? [[i, i - (i % 8)]] : i ? [[i, i - 8]] : []));
  const edges = pairs.map(([a, b]) => ({ id: `${id(a)}|depends-on|${id(b)}`, from: id(a), type: "depends-on", to: id(b), description: "ligação", proximity: 0.5, sources: [], cycle, provenance }));
  return { revision: 1, nodes, edges, tasks: {} };
}

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", "shop", ...db], { stdio: "ignore" });
  server = spawn(baak, ["serve", "--addr", addr, "--web", "apps/web/dist", ...db], { stdio: "ignore", env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" } });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://${addr}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const failures = [];
  const open = async (count, query, options, prepare) => {
    const context = await browser.newContext({ locale: "pt-BR", serviceWorkers: "block", ...options });
    if (prepare) await context.addInitScript(prepare);
    const data = graph(count);
    const json = (body) => (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    await context.route("**/api/projects/shop/graph/page**", json({ ...data, totalNodes: count, nextOffset: null }));
    await context.route(/\/api\/projects\/shop\/graph(\?.*)?$/, json(data));
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => failures.push(e.message));
    await page.goto(`http://${addr}/#/p/shop/graph${query}`);
    return page;
  };
  const desktop = { viewport: { width: 1280, height: 800 } };
  const phone = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true };
  /** Lê o mapa vivo: `fn` recebe o motor (views/graph/engine.ts) e o argumento. */
  const map = (page, fn, arg) => page.evaluate(([code, x]) => new Function("map", "x", `return (${code})(map, x)`)(document.querySelector(".grafo-mapa").graphEngine, x), [fn.toString(), arg]);
  /** posições prontas e câmera parada */
  const still = async (page) => {
    await page.waitForFunction(() => {
      const stage = document.querySelector(".grafo-mapa");
      return stage?.dataset.layout === "pronto" && stage.graphEngine.els.nodes.size && !stage.graphEngine.moving;
    });
    await page.waitForTimeout(300);
  };
  const onScreen = async (page, id) => {
    const [p, box] = [await map(page, (map, x) => map.screenPosition(x), id), await page.locator(".grafo-mapa").boundingBox()];
    return { x: box.x + p.x, y: box.y + p.y };
  };
  /** Dois cliques seguidos, sem esperar a tela entre eles: devagar assim, a pessoa também não esperaria. */
  const twice = async (page, x, y) => {
    const cdp = await page.context().newCDPSession(page);
    const events = [1, 2].flatMap((clickCount) => ["mousePressed", "mouseReleased"].map((type) => ({ type, x, y, button: "left", clickCount })));
    await Promise.all(events.map((event) => cdp.send("Input.dispatchMouseEvent", event)));
  };
  const hash = (page) => page.evaluate(() => decodeURIComponent(location.hash));

  const scenarios = {
    // arrastar a caixa leva os membros; dois cliques recolhem e abrem
    async grupos() {
      const page = await open(48, "?grupo=dominio", desktop);
      await still(page);
      const groups = await map(page, (map) => [...map.els.nodes.values()].filter((n) => n.group).map((n) => n.id));
      assert.equal(groups.length, 3, `um grupo por domínio: ${groups}`);
      // o grupo mais à esquerda: o primeiro clique abre o painel, que toma a direita do palco
      const leftmost = await map(page, (map, ids) => ids.sort((a, b) => map.screenPosition(a).x - map.screenPosition(b).x)[0], groups);
      const spot = await map(page, (map, id) => {
        // um ponto vazio da caixa, longe da borda: com o painel aberto, o palco também desce um pouco
        const b = map.els.groupBox(map.els.nodes.get(id));
        const { pan, zoom } = map.camera();
        const box = { x1: b.x1 * zoom + pan.x, y1: b.y1 * zoom + pan.y, x2: b.x2 * zoom + pan.x, y2: b.y2 * zoom + pan.y };
        for (let y = box.y1 + 45; y < box.y2 - 45; y += 4)
          for (let x = box.x1 + 10; x < box.x2 - 10; x += 4) if ([0, -34, 34].every((dy) => map.target({ x, y: y + dy }, false)?.id === id)) return { x, y };
      }, leftmost);
      const box = await page.locator(".grafo-mapa").boundingBox();
      const members = () => map(page, (map, id) => [...map.els.nodes.get(id).children].map((n) => [n.x, n.y]), leftmost);
      const before = await members();
      const { zoom } = await map(page, (map) => map.camera());
      await page.mouse.move(box.x + spot.x, box.y + spot.y);
      await page.mouse.down();
      await page.mouse.move(box.x + spot.x + 60, box.y + spot.y + 30, { steps: 6 });
      await page.mouse.up();
      const after = await members();
      after.forEach(([x, y], i) => assert.ok(Math.abs(x - before[i][0] - 60 / zoom) < 2 && Math.abs(y - before[i][1] - 30 / zoom) < 2, "o membro acompanha o grupo"));
      await twice(page, box.x + spot.x + 60, box.y + spot.y + 30);
      await page.waitForFunction((id) => document.querySelector(".grafo-mapa").graphEngine.els.nodes.get(id)?.kind === "gc", leftmost);
      await still(page);
      const at = await onScreen(page, leftmost);
      await twice(page, at.x, at.y);
      await page.waitForFunction((id) => document.querySelector(".grafo-mapa").graphEngine.els.nodes.get(id)?.kind === "g", leftmost);
      await page.context().close();
    },
    // um dedo move, dois aproximam no ponto entre eles, segurar abre o menu do nó
    async toque() {
      const page = await open(24, "", phone);
      await still(page);
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      const box = await page.locator(".grafo-mapa").boundingBox();
      const [cx, cy] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
      // longe dos nós, para o dedo pegar o mapa e não um deles
      const empty = await map(page, (map, [w, h]) => {
        const all = [...map.els.nodes.keys()].map((id) => map.screenPosition(id));
        for (let y = h * 0.3; y < h * 0.75; y += 12) for (let x = 60; x < w - 100; x += 12) if (all.every((p) => Math.hypot(p.x - x, p.y - y) > 45)) return { x, y };
      }, [box.width, box.height]);
      assert.ok(empty, "há um ponto vazio");
      const start = await map(page, (map) => map.camera());
      const [x, y] = [box.x + empty.x, box.y + empty.y];
      await touch("touchStart", [x, y]);
      for (let i = 1; i <= 8; i++) await touch("touchMove", [x + i * 5, y + i * 3]);
      await touch("touchEnd");
      const moved = await map(page, (map) => map.camera());
      assert.ok(Math.abs(moved.pan.x - start.pan.x - 40) < 14 && Math.abs(moved.pan.y - start.pan.y - 24) < 14 && moved.zoom === start.zoom, `um dedo move: ${JSON.stringify([start, moved])}`);
      const under = ({ pan, zoom }) => [(cx - box.x - pan.x) / zoom, (cy - box.y - pan.y) / zoom];
      await touch("touchStart", [cx - 50, cy], [cx + 50, cy]);
      for (let i = 1; i <= 8; i++) await touch("touchMove", [cx - 50 - i * 6, cy], [cx + 50 + i * 6, cy]);
      await touch("touchEnd");
      const near = await map(page, (map) => map.camera());
      assert.ok(near.zoom > moved.zoom * 1.6, `dois dedos aproximam: ${moved.zoom} → ${near.zoom}`);
      under(near).forEach((v, i) => assert.ok(Math.abs(v - under(moved)[i]) < 8, "o ponto entre os dedos fica no lugar"));
      await page.waitForTimeout(400);
      const held = await map(page, (map, [w, h]) => [...map.els.nodes.keys()].find((id) => { const p = map.screenPosition(id); return p.x > 40 && p.x < w - 40 && p.y > h * 0.3 && p.y < h * 0.7; }), [box.width, box.height]);
      const at = await onScreen(page, held);
      await touch("touchStart", [at.x, at.y]);
      await page.waitForTimeout(650);
      await touch("touchEnd");
      await page.locator("#menu-no [role=menu], .menu-no [role=menu]").first().waitFor();
      assert.ok((await hash(page)).includes(`sel=${held}`), "segurar também seleciona");
      await page.context().close();
    },
    // o resto do grafo chega com o mapa ainda se arrumando: cada nó acha o seu lugar
    async todos() {
      // abaixo do limite padrão, que um grafo de teste leve não alcança: o corte aparece do mesmo jeito
      const page = await open(720, "?limite=600", desktop);
      await page.getByText("Ver todos os nós mesmo assim").click();
      await page.waitForFunction(() => {
        const stage = document.querySelector(".grafo-mapa");
        return stage.dataset.layout === "pronto" && stage.graphEngine.els.nodes.size === 720;
      }, null, { timeout: 30000 });
      const places = await map(page, (map) => new Set([...map.els.nodes.values()].map((n) => `${Math.round(n.x)},${Math.round(n.y)}`)).size);
      assert.ok(places > 700, `nós empilhados: ${places} lugares para 720`);
      await page.context().close();
    },
    // sem WebGL 2 o mapa continua, desenhado em Canvas 2D
    async semPlaca() {
      const page = await open(24, "", desktop, () => {
        const real = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
          return kind === "webgl2" ? null : real.call(this, kind, ...rest);
        };
      });
      await still(page);
      assert.equal(await page.locator(".grafo-mapa").getAttribute("data-renderer"), "canvas");
      assert.equal(await page.locator(".sem-mapa").count(), 0);
      await page.context().close();
    },
    // sem nenhum desenho: aviso e o caminho para a lista, sem erro
    async semDesenho() {
      const page = await open(24, "", desktop, () => {
        HTMLCanvasElement.prototype.getContext = () => null;
      });
      const notice = page.locator(".sem-mapa");
      await notice.waitFor();
      assert.match(await notice.innerText(), /não conseguiu desenhar o mapa/);
      await notice.getByRole("button", { name: "Abrir a lista" }).click();
      await page.waitForFunction(() => location.hash.includes("vista=lista"));
      await page.getByText("Item 3", { exact: true }).first().waitFor();
      assert.equal(await notice.count(), 0);
      await page.context().close();
    },
  };
  const only = process.argv.slice(2);
  await Promise.all(Object.entries(scenarios).filter(([name]) => !only.length || only.includes(name)).map(([, run]) => run()));
  assert.deepEqual(failures, [], "sem erros de página");
  console.log("OK • mapa na placa de vídeo: grupos arrastados, recolhidos e abertos; mover, pinça e segurar no celular; todos os nós com lugar próprio; sem WebGL 2, Canvas 2D; sem desenho, aviso e lista");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

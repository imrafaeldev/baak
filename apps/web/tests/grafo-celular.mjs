// Grafo no celular: um projeto grande abre por comunidades legíveis, e cada uma se abre sozinha. Run from the repository
// root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-grafo-cel-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "grafo-celular";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const GROUPS = 14;
const SIZE = 7;
let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const sources = [{ kind: "conversation", reference: project }];
  const id = (g, i) => `concept:g${g}-${i}`;
  const colors = ["âmbar", "bronze", "cobre", "damasco", "esmeralda", "ferrugem", "grafite"];
  const areas = ["pagamento", "catálogo", "estoque", "entrega", "suporte", "faturamento", "cadastro", "relatório", "segurança", "auditoria", "notificação", "pesquisa", "parceria", "campanha"];
  const operations = [];
  for (let g = 0; g < GROUPS; g++)
    for (let i = 0; i < SIZE; i++)
      operations.push({ op: "create_node", type: "concept", id: id(g, i), title: i ? `${colors[i]} ${areas[g]} ${g}${i}` : `Central de ${areas[g]}`, summary: `${colors[i]} ${areas[g]} ${g}${i}.`, sources, isolatedAllowed: "teste" });
  const links = [];
  for (let g = 0; g < GROUPS; g++) {
    for (let i = 1; i < SIZE; i++) links.push({ op: "link", from: id(g, 0), type: "related-to", to: id(g, i), description: `parte ${i} da central ${g}` });
    if (g) links.push({ op: "link", from: id(g - 1, 1), type: "related-to", to: id(g, 1), description: `ponte ${g}` });
  }
  for (const batch of [operations, links.slice(0, 100), links.slice(100)].filter((b) => b.length))
    execFileSync(baak, ["record", "--from-json", "-", ...db, "--project", project, "--by", "test"], { input: JSON.stringify({ operations: batch }), stdio: ["pipe", "pipe", "pipe"] });

  // Trabalho com dois nós do grupo 3; o vizinho deles também aparece, o resto do projeto não
  const work = "trab-cel";
  execFileSync(baak, ["task", "link", work, "--node", id(3, 0), "--node", id(3, 2), ...db, "--project", project, "--by", "test"], { stdio: "ignore" });

  server = spawn(baak, ["serve", "--addr", addr, "--web", "apps/web/dist", ...db], { stdio: "ignore", env: { ...process.env, BAAK_AUTH_MODE: "off" } });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://${addr}/`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const url = `http://${addr}/#/p/${project}/graph`;
  const check = async (width, height) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "pt-BR", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    // as comunidades não esperam pelo mapa que cobrem: ele só se prepara depois que elas já estão na tela
    await page.addInitScript(() => {
      new MutationObserver((_, seen) => {
        if (!document.querySelector(".visao-mapa button")) return;
        // sem placa de vídeo o Canvas 2D já existe, mas fica no tamanho de fábrica até ser desenhado
        const stage = document.querySelector("#grafo-palco");
        window.preparedBefore = [...stage?.querySelectorAll("canvas") ?? []].filter((c) => stage.dataset.renderer !== "canvas" || c.width !== 300).length;
        seen.disconnect();
      }).observe(document, { subtree: true, childList: true });
    });
    await page.goto(url);
    const items = page.locator(".visao-mapa button");
    await items.first().waitFor();
    assert.equal(await page.evaluate(() => window.preparedBefore), 0, `${width}px: o mapa coberto foi desenhado antes das comunidades`);
    // nada se sobrepõe, nada sai do palco e tudo é tocável
    const area = await page.locator(".visao-mapa").boundingBox();
    const boxes = await items.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }; }));
    assert.ok(boxes.length >= 4, `${width}px: ${boxes.length} comunidades`);
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.x1 >= 0 && a.x2 <= width && a.y1 >= area.y - 1 && a.y2 <= area.y + area.height + 1, `${width}px: comunidade fora do palco`);
      assert.ok(a.x2 - a.x1 >= 44 && a.y2 - a.y1 >= 44);
      for (const b of boxes.slice(i + 1)) assert.ok(a.x2 <= b.x1 + 0.5 || b.x2 <= a.x1 + 0.5 || a.y2 <= b.y1 + 0.5 || b.y2 <= a.y1 + 0.5, `${width}px: comunidades sobrepostas`);
    }
    // abrir uma comunidade, e voltar pelo navegador
    const count = await items.first().locator("b").innerText();
    await items.first().tap();
    const notice = page.locator(".nota-comunidade");
    await notice.waitFor();
    assert.match(await notice.innerText(), /Central de/);
    assert.match(page.url(), /comunidade=/);
    assert.match(await page.locator("#grafo-palco").getAttribute("aria-label"), new RegExp(`: ${count} nós`));
    assert.equal(await page.locator(".aviso-efemero").count(), 0);
    await page.goBack();
    await items.first().waitFor();
    // o link da comunidade abre direto nela; a volta também está na tela
    await items.nth(1).tap();
    await notice.waitFor();
    await page.reload();
    await notice.waitFor();
    await notice.getByRole("button").tap();
    await items.first().waitFor();
    // o índice abre com as demais, e uma delas abre dali
    await page.getByRole("button", { name: /^Mais \d+ comunidades$/ }).tap();
    await page.locator(".pano-indice li .link").last().tap();
    await notice.waitFor();
    await notice.getByRole("button").tap();
    // mapa de nós, e de volta às comunidades pelo índice
    await page.getByRole("button", { name: "Ver todos os nós" }).tap();
    await items.first().waitFor({ state: "detached" });
    await page.locator("#grafo-palco").waitFor();
    await page.locator(".pano-indice > summary").tap();
    await page.getByLabel("Abrir o mapa por comunidades").tap();
    await items.first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px: rolagem horizontal`);
    await context.close();
  };
  const graph = (page) =>
    page.evaluate(() => {
      const el = document.querySelector("#grafo-palco");
      const map = el.graphEngine;
      return {
        width: el.clientWidth,
        height: el.clientHeight,
        nodes: [...map.els.nodes.values()].map((n) => ({ id: n.id, size: n.size, font: n.name?.size ?? map.look(n.id).textSize, named: !!n.name && !n.has("sem-rotulo"), icon: !!map.look(n.id).icon, ...map.screenPosition(n.id), moving: map.moving })),
      };
    });
  const settled = async (page, ready) => {
    // a câmera e os nomes assentam depois dos nós: só vale quando duas leituras seguidas são iguais
    let before = "";
    for (let i = 0; i < 100; i++) {
      const g = await graph(page);
      const now = JSON.stringify(g);
      if (g.nodes.length && !g.nodes.some((n) => n.moving) && ready(g) && now === before) return g;
      before = now;
      await sleep(100);
    }
    throw new Error("o mapa não se acomodou");
  };
  const task = async () => {
    const context = await browser.newContext({ viewport: { width: 402, height: 774 }, isMobile: true, hasTouch: true, locale: "pt-BR", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${url}?w=${work}`);
    await page.locator(".foco-trabalho .ft-tudo:not([disabled])").waitFor();
    const g = await settled(page, (v) => v.nodes.length < 30 && v.nodes.filter((n) => n.named).length > 1);
    const of = (nid) => g.nodes.find((n) => n.id === nid);
    assert.ok(of(id(3, 0)) && of(id(3, 2)) && !of(id(9, 0)), "só o Trabalho e quem se liga a ele");
    // inteiro dentro da tela, abaixo dos controles
    for (const n of g.nodes) assert.ok(n.x > 0 && n.x < g.width && n.y > 100 && n.y < g.height, `${n.id} fora da tela: ${n.x}, ${n.y}`);
    // o mais ligado é maior, no nó e no nome; sem ícones, a cor tem legenda
    assert.ok(of(id(3, 0)).size > of(id(3, 2)).size * 1.3);
    // um nome que não cabe fica de fora: a comparação vale entre os que estão à vista
    const hub = of(id(3, 0));
    assert.ok(hub.named, "o mais ligado aparece com nome");
    for (const n of g.nodes) if (n.named && n !== hub) assert.ok(hub.font > n.font, `${n.id}: nome de ${n.font} contra ${hub.font}`);
    assert.ok(g.nodes.every((n) => !n.icon));
    assert.match(await page.locator(".cores-mapa").innerText(), /conceito/i);
    await page.locator(".foco-trabalho .ft-tudo").tap();
    await page.locator(".visao-mapa button").first().waitFor();
    await context.close();
  };
  const desktop = async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url);
    await page.locator(".pano-indice").waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.locator(".visao-comunidades").count(), 0);
    assert.equal(await page.locator(".cores-mapa").count(), 0);
    // com um Trabalho ativo o projeto continua no mapa e a câmera abre nos nós dele
    await page.goto(`${url}?w=${work}`);
    await page.reload();
    await page.locator(".grafo-mapa[data-trabalho='2']").waitFor();
    await sleep(600);
    const g = await settled(page, (v) => v.nodes.length > 60);
    const own = g.nodes.filter((n) => [id(3, 0), id(3, 2)].includes(n.id));
    const at = (k) => own.reduce((sum, n) => sum + n[k], 0) / own.length;
    assert.ok(Math.abs(at("x") - g.width / 2) < 60 && Math.abs(at("y") - g.height / 2) < 60, `Trabalho fora do centro: ${at("x")}, ${at("y")}`);
    await page.close();
  };
  await Promise.all([check(402, 680), check(320, 568), task(), desktop()]);
  console.log("OK • celular: comunidades sem sobreposição a 402 e 320px, abrir e voltar, índice, mapa de nós; Trabalho ativo no centro, tamanho pelas ligações, cor no lugar do ícone; desktop");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

// Fontes da interface: padrão embutido, troca no diálogo de tema, memória, canvas, grafo e exportação.
// Run from the repository root after building baak-cli and the web app (BAAK_WEB aponta outra pasta compilada).
// BAAK_FOTOS=<pasta> guarda capturas das telas e do PNG exportado.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-fontes-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const shots = process.env.BAAK_FOTOS;
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, "--project", "fontes", ...db, "--by", "test"], { input: input && JSON.stringify(input), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", "fontes", ...db], { stdio: "ignore" });
  for (const [id, title] of [["concept:alfa", "Configuração por sessão"], ["concept:beta", "Exportação autônoma"]])
    run(["add-node", "--type", "concept", "--id", id, "--title", title, "--summary", "Conceito de teste das fontes.", "--source", "conversation:fontes", "--no-domain"]);
  run(["link", "concept:alfa", "depends-on", "concept:beta", "--description", "Relação de teste das fontes."]);
  const edgeId = "concept:alfa|depends-on|concept:beta";
  const canvas = JSON.parse(run(["canvas", "create", "--from-json", "-"], {
    versao: 1,
    titulo: "Fontes na exportação",
    tema: "papel",
    blocos: [
      { id: "texto", tipo: "markdown", texto: "A exportação leva a *configuração* e o código `baak_context Il1 O0`." },
      { id: "fluxo", tipo: "diagrama", titulo: "Fluxo", nos: [{ id: "a", rotulo: "Configuração inicial por sessão" }, { id: "b", rotulo: "Exportação autônoma" }], arestas: [{ id: "ab", de: "a", para: "b", rotulo: "alimenta a revisão" }] },
    ],
  })).id;
  server = spawn(baak, ["serve", "--web", process.env.BAAK_WEB ?? "apps/web/dist", "--addr", addr, ...db], { env: { ...process.env, BAAK_AUTH_MODE: "off" }, stdio: "ignore" });
  for (let n = 0; n < 100 && !(await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)); n++) await sleep(100);

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "pt-BR", acceptDownloads: true, serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const outside = [];
  page.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) outside.push(r.url()); });
  const family = (sel) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).fontFamily.split(",")[0].replace(/"/g, ""));
  const loaded = (name) => page.evaluate((n) => [...document.fonts].some((f) => f.family.replace(/"/g, "") === n && f.status === "loaded"), name);
  const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });

  // padrão
  await page.goto(`${origin}/#/p/fontes`);
  await page.locator("[aria-label=\"Escolher tema\"]").waitFor();
  assert.equal(await family("body"), "IBM Plex Sans");
  assert.ok(await loaded("IBM Plex Sans"), "a fonte padrão não carregou");
  await shot("inicio");

  // troca, com foco e anúncio, e memória depois de recarregar
  await page.locator("[aria-label=\"Escolher tema\"]").click();
  assert.equal(await page.locator("[data-opcao-fonte]").count(), 5);
  assert.equal(await page.locator('[data-opcao-fonte="plex"]').getAttribute("aria-pressed"), "true");
  await page.locator('[data-opcao-fonte="atkinson"]').scrollIntoViewIfNeeded();
  await shot("seletor");
  await page.locator('[data-opcao-fonte="atkinson"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.fonte === "atkinson");
  assert.equal(await family("body"), "Atkinson Hyperlegible Next");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('[data-opcao-fonte="atkinson"]').scrollIntoViewIfNeeded();
  await shot("seletor-celular");
  assert.ok(await page.evaluate(() => { const d = document.querySelector(".seletor-tema"); return d.scrollWidth <= d.clientWidth; }), "o seletor rola de lado no celular");
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.reload();
  await page.locator("[aria-label=\"Escolher tema\"]").waitFor();
  assert.equal(await family("body"), "Atkinson Hyperlegible Next");

  // grafo: a fonte dos nomes de nós e de relações é a do tema, e a troca chega a eles sem recarregar
  await page.evaluate(() => {
    window.mapFonts = new Map();
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.parentElement?.matches('.grafo-mapa[data-renderer="canvas"]')) {
        window.mapFonts.set(text, this.font);
      }
      return fillText.call(this, text, ...args);
    };
  });
  await page.goto(`${origin}/#/p/fontes/graph?sel=${encodeURIComponent(edgeId)}`);
  const waitForGraphFont = (prefix) => page.waitForFunction(({ edgeId, prefix }) => {
    const stage = document.querySelector(".grafo-mapa");
    const map = stage?.graphEngine;
    const relation = map?.look(edgeId)?.label;
    if (!relation) return false;
    let fonts;
    if (stage.dataset.renderer === "canvas") {
      fonts = [window.mapFonts.get("Configuração por sessão"), window.mapFonts.get(relation)];
    } else {
      const { renderer } = map;
      const node = renderer.graph.nodes().find((id) => renderer.graph.getNodeAttribute(id, "label") === "Configuração por sessão");
      const edgeProgram = renderer.sigma?.internals.edgeLabelProgram;
      if (!node || !edgeProgram) return false;
      fonts = [renderer.graph.getNodeAttribute(node, "labelFont"), edgeProgram.defaultFontKey];
    }
    return fonts.every((font) => font?.replace(/^(?:\d+ )?(?:[\d.]+px )?["']?/, "").startsWith(prefix));
  }, { edgeId, prefix });
  await waitForGraphFont("Atkinson Hyperlegible Next");
  await page.locator("[aria-label=\"Escolher tema\"]").click();
  await page.locator('[data-opcao-fonte="inter"]').click();
  await waitForGraphFont("Inter");
  await page.locator(".tema-fechar").click();
  await shot("grafo");

  // canvas mantém a fonte escolhida e segue o tema do app: o `tema` do documento não vale e não há seletor próprio
  await page.goto(`${origin}/#/p/fontes/canvas/${canvas}`);
  await page.locator("svg.dg-svg").waitFor();
  assert.equal(await page.locator(".leitor[data-tema], .leitor [data-tema]").count(), 0, "canvas com tema próprio");
  assert.equal(await page.locator(".leitor .doc-acoes").getByRole("button", { name: /tema/i }).count(), 0, "canvas com seletor de tema");
  assert.equal(await family(".leitor p"), "Inter");
  assert.equal(await family(".leitor code"), "JetBrains Mono");
  // os rótulos cabem nas caixas que foram medidas
  const fits = () => page.evaluate(() => [...document.querySelectorAll("svg.dg-svg g[data-no]")].every((g) => { const box = g.querySelector("rect, path, polygon, ellipse").getBoundingClientRect(); return [...g.querySelectorAll("text")].every((t) => t.getBoundingClientRect().width <= box.width); }));
  assert.ok(await fits(), "rótulo maior que a caixa");
  await shot("canvas");

  // exportação: HTML com as fontes embutidas e sem apontar para o servidor; PNG gerado
  const save = async (format) => {
    const more = page.locator(".leitor-barra, .doc-acoes").getByRole("button", { name: "Mais", exact: true }).first();
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
    const button = page.locator('[title^="Exportar como"]').first();
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
    const waiting = page.waitForEvent("download");
    await page.locator(`[data-formato="${format}"]`).first().click();
    return (await waiting).path();
  };
  const html = readFileSync(await save("html"), "utf8");
  assert.match(html, /@font-face \{ font-family: "Inter"[^}]*url\("data:font\/woff2;base64,/);
  assert.match(html, /@font-face \{ font-family: "JetBrains Mono"/);
  assert.doesNotMatch(html, /url\([^)]*\.woff2/);
  const png = await save("png");
  if (shots) copyFileSync(png, join(shots, "exportado.png"));

  // fonte do sistema: nada é embutido
  await page.evaluate(() => localStorage.setItem("baak.fonte", "sistema"));
  await page.reload();
  await page.locator("svg.dg-svg").waitFor();
  assert.notEqual(await family("body"), "IBM Plex Sans");

  assert.deepEqual(outside, [], "pedido para fora do baak");
  assert.deepEqual(errors, []);
  console.log("fontes: ok");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

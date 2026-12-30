// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { checkGraph } from "./responsive-graph.mjs";

const temp = mkdtempSync(join(tmpdir(), "baak-responsive-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "responsive-project-with-a-long-name";
const node = "concept:gateway";
const longTitle = "Canvas" + "Longo".repeat(30);
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const projectUrl = `${origin}/#/p/${project}/`;

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db]);
  execFileSync(baak, ["add-node", ...db, "--project", project, "--by", "test", "--type", "concept",
    "--id", node, "--title", "Gateway", "--summary", "Nó para testar navegação e painéis.",
    "--source", "conversation:responsive-test", "--no-domain"]);
  execFileSync(baak, ["canvas", "create", ...db, "--project", project, "--by", "test", "--from-json", "-"], {
    input: JSON.stringify({
      titulo: longTitle, versao: 1, nos: [node], fontes: ["conversa:responsive-test"],
      blocos: [{ id: "intro", tipo: "markdown", texto: "Canvas ligado ao Gateway." }],
    }),
  });
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "inherit",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  // menu por intenção: Início, Trabalho, Conhecimento, Requisitos (link direto, um destino) e Atividade; Buscar global
  const expected = ["Início", "Trabalho", "Conhecimento", "Requisitos", "Atividade", "Buscar"];
  for (const width of [320, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + "search");
    const nav = page.getByRole("navigation", { name: "Navegação", exact: true });
    const knowledge = nav.getByRole("button", { name: "Conhecimento", exact: true });
    const labels = () => nav.locator(":scope > a, :scope > .nav-grupo > button").allTextContents();
    await knowledge.waitFor();
    assert.deepEqual(await labels(), expected);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sem rolagem lateral a ${width} px`);
    await knowledge.tap();
    await page.getByRole("dialog", { name: "Conhecimento" }).getByRole("link", { name: "Grafo", exact: true }).tap();
    await page.getByRole("button", { name: "Filtros", exact: true }).waitFor();
    assert.deepEqual(await labels(), expected);
    await page.getByRole("button", { name: "Filtros", exact: true }).tap();
    await page.getByRole("dialog", { name: "Explorar", exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("dialog", { name: "Explorar", exact: true }).waitFor({ state: "hidden" });

    await knowledge.tap();
    await page.getByRole("dialog", { name: "Conhecimento" }).getByRole("link", { name: "Biblioteca", exact: true }).tap();
    await page.getByRole("heading", { name: "Biblioteca", exact: true }).waitFor();
    const activity = nav.getByRole("button", { name: "Atividade", exact: true });
    await activity.tap();
    await page.getByRole("dialog", { name: "Atividade" }).getByRole("link", { name: "Revisão do conhecimento", exact: true }).tap();
    await page.getByRole("heading", { name: "Revisão do conhecimento", exact: true }).waitFor();
    await nav.getByRole("button", { name: "Trabalho", exact: true }).tap();
    await page.getByRole("dialog", { name: "Trabalho" }).getByRole("link", { name: "Trabalhos", exact: true }).tap();
    await page.getByRole("heading", { name: "Trabalhos", exact: true }).waitFor();
    await nav.getByRole("link", { name: "Requisitos", exact: true }).tap();
    await page.waitForFunction(() => /\/specs(\?|$)/.test(location.hash));
    assert.equal(await nav.getByRole("link", { name: "Requisitos", exact: true }).getAttribute("aria-current"), "page");

    await page.goto(projectUrl + `graph?sel=${encodeURIComponent(node)}`);
    const details = page.getByRole("button", { name: "Detalhes", exact: true });
    await details.waitFor();
    assert.equal(await details.count(), 1);
    await details.tap();
    await page.getByRole("dialog", { name: "Detalhes" }).getByText("Gateway", { exact: true }).first().waitFor();
    await page.goBack();
    await page.getByRole("dialog", { name: "Detalhes" }).waitFor({ state: "hidden" });
    await page.locator(".previa-no").getByRole("button", { name: "Canvas", exact: true }).tap();
    await page.getByRole("dialog", { name: "Canvas", exact: true }).getByText(longTitle, { exact: true }).first().waitFor();

    await page.goto(projectUrl + "graph?mud=2026-12-01");
    await page.locator(".mudancas-ctl input[type=date]").waitFor();
    assert.ok(await page.locator(".grafo-barra").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await context.close();
  }

  for (const width of [768, 1024, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + "home");
    const nav = page.getByRole("navigation", { name: "Seções" });
    await nav.getByRole("link", { name: "Buscar", exact: true }).waitFor();
    assert.deepEqual(await nav.locator(":scope > a, :scope > details > summary").allTextContents(), expected);
    assert.ok(await nav.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
    assert.ok(await page.locator(".topo").evaluate((el) => el.scrollWidth <= el.clientWidth));
    const more = nav.locator("summary").filter({ hasText: "Atividade" });
    await more.focus();
    await more.press("Enter");
    await more.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Revisão do conhecimento");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Atividade");
    await nav.getByRole("link", { name: "Revisão do conhecimento", exact: true }).waitFor({ state: "hidden" });
    // IA-03: cada destino em um único grupo primário, agora por intenção
    const groups = await nav.locator(":scope > details").evaluateAll((all) => all.map((d) =>
      [d.querySelector("summary").textContent, [...d.querySelectorAll(".nav-destinos a")].map((a) => a.textContent)]));
    assert.deepEqual(groups, [
      ["Trabalho", ["Trabalhos", "Changes", "Revisões de código", "Roadmap"]],
      ["Conhecimento", ["Grafo", "Biblioteca"]],
      ["Atividade", ["Revisão do conhecimento", "Diário", "Todos os projetos", "Administração local"]],
    ]);
    assert.equal(await nav.locator(":scope > a[data-grupo='nav-requirements']").textContent(), "Requisitos");
    await context.close();
  }
  console.log("OK • navegação móvel estável, controles do Grafo e menu desktop por teclado");
  await checkGraph(browser, projectUrl, node, longTitle);

  // duas comunidades: o índice delas divide a linha com o botão 3D
  const common = [...db, "--project", project, "--by", "test", "--source", "conversation:responsive-test"];
  for (const [id, title, to] of [["shop", "Shop", node], ["orders", "Orders"], ["payments", "Payments", "concept:orders"]]) {
    execFileSync(baak, ["add-node", ...common, "--type", "concept", "--id", `concept:${id}`,
      "--title", title, "--summary", title, "--no-domain"]);
    if (to) execFileSync(baak, ["link", ...common, to, "related-to", `concept:${id}`, "--description", title]);
  }
  await Promise.all([320, 390, 1280].map(async width => {
    const mobile = width < 768;
    const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: mobile, isMobile: mobile });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.text().includes("Shader Error")) errors.push(message.text());
    });
    await page.addInitScript(theme => localStorage.setItem("baak.tema", theme), mobile ? "papel" : "grafite");
    await page.goto(projectUrl + "graph");
    await page.locator(".pano-indice > summary").waitFor();
    const open = page.getByRole("button", { name: "3D", exact: true });
    await (mobile ? open.tap() : open.click());
    const space = page.getByRole("dialog", { name: "Grafo 3D" });
    await space.locator(".space-host canvas").waitFor();
    await space.locator(".tag.visivel").first().waitFor();
    assert.equal(await space.evaluate(el => {
      const swatch = document.createElement("div");
      swatch.style.backgroundColor = "var(--sup-0)";
      el.append(swatch);
      const matches = getComputedStyle(el).backgroundColor === getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      return matches;
    }), true, "o espaço segue o tema");

    const exportVideo = space.getByRole("button", { name: "Exportar MP4" });
    const exportBounds = await exportVideo.boundingBox();
    assert.ok(exportBounds && exportBounds.x >= 0 && exportBounds.x + exportBounds.width <= width);
    if (!mobile) {
      let downloadCount = 0;
      page.on("download", () => downloadCount++);
      const progress = space.getByRole("progressbar", { name: "Gerando MP4…" });
      await exportVideo.click();
      await page.waitForFunction(() => Number(document.querySelector(".space-video progress")?.value) > 0, null, { timeout: 25000 });
      // sem placa de vídeo, cada quadro em Full HD segura a página por um tempo
      await space.getByRole("button", { name: "Cancelar", exact: true }).click({ timeout: 60000 });
      await progress.waitFor({ state: "hidden" });
      assert.equal(downloadCount, 0, "cancelar descarta o vídeo");

      const downloadVideo = page.waitForEvent("download", { timeout: 600000 });
      await exportVideo.click();
      const video = await downloadVideo;
      assert.equal(video.suggestedFilename(), "formacao-do-grafo.mp4");
      const bytes = readFileSync(await video.path());
      assert.equal(bytes.toString("ascii", 4, 8), "ftyp");
      assert.ok(bytes.includes(Buffer.from("avcC")), "o MP4 inclui um fluxo H.264");
      assert.ok(bytes.includes(Buffer.from("mdat")), "o MP4 inclui quadros de vídeo");
      // largura e altura fecham o cabeçalho da trilha, em ponto fixo 16.16
      const tkhd = bytes.indexOf("tkhd") - 4;
      const end = tkhd + bytes.readUInt32BE(tkhd);
      assert.deepEqual([bytes.readUInt32BE(end - 8) / 65536, bytes.readUInt32BE(end - 4) / 65536], [1920, 1080]);
      console.log("OK • exportação MP4 do grafo 3D, cancelamento e nova tentativa");
    }

    // no celular a navegação é pelo baralho; no computador, pelos painéis
    assert.equal(await space.locator(".space-baralho").count(), mobile ? 1 : 0);
    assert.equal(await space.getByRole("slider", { name: "Dia mostrado" }).count(), mobile ? 0 : 1);
    if (mobile) {
      // deslizar o baralho com o dedo leva a câmera à primeira comunidade
      const here = space.getByRole("navigation", { name: "Onde você está" }).locator("[aria-current]");
      assert.equal(await here.textContent(), project);
      const deck = await space.locator(".space-baralho").boundingBox();
      const touch = await page.context().newCDPSession(page);
      const y = deck.y + deck.height / 2;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: width - 50, y }] });
      for (let x = width - 74; x >= 60; x -= 24) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
        await sleep(16);
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await here.filter({ hasText: /^(Gateway|Shop|Orders|Payments)$/ }).waitFor();
      await space.getByRole("button", { name: "Buscar no espaço" }).tap();
    }
    await space.getByRole("searchbox").fill("shop");
    await space.getByRole("button", { name: "Shop", exact: true }).click();
    await space.getByRole("heading", { name: "Shop", exact: true }).waitFor();
    await (mobile ? space.locator(".space-baralho > button", { hasText: "Gateway" }) : space.getByRole("button", { name: "Gateway", exact: true })).click();
    await space.getByRole("heading", { name: "Gateway", exact: true }).waitFor();
    if (!mobile) {
      // Esc sobe um nível por vez, mesmo em sequência, e as setas seguem valendo sem painel aberto
      await page.keyboard.press("Escape");
      await space.getByRole("heading", { name: "Shop", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await space.getByRole("heading").waitFor({ state: "detached" });
      assert.equal(await space.evaluate(el => el.contains(document.activeElement)), true, "o foco continua no espaço");
      await space.getByRole("searchbox").fill("gateway");
      await page.keyboard.press("Enter");
    }
    await space.getByRole("button", { name: "Localizar no mapa" }).click();
    await page.waitForURL(/gateway/);
    await space.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await page.close();
  }));
  console.log("OK • grafo 3D: acesso, tema, busca, vizinhos, teclado e volta ao mapa em celular e computador");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

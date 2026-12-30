// PRO-01, IA-01 e SEA-03: entrada em instalação vazia, ponto de partida do Início e escopo das buscas. Run from the
// repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-entrada-"));
const env = {
  ...process.env,
  HOME: join(temp, "home"),
  CODEX_HOME: join(temp, "home", ".codex"),
  XDG_CONFIG_HOME: join(temp, "xdg-config"),
  XDG_DATA_HOME: join(temp, "xdg-data"),
  BAAK_CONFIG_DIR: join(temp, "config"),
  BAAK_READ_CACHE_PATH: "",
  BAAK_AUTH_MODE: "off",
};
for (const key of Object.keys(env)) {
  if (key.startsWith("BAAK_") && !["BAAK_CONFIG_DIR", "BAAK_READ_CACHE_PATH", "BAAK_AUTH_MODE"].includes(key)) delete env[key];
}
mkdirSync(env.HOME, { recursive: true });
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (project, args) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], { env, stdio: ["pipe", "pipe", "ignore"] });

let server;
let browser;
try {
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env,
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  // PRO-01: zero projetos mostram as duas opções, o que o comando recusa e como atualizar
  await page.goto(`${origin}/#/`);
  await page.getByRole("heading", { name: "Nenhum projeto nesta instalação ainda" }).waitFor();
  await page.getByRole("heading", { name: "Criar um projeto novo" }).waitFor();
  await page.getByRole("heading", { name: "Importar um projeto existente" }).waitFor();
  await page.getByText("baak project create <nome> --root .", { exact: true }).waitFor();
  await page.getByText("baak import data/<projeto>", { exact: true }).waitFor();
  assert.ok(await page.getByText("project already exists").count(), "duplicidade explicada");
  assert.ok(await page.getByText("não confere se a pasta existe").count(), "raiz explicada sem prometer validação");
  assert.equal(await page.getByRole("button", { name: "Copiar comando" }).count(), 2);
  assert.equal(await page.getByRole("button", { name: /Disponibilizar offline/ }).count(), 0, "download nunca confundido com cadastro");

  // um projeto: a lista atualiza sem recarregar a página
  execFileSync(baak, ["project", "create", "ent-vazio", ...db], { env, stdio: "ignore" });
  await page.getByRole("button", { name: "Atualizar a lista" }).click();
  await page.getByRole("link", { name: /^ent-vazio/ }).waitFor();
  assert.equal(await page.getByText("Nenhum projeto nesta instalação ainda").count(), 0);

  // IA-01: projeto vazio explica como adicionar e leva à administração
  await page.goto(`${origin}/#/p/ent-vazio/home`);
  const steps = page.getByRole("region", { name: "Comece a registrar o conhecimento" });
  await steps.getByRole("button", { name: "Criar o primeiro nó" }).waitFor();
  await steps.getByText("baak install --dry-run", { exact: true }).waitFor();
  assert.match(await steps.getByRole("link", { name: "Abrir a administração local" }).getAttribute("href"), /#\/admin$/);
  await page.goto(`${origin}/#/p/ent-vazio/search`);
  await page.getByRole("status").filter({ hasText: "Ainda não há itens para buscar neste projeto." }).waitFor();

  // projeto com itens: atalhos, saúde e acesso ao Diário preservando as métricas
  execFileSync(baak, ["project", "create", "ent-cheio", ...db], { env, stdio: "ignore" });
  run("ent-cheio", ["add-node", "--type", "concept", "--id", "concept:gateway", "--title", "Gateway de pagamento",
    "--summary", "Passa as cobranças ao provedor externo.", "--source", "conversation:ent", "--no-domain"]);
  const english = await browser.newContext({ serviceWorkers: "block" });
  await english.addInitScript(() => {
    if (localStorage.getItem("baak.locale") === null) localStorage.setItem("baak.locale", "en-US");
  });
  const englishPage = await english.newPage();
  await englishPage.goto(`${origin}/#/`);
  assert.equal(await englishPage.locator("html").getAttribute("lang"), "en-US");
  await englishPage.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  await englishPage.getByRole("link", { name: /^ent-cheio/ }).waitFor();
  await englishPage.goto(`${origin}/#/p/ent-cheio/home`);
  await englishPage.getByRole("heading", { name: "Getting started" }).waitFor();
  await englishPage.getByRole("link", { name: /Search the project/ }).waitFor();
  await englishPage.goto(`${origin}/#/p/ent-cheio/search?q=gateway`);
  await englishPage.getByText("1 result for “gateway”").waitFor();
  await englishPage.getByText("Gateway de pagamento").first().waitFor();
  assert.match(await englishPage.locator(".pb-dest-meta").first().textContent(), /concept/);
  await englishPage.getByText("Scope: entire project ent-cheio").waitFor();
  await englishPage.getByRole("button", { name: "Choose theme" }).click();
  await englishPage.getByLabel("Language").selectOption("pt-BR");
  await englishPage.getByText("1 resultado para “gateway”").waitFor();
  assert.match(englishPage.url(), /ent-cheio\/search\?q=gateway/);
  await englishPage.getByRole("button", { name: "Escolher tema" }).click();
  await englishPage.getByLabel("Idioma").selectOption("en-US");
  await englishPage.getByText("1 result for “gateway”").waitFor();
  await englishPage.goto(`${origin}/#/admin`);
  await englishPage.getByRole("heading", { name: "Agents and MCP" }).waitFor();
  await englishPage.getByText("Register MCP", { exact: true }).first().waitFor();
  await englishPage.getByText("Panel not connected. Run the command and paste its address below.").waitFor();
  await english.close();
  await page.goto(`${origin}/#/p/ent-cheio/home`);
  await page.getByRole("heading", { name: "Por onde começar" }).waitFor();
  assert.match(await page.getByRole("link", { name: /Buscar no projeto/ }).getAttribute("href"), /\/p\/ent-cheio\/search$/);
  assert.match(await page.getByRole("link", { name: /Explorar o grafo/ }).getAttribute("href"), /\/p\/ent-cheio\/graph$/);
  await page.getByText("Nada vencido nem suspeito.").waitFor();
  assert.equal(await page.getByText("ainda não tem conhecimento registrado").count(), 0);
  await page.getByRole("link", { name: "Ver tudo no Diário" }).waitFor();
  await page.getByRole("list", { name: "Últimos 7 dias" }).waitFor();
  await page.goto(`${origin}/#/admin`);
  await page.getByRole("heading", { name: "Agentes e MCP" }).waitFor();
  await page.getByText("Painel não conectado: rode o comando e cole o endereço abaixo.").waitFor();
  await page.goto(`${origin}/#/p/ent-cheio/home`);
  const recentTime = page.locator(".in-recentes time").first();
  await recentTime.waitFor();
  const timestamp = await recentTime.getAttribute("datetime");
  const recentTitle = await recentTime.getAttribute("title");
  await page.getByRole("link", { name: "Ver tudo no Diário" }).click();
  const journalTime = page.locator(`.diario time[datetime="${timestamp}"]`).first();
  await journalTime.waitFor();
  assert.equal(await journalTime.getAttribute("title"), recentTitle, "Início e Diário usam a mesma data e fuso");

  // retomada de trilha: o Grafo lembra a última trilha e passo do projeto
  await page.goto(`${origin}/#/p/ent-cheio/graph?t=trilha-x&passo=3`);
  await page.waitForFunction(() => localStorage.getItem("baak.trilha:ent-cheio"));
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("baak.trilha:ent-cheio"))), { t: "trilha-x", passo: "3" });

  // SEA-03: busca do projeto com escopo e facetas ativas; uma correspondência vira uma representação navegável
  await page.goto(`${origin}/#/p/ent-cheio/search?q=gateway`);
  await page.getByText("1 resultado para “gateway”").waitFor();
  await page.getByText("Escopo: todo o projeto ent-cheio").waitFor();
  await page.getByText("sem filtros").waitFor();
  assert.equal(await page.locator(".pb-dest-titulo a").count(), 1, "um resultado, uma representação navegável");
  assert.equal(await page.locator(".pb-lista > li").count(), 0, "o destaque não se repete na lista");
  await page.goto(`${origin}/#/p/ent-cheio/search?q=gateway&natureza=node`);
  await page.getByText(/Filtros ativos: Natureza: Nós/).waitFor();
  assert.equal(await page.getByRole("searchbox", { name: "Buscar em todo o projeto" }).count(), 1);

  // SEA-01: a troca de projeto nunca recicla o relatório do outro; a falha fica visível e anunciada
  const plain = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
  const other = await plain.newPage();
  await other.goto(`${origin}/#/p/ent-cheio/search?q=gateway`);
  await other.getByText("1 resultado para “gateway”").waitFor();
  await other.route((url) => url.pathname === "/api/projects/ent-vazio/search", (route) =>
    route.fulfill({ status: 503, json: { error: { message: "Falha de teste" } } }));
  await other.goto(`${origin}/#/p/ent-vazio/search?q=gateway`);
  await other.getByRole("alert").getByText("Falha de teste").waitFor();
  await other.getByRole("button", { name: "Tentar de novo" }).waitFor();
  assert.equal(await other.getByText(/resultados? para “gateway”/).count(), 0, "sem contagem atribuída ao projeto errado");
  assert.equal(await other.getByText("Gateway de pagamento").count(), 0, "sem resultado de outro projeto");
  await plain.close();

  // o campo do Grafo localiza no mapa aberto, com nome diferente do da Busca
  await page.goto(`${origin}/#/p/ent-cheio/graph`);
  await page.getByRole("combobox", { name: "Localizar no grafo aberto" }).waitFor();
  assert.equal(await page.getByRole("searchbox", { name: "Buscar em todo o projeto" }).count(), 0);

  // PERF-01: o Grafo carregado sob demanda mostra o erro com "Tentar de novo" se o pedaço não chega, e abre ao repetir
  const cold = await browser.newContext({ serviceWorkers: "block" });
  const lazyPage = await cold.newPage();
  lazyPage.setDefaultTimeout(8000);
  const chunk = (url) => /\/assets\/GraphView-[^/]+\.js$/.test(url.pathname);
  await lazyPage.route(chunk, (route) => route.abort());
  await lazyPage.goto(`${origin}/#/p/ent-cheio/graph`);
  const retryChunk = lazyPage.getByRole("alert").getByRole("button", { name: "Tentar de novo" });
  await retryChunk.waitFor();
  await lazyPage.unroute(chunk);
  await retryChunk.click();
  await lazyPage.locator(".grafo-barra").waitFor();
  await cold.close();

  // PERF-01: a entrada fria de Projetos não pede o Grafo nem o Canvas durante o carregamento; a pré-carga vem depois do
  // `load` e da primeira tela, em ociosidade. Com economia de dados ou 2G, nada sem pedido; passar sobre Conhecimento baixa.
  const heavy = /\/assets\/(?:GraphView|canvas)-[^/]+\.js$/;
  const firstScreen = () => {
    new MutationObserver(() => {
      if (!window.__cartao && document.querySelector('.projeto-cartao, .in-atalhos a')) window.__cartao = performance.now();
    }).observe(document, { childList: true, subtree: true });
  };
  {
    const fresh = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
    await fresh.addInitScript(firstScreen);
    const entry = await fresh.newPage();
    await entry.goto(`${origin}/#/`);
    await entry.getByRole("link", { name: /^ent-cheio/ }).waitFor();
    await entry.waitForFunction((re) => performance.getEntriesByType("resource").filter((e) => new RegExp(re).test(e.name)).length === 2,
      heavy.source, { timeout: 10000 });
    const timing = await entry.evaluate((re) => ({
      load: performance.getEntriesByType("navigation")[0].loadEventEnd,
      card: window.__cartao,
      heavy: performance.getEntriesByType("resource").filter((e) => new RegExp(re).test(e.name)).map((e) => e.startTime),
    }), heavy.source);
    assert.ok(timing.load > 0 && timing.card > 0, JSON.stringify(timing));
    for (const start of timing.heavy) {
      assert.ok(start >= timing.load, `pedaço pedido antes do load: ${JSON.stringify(timing)}`);
      assert.ok(start >= timing.card, `pedaço pedido antes da primeira tela: ${JSON.stringify(timing)}`);
    }
    await fresh.close();
  }
  for (const connection of [{ saveData: true, effectiveType: "4g" }, { saveData: false, effectiveType: "2g" }]) {
    const frugal = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
    await frugal.addInitScript((c) => Object.defineProperty(Navigator.prototype, "connection", { get: () => c, configurable: true }), connection);
    const entry = await frugal.newPage();
    const asked = [];
    entry.on("request", (r) => { if (heavy.test(new URL(r.url()).pathname)) asked.push(r.url()); });
    await entry.goto(`${origin}/#/p/ent-cheio/home`);
    await entry.getByRole("heading", { name: "Por onde começar" }).waitFor();
    await entry.waitForLoadState("load");
    await sleep(4000);
    assert.deepEqual(asked, [], `sem pré-carga ociosa com ${JSON.stringify(connection)}`);
    if (connection.saveData) {
      // intenção: o ponteiro sobre Conhecimento baixa Grafo e Canvas antes do clique
      const graphChunk = entry.waitForRequest((r) => /\/assets\/GraphView-[^/]+\.js$/.test(new URL(r.url()).pathname));
      await entry.getByRole("navigation", { name: "Seções", exact: true }).locator("summary", { hasText: "Conhecimento" }).hover();
      await graphChunk;
      await entry.getByRole("navigation", { name: "Seções", exact: true }).locator("summary", { hasText: "Conhecimento" }).click();
      await entry.getByRole("navigation", { name: "Seções", exact: true }).getByRole("link", { name: "Grafo" }).click();
      await entry.locator(".grafo-barra").waitFor();
    }
    await frugal.close();
  }

  console.log("OK • entrada: catálogo vazio, ponto de partida do Início e escopo das buscas; Grafo sob demanda com nova tentativa; pré-carga só depois da primeira tela, sem economia de dados nem 2G, ou por intenção");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

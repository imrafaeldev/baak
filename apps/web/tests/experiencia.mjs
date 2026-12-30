// Critérios de aceite da auditoria de experiência: contagens reconciliadas, condição do canvas, primeiro nó sem JSON,
// nomes acessíveis, 320 px, pedidos ao agente, recuperação da busca e horários. Banco descartável; projeto neutro `shop`.
// Run from the repository root after building baak-cli and the web app.
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-experiencia-"));
const repo = join(temp, "shop");
mkdirSync(repo);
const source = join(repo, "pagamentos.md");
writeFileSync(source, "# Pagamentos\nReserva de quinze minutos.\nRecibo único.\n");
const baak = resolve("target/debug/baak");
const web = resolve("apps/web/dist");
const env = { ...process.env, HOME: join(temp, "home"), BAAK_CONFIG_DIR: join(temp, "config"), BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" };
delete env.BAAK_DATABASE_URL;
delete env.BAAK_LANG;
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const run = (args, input, project = "shop") => {
  const out = execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
    env, cwd: repo, input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "ignore"],
  }).toString();
  try { return JSON.parse(out); } catch { return out; }
};
for (const p of ["shop", "vazio"]) execFileSync(baak, ["project", "create", p, "--root", repo, ...db], { env, stdio: "ignore" });
for (const [type, slug, title, summary] of [
  ["concept", "pedido", "Pedido", "O que a pessoa comprou."],
  ["concept", "reserva", "Reserva de estoque", "Segura o item por quinze minutos."],
  ["concept", "recibo", "Recibo de pagamento", "Emitido uma única vez."],
  ["concept", "carteira", "Carteira da loja", "Guarda o saldo de quem compra."],
  ["business-rule", "recibo-unico", "Um recibo por pedido", "Cada pedido gera um único recibo."],
  ["decision", "chave-unica", "Cobrança com chave única", "A mesma chave nunca cobra duas vezes."],
])
  run(["add-node", "--type", type, "--id", `${type}:${slug}`, "--title", title, "--summary", summary, "--source", "doc:pagamentos.md", "--no-domain",
    ...(["pedido", "reserva", "recibo"].includes(slug) ? ["--task", "SHOP-123"] : [])]);
for (const [a, b, d] of [
  ["concept:pedido", "concept:reserva", "o pedido segura o estoque"],
  ["concept:recibo", "business-rule:recibo-unico", "comprovação de cada compra"],
  ["concept:pedido", "decision:chave-unica", "a cobrança usa a chave"],
])
  run(["link", a, "related-to", b, "--description", d]);
const canvas = run(["canvas", "create", "--from-json", "-"], {
  titulo: "Como a loja cobra", versao: 1, nos: ["concept:pedido", "concept:reserva", "concept:recibo"], fontes: ["doc:pagamentos.md"],
  blocos: [
    { id: "intro", tipo: "markdown", titulo: "Visão geral", texto: "O pedido reserva e cobra." },
    { id: "cobrar", tipo: "lista", titulo: "Confirmar o pedido", itens: ["Reservar o item", "Emitir o recibo"] },
  ],
}).id;

const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const at = (path, project = "shop") => `${origin}/#/p/${project}${path}`;
const json = async (path, project = "shop") => (await fetch(`${origin}/api/projects/${project}${path}`)).json();

let server;
let browser;
const done = [];
const failures = [];
try {
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", web], { env, cwd: repo, stdio: "ignore" });
  for (let n = 0; n < 80; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const open = async (width, height, options = {}) => {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", timezoneId: "America/Sao_Paulo", ...options });
    const page = await context.newPage();
    page.on("pageerror", (e) => failures.push(e.message));
    page.setDefaultTimeout(12000);
    return page;
  };
  const phone = { isMobile: true, hasTouch: true };

  // ------------------------------------------------------------------ 06: nomes acessíveis e foco (antes de sujar a base)
  {
    const page = await open(1440, 900, { reducedMotion: "reduce" });
    const broken = [];
    const mismatch = async (name) => {
      const { violations } = await new AxeBuilder({ page })
        .options({
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
          rules: { "label-content-name-mismatch": { enabled: true } },
        })
        .analyze();
      for (const v of violations) broken.push(`${name} · ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    };
    for (const [name, url] of [
      ["Projetos", `${origin}/#/`], ["Início", at("")], ["Início vazio", at("", "vazio")], ["Grafo vazio", at("/graph", "vazio")],
      ["Grafo", at("/graph")], ["Detalhes", at("/graph?sel=concept:pedido")], ["Lista", at("/graph?vista=lista")],
      ["Biblioteca", at("/canvas")], ["Leitor", at(`/canvas/${canvas}`)], ["Busca", at("/search?q=recibo")], ["Busca sem resultado", at("/search?q=zzqx")],
      ["Trabalhos", at("/tasks")], ["Dossiê", at("/tasks/SHOP-123")], ["Requisitos", at("/specs")], ["Roadmap", at("/roadmap")],
      ["Revisão", at("/pending")], ["Diário", at("/journal")],
    ]) {
      await page.goto(url);
      await page.locator("h1").first().waitFor({ state: "attached" });
      await page.waitForLoadState("networkidle");
      await sleep(250);
      await mismatch(name);
    }
    // o foco volta a quem abriu cada diálogo
    await page.goto(at(`/canvas/${canvas}`));
    const back = async (opener, dialog) => {
      await opener.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor();
      await mismatch(`diálogo ${await dialog.getAttribute("aria-label") ?? ""}`);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await opener.evaluate((el) => el === document.activeElement), "o foco volta ao controle que abriu");
    };
    await back(page.getByRole("button", { name: /^Ir para…/ }), page.locator("dialog.paleta-projeto[open], dialog.paleta[open]").first());
    await back(page.getByRole("button", { name: "Pedir ajuste à IA" }), page.locator("dialog.baak-ai[open]"));
    await back(page.getByRole("button", { name: "Editar", exact: true }), page.locator("dialog.baak-sync[open]"));
    assert.deepEqual(broken, [], "axe");
    await page.context().close();
  }
  done.push("nomes acessíveis iguais aos rótulos em 17 telas e 3 diálogos, com o foco de volta");

  // ------------------------------------------------------------------ 11: busca
  {
    const page = await open(1440, 900);
    await page.goto(at("/search?q=comprova%C3%A7%C3%A3o"));
    await page.getByText("Em uma relação deste nó:").first().waitFor();
    await page.goto(at("/search?q=zzqx%20wqyx&natureza=canvas"));
    await page.getByRole("button", { name: /^Remover / }).first().waitFor();
    await page.getByRole("button", { name: "Buscar só “wqyx”" }).waitFor();
    await page.goto(at("/search?q=zzqx"));
    await page.getByRole("link", { name: "Explorar o grafo" }).waitFor();
    await page.getByRole("button", { name: "Criar um nó sobre “zzqx”" }).click();
    assert.equal(await page.locator(".baak-sync").getByLabel("Título", { exact: true }).inputValue(), "zzqx");
    await page.context().close();
  }
  done.push("busca explica a origem do trecho e oferece saídas quando nada foi encontrado");

  // ------------------------------------------------------------------ 12: horário local, UTC na dica, nomes no 3D
  {
    const page = await open(1440, 900);
    for (const path of [`/canvas/${canvas}`, "/canvas", "/tasks", "/tasks/SHOP-123", "/pending", "/journal", ""]) {
      await page.goto(at(path));
      await page.locator("h1").first().waitFor({ state: "attached" });
      await page.waitForLoadState("networkidle");
      assert.doesNotMatch(await page.locator("main, #conteudo").first().innerText(), /\d{2}:\d{2}(:\d{2})?Z|T\d{2}:\d{2}/, `horário cru em ${path || "Início"}`);
    }
    await page.goto(at(`/canvas/${canvas}`));
    await page.locator('[title$=" UTC"]').first().waitFor();
    // dossiê: título humano primeiro, código depois
    await page.goto(at("/tasks/SHOP-123"));
    await page.locator(".pt-hero .pt-codigo").getByText("shop-123", { exact: true }).waitFor();
    assert.notEqual(await page.getByRole("heading", { level: 1 }).innerText(), "shop-123");
    await page.getByRole("heading", { name: /^Encontrados nos nós/ }).waitFor();
    await page.goto(at("/graph"));
    await page.getByRole("button", { name: "3D", exact: true }).click();
    const names = page.locator(".space-host .tag.visivel");
    await page.waitForFunction(() => document.querySelectorAll(".space-host .tag.visivel").length >= 6, null, { timeout: 15000 });
    assert.ok((await names.allTextContents()).includes("Reserva de estoque"));
    await page.context().close();
  }
  done.push("horário local com UTC na dica, código secundário no dossiê e nomes no 3D");

  // ------------------------------------------------------------------ 10: pedido ao agente até o comprovante
  {
    const page = await open(1440, 900, { permissions: ["clipboard-read", "clipboard-write"] });
    await page.goto(at(`/canvas/${canvas}`));
    await page.getByRole("button", { name: "Pedir ajuste à IA" }).click();
    const ai = page.locator("dialog.baak-ai");
    await ai.getByText("Como a loja cobra").first().waitFor();
    await ai.locator("textarea").fill("Explique o prazo da reserva");
    const agent = ai.locator("details", { hasText: "Usar agente via MCP" });
    if (!(await agent.evaluate((d) => d.open))) await agent.locator("summary").first().click();
    await agent.getByRole("button", { name: "Copiar pedido para o agente" }).click();
    await ai.getByText(/Copiado, cole no agente/).waitFor();
    const request = await page.evaluate(() => navigator.clipboard.readText());
    const code = /pedido-[a-z0-9]{8}/.exec(request)?.[0];
    assert.ok(code, "o pedido leva o código do comprovante");
    await page.keyboard.press("Escape");
    // o agente grava a revisão com o código na nota
    const doc = await (await fetch(`${origin}/live/shop/canvas/${canvas}.json`)).json();
    doc.blocos[0].texto = "A reserva dura quinze minutos.";
    run(["canvas", "update", canvas, "--from-json", "-", "--revision", String(doc.revisao), "--note", `Prazo da reserva (${code})`], { blocos: doc.blocos });
    await page.goto(at(""));
    const list = page.locator(".pedidos-agente");
    await list.getByText("Como a loja cobra").waitFor();
    await list.locator('[data-estado="concluido"]').waitFor({ timeout: 25000 });
    await page.context().close();
  }
  done.push("pedido ao agente acompanhado até o comprovante da revisão");

  // ------------------------------------------------------------------ 09: 320 px
  {
    const page = await open(320, 640, phone);
    await page.goto(at("/graph?sel=concept:pedido"));
    const preview = page.locator(".previa-no");
    await preview.waitFor();
    for (const button of await preview.getByRole("button").all()) {
      if (!(await button.isVisible())) continue;
      const box = await button.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 320, `${await button.innerText()} cabe em 320 px`);
      assert.ok((await button.innerText()).trim() || (await button.getAttribute("aria-label")), "ação com nome visível");
    }
    assert.ok(await preview.locator(".previa-acoes").evaluate((el) => el.scrollWidth <= el.clientWidth), "sem rolagem interna nas ações");
    await preview.getByRole("button", { name: "Canvas", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Canvas", exact: true });
    await sheet.getByText("Como a loja cobra").first().waitFor();
    assert.equal(await sheet.getByRole("button", { name: /^(Fechar|Voltar)/ }).count(), 1, "uma saída por camada");
    await sheet.getByRole("link", { name: "Abrir no leitor" }).tap();
    await page.waitForFunction((c) => location.hash.includes(`/canvas/${c}`), canvas);
    await page.goBack();
    await page.getByRole("dialog", { name: "Canvas", exact: true }).getByText("Como a loja cobra").first().waitFor();
    await page.context().close();
  }
  done.push("ações inteiras em 320 px e a folha do canvas de volta ao sair do leitor");

  // ------------------------------------------------------------------ 03 e 04: primeiro nó, sem JSON, offline
  {
    const page = await open(1280, 900, { serviceWorkers: "allow" });
    await page.goto(at("", "vazio"));
    const dialog = page.locator(".baak-sync");
    const field = (name) => dialog.getByLabel(name, { exact: true });
    const save = (name) => dialog.getByRole("button", { name, exact: true });
    await page.getByRole("button", { name: "Criar o primeiro nó" }).click();
    // erro no campo, com exemplo do que falta
    await save("Baixar cópia e salvar").click();
    await dialog.getByText(/^Escreva um título\./).waitFor();
    assert.ok(await field("Título").evaluate((el) => el === document.activeElement), "o foco vai ao primeiro campo com problema");
    await field("Título").fill("Reserva antes da cobrança");
    await field("Resumo").fill("O item fica separado por quinze minutos.");
    await field("Quem disse e quando").fill("reunião com o time de pedidos");
    await dialog.getByText("concept:reserva-antes-da-cobranca").waitFor();
    await save("Baixar cópia e salvar").click();
    await dialog.locator(".recibos").getByRole("link", { name: "concept:reserva-antes-da-cobranca" }).waitFor({ timeout: 20000 });
    // segundo registro sem rede; ao voltar, um nó só no servidor
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.context().setOffline(true);
    await dialog.getByRole("button", { name: "Nova edição", exact: true }).click();
    await field("Título").fill("Recibo único por pedido");
    await field("Resumo").fill("Um pedido nunca gera dois recibos.");
    await field("Quem disse e quando").fill("reunião com o time de pagamentos");
    await dialog.getByText(/^Mais campos/).click();
    await field("Tags").fill("pedidos, recibo,");
    await field("Resumo").focus();
    await save("Salvar localmente").click();
    await dialog.locator("article[data-estado=fila]").waitFor();
    assert.equal((await json("/graph", "vazio")).nodes.length, 1, "sem rede nada chegou ao servidor");
    await page.context().setOffline(false);
    await dialog.locator(".recibos").getByRole("link", { name: "concept:recibo-unico-por-pedido" }).waitFor({ timeout: 25000 });
    const { nodes } = await json("/graph", "vazio");
    assert.deepEqual(nodes.map((n) => n.id).sort(), ["concept:recibo-unico-por-pedido", "concept:reserva-antes-da-cobranca"]);
    assert.deepEqual(nodes.find((n) => n.id === "concept:recibo-unico-por-pedido").tags.sort(), ["pedidos", "recibo"]);
    await page.context().close();
  }
  done.push("primeiro nó sem JSON nem chave inventada, e um nó só depois de voltar a rede");

  // ------------------------------------------------------------------ 01 e 02: fonte alterada
  writeFileSync(source, "# Pagamentos\nReserva de dez minutos.\nRecibo único.\n");
  run(["verify-sources"]);
  {
    const seen = {};
    for (const [width, height, options] of [[1440, 900, {}], [390, 844, phone]]) {
      const page = await open(width, height, options);
      const state = async (scope) => {
        const badge = scope.locator(".selo.apoio").first();
        await badge.waitFor();
        return (await badge.innerText()).trim();
      };
      await page.goto(at("/search?q=loja%20cobra"));
      const search = await state(page.locator("main"));
      await page.goto(at("/canvas"));
      const library = await state(page.locator("main"));
      await page.goto(at(`/canvas/${canvas}`));
      const reader = await state(page.locator("main"));
      seen[width] = [search, library, reader];
      await page.context().close();
    }
    for (const [width, states] of Object.entries(seen)) {
      assert.equal(new Set(states).size, 1, `mesma condição na busca, na Biblioteca e no leitor a ${width} px: ${states}`);
      assert.match(states[0], /3/, "os três nós de apoio");
    }
  }
  done.push("canvas com apoio suspeito informa a mesma condição antes e depois de abrir, em 1440 e 390 px");
  {
    const page = await open(1440, 900);
    await page.goto(at("/pending"));
    const list = page.locator(".lista");
    await list.locator("li.fila-item").first().waitFor();
    const reconcile = async (when) => {
      const api = await json("/pending");
      const waiting = await list.locator("li.fila-item:not([data-revisado])").count();
      const total = Number(/\d+/.exec(await page.getByRole("tablist", { name: "Mostrar" }).getByRole("tab").first().innerText())[0]);
      assert.deepEqual([waiting, total], [api.length, api.length], `lista, resumo e API iguais ${when}`);
      return api.length;
    };
    const start = await reconcile("ao abrir");
    for (const [n, id, title] of [[1, "business-rule:recibo-unico", "Um recibo por pedido"], [2, "decision:chave-unica", "Cobrança com chave única"]]) {
      const row = list.locator(`li.fila-item[data-id="${id}"]`);
      await row.getByRole("button", { name: `Revisar ${title}` }).click();
      await row.getByRole("radio", { name: /Sem alteração/ }).check();
      await row.getByRole("button", { name: "Registrar decisão" }).click();
      await row.getByRole("heading", { name: "Decisão registrada" }).waitFor();
      await page.waitForFunction((want) => Number(/\d+/.exec(document.querySelector('[role=tablist] [role=tab]')?.textContent ?? "")?.[0]) === want, start - n);
      await reconcile(`depois da revisão ${n}, sem recarregar`);
    }
    await page.context().close();
  }
  done.push("duas revisões sem recarregar: resumo, lista e API com o mesmo total");

  assert.deepEqual(failures, []);
  console.log(`OK • ${done.join("; ")}`);
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

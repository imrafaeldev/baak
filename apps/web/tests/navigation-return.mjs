// NAV-04: retorno contextual, entrada direta e links antigos. Run from the repository root after building baak-cli and
// the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const LIBRARY = "Biblioteca";

const temp = mkdtempSync(join(tmpdir(), "baak-nav-return-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "nav-return";
const node = "concept:gateway";
const task = "nav-demo";
const other = "nav-other";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const projectUrl = `${origin}/#/p/${project}/`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "ignore"],
});

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  execFileSync(baak, ["project", "create", other, ...db], { stdio: "ignore" });
  run(["add-node", "--type", "concept", "--id", node, "--title", "Gateway", "--summary", "Nó para testar o retorno.",
    "--source", "conversation:nav-test", "--no-domain", "--task", task]);
  const canvases = [];
  for (let i = 1; i <= 24; i++) {
    const out = JSON.parse(run(["canvas", "create", "--from-json", "-"], {
      titulo: `Explicação ${String(i).padStart(2, "0")}`, versao: 1, nos: [node], fontes: ["conversa:nav-test"],
      descricao: "Um canvas para encher a galeria e exigir rolagem antes de abrir o último.",
      blocos: [{ id: "intro", tipo: "markdown", texto: `Corpo ${i}.` }],
    }).toString());
    canvases.push(out.id);
  }
  // IA-02: mais de 500 escritas no período para o Diário não afirmar o total a partir das 500 carregadas.
  // 90 nós com nomes pseudoaleatórios (a detecção de duplicatas recusa nomes parecidos) e 450 relações entre eles.
  const syl = ["ka", "zo", "ri", "mu", "te", "pla", "vor", "ne", "xi", "lu", "dra", "be", "so", "gim", "fe", "ta", "qu", "wen", "yo", "hu"];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const word = () => Array.from({ length: 3 }, () => syl[Math.floor(rnd() * syl.length)]).join("");
  run(["record", "--from-json", "-"], {
    operations: Array.from({ length: 90 }, (_, i) => {
      for (let k = 0; k < i; k++) rnd();
      return {
        op: "create_node", type: "concept", id: `concept:v-${i}`, title: `${word()} ${word()} ${word()}`,
        summary: `${word()} ${word()} ${word()} ${word()}.`, sources: [{ kind: "conversation", reference: "nav-test" }],
        isolatedAllowed: "teste de volume",
      };
    }),
  });
  for (let k = 1; k <= 5; k++) {
    run(["record", "--from-json", "-"], {
      operations: Array.from({ length: 90 }, (_, i) => ({ op: "link", from: `concept:v-${i}`, type: "related-to", to: `concept:v-${(i + k) % 90}`, description: "volume" })),
    });
  }
  // segunda revisão do último canvas: a primeira fica guardada (CAN-01)
  run(["canvas", "update", canvases[23], "--revision", "1", "--from-json", "-"], {
    blocos: [{ id: "intro", tipo: "markdown", texto: "Corpo revisado." }],
  });
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  const page = await context.newPage();
  // os tutoriais têm o próprio teste (viewer-tours.mjs); aqui o cartão cobriria a barra do Trabalho
  await context.route("**/api/viewer/tours", (route) => route.fulfill({ status: 503 }));
  page.setDefaultTimeout(8000);
  const crumbs = page.getByRole("navigation", { name: "Localização" });
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash));

  // índice → detalhe → "Voltar para" devolve a rolagem e o foco ao link que abriu o detalhe
  await page.goto(projectUrl + "canvas");
  const last = page.getByRole("link", { name: /Explicação 01/ }).first();
  await last.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => scrollY);
  assert.ok(scrolled > 0, "a galeria precisa rolar");
  await last.click();
  await crumbs.waitFor();
  assert.match(await hash(), /^#\/p\/nav-return\/canvas\/explicacao-01/);
  assert.equal(await crumbs.getByRole("link", { name: LIBRARY }).getAttribute("href"), `#/p/${project}/canvas`);
  await page.getByRole("button", { name: `Voltar para ${LIBRARY}` }).click();
  await page.waitForFunction(() => location.hash.endsWith("/canvas"));
  await page.waitForFunction((y) => Math.abs(scrollY - y) < 4, scrolled);
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /Explicação 01/);

  // Avançar e Voltar do navegador refazem o mesmo caminho
  await page.goForward();
  await crumbs.waitFor();
  await page.goBack();
  await page.waitForFunction(() => location.hash.endsWith("/canvas"));
  await page.waitForFunction((y) => Math.abs(scrollY - y) < 4, scrolled);

  // entrada direta: trilha canônica sem botão de retorno; recarregar mantém o endereço com seção
  await page.goto(projectUrl + `canvas/${canvases[0]}?secao=intro`);
  await crumbs.waitFor();
  assert.equal(await page.getByRole("button", { name: /^Voltar para/ }).count(), 0);
  await page.reload();
  await crumbs.waitFor();
  assert.match(await hash(), /secao=intro/);

  // tarefa aberta da lista volta à lista; links internos não criam entradas duplicadas
  await page.goto(projectUrl + "tasks");
  await page.getByRole("link", { name: new RegExp(task) }).first().click();
  await page.getByRole("button", { name: /^Voltar para Trabalhos/ }).click();
  // abrir o Trabalho o ativa (visualizador/trabalho-ativo): a volta leva o contexto `w`; depois sai pela barra
  await page.waitForFunction((t) => location.hash.endsWith(`/tasks?w=${t}`), task);
  await page.getByRole("button", { name: `Sair do Trabalho ${task}` }).click();
  await page.waitForFunction(() => location.hash.endsWith("/tasks"));

  // links antigos do viewer continuam resolvendo
  await page.goto(`${origin}/${project}/canvas.html?id=${canvases[1]}#secao=intro`);
  await page.waitForFunction(() => location.hash.includes("/canvas/"));
  assert.equal(await hash(), `#/p/${project}/canvas/${canvases[1]}?secao=intro`);
  await page.goto(`${origin}/${project}/tarefa.html?t=${task}`);
  await page.waitForFunction(() => location.hash.includes("/tasks/"));
  assert.equal(await hash(), `#/p/${project}/tasks/${task}`);
  await page.goto(`${origin}/${project}/index.html#sel=${encodeURIComponent(node)}`);
  await page.waitForFunction(() => location.hash.includes("/graph"));
  assert.equal(await hash(), `#/p/${project}/graph?sel=${node}`);
  await page.goto(projectUrl + "canvases");
  await page.getByRole("heading", { name: LIBRARY, exact: true }).waitFor();

  // IA-03: as leituras de Trabalho compartilham as mesmas abas.
  for (const view of ["tasks", "changes", "specs", "reviews", "roadmap"]) {
    await page.goto(projectUrl + view);
    // destinos são links de navegação, não abas ARIA (UI-01)
    const tabs = page.getByRole("navigation", { name: "Trabalho" });
    await tabs.waitFor();
    assert.deepEqual(await tabs.getByRole("link").allTextContents(), ["Trabalhos", "Changes", "Requisitos", "Revisões de código", "Roadmap"]);
    assert.equal(await tabs.locator("[aria-current=page]").getAttribute("href"), `#/p/${project}/${view}`);
    assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1, `h1 em ${view}`);
  }
  // no Grafo, a lista de canvases segue a seleção e remete à Biblioteca
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(node)}`);
  await page.locator(".grafo-barra").getByRole("button", { name: /barra lateral/ }).click();
  const sidebar = page.locator(".grafo-lateral");
  await sidebar.getByRole("link", { name: "Ver todos na Biblioteca" }).waitFor();
  await sidebar.locator("#sec-canvases summary").getByText(/Canvases do nó/).waitFor();

  // UI-01: abas de painel por teclado e ligadas ao painel; diálogo nomeado devolve o foco; Grafo tem h1
  await page.goto(projectUrl + "pending");
  const filters = page.getByRole("tablist", { name: "Mostrar" });
  const first = filters.getByRole("tab").first();
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const second = filters.getByRole("tab").nth(1);
  assert.equal(await second.getAttribute("aria-selected"), "true");
  assert.ok(await second.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("End");
  const lastTab = filters.getByRole("tab").last();
  assert.equal(await lastTab.getAttribute("aria-selected"), "true");
  const panel = page.locator(`#${await lastTab.getAttribute("aria-controls")}`);
  assert.equal(await panel.getAttribute("role"), "tabpanel");
  assert.equal(await panel.getAttribute("aria-labelledby"), await lastTab.getAttribute("id"));
  const edit = page.getByRole("button", { name: /^Editar/ });
  await edit.click();
  await page.getByRole("dialog", { name: `${project} · Edição local` }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await edit.evaluate((el) => el === document.activeElement), "o foco volta ao Editar");
  await page.goto(projectUrl + "graph");
  assert.equal(await page.getByRole("heading", { level: 1, name: "Grafo" }).count(), 1);

  // NAV-02: a troca de projeto não leva consulta nem id; voltar pelo seletor restaura a consulta do projeto
  await page.goto(projectUrl + "search?q=gateway&tipos=concept");
  const picker = page.getByRole("combobox", { name: "Projeto" });
  await picker.selectOption(other);
  await page.waitForFunction((p) => location.hash.startsWith(`#/p/${p}/`), other);
  assert.equal(await hash(), `#/p/${other}/search`);
  await page.getByRole("combobox", { name: "Projeto" }).selectOption(project);
  await page.waitForFunction((p) => location.hash.startsWith(`#/p/${p}/`), project);
  assert.equal(await hash(), `#/p/${project}/search?q=gateway&tipos=concept`);
  await page.goto(projectUrl + `canvas/${canvases[0]}`);
  await page.getByRole("combobox", { name: "Projeto" }).selectOption(other);
  await page.waitForFunction((p) => location.hash.startsWith(`#/p/${p}/`), other);
  assert.equal(await hash(), `#/p/${other}/canvas`);
  await page.goBack();
  await page.waitForFunction((p) => location.hash.startsWith(`#/p/${p}/canvas/`), project);

  // NAV-05: administração local fora do projeto; o endereço antigo continua abrindo, sem levar o projeto junto
  await page.goto(projectUrl + "config?harness=codex");
  await page.waitForFunction(() => location.hash.startsWith("#/admin"));
  assert.equal(await hash(), "#/admin?harness=codex");
  await page.getByRole("heading", { level: 1, name: "Agentes e MCP" }).waitFor();
  for (const step of ["Registrar o MCP", "Testar a conexão", "Aplicar perfis"]) await page.getByText(step, { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: `Voltar para ${other}` }).count() + await page.getByRole("link", { name: `Voltar para ${project}` }).count(), 1);
  await page.goto(projectUrl + "home");
  await page.locator("summary", { hasText: "Atividade" }).click();
  assert.equal(await page.getByRole("group", { name: "Esta instalação" }).getByRole("link", { name: "Administração local" }).getAttribute("href"), "#/admin");

  // NAV-06: paleta do projeto por atalho e botão; Ir para, Encontrar e Nesta tela separados; Esc devolve o foco
  await page.goto(projectUrl + "home");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Ir para ou encontrar" });
  await palette.waitFor();
  const groups = await palette.locator(".paleta-grupo").allTextContents();
  assert.deepEqual(groups, ["Nesta tela", "Ir para"], "ações do que está aberto antes dos destinos");
  await page.keyboard.type("diár");
  assert.equal(await palette.getByRole("option").first().locator(".rot").textContent(), "Diário");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash.endsWith("/journal"));
  const opener = page.getByRole("button", { name: /^Ir para/ });
  await opener.click();
  await palette.waitFor();
  await page.keyboard.type("gateway");
  await palette.getByRole("option", { name: /Gateway/ }).waitFor();
  assert.ok((await palette.locator(".paleta-grupo").allTextContents()).includes("Encontrar"));
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  assert.ok(await opener.evaluate((el) => el === document.activeElement), "Esc devolve o foco ao botão");
  await page.goto(projectUrl + "graph");
  await page.locator("#grafo-palco canvas").first().waitFor();
  await page.keyboard.press("Control+k");
  const graphPalette = page.locator("dialog.paleta[open]");
  await graphPalette.getByRole("option", { name: /Diário/ }).waitFor();
  await page.keyboard.press("Escape");

  // CAN-01: do canvas no Grafo ao leitor e de volta com nó e canvas; revisão antiga não troca sozinha para a atual
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(node)}&c=${canvases[0]}`);
  const inspectorToggle = page.locator(".grafo-barra").getByRole("button", { name: /detalhes/ });
  if (!(await page.locator(".grafo-inspector").count())) await inspectorToggle.click();
  await page.getByRole("link", { name: "Abrir no leitor" }).click();
  await page.waitForFunction((c) => location.hash.includes(`/canvas/${c}`), canvases[0]);
  await page.getByRole("button", { name: "Voltar para Grafo" }).click();
  await page.waitForFunction(() => location.hash.includes("/graph?"));
  assert.match(await hash(), new RegExp(`sel=${node}.*c=${canvases[0]}|c=${canvases[0]}.*sel=${node}`));
  await page.goto(projectUrl + `canvas/${canvases[23]}?rev=1`);
  await page.getByText("Mostrando a revisão guardada 1.").waitFor();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Copiar link desta revisão" }).waitFor();
  await page.keyboard.press("Escape");
  const compare = page.getByRole("link", { name: "Comparar com a atual (r2)" });
  await compare.waitFor({ timeout: 10000 });
  await compare.click();
  await page.waitForFunction(() => location.hash.includes("diff=1-2"));
  assert.match(await hash(), /rev=1/);
  await page.getByText("Mostrando a revisão guardada 1.").waitFor();

  // O Diário conta o período inteiro e carrega a linha do tempo por cursor.
  await page.goto(projectUrl + "journal?periodo=7d");
  const timeline = page.getByRole("region", { name: "Linha do tempo" });
  await timeline.getByText(/100 de 5\d\d eventos exibidos/).waitFor();
  await timeline.getByRole("button", { name: "Carregar eventos anteriores" }).click();
  await timeline.getByText(/200 de 5\d\d eventos exibidos/).waitFor();
  await page.goto(projectUrl + "journal?periodo=7d&operacao=nenhuma");
  await page.getByText("Nenhum evento corresponde aos filtros.").waitFor();
  await timeline.getByRole("button", { name: "Limpar filtros" }).click();
  await page.waitForFunction(() => !location.hash.includes("operacao="));
  assert.equal(await page.getByRole("link", { name: "Abrir Revisão" }).getAttribute("href"), `#/p/${project}/pending`);

  console.log("OK • retorno com rolagem e foco, entrada direta, Voltar/Avançar e links antigos; grupos de Trabalho e Biblioteca; abas, diálogo e h1; troca de projeto; administração local; paleta; revisões de canvas; cobertura do Diário");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

// Épico B, fase 3 do roadmap: o Grafo como ferramenta de investigação (GRA-02…GRA-06). Run from the repository root
// after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-grafo-inv-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "grafo-inv";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const projectUrl = `${origin}/#/p/${project}/`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
});
const API = "concept:api";
const SERVICE = "concept:servico";
const DATABASE = "concept:banco";
const LEGACY = "module:legado";

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "grafo-inv" }];
  // cadeia API → depende de → Serviço → depende de → Banco; um módulo legado relacionado à API
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "concept", id: API, title: "API pública", summary: "Porta de entrada das chamadas.", sources: conv },
      { op: "create_node", type: "concept", id: SERVICE, title: "Serviço de pedidos", summary: "Regras de pedidos.", sources: conv },
      { op: "create_node", type: "concept", id: DATABASE, title: "Banco de pedidos", summary: "Onde os pedidos ficam.", sources: conv },
      { op: "create_node", type: "module", id: LEGACY, title: "Módulo legado", summary: "Código antigo ainda ligado à API.", sources: conv },
      { op: "link", from: API, type: "depends-on", to: SERVICE, description: "a API chama o serviço" },
      { op: "link", from: SERVICE, type: "depends-on", to: DATABASE, description: "o serviço grava no banco" },
      { op: "link", from: LEGACY, type: "related-to", to: API, description: "convive com a API" },
    ],
  });
  const trail = JSON.parse(run(["canvas", "create", "--from-json", "-"], {
    titulo: "Trilha dos pedidos", versao: 1, nos: [API, SERVICE, DATABASE], fontes: ["conversa:grafo-inv"],
    blocos: [{ id: "intro", tipo: "markdown", texto: "Da API ao banco." }],
    trilha: {
      publico: "iniciante",
      passos: [
        { id: "p1", no: API, porque: "Comece pela API" },
        { id: "p2", no: SERVICE, porque: "Veja o serviço" },
        { id: "p3", no: DATABASE, porque: "Termine no banco" },
      ],
    },
  }).toString()).id;
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_USER: "", BAAK_AUTH_PASSWORD: "", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch();
  const hashOf = (page) => page.evaluate(() => decodeURIComponent(location.hash));
  const params = async (page) => new URLSearchParams((await hashOf(page)).split("?")[1] ?? "");

  // ---------------------------------------------------------------- GRA-02: Modo, Recorte e Aparência
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + `graph?tipos=concept&sel=${encodeURIComponent(LEGACY)}&layout=concentrico`);
    const sidebar = page.locator(".grafo-lateral");
    await sidebar.waitFor();
    assert.deepEqual(await sidebar.locator(".grupo-lateral > h2, .grupo-lateral > .cab-filtros > h2").allTextContents(), ["Modo", "Recorte", "Explicações", "Aparência"]);
    await sidebar.getByText(/^1 filtro ativo · \d+ de 4 nós na visão$/).waitFor();
    // seleção fora do recorte é explicada no palco
    await page.locator(".grafo-centro .nota-forcados").getByText("“Módulo legado” está fora do recorte: aparece porque está selecionado.").waitFor();
    // minimapa existe no desktop; a legenda acompanha a lente
    await sidebar.locator("#sec-visao > summary").click();
    await sidebar.getByRole("switch", { name: "Minimapa" }).waitFor();
    await sidebar.getByRole("region", { name: "Legenda: Tipo de nó" }).waitFor();
    await sidebar.getByLabel("Lente").selectOption("confianca");
    await sidebar.getByRole("region", { name: "Legenda: Confiança" }).waitFor();
    await sidebar.getByText("Com a lente Confiança, a cor segue a lente; volte à lente Tipo para escolher a cor.").waitFor();
    // limpar filtros não mexe em seleção, layout nem lente
    await sidebar.getByRole("button", { name: "Limpar filtros" }).click();
    await page.waitForFunction(() => !location.hash.includes("tipos="));
    const p = await params(page);
    assert.equal(p.get("sel"), LEGACY);
    assert.equal(p.get("layout"), "concentrico");
    assert.equal(p.get("lente"), "confianca");
    await sidebar.getByText(/^Sem filtros · 4 de 4 nós na visão$/).waitFor();
    assert.equal(await page.locator(".nota-forcados").count(), 0);
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + `graph?tipos=concept&sel=${encodeURIComponent(LEGACY)}`);
    const filters = page.getByRole("button", { name: "Filtros (1 ativo)", exact: true });
    await filters.tap();
    const sheet = page.getByRole("dialog", { name: "Explorar", exact: true });
    await sheet.waitFor();
    // modo e recorte (com total ativo, chips e nota) antes dos ajustes de aparência
    const order = await sheet.locator(".grupo-lateral > h2, .grupo-lateral > .cab-filtros > h2, .resumo-recorte, .chips-recorte, .nota-forcados")
      .evaluateAll((all) => all.map((el) => el.className.includes("resumo") ? "total" : el.className.includes("chips") ? "chips" : el.className.includes("nota") ? "nota" : el.textContent));
    assert.deepEqual(order, ["Modo", "Recorte", "total", "chips", "nota", "Explicações", "Aparência"]);
    await sheet.getByText("1 filtro ativo", { exact: false }).waitFor();
    // nenhuma opção de minimapa no celular (nem com a seção aberta, nem na paleta)
    await sheet.locator("#sec-visao > summary").tap();
    await sheet.getByRole("switch", { name: "Reduzir movimento" }).waitFor();
    assert.equal(await sheet.getByRole("switch", { name: "Minimapa" }).count(), 0);
    // remover o chip sai da URL e preserva a seleção
    await sheet.getByRole("button", { name: "Remover filtro: Tipo de nó: conceito" }).tap();
    await page.waitForFunction(() => !location.hash.includes("tipos="));
    assert.equal((await params(page)).get("sel"), LEGACY);
    await sheet.getByText(/^Sem filtros/).waitFor();
    await page.goBack();
    await sheet.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Filtros", exact: true }).waitFor();
    await context.close();
  }
  console.log("OK • GRA-02: grupos Modo, Recorte e Aparência; total ativo e chips antes dos ajustes a 390px; sem minimapa no celular; limpar preserva seleção e layout; seleção fora do recorte explicada");

  // ---------------------------------------------------------------- GRA-03: orientação, direção e retorno
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const start = `graph?tipos=concept&sel=${encodeURIComponent(API)}&layout=concentrico`;
    await page.goto(projectUrl + start);
    const inspector = page.locator(".grafo-inspector");
    const bar = page.getByRole("region", { name: "Contexto da investigação" });
    await inspector.locator(".acoes-no").getByRole("button", { name: "Dependências" }).click();
    // cadeia de três nós: 1 direto e 1 transitivo, com as relações no sentido real
    await bar.getByText("Do que “API pública” depende?").waitFor();
    await bar.getByText("1 direto · 1 transitivo", { exact: false }).waitFor();
    const block = inspector.locator(".bloco-modo");
    await block.getByRole("heading", { name: "Diretos (1)" }).waitFor();
    const phrases = () => block.locator(".frase-relacao").allTextContents();
    assert.deepEqual(await phrases(), ["API pública → depende de → Serviço de pedidos", "Serviço de pedidos → depende de → Banco de pedidos"]);
    await block.getByText("caminho: API pública › Serviço de pedidos › Banco de pedidos").waitFor();
    let p = await params(page);
    assert.equal(p.get("modo"), "impacto");
    assert.equal(p.get("de"), API);
    // selecionar a relação e depois o vizinho não troca a origem nem o recorte; Voltar refaz o caminho
    await block.getByRole("button", { name: "API pública → depende de → Serviço de pedidos" }).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes("sel=concept:api|depends-on|concept:servico"));
    await inspector.locator(".detalhe-no header h2").getByRole("button", { name: "Serviço de pedidos" }).click();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, SERVICE);
    await bar.getByText("Do que “API pública” depende?").waitFor();
    p = await params(page);
    assert.equal(p.get("de"), API);
    assert.equal(p.get("tipos"), "concept");
    await page.goBack();
    await page.goBack();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, API);
    p = await params(page);
    assert.equal(p.get("modo"), "impacto");
    assert.equal(p.get("tipos"), "concept");
    // inverter a direção mantém os nomes das relações
    await page.goto(projectUrl + `graph?sel=${encodeURIComponent(SERVICE)}&modo=impacto&sentido=dependencias`);
    await bar.getByText("Do que “Serviço de pedidos” depende?").waitFor();
    assert.deepEqual(await phrases(), ["Serviço de pedidos → depende de → Banco de pedidos"]);
    await bar.getByRole("button", { name: "Inverter direção" }).click();
    await bar.getByText("O que é afetado se “Serviço de pedidos” mudar?").waitFor();
    assert.deepEqual(await phrases(), ["API pública → depende de → Serviço de pedidos"]);
    // ampliar e reduzir a profundidade, um nível por vez
    await bar.getByRole("button", { name: "Reduzir um nível" }).click();
    await page.waitForFunction(() => location.hash.includes("prof=2"));
    await bar.getByRole("button", { name: "Ampliar um nível" }).click();
    await page.waitForFunction(() => !location.hash.includes("prof="));
    // sair do modo restaura a visão de antes (seleção, filtros e layout)
    await page.goto(projectUrl + start);
    await inspector.locator(".acoes-no").getByRole("button", { name: "Impacto" }).click();
    await bar.getByText("O que é afetado se “API pública” mudar?").waitFor();
    await page.getByRole("button", { name: "Sair e voltar à visão anterior" }).click();
    await bar.waitFor({ state: "hidden" });
    assert.equal(await hashOf(page), `#/p/${project}/${start.replace(encodeURIComponent(API), API)}`);
    // trilha: sair volta à visão de antes; retomar abre o passo guardado
    await page.goto(projectUrl + `graph?sel=${encodeURIComponent(LEGACY)}`);
    const sidebar = page.locator(".grafo-lateral");
    if (!(await sidebar.count())) await page.locator(".grafo-barra").getByRole("button", { name: /barra lateral/ }).click();
    await sidebar.locator("#sec-trilhas > summary").click();
    await sidebar.getByRole("button", { name: /Trilha dos pedidos/ }).click();
    const conductor = page.getByRole("region", { name: "Condutor da trilha" });
    await conductor.getByText("Passo 1: Comece pela API").waitFor();
    await conductor.getByRole("button", { name: /Próximo/ }).click();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, SERVICE);
    await conductor.getByRole("button", { name: "Fechar condutor da trilha" }).click();
    await conductor.waitFor({ state: "hidden" });
    assert.equal(await hashOf(page), `#/p/${project}/graph?sel=${LEGACY}`);
    await sidebar.getByRole("button", { name: "Continuar no passo 2" }).click();
    await conductor.getByText("Passo 2: Veja o serviço").waitFor();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, SERVICE);
    p = await params(page);
    assert.equal(p.get("t"), trail);
    assert.equal(p.get("passo"), "2");
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + `graph?sel=${encodeURIComponent(API)}&modo=impacto&sentido=dependencias`);
    const bar = page.getByRole("region", { name: "Contexto da investigação" });
    await bar.getByText("Do que “API pública” depende?").waitFor();
    assert.ok(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), "a barra de contexto cabe em 390px");
    await context.close();
  }
  console.log("OK • GRA-03: pergunta, direção, origem e profundidade; 1 direto e 1 transitivo; inverter mantém nomes; relação e vizinho preservam origem e recorte; sair restaura a visão; trilha sai e retoma o passo");

} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

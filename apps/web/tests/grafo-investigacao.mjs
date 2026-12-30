// Épico B, fase 3 do roadmap: o Grafo como ferramenta de investigação (GRA-02…GRA-06). Run from the repository root
// after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
      { op: "create_node", type: "concept", id: SERVICE, title: "Serviço de pedidos", summary: "Regras de pedidos.",
        sources: [{ kind: "code", repo: ".", path: "apps/web/src/router.ts", lines: [1, 4] }] },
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
  // projeto com volume, para a paginação da lista
  const volume = "grafo-inv-volume";
  execFileSync(baak, ["project", "create", volume, ...db], { stdio: "ignore" });
  const syl = ["ka", "zo", "ri", "mu", "te", "pla", "vor", "ne", "xi", "lu", "dra", "be", "so", "gim", "fe", "ta", "qu", "wen", "yo", "hu"];
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const word = () => Array.from({ length: 3 }, () => syl[Math.floor(rnd() * syl.length)]).join("");
  execFileSync(baak, ["record", "--from-json", "-", ...db, "--project", volume, "--by", "test"], {
    input: JSON.stringify({
      operations: Array.from({ length: 60 }, (_, i) => {
        for (let k = 0; k < i; k++) rnd();
        return {
          op: "create_node", type: "concept", id: `concept:v-${i}`, title: `${word()} ${word()} ${word()}`,
          summary: `${word()} ${word()} ${word()}.`, sources: conv, isolatedAllowed: "teste de volume",
        };
      }),
    }),
    stdio: ["pipe", "ignore", "ignore"],
  });
  // GRA-05: uma fonte de código que muda depois da validação; o dependente fica suspeito por propagação
  const trust = "grafo-confianca";
  const root = join(temp, "raiz");
  mkdirSync(root);
  writeFileSync(join(root, "regra.txt"), "linha um\nlinha dois\nlinha três\n");
  execFileSync(baak, ["project", "create", trust, "--root", root, ...db], { stdio: "ignore" });
  const runTrust = (args, input) => execFileSync(baak, [...args, ...db, "--project", trust, "--by", "test"], {
    input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "ignore"],
  });
  runTrust(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "concept", id: "concept:origem", title: "Origem da regra", summary: "A regra em si.",
        sources: [{ kind: "code", repo: ".", path: "regra.txt", lines: [1, 2] }] },
      { op: "create_node", type: "concept", id: "concept:dependente", title: "Dependente da regra", summary: "Usa a regra.", sources: conv },
      { op: "link", from: "concept:dependente", type: "depends-on", to: "concept:origem", description: "usa a regra" },
    ],
  });
  const trustCanvas = JSON.parse(runTrust(["canvas", "create", "--from-json", "-"], {
    titulo: "Como a regra é usada", versao: 1, nos: ["concept:origem", "concept:dependente"], fontes: ["conversa:grafo-inv"],
    blocos: [{ id: "intro", tipo: "markdown", texto: "A regra e quem a usa." }],
  }).toString()).id;
  writeFileSync(join(root, "regra.txt"), "linha UM mudou\nlinha dois\nlinha três\n");
  runTrust(["verify-sources"]);
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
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
    // Explicações aparece quando os canvases do projeto chegam, depois da lateral
    await sidebar.locator(".grupo-lateral > h2", { hasText: "Explicações" }).waitFor();
    assert.deepEqual(await sidebar.locator(".grupo-lateral > h2, .grupo-lateral > .cab-filtros > h2").allTextContents(), ["Modo", "Recorte", "Explicações", "Aparência"]);
    // as análises ficam recolhidas entre o modo e o recorte
    assert.equal(await sidebar.locator("#sec-analises").evaluate((d) => d.open), false);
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

  // ---------------------------------------------------------------- GRA-04: Mapa | Lista
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(projectUrl + `graph?tipos=concept&sel=${encodeURIComponent(API)}`);
    await page.locator("#grafo-palco canvas").first().waitFor();
    // só teclado: a aba Mapa → seta → Lista
    const map = page.getByRole("tab", { name: "Mapa" });
    await map.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.getByRole("tab", { name: "Lista" }).getAttribute("aria-selected"), "true");
    await page.waitForFunction(() => location.hash.includes("vista=lista"));
    const list = page.getByRole("region", { name: "Lista do recorte" });
    await list.getByRole("heading", { name: "Nós (3)" }).waitFor();
    await list.getByText("3 nós e 2 relações no recorte, os mesmos do mapa.").waitFor();
    assert.equal(await page.locator(".palco").getAttribute("aria-hidden"), "true");
    // a seleção do mapa é a mesma da lista
    const apiItem = list.getByRole("button", { name: /^API pública conceito · ativo/ });
    assert.equal(await apiItem.getAttribute("aria-current"), "true");
    // abrir um nó: Enter seleciona, "Abrir detalhes" leva o foco ao inspector, onde está a fonte
    const service = list.getByRole("button", { name: /^Serviço de pedidos conceito · ativo · Sem domínio · 2 relações · 1 fonte/ });
    await service.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, SERVICE);
    assert.equal(await service.getAttribute("aria-current"), "true");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Abrir detalhes de Serviço de pedidos");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "grafo-inspector");
    const inspector = page.locator(".grafo-inspector");
    await inspector.getByRole("heading", { name: "Serviço de pedidos", level: 2 }).waitFor();
    const excerpt = inspector.getByRole("button", { name: "Ver trecho" });
    await excerpt.focus();
    await page.keyboard.press("Enter");
    await inspector.locator(".estado-fonte").waitFor();
    // abrir uma relação pela lista, com tipo e status em texto
    const edge = list.getByRole("button", { name: /^API pública → depende de → Serviço de pedidos categoria: dependência · ativo/ });
    await edge.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes("sel=concept:api|depends-on|concept:servico"));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await inspector.getByText("relação", { exact: true }).waitFor();
    // mudar o filtro atualiza a lista e mantém a seleção
    await page.locator(".grafo-lateral").getByRole("button", { name: "Limpar filtros" }).click();
    await list.getByRole("heading", { name: "Nós (4)" }).waitFor();
    assert.equal(await edge.getAttribute("aria-current"), "true");
    // de volta ao mapa: mesma seleção
    await page.getByRole("tab", { name: "Mapa" }).click();
    await page.waitForFunction(() => !location.hash.includes("vista="));
    await list.waitFor({ state: "hidden" });
    assert.match(await hashOf(page), /sel=concept:api\|depends-on\|concept:servico/);
    assert.equal(await page.locator(".palco").getAttribute("aria-hidden"), null);
    await context.close();
  }
  {
    // zoom de 200% num monitor de 1280 px: 640 px CSS; a lista pagina sem esconder o total e sem rolagem lateral
    const context = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${origin}/#/p/grafo-inv-volume/graph?vista=lista`);
    const list = page.getByRole("region", { name: "Lista do recorte" });
    await list.getByRole("heading", { name: "Nós (60)" }).waitFor();
    await list.getByText("Mostrando 50 de 60.").waitFor();
    assert.equal(await list.locator(".lista-grafo").first().locator("li").count(), 50);
    await list.getByRole("button", { name: "Mostrar mais 10" }).click();
    assert.equal(await list.locator(".lista-grafo").first().locator("li").count(), 60);
    assert.equal(await list.getByText(/^Mostrando/).count(), 0);
    assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), "lista sem rolagem lateral a 200%");
    await context.close();
  }
  console.log("OK • GRA-04: Mapa | Lista por teclado com a mesma seleção; nó, relação e fonte pelo inspector; filtro atualiza a lista; paginação com total; movimento reduzido e 200%");

  // ---------------------------------------------------------------- GRA-05: validade, confiança, fonte e prazo
  for (const [label, options] of [
    ["escuro", { colorScheme: "dark" }],
    ["claro, sem cores", { colorScheme: "light", forcedColors: "active" }],
  ]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    if (label !== "escuro") await context.addInitScript(() => localStorage.setItem("baak.tema", "papel"));
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const trustUrl = `${origin}/#/p/${trust}/`;
    const facts = page.locator(".grafo-inspector .fatos-revisao");
    // suspeita por vizinho: o dependente aponta a origem que mudou, sem dizer que a própria fonte mudou
    await page.goto(trustUrl + "graph?sel=concept:dependente");
    await facts.getByText("suspeito: algo mudou desde a validação").waitFor();
    assert.deepEqual(await facts.locator("dt").allTextContents(), ["Validade", "Período", "Confiança", "Fonte", "Última revisão", "Próxima revisão"]);
    const reasons = facts.getByRole("list", { name: "Motivos da suspeita" });
    assert.deepEqual(await reasons.locator(".motivo-tipo").allTextContents(), ["Vizinho mudou:"]);
    await reasons.getByText("(a fonte dele mudou)").waitFor();
    assert.ok(await reasons.getByText("Vizinho mudou:").isVisible(), `motivo visível (${label})`);
    // suspeita pela fonte: a origem diz qual fonte mudou e leva a ela
    await reasons.getByRole("button", { name: "Origem da regra" }).click();
    await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("sel") === "concept:origem");
    assert.deepEqual(await facts.getByRole("list", { name: "Motivos da suspeita" }).locator(".motivo-tipo").allTextContents(), ["Fonte mudou:"]);
    await facts.getByText("a fonte .:regra.txt mudou desde a validação").waitFor();
    await facts.getByText("1 fonte registrada").waitFor();
    await facts.getByRole("button", { name: "Ver fontes" }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Ver trecho");
    await page.keyboard.press("Enter");
    await page.locator(".grafo-inspector .estado-fonte").getByText("alterada").waitFor();
    // a relação propagada também separa os motivos e diz que não tem fonte própria
    await page.goto(trustUrl + `graph?sel=${encodeURIComponent("concept:dependente|depends-on|concept:origem")}`);
    await facts.getByText("sem fontes registradas").waitFor();
    assert.deepEqual(await facts.getByRole("list", { name: "Motivos da suspeita" }).locator(".motivo-tipo").allTextContents(), ["Vizinho mudou:"]);
    // a legenda da lente Confiança explica o que a cor mede, sem decidir a validade
    await page.locator(".grafo-lateral").getByLabel("Lente").selectOption("confianca");
    await page.locator(".grafo-lateral").getByText(/^A cor combina status e nível de consolidação; não diz por que/).waitFor();
    // o canvas associado separa os motivos e leva às fontes de cada nó no grafo
    await page.goto(trustUrl + `canvas/${trustCanvas}`);
    await page.locator("#apoio-suspeito summary").click();
    const evidence = page.getByRole("link", { name: "Ver fontes no grafo: Origem da regra" });
    assert.equal(decodeURIComponent(await evidence.getAttribute("href")), `#/p/${trust}/graph?sel=concept:origem`);
    const support = page.locator("#apoio-suspeito");
    await support.getByText("a fonte .:regra.txt mudou desde a validação").waitFor();
    assert.deepEqual((await support.locator(".motivo-tipo").allTextContents()).sort(), ["Fonte mudou:", "Vizinho mudou:"]);
    // a fila separa os dois motivos e o prazo
    await page.goto(trustUrl + "pending");
    const queue = page.locator(".lista");
    await queue.getByText("Fonte mudou:").first().waitFor();
    assert.equal(await queue.getByText("Fonte mudou:").count(), 1);
    assert.equal(await queue.getByText("Vizinho mudou:").count(), 2);
    await queue.getByText(/^próxima revisão /).first().waitFor();
    await context.close();
  }
  console.log("OK • GRA-05: fonte mudou × vizinho mudou no nó, na relação, no canvas e na fila; caminho à fonte; validade, confiança, fonte e prazos separados; tema escuro, claro e cores forçadas");


  // ---------------------------------------------------------------- GRA-06: link da visão e visões guardadas locais
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    // parâmetro estranho e id inexistente ficam fora do link; modo, filtros e seleção válidos ficam
    await page.goto(projectUrl + `graph?tipos=concept&sel=${encodeURIComponent(API)}&modo=impacto&sentido=dependencias&lente=confianca&intruso=1&recolhidos=concept:nao-existe`);
    const bar = page.getByRole("region", { name: "Contexto da investigação" });
    await bar.getByText("Do que “API pública” depende?").waitFor();
    await page.locator(".grafo-barra").getByRole("button", { name: "Copiar link desta visão" }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(link.startsWith(`${origin}/#/p/${project}/graph?`), link);
    const q = new URLSearchParams(link.split("?")[1]);
    assert.deepEqual(Object.fromEntries(q), { tipos: "concept", lente: "confianca", sel: API, modo: "impacto", sentido: "dependencias", de: API });
    assert.ok(!/@|intruso|nao-existe|token|senha/.test(decodeURIComponent(link)), link);
    // o link reabre a mesma visão em outra aba
    const other = await context.newPage();
    await other.goto(link);
    await other.getByRole("region", { name: "Contexto da investigação" }).getByText("Do que “API pública” depende?").waitFor();
    await other.close();
    // seleção que não existe sai do link (e com ela o modo que dependia dela)
    await page.goto(projectUrl + "graph?tipos=concept&sel=concept:sumiu&modo=impacto");
    await page.getByText("Não está no grafo: concept:sumiu").waitFor();
    await page.locator(".grafo-barra").getByRole("button", { name: "Copiar link desta visão" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${origin}/#/p/${project}/graph?tipos=concept`);
    // guardar a visão neste navegador e reabrir; outro projeto não a vê
    await page.goto(projectUrl + `graph?tipos=concept&sel=${encodeURIComponent(SERVICE)}&layout=concentrico`);
    const sidebar = page.locator(".grafo-lateral");
    await sidebar.locator("#sec-visoes > summary").click();
    await sidebar.getByText("Ficam só neste navegador e neste projeto; não são compartilhadas.", { exact: false }).waitFor();
    await sidebar.getByRole("textbox", { name: "Nome da visão" }).fill("Serviço em concêntrico");
    await sidebar.getByRole("button", { name: "Guardar esta visão" }).click();
    const saved = sidebar.getByRole("list", { name: "Visões guardadas" });
    await saved.getByRole("button", { name: /Serviço em concêntrico ainda não reaberta/ }).waitFor();
    const stored = await page.evaluate((p) => JSON.parse(localStorage.getItem(`baak.grafo:visoes:${p}`)), project);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].query.includes("token"), false);
    await page.goto(projectUrl + "graph");
    await page.reload();
    await sidebar.getByRole("list", { name: "Visões guardadas" }).getByRole("button", { name: /^Serviço em concêntrico/ }).click();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("sel") === id, SERVICE);
    const p = await params(page);
    assert.equal(p.get("tipos"), "concept");
    assert.equal(p.get("layout"), "concentrico");
    await saved.getByRole("button", { name: /reaberta 1 vez/ }).waitFor();
    await page.goto(`${origin}/#/p/grafo-inv-volume/graph`);
    // a seção lembra que estava aberta (preferência do navegador)
    await sidebar.locator("#sec-visoes[open]").waitFor();
    await sidebar.getByText("Nenhuma visão guardada neste navegador.").waitFor();
    await page.goto(projectUrl + "graph");
    await sidebar.getByRole("button", { name: "Remover a visão Serviço em concêntrico" }).click();
    await sidebar.getByText("Nenhuma visão guardada neste navegador.").waitFor();
    await context.close();
  }
  console.log("OK • GRA-06: link desta visão só com chaves do grafo e ids válidos, reabre modo, filtros e seleção; visões guardadas só neste navegador e projeto, com contagem de reaberturas");
  {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(6000);
    await page.goto(projectUrl + "graph?sel=" + encodeURIComponent(API));
    await page.locator(".invest-open").click();
    const tray = page.locator(".invest-tools");
    await tray.getByText("Adicionar foco").click();
    await tray.getByText("Comparar").click();
    await tray.getByText("Guardar base").click();
    await tray.getByText(/0 novos.*0 alterados.*0 removidos/).waitFor();
    await tray.getByText("Recolher").click();
    await page.locator(".vista-alternar").getByText("Lista").click();
    const checks=page.locator('input[aria-label^="Incluir no recorte"]');
    await checks.first().waitFor();
    assert.equal(await checks.evaluateAll(rows=>rows.filter(r=>r.checked).length),1);
    await page.locator('input[aria-label^="Incluir no recorte"]:not(:checked)').first().check();
    await page.reload();
    await page.locator(".invest-open").getByText(/2/).waitFor();
    assert.equal(JSON.parse((await params(page)).get("recorte")).length,2);
    await tray.getByText("Limpar").click();
    await page.locator(".vista-alternar").getByText("Mapa").click();
    await tray.getByText("Laço",{exact:true}).click();
    const box=await page.locator(".invest-lasso").boundingBox();
    const {x,y,width:w,height:h}=box;
    await page.mouse.move(x+5,y+5);
    await page.mouse.down();
    for (const [dx,dy] of [[w-5,5],[w-5,h-5],[5,h-5],[5,5]]) await page.mouse.move(x+dx,y+dy,{steps:8});
    await page.mouse.up();
    await tray.getByText(/objetos.*relações/).waitFor();
    await page.close();
    console.log("OK • Recorte, comparação, persistência, lista e laço");
  }
  // panorama: de longe, o mapa mostra comunidades calculadas; o índice traz o mesmo em texto e alimenta o recorte
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(6000);
    await page.goto(projectUrl + "graph");
    const index = page.locator(".pano-indice");
    await index.locator("> summary").getByText("Comunidades · 1").waitFor();
    const name = page.locator(".pano-nome");
    const opacity = () => page.locator(".pano-nomes").evaluate((el) => Number(el.style.opacity));
    assert.equal(await opacity(), 0, "de perto, os nomes dos nós bastam");
    const out = page.locator(".controles").getByRole("button", { name: "Afastar" });
    for (let i = 0; i < 12 && (await opacity()) < 1; i++) {
      await out.click();
      await sleep(260);
    }
    assert.equal(await opacity(), 1);
    assert.match(await name.innerText(), /4/);
    await name.click();
    await sleep(700);
    assert.ok((await opacity()) < 1, "escolher a comunidade aproxima até os nós ficarem legíveis");
    await index.locator("> summary").click();
    await index.getByText("Não são relações gravadas").waitFor();
    await index.getByRole("button", { name: /^Levar ao recorte/ }).click();
    assert.equal(await index.getAttribute("open"), null);
    await page.locator(".invest-open").getByText(/4/).waitFor();
    await index.locator("> summary").click();
    await index.getByRole("checkbox").uncheck();
    assert.equal(await page.locator(".pano-nomes").count(), 0);
    await index.getByRole("checkbox").check();
    await page.keyboard.press("Escape");
    assert.equal(await index.getAttribute("open"), null);
    await page.goto(`${origin}/#/p/${volume}/graph`);
    await index.locator("> summary").click();
    await index.getByText("Sem ligação nesta visão · 60").waitFor();
    await page.close();
    console.log("OK • Panorama: comunidades de longe, aproximação, índice, recorte, preferência e objetos soltos");
  }
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

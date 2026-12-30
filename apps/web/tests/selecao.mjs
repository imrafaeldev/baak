// visualizador/selecao (F7, previa-do-objeto-entre-telas): a menção a um nó no Canvas, na Spec e na Change abre a
// prévia do objeto no lugar; a seleção vive na URL (sel, fixo); ir ao Grafo e voltar restaura a leitura com a prévia
// e o foco na menção; teclado e celular; objeto ausente; nada de Trabalho, vínculo ou Change criado no percurso.
// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-selecao-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "selecao";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
});
const API = "endpoint:catalogo-de-projetos";
const UI = "module:seletor-web";
const RULE = "business-rule:nomes-antes-dos-totais";
const results = [];
const ok = (msg) => results.push(msg);

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "selecao" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "endpoint", id: API, title: "Catálogo de projetos", summary: "GET /api/projects: resumo com contadores; light=true omite os totais.", sources: conv },
      { op: "create_node", type: "module", id: UI, title: "Seletor web", summary: "Lista os projetos e acrescenta os totais quando chegam.", sources: conv },
      { op: "create_node", type: "business-rule", id: RULE, title: "Exibir nomes antes dos totais", summary: "A lista fica utilizável antes de os contadores chegarem.", sources: conv },
      { op: "link", from: UI, type: "consumes", to: API, description: "o seletor consulta o catálogo" },
      { op: "link", from: UI, type: "applies-rule", to: RULE, description: "o seletor mostra os nomes primeiro" },
    ],
  });
  const filler = Array.from({ length: 30 }, (_, i) => `Parágrafo ${i + 1} sobre como o seletor carrega a lista e espera os totais.`).join("\n\n");
  const canvas = JSON.parse(run(["canvas", "create", "--from-json", "-"], {
    titulo: "Como o seletor carrega os projetos", versao: 1, nos: [API, UI], fontes: ["conversa:selecao"],
    blocos: [{ id: "intro", tipo: "markdown", texto: filler }],
    secoes: [{
      id: "ligacao", titulo: "Quem consulta o catálogo",
      blocos: [{ id: "cartoes", tipo: "cartoes", itens: [
        { titulo: "Resumo completo", texto: "A operação que devolve os totais.", no: API },
        { titulo: "Quem lê", texto: "O seletor web.", no: UI },
      ] }],
    }],
  }).toString()).id;
  // uma Change que cita a regra, concluída para que a spec vigente também a cite
  const contract = {
    esquema: 1, id: "nomes-primeiro", titulo: "Nomes antes dos totais", objetivo: "Fixture da prévia", escopo: ["Teste"], naoObjetivos: ["Produção"],
    design: "Fixture", decisoes: [], dependencias: [],
    deltas: [{
      id: "d1", capacidade: "seletor/lista", operacao: "adicionar", requisito: "nomes-primeiro", nome: "Nomes primeiro",
      conteudo: { enunciado: "O seletor DEVE mostrar os nomes antes dos totais.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN os totais atrasam", "THEN os nomes já aparecem"] }], nos: [RULE, API], fontes: [], depende: [] },
    }],
    tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: ["seletor/lista#nomes-primeiro#c1"], escopo: ["x"], criterios: ["y"] }],
  };
  run(["change", "create", "--from", "-"], contract);
  run(["change", "start", "nomes-primeiro", "--revision", "1"]);
  run(["change", "archive", "nomes-primeiro", "--revision", "1"]);

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const apiJson = async (path) => (await fetch(`${origin}/api/projects/${project}${path}`)).json();
  const tasksBefore = await apiJson("/tasks");
  const changesBefore = (await apiJson("/changes")).length;

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const hash = (page) => page.evaluate(() => decodeURIComponent(location.hash));
  const params = async (page) => new URLSearchParams((await hash(page)).split("?")[1] ?? "");
  const canvasUrl = `${origin}/#/p/${project}/canvas/${canvas}`;
  const preview = (page) => page.locator("[data-previa]");
  const card = (page, id) => page.locator(`[data-previa] [data-objeto="${id}"]`);

  // ---------------------------------------------------------------- desktop: Canvas, fixar, Grafo e volta
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(canvasUrl);
    const mention = page.locator(`#secao-ligacao a.no-link[data-no="${API}"]`);
    await mention.scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => scrollY);
    assert.ok(y > 200, `a menção fica abaixo da dobra (${y})`);
    await mention.click();
    await card(page, API).locator(".po-cabeca h3").waitFor();
    assert.equal((await params(page)).get("sel"), API);
    assert.match(await hash(page), new RegExp(`^#/p/${project}/canvas/`), "continua no Canvas");
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - y) < 4, "a leitura fica na mesma posição");
    // relação lida a partir do catálogo: o seletor o consome → "é consumido por"
    await card(page, API).locator("li[data-leitura='inversa']").first().waitFor();
    assert.match(await card(page, API).locator(".po-relacoes").textContent(), /é consumido por\s*Seletor web/);
    await card(page, API).locator(".painel-contexto").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.closest("[data-objeto]")?.getAttribute("data-objeto")), API, "o foco vai para a prévia");
    ok("previa-no-lugar#canvas: prévia no lugar, sel na URL, posição mantida, relação pela inversa, quem cita");

    // fixar A, selecionar B; desafixar
    await card(page, API).getByRole("button", { name: "Fixar" }).click();
    await page.waitForFunction((id) => new URLSearchParams(location.hash.split("?")[1]).get("fixo") === id, API);
    await page.locator(`#secao-ligacao a.no-link[data-no="${UI}"]`).click();
    await card(page, UI).locator(".po-cabeca h3").waitFor();
    let q = await params(page);
    assert.equal(q.get("fixo"), API);
    assert.equal(q.get("sel"), UI);
    assert.equal(await preview(page).locator("[data-objeto]").count(), 2);
    ok("fixar-objeto#fixar: A fixado e B selecionado juntos, fixo=A e sel=B na URL");
    await card(page, API).getByRole("button", { name: "Desafixar" }).first().click();
    await page.waitForFunction(() => !new URLSearchParams(location.hash.split("?")[1]).has("fixo"));
    assert.equal(await preview(page).locator("[data-objeto]").count(), 1);
    assert.equal(await card(page, UI).count(), 1);
    ok("fixar-objeto#desafixar: só B fica e fixo sai da URL");

    // ir ao Grafo pela prévia e voltar: prévia reaberta e foco na menção de origem
    const yBefore = await page.evaluate(() => scrollY);
    await card(page, UI).getByRole("link", { name: "Abrir no Grafo" }).click();
    await page.waitForFunction(() => location.hash.includes("/graph"));
    assert.equal((await params(page)).get("sel"), UI);
    await page.goBack();
    await page.waitForFunction(() => location.hash.includes("/canvas/"));
    await card(page, UI).locator(".po-cabeca h3").waitFor();
    await page.waitForFunction((id) => document.activeElement?.getAttribute("data-no") === id, UI);
    assert.equal(await page.evaluate(() => document.activeElement?.closest("#secao-ligacao") != null), true, "foco na menção do corpo");
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - yBefore) < 60, "volta ao mesmo trecho");
    ok("retorno-ao-trecho#grafo-e-volta: Grafo e Voltar restauram trecho, sel e foco na menção");

    // Ctrl+clique mantém o link (não abre prévia nesta aba)
    const popup = context.waitForEvent("page");
    await page.locator(`#secao-ligacao a.no-link[data-no="${API}"]`).click({ modifiers: ["Control"] });
    await (await popup).close();
    assert.equal((await params(page)).get("sel"), UI, "Ctrl+clique não troca a seleção");
    await context.close();
  }

  // ---------------------------------------------------------------- link compartilhado e objeto ausente
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${canvasUrl}?sel=${encodeURIComponent(API)}`);
    await card(page, API).locator(".po-cabeca h3").waitFor();
    await page.goto(`${canvasUrl}?sel=${encodeURIComponent("concept:nao-existe")}`);
    const absent = page.locator('[data-previa] [data-objeto="concept:nao-existe"][data-estado]');
    await absent.waitFor();
    assert.equal(await absent.getAttribute("data-estado"), "ausente");
    assert.match(await absent.textContent(), /não está mais no grafo/);
    assert.ok(await page.locator("#secao-ligacao").isVisible(), "a leitura continua");
    ok("retorno-ao-trecho#link: sel na URL abre a prévia; id inexistente mostra o aviso");
    ok("previa-no-lugar#ausente: objeto fora do grafo avisado e leitura utilizável");
    await context.close();
  }

  // ---------------------------------------------------------------- Spec e Change
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    for (const [route, label] of [[`specs/seletor/lista`, "spec"], [`changes/nomes-primeiro`, "change"]]) {
      await page.goto(`${origin}/#/p/${project}/${route}`);
      const mention = page.locator(`main a.no-link[data-no="${RULE}"]`).first();
      await mention.click();
      await card(page, RULE).locator(".po-cabeca h3").waitFor();
      assert.ok((await hash(page)).includes(route), `${label}: continua na tela`);
      assert.equal((await params(page)).get("sel"), RULE);
    }
    ok("previa-no-lugar#spec-e-change: a mesma prévia abre na Spec e na Change sem trocar de tela");
    await context.close();
  }

  // ---------------------------------------------------------------- teclado e celular
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(canvasUrl);
    const mention = page.locator(`#secao-ligacao a.no-link[data-no="${API}"]`);
    await mention.scrollIntoViewIfNeeded();
    await mention.focus();
    await page.keyboard.press("Enter");
    await card(page, API).locator(".po-cabeca h3").waitFor();
    assert.equal(await preview(page).getAttribute("role"), "dialog");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "sem rolagem horizontal em 390 px");
    await page.keyboard.press("Escape");
    await preview(page).waitFor({ state: "detached" });
    assert.ok(!(await params(page)).has("sel"));
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-no")), API, "foco volta à menção");
    ok("previa-no-lugar#teclado-celular: Enter abre a folha em 390 px, Esc fecha e devolve o foco à menção");
    await context.close();
  }

  // ---------------------------------------------------------------- sem Trabalho
  assert.deepEqual(await apiJson("/tasks"), tasksBefore, "nenhum Trabalho criado");
  assert.equal((await apiJson("/changes")).length, changesBefore, "nenhuma Change criada");
  ok("retorno-ao-trecho#sem-trabalho: percurso sem criar Trabalho, vínculo ou Change e sem copiar ids");

  for (const r of results) console.log("OK •", r);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

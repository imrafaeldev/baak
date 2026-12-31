// Análises do mapa: perguntar, rastro dos agentes, conexões que faltam, e se, mapa no tempo, vizinhança, bússola, nós
// dominantes, cores por busca, ações em lote e o mapa que fica como a pessoa deixou. Run from the repository root after
// building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-grafo-analises-"));
const file = join(temp, "test.db");
const db = ["--database-url", "sqlite:" + file];
const baak = "target/debug/baak";
const project = "analises";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const graphUrl = `${origin}/#/p/${project}/graph`;
const DAY = 86_400_000;
const iso = (days) => new Date(Date.now() - days * DAY).toISOString().replace(/\.\d+Z$/, "Z");

// ------------------------------------------------------------------ cenário
const HUB = "service:gateway";
const GROUPS = [
  { domain: "pagamentos", type: "service", word: "cobrança", titles: ["Cobrança recorrente", "Cobrança avulsa", "Estorno de cobrança", "Conciliação bancária", "Repasse ao lojista", "Boleto registrado", "Cobrança por cartão", "Antifraude de cobrança"], text: "Fecha a fatura mensal e a liquidação do contrato na cobrança." },
  { domain: "assinaturas", type: "module", word: "plano", titles: ["Renovação de plano", "Troca de plano", "Período de teste", "Cancelamento de plano", "Cupom de plano", "Aviso de renovação", "Carência do plano", "Histórico de plano"], text: "Gera a fatura mensal e a liquidação do contrato no plano." },
  { domain: "entregas", type: "concept", word: "rota", titles: ["Rota do entregador", "Janela de entrega", "Rastreio do pacote", "Ponto de coleta", "Reentrega", "Frete por região", "Prova de entrega", "Capacidade do veículo"], text: "Planeja rota, veículo e janela do pacote." },
];
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
const idOf = (g, i) => `${GROUPS[g].type}:${slug(GROUPS[g].titles[i])}`;
const conv = [{ kind: "conversation", reference: "grafo-analises" }];
const DECISION = "decision:cobrar-antes-de-entregar";
const LONER = "concept:glossario-antigo";
const record = (session, task, operations) =>
  execFileSync(baak, ["record", "--from-json", "-", ...db, "--project", project, "--by", "agente-teste", "--session", session, "--task", task], {
    input: JSON.stringify({ operations }), stdio: ["pipe", "pipe", "inherit"],
  });

function build() {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const setup = new DatabaseSync(file);
  const schema = JSON.parse(setup.prepare("SELECT schema_json FROM projects WHERE name = ?").get(project).schema_json);
  schema.domains = ["pagamentos", "assinaturas", "entregas", "plataforma"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), description: `Tudo de ${id}.` }));
  setup.prepare("UPDATE projects SET schema_json = ? WHERE name = ?").run(JSON.stringify(schema), project);
  setup.close();
  const nodes = GROUPS.flatMap((g, gi) => g.titles.map((title, i) => ({
    op: "create_node", type: g.type, id: idOf(gi, i), title, summary: g.text, domain: g.domain, sources: conv,
  })));
  record("sessao-base", "montagem", [
    ...nodes,
    // cada grupo é uma roda com raios; todos passam pelo gateway
    ...GROUPS.flatMap((g, gi) => g.titles.flatMap((_, i) => [
      { op: "link", from: idOf(gi, i), type: "related-to", to: idOf(gi, (i + 1) % 8), description: "mesmo assunto" },
      ...(i > 1 && i < 7 ? [{ op: "link", from: idOf(gi, i), type: "part-of", to: idOf(gi, 0), description: "faz parte" }] : []),
    ])),
  ]);
  record("sessao-ligacoes", "malha", [
    { op: "create_node", type: "service", id: HUB, title: "Gateway", summary: "Entrada de todas as chamadas.", domain: "plataforma", sources: conv },
    ...GROUPS.flatMap((g, gi) => g.titles.map((_, i) => ({ op: "link", from: HUB, type: "calls", to: idOf(gi, i), description: "encaminha a chamada" }))),
    { op: "link", from: idOf(0, 0), type: "depends-on", to: idOf(2, 0), description: "cobra depois da rota" },
    { op: "create_node", type: "decision", id: DECISION, title: "Cobrar antes de entregar", summary: "A cobrança vem antes da rota.", domain: "pagamentos", sources: conv },
    { op: "link", from: idOf(0, 0), type: "decided-by", to: DECISION, description: "segue a decisão" },
    { op: "create_node", type: "concept", id: LONER, title: "Glossário antigo", summary: "Termos soltos.", sources: conv, isolatedAllowed: "teste" },
  ]);
  // o tempo que o cenário precisa: criação espalhada em 90 dias, uma decisão vencida e a leitura de uma sessão
  const sql = new DatabaseSync(file);
  const age = (id, days, extra = {}) => {
    for (const table of ["nodes", "edges"]) {
      const row = sql.prepare(`SELECT body FROM ${table} WHERE project = ? AND id = ?`).get(project, id);
      if (!row) continue;
      const body = JSON.parse(row.body);
      Object.assign(body.cycle, { createdAt: iso(days), validatedAt: iso(days) }, extra);
      const created = table === "nodes" ? ", created_at = ?" : "";
      sql.prepare(`UPDATE ${table} SET body = ?, next_review_at = ?${created} WHERE project = ? AND id = ?`)
        .run(...[JSON.stringify(body), body.cycle.nextReviewAt, ...(created ? [iso(days)] : []), project, id]);
    }
  };
  for (const [g, days] of [[0, 90], [1, 45], [2, 10]]) for (let i = 0; i < 8; i++) age(idOf(g, i), days - i, { nextReviewAt: iso(-30) });
  age(HUB, 90, { nextReviewAt: iso(-30) });
  age(LONER, 80, { nextReviewAt: iso(-30) });
  age(DECISION, 60, { nextReviewAt: iso(20) });
  // a relação nasce com o mais novo dos dois lados
  const born = (id) => JSON.parse(sql.prepare("SELECT body FROM nodes WHERE project = ? AND id = ?").get(project, id).body).cycle.createdAt;
  for (const { id, from_id, to_id } of sql.prepare("SELECT id, from_id, to_id FROM edges WHERE project = ?").all(project)) {
    const at = [born(from_id), born(to_id)].sort()[1];
    age(id, (Date.now() - Date.parse(at)) / DAY, { nextReviewAt: iso(-30) });
  }
  const today = iso(0).slice(0, 10);
  const read = [HUB, idOf(0, 0), idOf(0, 1), DECISION];
  for (const id of read) {
    sql.prepare("INSERT INTO usage_session_reads VALUES (?, 'sessao-leitura', ?, ?)").run(project, id, today);
    sql.prepare("INSERT INTO usage_counts VALUES (?, ?, 'item', ?, 'read', 1)").run(project, today, id);
  }
  sql.prepare("INSERT INTO usage_counts VALUES (?, ?, 'gap', 'chargeback', 'search', 4)").run(project, today);
  sql.close();
}

async function serve() {
  const child = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  return child;
}

let server;
let browser;
try {
  build();
  server = await serve();
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const failures = [];
  const open = async (query = "", { language, ...options } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"], ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => failures.push(e.message));
    if (language) await page.addInitScript((l) => localStorage.setItem("baak.locale", l), language);
    await page.goto(query.startsWith("http") ? query : `${graphUrl}${query}`);
    await ready(page);
    return page;
  };
  const ready = (page) => page.waitForFunction(() => document.querySelector(".grafo-mapa")?.dataset.layout === "pronto");
  const params = async (page) => new URLSearchParams((await page.evaluate(() => location.hash)).split("?")[1] ?? "");
  /** Lê o mapa vivo: `fn` recebe o motor (views/graph/engine.ts) e o argumento. */
  const map = (page, fn, arg) => page.evaluate(([code, x]) => new Function("map", "x", `return (${code})(map, x)`)(document.querySelector(".grafo-mapa").graphEngine, x), [fn.toString(), arg]);
  const positions = (page) => map(page, (map) => Object.fromEntries([...map.els.nodes.values()].map((n) => [n.id, [Math.round(n.x), Math.round(n.y)]])));
  const withClass = (page, cls) => map(page, (map, c) => map.els.withClass(c).map((e) => e.id).sort(), cls);
  const menu = async (page, name) => {
    // as análises ficam recolhidas na lateral até alguém procurar por elas
    const group = page.locator(".grafo-lateral #sec-analises");
    if (!(await group.evaluate((d) => d.open))) await group.locator("summary").first().click();
    await page.locator(".grafo-lateral").getByRole("button", { name, exact: true }).click();
  };
  const panel = (page) => page.locator(".analise");
  /** o que a análise acendeu está à vista, fora do que o painel cobre */
  const uncovered = async (page, ids) => {
    await page.waitForTimeout(500);
    const hidden = await page.evaluate((wanted) => {
      const box = document.querySelector(".grafo-mapa");
      const at = box.getBoundingClientRect();
      const over = document.querySelector(".analise").getBoundingClientRect();
      return wanted.filter((id) => {
        const p = box.graphEngine.screenPosition(id);
        const [x, y] = [p.x + at.left, p.y + at.top];
        return x < at.left || x > at.right || y < at.top || y > at.bottom || (x > over.left && x < over.right && y > over.top && y < over.bottom);
      });
    }, ids);
    assert.deepEqual(hidden, [], "o painel cobre o que a análise acendeu");
  };
  const revision = async () => (await fetch(`${origin}/api/projects/${project}/graph`).then((r) => r.json())).revision;
  const before = await revision();
  const G0 = GROUPS[0].titles.map((_, i) => idOf(0, i));
  const G2 = GROUPS[2].titles.map((_, i) => idOf(2, i));

  const scenarios = {
    // ---------------------------------------------------------------- perguntar e levar ao recorte
    async pergunta() {
      const page = await open();
      await menu(page, "Perguntar ao mapa");
      const box = panel(page);
      const field = box.getByLabel("Pergunta ao mapa");
      assert.ok(await field.evaluate((el) => el === document.activeElement), "o campo recebe o foco");
      await box.getByRole("button", { name: "decisões vencidas" }).click();
      await box.getByText("1 objeto", { exact: true }).waitFor();
      assert.equal((await params(page)).get("pergunta"), "decisões vencidas");
      assert.deepEqual(await box.getByRole("list", { name: "O que entendi" }).getByRole("listitem").allTextContents(), ["vencido", "decisão"]);
      await field.fill("serviços ligados ao gateway xpto");
      await field.press("Enter");
      await box.getByText("Ficou de fora:").waitFor();
      assert.match(await box.locator(".analise-fora").textContent(), /xpto/);
      await field.fill("serviços ligados ao gateway");
      await field.press("Enter");
      await box.getByText("8 objetos", { exact: true }).waitFor();
      await uncovered(page, G0);
      await page.goBack();
      await page.waitForFunction(() => decodeURIComponent(location.hash).includes("xpto"));
      await page.goForward();
      // a resposta vira recorte e o painel dá lugar a ele
      await box.getByRole("button", { name: "Levar ao recorte" }).click();
      await box.waitFor({ state: "detached" });
      await page.locator(".invest-tools").getByText("Revisar todos").waitFor();
      return page;
    },
    // ---------------------------------------------------------------- ações em lote: só comandos, e só do que foi conferido
    async lote() {
      const page = await scenarios.pergunta();
      const tools = page.locator(".invest-tools");
      await tools.getByText("Revisar todos").click();
      const copy = tools.getByRole("button", { name: /^Copiar comandos/ }).first();
      assert.ok(await copy.isDisabled(), "nada vem marcado");
      await tools.getByLabel("Resultado de Cobrança avulsa").selectOption("unchanged");
      await tools.getByLabel("Resultado de Boleto registrado").selectOption("changed");
      await tools.getByLabel("Como você conferiu").fill("li o contrato");
      // alguém revisou um deles enquanto a tela estava aberta: fica de fora, com aviso
      execFileSync(baak, ["revalidate", ...db, "--project", project, "--by", "outra", idOf(0, 5), "--result", "unchanged", "--note", "conferi"], { stdio: "ignore" });
      await copy.click();
      await tools.getByText("1 comando copiado. Rode no terminal para gravar.").waitFor();
      assert.match(await tools.locator(".erro").textContent(), /Boleto registrado/);
      const command = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(command, /^baak revalidate/);
      assert.match(command, /cobranca-avulsa/);
      assert.doesNotMatch(command, /boleto/);
      await tools.getByText("Pedir uma Change").click();
      await tools.getByLabel("O que deve mudar").fill("Trocar o provedor de boleto");
      await tools.getByRole("button", { name: "Copiar pedido para o agente" }).click();
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes("Trocar o provedor de boleto"));
      await tools.getByText("Relacionar todos").click();
      await tools.getByLabel("Cada um dos outros").selectOption("depends-on");
      await tools.getByLabel("Destino").selectOption(idOf(0, 0));
      await tools.getByLabel("Por que se relacionam").fill("todas usam a cobrança recorrente");
      await tools.getByRole("button", { name: "Copiar comandos (7)" }).click();
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).split("\n").filter((l) => l.startsWith("baak link")).length === 7);
    },
    // ---------------------------------------------------------------- rastro dos agentes
    async rastro() {
      const page = await open();
      await menu(page, "Rastro dos agentes");
      const box = panel(page);
      await box.getByText("leu 0 · escreveu 63").waitFor();
      const used = box.locator("h3", { hasText: "Mais lidos e citados" });
      await used.waitFor();
      assert.equal(await used.locator("xpath=following-sibling::*[1]").getByRole("listitem").count(), 4, "só o que foi lido ou citado");
      await box.getByRole("button", { name: "sessão", exact: true }).click();
      await box.getByRole("heading", { name: "Leu · 4" }).waitFor();
      await page.waitForFunction(() => document.querySelector(".grafo-mapa").graphEngine.els.withClass("rastro-lido").length === 4);
      assert.deepEqual(await withClass(page, "rastro-lido"), [DECISION, HUB, idOf(0, 0), idOf(0, 1)].sort());
      await uncovered(page, [DECISION, HUB, idOf(0, 0), idOf(0, 1)]);
      await box.getByRole("button", { name: "Todas as sessões" }).click();
      await box.getByRole("button", { name: "Colorir pelo uso" }).click();
      await page.waitForFunction(() => location.hash.includes("lente=uso"));
      await box.getByRole("button", { name: "Ninguém leu: 23" }).click();
      await box.getByText("23 objetos", { exact: true }).waitFor();
      await menu(page, "Rastro dos agentes");
      await box.getByText("chargeback").waitFor();
      await box.getByRole("button", { name: "Criar nó" }).click();
      // o nó novo abre preenchível antes da cópia local
      await page.waitForFunction(() => [...document.querySelectorAll(".baak-sync input, .baak-sync textarea")].some((i) => i.value === "chargeback"));
    },
    // ---------------------------------------------------------------- conexões que faltam
    async pontes() {
      const page = await open("?analise=pontes");
      const box = panel(page);
      const item = box.locator(".analise-pontes > li");
      await item.first().waitFor();
      assert.equal(await item.count(), 1, "o gigante não conta como ligação e o par sem assunto comum não aparece");
      assert.match(await item.textContent(), /Em comum: .*fatura.*nenhuma ligação/);
      const edges = await map(page, (map) => map.els.edges.size);
      await item.getByRole("button", { name: "Ver no mapa" }).click();
      await page.waitForFunction(() => document.querySelector(".grafo-mapa").graphEngine.els.withClass("ponte").length === 1);
      assert.equal(await map(page, (map) => map.look(map.els.withClass("ponte")[0].id).style), "dashed");
      await page.locator(".resumo-status").getByText("65 relações").waitFor();
      await item.getByRole("button", { name: "Relacionar…" }).click();
      const editor = page.getByRole("dialog");
      await editor.waitFor();
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "detached" });
      await item.getByRole("button", { name: "Dispensar" }).click();
      await page.waitForFunction((n) => document.querySelector(".grafo-mapa").graphEngine.els.edges.size === n, edges);
      await page.reload();
      await box.getByText("Nenhum par parecido sem ligação nesta visão.").waitFor();
      await box.getByRole("button", { name: "Mostrar a dispensada" }).click();
      await item.first().waitFor();
    },
    // ---------------------------------------------------------------- e se, no mapa
    async ese() {
      const page = await open(`?sel=${encodeURIComponent(idOf(0, 0))}`);
      await menu(page, "E se…");
      const box = panel(page);
      await box.getByText("7 objetos sentem a mudança.").waitFor();
      await box.getByText("direto · Gateway chama Cobrança recorrente").waitFor();
      assert.equal((await params(page)).get("simular"), `remover:${idOf(0, 0)}`);
      assert.equal(await map(page, (map, id) => map.els.get(id).has("esmaecido"), HUB), false);
      assert.equal(await map(page, (map, id) => map.els.get(id).has("esmaecido"), G2[3]), true);
      await box.getByText("Mudar", { exact: true }).click();
      await page.waitForFunction(() => decodeURIComponent(location.hash).includes("simular=alterar:"));
      await box.getByText("Nada foi gravado.", { exact: false }).waitFor();
      await box.getByRole("button", { name: "Fechar análise" }).click();
      await page.waitForFunction(() => !location.hash.includes("simular="));
    },
    // ---------------------------------------------------------------- mapa no tempo
    async tempo() {
      const page = await open();
      const still = await positions(page);
      await menu(page, "Mapa no tempo");
      const bar = page.locator(".barra-tempo");
      await bar.getByText("27 de 27 objetos").waitFor();
      const slider = bar.getByLabel("Data do mapa");
      await slider.focus();
      await slider.press("Home");
      await page.waitForFunction(() => Number(document.querySelector(".grafo-mapa").dataset.ausentes) >= 25);
      assert.ok((await params(page)).get("em"), "a data vai para o link");
      const pan = () => map(page, (map) => { const { pan, zoom } = map.camera(); return [Math.round(pan.x), Math.round(pan.y), zoom.toFixed(3)]; });
      // a barra do tempo cobre parte do palco e o mapa se reenquadra: a medida só vale com a câmera parada
      await page.waitForTimeout(100);
      await page.waitForFunction(() => !document.querySelector(".grafo-mapa").graphEngine.moving);
      const camera = await pan();
      await bar.getByRole("button", { name: "Reproduzir" }).click();
      await page.waitForFunction(() => document.querySelector(".grafo-mapa").dataset.ausentes === "0", null, { timeout: 20000 });
      await bar.getByRole("button", { name: "Reproduzir" }).waitFor();
      assert.deepEqual(await positions(page), still, "ninguém sai do lugar");
      assert.deepEqual(await pan(), camera, "a câmera espera quem ainda vai surgir");
      await bar.getByRole("button", { name: "Sair do mapa no tempo" }).click();
      await bar.waitFor({ state: "detached" });
      // com data fixa, só o que já existia; a relação também tem data
      const day = iso(50).slice(0, 10);
      const dated = await open(`?em=${day}`);
      await dated.locator(".barra-tempo").getByText("11 de 27 objetos").waitFor();
      assert.equal(await map(dated, (map, id) => !map.look(id).hidden, G2[0]), false);
      assert.equal(await map(dated, (map, id) => !map.look(id).hidden, G0[0]), true);
    },
    // ---------------------------------------------------------------- vizinhança, bússola, dominantes e cores
    async alcance() {
      const page = await open(`?sel=${encodeURIComponent(idOf(0, 0))}`);
      const sidebar = page.locator(".grafo-lateral");
      await page.locator(".grafo-mapa").focus().catch(() => {});
      await sidebar.getByRole("radiogroup", { name: "Vizinhança" }).getByText("1", { exact: true }).click();
      await page.locator(".nota-alcance").getByText("Só a vizinhança de Cobrança recorrente, até 1 relação.").waitFor();
      await ready(page);
      const near = await map(page, (map) => [...map.els.nodes.keys()]);
      assert.ok(near.includes(HUB) && near.includes(DECISION) && !near.includes(G2[3]), `vizinhança de 1 salto: ${near}`);
      await sidebar.locator("#sec-visao").evaluate((el) => { el.open = true; });
      await page.locator("#g-layout").selectOption("bussola");
      await page.locator('.bussola-nomes [data-lado="sul"]').getByText("O que depende dele · 1").waitFor();
      await page.waitForTimeout(700);
      const at = await positions(page);
      const root = at[idOf(0, 0)];
      assert.ok(at[HUB][1] > root[1] + 40, "quem depende dele fica embaixo");
      assert.ok(at[DECISION][0] < root[0] - 40, "o que o sustenta fica à esquerda");
      await page.locator(".nota-alcance").getByRole("button", { name: "Ver o mapa inteiro" }).click();
      await page.waitForFunction(() => document.querySelector(".grafo-mapa").graphEngine.els.nodes.size === 27);
      assert.equal((await params(page)).get("layout"), null, "a bússola sai com a vizinhança");

      await sidebar.getByRole("switch", { name: "Sem os nós dominantes" }).click();
      await page.locator(".nota-alcance").getByText("Fora do mapa: Gateway").waitFor();
      assert.equal(await map(page, (map, id) => map.els.nodes.has(id), HUB), false);
      await page.locator(".nota-alcance").getByRole("button", { name: "Devolver" }).click();
      await page.waitForFunction((id) => document.querySelector(".grafo-mapa").graphEngine.els.nodes.has(id), HUB);

      await sidebar.locator("#sec-cores").evaluate((el) => { el.open = true; });
      const tint = (id) => map(page, (map, x) => map.look(x).fill, id);
      const plain = await tint(G2[2]);
      for (const term of ["cobrança", "plano"]) {
        await sidebar.getByLabel("Busca a colorir").fill(term);
        await sidebar.getByRole("button", { name: "Colorir", exact: true }).click();
        await sidebar.locator(".cores-busca .rot").getByText(term, { exact: true }).waitFor();
      }
      await page.waitForTimeout(200);
      const [charge, plan, other] = [await tint(G0[1]), await tint(idOf(1, 1)), await tint(G2[2])];
      assert.ok(charge !== plan && charge !== other && plan !== other, `cada busca tem a sua cor: ${[charge, plan, other]}`);
      assert.notEqual(plain, charge);
      assert.equal((await params(page)).get("cores"), "cobrança~plano");
    },
    // ---------------------------------------------------------------- o mapa fica como a pessoa deixou
    async lugar() {
      const page = await open();
      const at = await map(page, (map, id) => map.screenPosition(id), G2[4]);
      const box = await page.locator(".grafo-mapa").boundingBox();
      const near = await positions(page);
      await page.mouse.move(box.x + at.x, box.y + at.y);
      await page.waitForFunction(() => document.querySelector(".grafo-mapa").graphEngine.els.withClass("hover-fora").length > 0);
      await page.mouse.down();
      await page.mouse.move(box.x + at.x - 60, box.y + at.y + 30, { steps: 8 });
      await page.waitForTimeout(150);
      const pulled = await positions(page);
      assert.ok(G2.some((id) => id !== G2[4] && Math.hypot(pulled[id][0] - near[id][0], pulled[id][1] - near[id][1]) > 2), "os vizinhos acompanham o arraste");
      await page.mouse.up();
      await page.mouse.move(box.x + 20, box.y + box.height - 160);
      await page.waitForTimeout(900);
      const left = await positions(page);
      await page.reload();
      await ready(page);
      assert.deepEqual(await positions(page), left, "recarregar não mexe em ninguém");
      return left;
    },
    // ---------------------------------------------------------------- resumo por comunidade
    async resumo() {
      const page = await open();
      await page.getByText(/^Comunidades · 3$/).click();
      const summary = page.locator(".pano-resumo").first();
      await summary.locator("summary").click();
      await summary.getByText("Fala de:").waitFor();
      await summary.getByText(/têm fonte/).waitFor();
      await summary.getByRole("button", { name: "Explicar com IA" }).waitFor();
    },
    // ---------------------------------------------------------------- celular e inglês
    async celular() {
      const page = await open(`?analise=pergunta&pergunta=${encodeURIComponent("serviços ligados ao gateway")}`, { viewport: { width: 390, height: 844 }, hasTouch: true });
      await panel(page).getByText("8 objetos", { exact: true }).waitFor();
      await uncovered(page, G0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "sem rolagem horizontal");
      const english = await open(`?analise=pergunta&pergunta=${encodeURIComponent("expired decisions")}`, { language: "en-US" });
      await panel(english).getByText("1 object", { exact: true }).waitFor();
      await english.locator(".grafo-lateral").getByRole("button", { name: "Missing links" }).waitFor();
    },
  };
  // cada cenário tem o próprio contexto do navegador; `lote` escreve no projeto e fica para depois dos outros
  const { lote, lugar, ...reading } = scenarios;
  const run = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      e.message = `[${name}] ${e.message}`;
      throw e;
    }
  };
  const first = Object.entries({ ...reading, lugar });
  for (let i = 0; i < first.length; i += 3) await Promise.all(first.slice(i, i + 3).map(([name, fn]) => run(name, fn)));
  assert.equal(await revision(), before, "nenhuma análise grava no projeto");
  await run("lote", lote);
  assert.deepEqual(failures, [], "erros na página");
  console.log("OK • análises do mapa: perguntar, rastro dos agentes, conexões que faltam, e se e mapa no tempo; vizinhança e bússola; nós dominantes fora; cores por busca; lote só com comandos; resumo da comunidade; mapa onde a pessoa deixou; celular e inglês; nada gravado");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

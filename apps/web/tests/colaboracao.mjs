// Escala e colaboração (F11, escala-e-colaboracao): o Roadmap liga as Changes abertas que tocam o mesmo requisito e
// compara os deltas lado a lado; o Início agrupa os avisos de revisão pela Change e pelo arquivo de origem, com a
// contagem de consumidores (e o baak_pending também); um domínio acrescenta verbos equivalentes a um verbo comum sem
// redefinir os compartilhados; o Diário segue um requisito pela URL (igual ao baak_journal); e uma rodada do piloto fica
// registrada como medição com a revisão avaliada. Com BAAK_LATENCIA_NOS=<n> (padrão 2000), mede a latência inicial e com
// cache da prévia, do caminho e da consulta salva num projeto sintético e imprime a tabela de performance.md.
// Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-colaboracao-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "colab";
const results = [];
const ok = (msg) => results.push(msg);
const freePort = async () => {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  return port;
};
const addr = `127.0.0.1:${await freePort()}`;
const origin = `http://${addr}`;
const runIn = (proj, args, input) => execFileSync(baak, [...args, ...db, "--project", proj, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
  maxBuffer: 64 * 1024 * 1024,
});
const run = (args, input) => runIn(project, args, input);
const runJson = (args, input) => JSON.parse(run(args, input).toString());
const read = (args, proj = project) => JSON.parse(execFileSync(baak, [...args, ...db, "--project", proj], { stdio: ["pipe", "pipe", "pipe"] }).toString());
const API = "endpoint:catalogo-de-projetos";
const REQ = "catalogo/resposta#contadores";

const contract = (id, titulo, { cap = "catalogo/resposta", req = "contadores", enunciado, nos = [], escopo = ["x"] } = {}) => ({
  esquema: 1, id, titulo, objetivo: "Fixture", escopo: ["Teste"], naoObjetivos: ["Produção"], design: "Fixture", decisoes: [], dependencias: [],
  deltas: [{
    id: "d1", capacidade: cap, operacao: "adicionar", requisito: req, nome: "Contadores na resposta",
    conteudo: { enunciado: enunciado ?? "O catálogo DEVE devolver nodes e canvases.", cenarios: [{ id: "c1", nome: "Resposta", obrigatorio: true, passos: ["WHEN peço GET /api/projects", "THEN vêm os contadores"] }], nos, fontes: [], depende: [] },
  }],
  tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: [`${cap}#${req}#c1`], escopo, criterios: ["y"] }],
});

/** Uma sessão MCP por stdio: initialize e uma ou mais tools/call. */
async function mcp(calls, proj = project) {
  const child = spawn(baak, ["mcp", ...db, "--project", proj], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, BAAK_AGENT: "agente" } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let n = 0;
  const ask = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    assert.ok(!reply.error, JSON.stringify(reply.error));
    return reply.result;
  };
  try {
    await ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "colaboracao", version: "1" } });
    const out = [];
    for (const [name, args] of calls) {
      const result = await ask("tools/call", { name, arguments: { project: proj, ...args } });
      assert.ok(!result.isError, JSON.stringify(result));
      out.push(JSON.parse(result.content[0].text));
    }
    return out;
  } finally {
    child.kill();
  }
}

async function serve(address) {
  const child = spawn(baak, ["serve", ...db, "--addr", address, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 100; n++) {
    if (await fetch(`http://${address}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  return child;
}

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "colaboracao" }];
  // cinco consumidores leem o mesmo arquivo; o seletor chama o catálogo
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "endpoint", id: API, title: "Catálogo de projetos", summary: "GET /api/projects com os contadores.", sources: conv },
      { op: "create_node", type: "module", id: "module:seletor-web", title: "Seletor web", summary: "Lista os projetos.", sources: conv },
      { op: "link", from: "module:seletor-web", type: "calls", to: API, description: "o seletor chama o catálogo" },
      ...[1, 2, 3, 4, 5].map((i) => ({
        op: "create_node", type: "concept", id: `concept:consumidor-${i}`, title: `Consumidor ${i}`, summary: "Lê os tipos do cliente da API.",
        sources: [{ kind: "code", repo: "apps", path: "web/src/api.ts" }], isolatedAllowed: "fixture",
      })),
    ],
  });
  // duas Changes abertas no mesmo requisito e uma em outro
  run(["change", "create", "--from", "-"], contract("contadores-leves", "Contadores leves", { enunciado: "O catálogo DEVE devolver os contadores só sob pedido.", nos: [API] }));
  run(["change", "create", "--from", "-"], contract("contadores-completos", "Contadores completos", { enunciado: "O catálogo DEVE devolver nodes, canvases e changes." }));
  run(["change", "start", "contadores-completos", "--revision", "1"]);
  run(["change", "create", "--from", "-"], contract("nomes-primeiro", "Nomes primeiro", { req: "nomes" }));
  // uma Change concluída que tocou o arquivo dos cinco consumidores
  run(["change", "create", "--from", "-"], contract("muda-cliente", "Muda o cliente", { cap: "cliente/api", req: "tipos", escopo: ["apps/web/src/api.ts"] }));
  run(["change", "start", "muda-cliente", "--revision", "1"]);
  run(["change", "archive", "muda-cliente", "--revision", "1"]);

  server = await serve(addr);
  const apiJson = async (path) => (await fetch(`${origin}/api/projects/${project}${path}`)).json();
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));

  // ---------------------------------------------------------------- Roadmap: interseção e comparação
  await page.goto(`${origin}/#/p/${project}/roadmap?vista=lista`);
  const strip = page.locator(".rm-intersecoes");
  await strip.waitFor();
  const row = strip.locator(`li[data-requisito="${REQ}"]`);
  assert.equal(await row.getAttribute("data-changes"), "contadores-completos contadores-leves");
  assert.equal(await strip.locator("li").count(), 1, "o outro requisito não cruza com ninguém");
  for (const id of ["contadores-leves", "contadores-completos"]) {
    assert.equal(await page.locator(`.rm-l-item[data-id="${id}"] .rm-intersecao`).getAttribute("data-intersecao"), REQ);
  }
  assert.equal(await page.locator('.rm-l-item[data-id="nomes-primeiro"] .rm-intersecao').count(), 0);
  ok("intersecao-no-roadmap#destacar: as duas Changes abertas no mesmo requisito ficam ligadas, com o requisito indicado");

  await row.getByRole("button", { name: "Comparar" }).click();
  const cmp = page.locator(`.rm-comparacao[data-requisito="${REQ}"]`);
  await cmp.waitFor();
  assert.equal(await page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("comparar")), REQ);
  const cols = cmp.locator("article[data-change]");
  assert.equal(await cols.count(), 2);
  const completos = cmp.locator('article[data-change="contadores-completos"]');
  assert.equal(await completos.getAttribute("data-estado"), "em-implementacao");
  await completos.getByText("O catálogo DEVE devolver nodes, canvases e changes.").waitFor();
  await cmp.locator('article[data-change="contadores-leves"]').getByText("só sob pedido").waitFor();
  // lado a lado no desktop
  const [a, b] = await cols.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  assert.equal(Math.round(a), Math.round(b), "colunas lado a lado");
  ok("intersecao-no-roadmap#comparar: os dois deltas lado a lado, com o estado de cada Change, e a comparação na URL");

  // ---------------------------------------------------------------- avisos agrupados no Início e no baak_pending
  await page.goto(`${origin}/#/p/${project}/home`);
  const group = page.locator('.in-revisar-change[data-change="muda-cliente"] .in-revisar-arquivo[data-arquivo="apps/web/src/api.ts"]');
  await group.waitFor();
  assert.equal(await group.getAttribute("data-consumidores"), "5");
  assert.equal(await page.locator('.in-revisar-change[data-change="muda-cliente"] .in-revisar-arquivo').count(), 1, "um aviso, não cinco");
  assert.match(await group.locator("summary").textContent(), /apps\/web\/src\/api\.ts · 5 consumidores/);
  assert.equal(await group.locator("li").first().isVisible(), false, "a lista fica recolhida");
  await group.locator("summary").click();
  await group.locator("li").first().waitFor({ state: "visible" });
  assert.equal(await group.locator("li[data-tipo='no']").count(), 5);
  const [pending] = await mcp([["baak_pending", {}]]);
  const reviews = (pending.items ?? pending.result ?? pending).filter((i) => i.nature === "review");
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].consumers, 5);
  assert.equal(reviews[0].origin.change, "muda-cliente");
  ok("avisos-agrupados#agrupar: o Início mostra um aviso com cinco consumidores e a lista ao expandir; o baak_pending também agrupa");

  // ---------------------------------------------------------------- vocabulário de domínio
  const { database } = await (await fetch(`${origin}/api/projects/${project}/sync/status`)).json();
  const push = async (entityId, patch) => {
    const res = await fetch(`${origin}/api/projects/${project}/sync/push`, {
      method: "POST",
      headers: { origin, "x-baak-sync": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ database, deviceId: "colab", operations: [{ entity: "domains", entityId, operationId: crypto.randomUUID(), action: "create", base: null, patch }] }),
    });
    return (await res.json()).results[0].result;
  };
  const refused = await push("plataforma", { name: "Plataforma", verbos: [{ id: "calls", equivale: "depends-on" }] });
  assert.equal(refused.status, "invalid", JSON.stringify(refused));
  assert.match(refused.error.path, /^domains\[\d+\]\.verbos\[0\]\.id$/);
  assert.ok(!(await apiJson("/schema")).domains?.some((d) => d.id === "plataforma"), "o schema recusado não é gravado");
  ok("vocabulario-de-dominio#redefinir: declarar um verbo com o id de um verbo comum é recusado com o caminho do campo");

  const applied = await push("pagamentos", { name: "Pagamentos", verbos: [{ id: "liquida", equivale: "calls" }] });
  assert.equal(applied.status, "applied", JSON.stringify(applied));
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "module", id: "module:faturamento", title: "Faturamento", summary: "Fecha a fatura.", sources: conv },
      { op: "create_node", type: "service", id: "service:gateway", title: "Gateway", summary: "Liquida cobranças.", sources: conv },
      { op: "link", from: "module:faturamento", type: "liquida", to: "service:gateway", description: "o faturamento liquida no gateway" },
    ],
  });
  const relations = (await apiJson("/schema")).relations ?? [];
  const verb = relations.find((r) => r.id === "liquida");
  assert.equal(verb?.equivalent, "calls", JSON.stringify(verb));
  assert.equal(verb.domain, "pagamentos");
  const [impact] = await mcp([["baak_change_simulate", { whatIf: { object: "service:gateway", operation: "remover" } }]]);
  const billing = impact.consumidores.find((c) => c.id === "module:faturamento");
  assert.equal(billing?.grau, "transitivo", JSON.stringify(impact.consumidores));
  run(["update-node", "service:gateway", "--summary", "Liquida e estorna cobranças."]);
  assert.equal((await apiJson("/nodes/module:faturamento")).cycle.status, "suspect", "a propagação trata liquida como calls");
  ok("vocabulario-de-dominio#estender: liga com 'liquida', e impacto e propagação tratam a relação como 'calls'");

  // ---------------------------------------------------------------- Diário seguindo um requisito
  const follow = `${origin}/#/p/${project}/journal?objeto=${encodeURIComponent(REQ)}`;
  await page.goto(follow);
  const notice = page.locator(`.diario-seguindo[data-objeto="${REQ}"][data-tipo="requirement"]`);
  await notice.waitFor();
  const shownIds = async (pg) => {
    await pg.locator(".diario li .id").first().waitFor();
    return [...new Set(await pg.locator(".diario li .id").allTextContents())].sort();
  };
  const ids = await shownIds(page);
  assert.ok(ids.includes("contadores-leves") && ids.includes("contadores-completos") && ids.includes(API), ids.join(","));
  assert.ok(!ids.includes("nomes-primeiro") && !ids.includes("muda-cliente") && !ids.includes("module:faturamento"), ids.join(","));
  // o link é compartilhável: outra aba abre o mesmo recorte; o MCP devolve os mesmos ids
  const other = await context.newPage();
  await other.goto(follow);
  assert.deepEqual(await shownIds(other), ids);
  await other.close();
  const [journal] = await mcp([["baak_journal", { object: REQ, since: "7d" }]]);
  assert.equal(journal.kind, "requirement");
  assert.deepEqual([...new Set(journal.journal.map((e) => e.id))].sort(), ids);
  ok("diario#seguir: objeto=<capacidade#requisito> mostra só as Changes e os nós ligados a ele, pela URL, igual ao baak_journal");

  assert.deepEqual(failures, []);
  await context.close();

  // ---------------------------------------------------------------- piloto: uma rodada registrada como medição
  {
    const revision = (await apiJson("/graph")).revision;
    run(["record", "--from-json", "-"], {
      operations: [{ op: "create_node", type: "concept", id: "concept:piloto-de-integracao", title: "Piloto de integração", summary: "Rodadas do piloto (docs/piloto-de-integracao.md).", sources: [{ kind: "doc", path: "docs/piloto-de-integracao.md" }], isolatedAllowed: "fixture" }],
    });
    const metrics = [
      ["piloto-acerto", "Acerto nas tarefas do piloto", "%", "higher-better", 100],
      ["piloto-tempo-ate-resposta", "Tempo até a resposta correta", "s", "lower-better", 95],
      ["piloto-buscas-repetidas", "Buscas repetidas", "contagem", "lower-better", 1],
      ["piloto-perdas-de-posicao", "Perdas de posição", "contagem", "lower-better", 0],
      ["piloto-trocas-de-contexto", "Trocas manuais de contexto", "contagem", "lower-better", 0],
    ];
    // declarar métricas não leva autor
    for (const [id, name, unit, direction] of metrics) {
      execFileSync(baak, ["metrics", "add", id, "--name", name, "--unit", unit, "--direction", direction, ...db, "--project", project], { stdio: "ignore" });
    }
    for (const [id, , , , value] of metrics) {
      run(["measure", "concept:piloto-de-integracao", "--metric", id, "--value", String(value), "--at", "2026-12-22", "--environment", "piloto",
        "--source", "doc:docs/piloto-de-integracao.md", "--condition", "rodada=1", "--condition", "versao=proposta", "--condition", "ordem=B-A",
        "--condition", "tarefa=exploracao-sem-trabalho", "--condition", `revisao-baak=${revision}`]);
    }
    const series = read(["measurements", "piloto-tempo-ate-resposta", "--condition", `revisao-baak=${revision}`]);
    const points = JSON.stringify(series);
    assert.match(points, /"value":\s*95/);
    assert.match(points, new RegExp(`"revisao-baak":\\s*"${revision}"`));
    ok("piloto-de-integracao#rodada: as métricas da rodada ficam registradas com baak_measure, com a revisão do Baak avaliada");
  }

  // ---------------------------------------------------------------- latência: prévia, caminho e consulta salva
  {
    const N = Number(process.env.BAAK_LATENCIA_NOS ?? 2000);
    const big = "grande";
    execFileSync(baak, ["project", "create", big, ...db], { stdio: "ignore" });
    const id = (i) => `concept:no-${String(i).padStart(6, "0")}`;
    // a escrita aceita até 100 operações por lote: 50 nós e 49 ou 50 elos
    const BATCH = 50;
    for (let start = 0; start < N; start += BATCH) {
      const operations = [];
      for (let i = start; i < Math.min(N, start + BATCH); i++) {
        operations.push({ op: "create_node", type: "concept", id: id(i), title: i % 30 === 0 ? `Tenant ${i}` : `Nó ${i}`, summary: `Elo ${i} da cadeia.`, sources: conv });
        if (i > 0) operations.push({ op: "link", from: id(i - 1), type: "depends-on", to: id(i), description: `elo ${i}` });
      }
      runIn(big, ["record", "--from-json", "-"], { operations });
    }
    runIn(big, ["query", "save", "tenant", "--title", "Tenants", "--id", "tenants", "--nature", "node"]);
    const mid = Math.floor(N / 2);
    const routes = [
      ["prévia (nó + vizinhos)", [`/nodes/${encodeURIComponent(id(mid))}`, `/nodes/${encodeURIComponent(id(mid))}/neighbors?depth=1`]],
      ["caminho (3 saltos)", [`/paths?from=${encodeURIComponent(id(mid))}&to=${encodeURIComponent(id(mid + 3))}`]],
      ["consulta salva", ["/queries/tenants/run"]],
    ];
    const rows = [];
    for (const [label, paths] of routes) {
      // primeiro acesso com o servidor recém-iniciado; depois 50 repetições
      const address = `127.0.0.1:${await freePort()}`;
      const s = await serve(address);
      try {
        const hit = async () => {
          const t = performance.now();
          for (const path of paths) {
            const r = await fetch(`http://${address}/api/projects/${big}${path}`);
            assert.ok(r.ok, `${path}: ${r.status}`);
            await r.arrayBuffer();
          }
          return performance.now() - t;
        };
        const first = await hit();
        const times = [];
        for (let i = 0; i < 50; i++) times.push(await hit());
        times.sort((x, y) => x - y);
        const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))];
        rows.push({ label, first, p50: pct(50), p95: pct(95) });
      } finally {
        s.kill();
      }
    }
    const f = (v) => v.toFixed(2).replace(".", ",");
    console.log(`\n| Rota | Nós | Primeiro acesso | p50 | p95 |\n| --- | ---: | ---: | ---: | ---: |`);
    for (const r of rows) console.log(`| ${r.label} | ${N.toLocaleString("pt-BR")} | ${f(r.first)} | ${f(r.p50)} | ${f(r.p95)} |`);
    assert.equal(rows.length, 3);
    ok(`piloto-de-integracao#latencia: latência inicial e com cache da prévia, do caminho e da consulta salva em ${N} nós`);
  }

  for (const r of results) console.log("OK", r);
  console.log(`colaboracao: ${results.length} cenários`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

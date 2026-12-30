// grafo-conhecimento/confianca (F8, confianca-e-tempo-das-relacoes): o caso da busca transversal no navegador. Uma
// relação diz se foi declarada, extraída ou sugerida (a sugestão é tracejada e não conta); um diagnóstico histórico
// é delimitado ("valia até") sem ser apagado e sai do impacto atual; o que não tem período diz "período não
// registrado"; a aba Tempo compara dois momentos e responde igual ao MCP baak_journal; o alerta de um nó suspeito abre
// na prévia e no Inspector com as decisões como comandos e mostra o conflito quando o item muda no meio.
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

const temp = mkdtempSync(join(tmpdir(), "baak-confianca-"));
const dbUrl = "sqlite:" + join(temp, "test.db");
const db = ["--database-url", dbUrl];
const baak = "target/debug/baak";
const project = "confianca";
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
  input: input && JSON.stringify(input),
  stdio: ["pipe", "pipe", "pipe"],
});
const BUSCA = "service:busca";
const INDICE = "table:indice";
const VIS = "module:visualizador";
const MOTOR = "module:motor";
const DIAG = "research:diagnostico-da-busca";
const DECLARED = `${VIS}|depends-on|${BUSCA}`;
const GENERIC = `${BUSCA}|related-to|${INDICE}`;
const ADDED = `${BUSCA}|depends-on|${MOTOR}`;
const results = [];
const ok = (msg) => results.push(msg);
// valor de um datetime-local (hora local, com segundos)
// (o navegador normaliza ":00" de segundos para a forma curta)
const localInput = (d) => new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/:00$/, "");

/** Uma chamada ao MCP por stdio: initialize e tools/call. */
async function mcp(name, args) {
  const child = spawn(baak, ["mcp", ...db, "--project", project], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, BAAK_AGENT: "teste" } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ask = async (id, method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    assert.ok(!reply.error, JSON.stringify(reply.error));
    return reply.result;
  };
  try {
    await ask(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "confianca", version: "1" } });
    const result = await ask(2, "tools/call", { name, arguments: { project, ...args } });
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  } finally {
    child.kill();
  }
}

let server;
let browser;
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  const conv = [{ kind: "conversation", reference: "confianca" }];
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "service", id: BUSCA, title: "Busca transversal", summary: "Busca nós e Canvas.", sources: conv },
      { op: "create_node", type: "table", id: INDICE, title: "Índice de busca", summary: "Tabela FTS.", sources: conv },
      { op: "create_node", type: "module", id: VIS, title: "Visualizador", summary: "Mostra os resultados da busca.", sources: conv },
      { op: "create_node", type: "research", id: DIAG, title: "Busca cobre só nós e Canvas", summary: "Diagnóstico: a busca não alcança Changes nem Specs.", sources: conv },
      { op: "link", from: VIS, type: "depends-on", to: BUSCA, description: "o visualizador usa a busca" },
      { op: "link", from: BUSCA, type: "related-to", to: INDICE, description: "a busca grava o índice" },
      { op: "link", from: BUSCA, type: "documented-in", to: DIAG, description: "diagnóstico da cobertura da busca" },
    ],
  });
  const canvas = JSON.parse(run(["canvas", "create", "--from-json", "-"], {
    titulo: "Busca transversal", versao: 1, nos: [BUSCA, VIS], fontes: ["conversa:confianca"],
    blocos: [{ id: "quem", tipo: "cartoes", itens: [{ titulo: "Quem lê", texto: "O visualizador.", no: VIS }] }],
  }).toString()).id;
  await sleep(1200);
  const between = new Date();
  await sleep(1200);
  // depois de `between`: uma relação muda, outra é adicionada e a busca muda de conteúdo (o visualizador fica suspeito)
  run(["link", VIS, "depends-on", BUSCA, "--description", "o visualizador usa a busca para Changes e Specs"]);
  run(["record", "--from-json", "-"], {
    operations: [
      { op: "create_node", type: "module", id: MOTOR, title: "Motor de busca", summary: "Indexa os documentos.", sources: conv },
      { op: "link", from: BUSCA, type: "depends-on", to: MOTOR, description: "a busca usa o motor" },
    ],
  });
  run(["update-node", BUSCA, "--summary", "Busca nós, Canvas, Changes e Specs.", "--note", "busca transversal entregue"]);

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const apiJson = async (path) => (await fetch(`${origin}/api/projects/${project}${path}`)).json();
  const edgesBefore = (await apiJson("/graph")).edges.length;

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const projectUrl = `${origin}/#/p/${project}/`;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const inspector = page.locator(".grafo-inspector");
  const tab = (name) => inspector.getByRole("tab", { name, exact: true });

  // ---------------------------------------------------------------- natureza: declarada
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(DECLARED)}`);
  const declared = inspector.locator("header [data-natureza='declared']");
  await declared.waitFor();
  assert.equal((await declared.textContent()).trim(), "declarada");
  assert.match(await declared.getAttribute("title"), /^declarada por test, atualizada /);
  const facts = inspector.locator(".fatos-revisao");
  assert.deepEqual(await facts.locator("dt").allTextContents(), ["Validade", "Período", "Registro", "Confiança", "Fonte", "Última revisão", "Próxima revisão"]);
  const shown = await apiJson(`/items/${encodeURIComponent(DECLARED)}`);
  assert.equal(shown.recordedAs, "declared");
  ok("natureza-da-relacao#declarada: 'declarada', quem e quando, igual na leitura HTTP");

  // ---------------------------------------------------------------- natureza: sugerida (tracejada, sem contar)
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(GENERIC)}`);
  const suggestion = inspector.locator(".sugestao-tipo[data-sugestao='persists-to']");
  await suggestion.waitFor();
  assert.match(await suggestion.textContent(), /sugerida\s*sugestão: persiste em \(85%\)/);
  await suggestion.getByText("não é uma relação registrada").waitFor();
  const stage = page.locator(".grafo-mapa");
  await page.waitForFunction(() => (document.querySelector(".grafo-mapa")?.getAttribute("data-sugestao") ?? "").includes("persiste em"));
  assert.equal(await inspector.locator("header [data-natureza='declared']").count(), 1, "a relação gravada continua declarada");
  assert.equal((await apiJson("/graph")).edges.length, edgesBefore, "a sugestão não vira relação");
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(BUSCA)}`);
  await tab("Relações").click();
  await inspector.getByText("Relações de saída (3)").waitFor();
  assert.equal(await inspector.locator(".grupo-relacoes h3", { hasText: "persiste em" }).count(), 0, "nenhum grupo da sugestão");
  assert.equal(await stage.getAttribute("data-sugestao"), "", "a sugestão sai com a seleção");
  ok("natureza-da-relacao#sugerida: tracejada e rotulada no palco e no Inspector; contagens e grafo iguais");

  // ---------------------------------------------------------------- validade: desconhecido
  await tab("Visão geral").click();
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(MOTOR)}`);
  await facts.locator("[data-periodo] [data-validade='unknown']").getByText("período não registrado").waitFor();
  assert.equal((await apiJson(`/items/${encodeURIComponent(MOTOR)}`)).validityReading, "unknown");
  ok("validade#desconhecido: 'período não registrado' no Inspector e na leitura HTTP");

  // ---------------------------------------------------------------- validade: delimitar o diagnóstico histórico
  const impactTexts = async () => {
    await page.goto(projectUrl + `graph?sel=${encodeURIComponent(BUSCA)}`);
    let text = "";
    for (const name of ["Dependências", "Impacto"]) {
      await tab(name).click();
      await inspector.locator(".aba-conteudo h3").first().waitFor();
      text += await inspector.locator(".aba-conteudo").textContent();
    }
    await tab("Visão geral").click();
    return text;
  };
  assert.match(await impactTexts(), /Busca cobre só nós e Canvas/, "antes: o diagnóstico entra na análise da busca");
  run(["update-node", DIAG, "--valid-until", "2026-01-01", "--note", "a busca passou a cobrir Changes e Specs"]);
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(DIAG)}`);
  await page.reload(); // a escrita veio da CLI: o grafo é relido
  const ended = inspector.locator("header [data-validade='ended']");
  await ended.waitFor();
  assert.equal((await ended.textContent()).trim(), "valia até 1 de jan. de 2026");
  await facts.locator("[data-periodo]").getByText("valia até 1 de jan. de 2026").waitFor();
  await inspector.locator(".history").getByText("validade delimitada").waitFor();
  assert.doesNotMatch(await impactTexts(), /Busca cobre só nós e Canvas/, "depois: fora do impacto atual");
  assert.equal((await apiJson(`/items/${encodeURIComponent(DIAG)}`)).validityReading, "ended");
  ok("validade#delimitar: continua consultável, 'valia até 1 de jan. de 2026', histórico 'validade delimitada', fora do impacto");

  // ---------------------------------------------------------------- mudanças no período, iguais ao MCP
  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(BUSCA)}`);
  await tab("Tempo").click();
  const time = inspector.locator(".tempo");
  await page.waitForFunction(() => document.querySelector(".tempo")?.getAttribute("data-estado") === "ok");
  await time.locator("input[name='desde']").fill(localInput(between));
  await time.getByRole("button", { name: "Comparar" }).click();
  await page.waitForFunction(() => document.querySelector(".tempo")?.getAttribute("data-estado") === "ok");
  const edgesOf = (group) => time.locator(`[data-grupo='${group}'] li[data-aresta]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-aresta")));
  await time.locator("[data-grupo='adicionadas'] li").first().waitFor();
  const ui = { added: await edgesOf("adicionadas"), changed: await edgesOf("alteradas"), removed: await edgesOf("removidas") };
  assert.deepEqual(ui.added, [ADDED]);
  // a relação redescrita muda; as outras da busca também, porque a mudança de conteúdo as deixou suspeitas
  assert.deepEqual(ui.changed, [DECLARED, `${BUSCA}|documented-in|${DIAG}`, GENERIC]);
  assert.deepEqual(ui.removed, []);
  await time.locator("[data-tempo='coberto']").getByText("O diário cobre este nó desde a criação.").waitFor();
  assert.match(await time.locator(`[data-grupo='alteradas'] li[data-aresta='${DECLARED}']`).textContent(), /← depende de\s*Visualizador.*test/s);
  const viaMcp = await mcp("baak_journal", { object: BUSCA, since: between.toISOString() });
  const ids = (list) => list.map((e) => e.edge);
  assert.deepEqual({ added: ids(viaMcp.added), changed: ids(viaMcp.changed), removed: ids(viaMcp.removed) }, ui, "MCP e web leem a mesma linha do tempo");
  assert.equal(viaMcp.unrecorded, null);
  ok("mudancas-no-periodo#comparar: adicionada e alterada com autor e data; MCP baak_journal igual");
  await tab("Visão geral").click();

  // ---------------------------------------------------------------- alerta: na prévia e no Inspector
  await page.goto(`${origin}/#/p/${project}/canvas/${canvas}`);
  await page.locator(`a.no-link[data-no="${VIS}"]`).first().click();
  const alertInPreview = page.locator(`[data-previa] [data-objeto="${VIS}"] .po-alerta .revisao-handoff`);
  await alertInPreview.waitFor();
  await alertInPreview.getByText("Vizinho mudou:").waitFor();
  assert.deepEqual(
    await alertInPreview.locator(".revisao-decisao label strong").allTextContents(),
    ["Sem alteração", "Alterado", "Inválido", "Delimitar validade"],
  );
  ok("alerta-localizado#abrir (prévia): motivo, fontes e as decisões na menção do Canvas");

  await page.goto(projectUrl + `graph?sel=${encodeURIComponent(VIS)}`);
  const handoff = inspector.locator(".revisao-handoff");
  await handoff.waitFor();
  await facts.getByText("Vizinho mudou:").waitFor();
  await handoff.locator("label[data-decisao='bounded'] input").check();
  await handoff.getByText("Registrar pelo terminal", { exact: true }).click();
  const copy = handoff.getByRole("button", { name: "Copiar comando" });
  assert.ok(await copy.isDisabled(), "sem nota, delimitar não copia");
  await handoff.getByText("Escreva o motivo e a data").waitFor();
  await handoff.getByLabel("Por que deixou de valer (obrigatório)").fill("o visualizador antigo foi trocado");
  const command = await handoff.locator("pre.comando code").textContent();
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(command, `baak update-node 'module:visualizador' --valid-until '${today}' --project 'confianca' --by "$USER" --note 'o visualizador antigo foi trocado'`);
  ok("alerta-localizado#abrir (Inspector): resumo, motivo e 'delimitar validade' como comando com nota obrigatória");

  // o item muda entre abrir e copiar: conflito em vez de copiar
  run(["update-node", VIS, "--summary", "Mostra resultados de nós, Canvas, Changes e Specs.", "--note", "outra pessoa"]);
  await copy.click();
  const conflict = handoff.locator(".revisao-conflito[role='alert']");
  await conflict.getByText("O item mudou desde que você abriu a revisão").waitFor();
  // mudar o conteúdo conta como revisão: a tela diz qual, por quem e quando
  await conflict.getByText(/Outra revisão foi registrada: alterado, por test/).waitFor();
  assert.equal(await handoff.getAttribute("data-estado"), "conflict");
  // relido, o comando é copiado, rodado e a tela confirma
  await conflict.getByRole("button", { name: "Reler o item e continuar" }).click();
  await handoff.locator("label[data-decisao='bounded'] input").check();
  await copy.click();
  await page.waitForFunction(() => document.querySelector(".grafo-inspector .revisao-handoff")?.getAttribute("data-estado") === "copied");
  run(["update-node", VIS, "--valid-until", today, "--note", "o visualizador antigo foi trocado"]);
  await handoff.getByRole("button", { name: "Já rodei: atualizar status" }).click();
  await handoff.locator(".revisao-resultado .ok").getByText(/validade delimitada, por test/).waitFor();
  ok("alerta-localizado#concorrente: conflito visível sem copiar; relido, copiado e conferido depois");
  await context.close();

  // ---------------------------------------------------------------- en-US
  {
    const en = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await en.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
    const p = await en.newPage();
    p.setDefaultTimeout(8000);
    await p.goto(projectUrl + `graph?sel=${encodeURIComponent(DIAG)}`);
    await p.locator(".grafo-inspector header [data-validade='ended']").getByText("held until Jan 1, 2026").waitFor();
    await p.goto(projectUrl + `graph?sel=${encodeURIComponent(GENERIC)}`);
    await p.locator(".grafo-inspector .sugestao-tipo").getByText("suggestion: persists to (85%)").waitFor();
    await p.locator(".grafo-inspector header [data-natureza='declared']").getByText("declared").waitFor();
    await p.goto(projectUrl + `graph?sel=${encodeURIComponent(MOTOR)}`);
    await p.locator(".grafo-inspector [data-periodo]").getByText("period not recorded").waitFor();
    ok("en-US: held until, suggestion, declared, period not recorded");
    await en.close();
  }

  for (const r of results) console.log("OK", r);
  console.log(`confianca: ${results.length} cenários`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

// Épico C (escrita): estados de sincronização (EDT-04). Run from the repository root after building baak-cli and the
// web app. Cada seção usa fixtures descartáveis num banco temporário.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-escrita-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "escrita";
execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const api = `${origin}/api/projects/${project}`;
const seed = (args, input) =>
  execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
    input: input && JSON.stringify(input),
    stdio: ["pipe", "pipe", "ignore"],
  });

let server;
let browser;
const done = [];
try {
  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const { database } = await (await fetch(`${api}/sync/status`)).json();
  // outra pessoa escrevendo pelo servidor, fora do navegador
  async function remote(entity, entityId, action, base, patch) {
    const operations = [{ entity, entityId, operationId: crypto.randomUUID(), action, base, patch, dependencies: [] }];
    const res = await fetch(`${api}/sync/push`, {
      method: "POST",
      headers: { origin, "x-baak-sync": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ database, deviceId: "outra-pessoa", operations }),
    });
    const result = (await res.json()).results[0].result;
    assert.equal(result.status, "applied", JSON.stringify(result));
  }
  const graph = async () => (await fetch(`${api}/graph`)).json();
  const nodeOf = async (id) => (await graph()).nodes.find((n) => n.id === id);
  await remote("nodes", "concept:base", "create", null, {
    type: "concept",
    title: "Base da escrita",
    summary: "Nó de partida dos testes de escrita",
    noDomain: true,
    sources: [{ kind: "conversation", reference: "Teste de escrita" }],
  });

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.setDefaultTimeout(12000);
  const dialog = page.locator(".baak-sync");
  const indicator = page.locator(".baak-sync-indicador");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  /** Preenche o nó guiado com identificador próprio (em "Mais campos") e fonte. */
  const fillNode = async (id, title, summary) => {
    await dialog.getByLabel("Título", { exact: true }).fill(title);
    await dialog.getByLabel("Resumo", { exact: true }).fill(summary);
    await dialog.getByLabel("Quem disse e quando", { exact: true }).fill("Teste de escrita");
    await dialog.getByText(/^Mais campos/).click();
    await dialog.getByLabel("Identificador", { exact: true }).fill(id);
  };

  // ------------------------------------------------------------------ EDT-04
  await page.goto(`${origin}/#/p/${project}/home`);
  assert.equal(await indicator.count(), 0, "sem cópia local não há indicador de sincronização");
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await button("Baixar para editar offline").click();
  await button("Nova edição").waitFor();
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();

  // rascunho → fila, sem rede
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await button("Nova edição").click();
  await dialog.getByText("Rascunho local", { exact: true }).waitFor();
  await indicator.filter({ hasText: "Rascunho local" }).waitFor();
  await fillNode("concept:novo-offline", "Criado sem rede", "Nó criado sem conexão");
  await button("Salvar localmente").click();
  await dialog.getByText(/Salvo neste dispositivo\. Aguarda envio/).waitFor();
  const queued = dialog.locator("article[data-estado=fila]");
  await queued.getByText("Aguarda envio", { exact: true }).waitFor();
  await indicator.filter({ hasText: "Sem rede · 1 aguarda envio" }).waitFor();
  assert.equal(await dialog.getByText("Confirmada no projeto", { exact: true }).count(), 0);

  // recarregar sem rede mantém a fila e o indicador abre o diálogo na fila
  await page.reload({ waitUntil: "domcontentloaded" });
  await indicator.filter({ hasText: "1 aguarda envio" }).click();
  await page.waitForFunction(() => document.activeElement?.textContent === "Fila de sincronização");
  await queued.waitFor();

  // reconectar com o servidor sem responder: "enviada", nunca "confirmada"
  await page.route("**/sync/push", (route) => route.abort());
  await context.setOffline(false);
  await dialog.locator("article[data-estado=enviada]").getByText("Enviada, aguarda confirmação").waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "1 aguarda confirmação" }).waitFor();
  assert.equal(await dialog.getByText("Confirmada no projeto", { exact: true }).count(), 0);
  assert.equal(await nodeOf("concept:novo-offline"), undefined, "o servidor ainda não recebeu");
  await page.unroute("**/sync/push");
  await button("Sincronizar").click();
  const receipts = dialog.locator(".recibos");
  await receipts.getByRole("link", { name: "concept:novo-offline" }).waitFor({ timeout: 20000 });
  await receipts.getByText("Confirmada no projeto").first().waitFor();
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  assert.equal((await nodeOf("concept:novo-offline"))?.title, "Criado sem rede");

  // conflito por campo: a mesma alteração local e remota no título
  await context.setOffline(true);
  await button("Nova edição").click();
  await dialog.getByLabel("Operação", { exact: true }).selectOption("update");
  const record = dialog.getByLabel("Registro");
  await record.selectOption(await record.locator("option").filter({ hasText: "concept:base" }).getAttribute("value"));
  await dialog.getByLabel("Título", { exact: true }).fill("Título deste dispositivo");
  await button("Salvar localmente").click();
  await indicator.filter({ hasText: "1 aguarda envio" }).waitFor();
  const before = await nodeOf("concept:base");
  await remote("nodes", "concept:base", "update", before, { title: "Título de outra pessoa" });
  await context.setOffline(false);
  await dialog.locator("article[data-estado=conflito]").getByText("Conflito", { exact: true }).waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "1 em conflito" }).waitFor();
  assert.equal(await dialog.locator("fieldset").count(), 1, "um conflito, no campo título");
  await dialog.locator("input[type=radio]").first().check();
  await button("Aplicar escolhas").click();
  await receipts.getByRole("link", { name: "concept:base" }).waitFor({ timeout: 20000 });
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  assert.equal((await nodeOf("concept:base")).title, "Título deste dispositivo");

  // duas abas: a mesma fila e os mesmos recibos, também depois de recarregar
  const other = await context.newPage();
  other.on("pageerror", (error) => failures.push(error.message));
  await other.goto(`${origin}/#/p/${project}/home`);
  const otherIndicator = other.locator(".baak-sync-indicador");
  await otherIndicator.filter({ hasText: "Tudo confirmado" }).waitFor();
  await context.setOffline(true);
  await button("Nova edição").click();
  await fillNode("concept:duas-abas", "Visto nas duas abas", "Criado com duas abas abertas");
  await button("Salvar localmente").click();
  await otherIndicator.filter({ hasText: "1 aguarda envio" }).waitFor();
  await context.setOffline(false);
  await indicator.filter({ hasText: "Tudo confirmado" }).waitFor({ timeout: 20000 });
  await Promise.all([page.reload(), other.reload()]);
  const listed = async (p) => {
    await p.locator(".baak-sync-indicador").filter({ hasText: "Tudo confirmado" }).click();
    const items = p.locator(".baak-sync .recibos li");
    await items.filter({ hasText: "concept:duas-abas" }).waitFor();
    return items.allInnerTexts();
  };
  const mine = await listed(page);
  assert.deepEqual(await listed(other), mine, "as duas abas mostram os mesmos recibos");
  assert.equal(mine.length, 3);
  assert.ok(mine[0].includes("concept:duas-abas") && mine[0].startsWith("Confirmada no projeto"));
  await other.close();
  await page.keyboard.press("Escape");
  done.push("estados de rascunho, fila, envio, confirmação, conflito e duas abas");

  // ------------------------------------------------------------------ EDT-01
  for (const [id, title, summary] of [
    ["concept:a", "Armazenamento de eventos", "Guarda cada evento recebido em ordem"],
    ["concept:b", "Política de retenção", "Define por quanto tempo os dados permanecem"],
  ])
    await remote("nodes", id, "create", null, {
      type: "concept",
      title,
      summary,
      noDomain: true,
      sources: [{ kind: "conversation", reference: "Teste de escrita" }],
    });
  {
    // aparelho novo, sem cópia local: a intenção sobrevive ao download e abre o formulário certo
    const fresh = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await fresh.newPage();
    p.on("pageerror", (error) => failures.push(error.message));
    p.setDefaultTimeout(12000);
    const d = p.locator(".baak-sync");
    const b = (name) => d.getByRole("button", { name, exact: true });
    let pushes = 0;
    p.on("request", (r) => r.url().endsWith("/sync/push") && pushes++);
    await p.goto(`${origin}/#/p/${project}/graph?sel=concept%3Aa`);
    await p.locator(".grafo-inspector").getByRole("button", { name: "Editar nó", exact: true }).waitFor();
    await p.locator(".grafo-barra").getByRole("button", { name: "Novo nó" }).waitFor();
    await p.locator(".grafo-inspector").getByRole("button", { name: "Relacionar", exact: true }).click();
    await d.getByRole("heading", { name: "Nova relação a partir de concept:a" }).waitFor();
    await d.getByText("Para criar ou editar, guarde antes uma cópia local").waitFor();
    assert.equal(await b("Salvar localmente").count(), 0, "nada a enviar antes da cópia local");
    await b("Baixar e continuar").click();
    await b("Salvar localmente").waitFor();
    // a tela já disse o que fazer: o formulário não pergunta de novo entidade e operação
    await d.getByRole("heading", { name: "Nova relação a partir de concept:a" }).waitFor();
    assert.equal(await d.getByLabel("Entidade", { exact: true }).count(), 0);
    assert.equal(await d.getByLabel("Origem", { exact: true }).inputValue(), "concept:a", "relação sugere A");
    await d.getByLabel("Destino", { exact: true }).fill("concept:b");
    await d.getByLabel("Descrição", { exact: true }).fill("A usa B");
    await b("Salvar localmente").click();
    const edge = "concept:a|related-to|concept:b";
    await d.locator(".recibos").getByRole("link", { name: edge }).waitFor({ timeout: 20000 });
    const edges = (await graph()).edges.filter((e) => e.id === edge);
    assert.equal(edges.length, 1);
    assert.equal(edges[0].description, "A usa B");
    // pedir a mesma relação de novo não enfileira outra criação
    await b("Fechar").click();
    const sent = pushes;
    await p.locator(".grafo-inspector").getByRole("button", { name: "Relacionar", exact: true }).click();
    await d.getByLabel("Destino", { exact: true }).fill("concept:b");
    await b("Salvar localmente").click();
    await d.getByText(`Relação ${edge} já existe nesta cópia ou aguarda envio.`, { exact: false }).waitFor();
    assert.equal(await d.locator("article[data-estado]").count(), 0, "nenhuma pendência nova");
    await b("Descartar rascunho").click();
    await b("Fechar").click();
    // Novo nó pela paleta e pela barra do Grafo, com a cópia já presente: abre direto o formulário de criação
    await p.locator(".grafo-barra").getByRole("button", { name: /paleta/i }).click();
    await p.locator(".paleta").getByRole("combobox").fill(">Novo nó");
    await p.locator(".paleta").getByRole("combobox").press("Enter");
    await d.getByLabel("Quem disse e quando", { exact: true }).waitFor();
    await b("Descartar rascunho").click();
    await b("Fechar").click();
    await p.locator(".grafo-barra").getByRole("button", { name: "Novo nó" }).click();
    assert.equal(await d.getByLabel("Título", { exact: true }).inputValue(), "");
    await d.getByText(/^Mais campos/).click();
    assert.equal(await d.getByLabel("Identificador", { exact: true }).inputValue(), "");
    await b("Descartar rascunho").click();
    await b("Fechar").click();
    assert.equal(pushes, sent, "nenhum envio ao repetir a relação");
    await fresh.close();
  }
  done.push("Novo nó e Relacionar no Grafo, retomada após download e sem dupla criação");

  // ------------------------------------------------------------------ EDT-02
  {
    await remote("tasks", "fixture-fechar", "create", null, {});
    seed(["change", "create", "--from", "-"], {
      esquema: 1, id: "change-descartavel", titulo: "Change descartável", objetivo: "Testar confirmações",
      escopo: ["Escrita"], naoObjetivos: ["Produção"], design: "Fixture de teste", decisoes: [],
      deltas: [{
        id: "d1", capacidade: "teste/escrita", operacao: "adicionar", requisito: "req", nome: "Requisito",
        conteudo: {
          enunciado: "A confirmação DEVE citar a revisão.",
          cenarios: [{ id: "c1", nome: "Confirmação", obrigatorio: true, passos: ["WHEN aprovar", "THEN mostrar revisão"] }],
          nos: [], fontes: [], depende: [],
        },
      }],
      tarefas: [{ id: "t1", titulo: "Confirmar revisão", obrigatoria: true, depende: [],
        cenarios: ["teste/escrita#req#c1"], escopo: ["Confirmação"], criterios: ["Citar revisão"] }],
    });
    seed(["change", "classify", "change-descartavel", "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
    seed(["change", "propose", "change-descartavel", "--revision", "1"]);
    const edge = "concept:a|related-to|concept:b";
    await page.getByRole("button", { name: "Editar", exact: true }).click();
    await button("Sincronizar").click();
    const choose = async (entity, action, id) => {
      if (!(await button("Nova edição").count()) && !(await dialog.getByLabel("Entidade").count())) return;
      if (await button("Nova edição").count()) await button("Nova edição").click();
      await dialog.getByLabel("Entidade", { exact: true }).selectOption(entity);
      if (action) await dialog.getByLabel("Operação", { exact: true }).selectOption(action);
      const record = dialog.getByLabel("Registro");
      const option = record.locator("option").filter({ hasText: id });
      await option.first().waitFor({ state: "attached", timeout: 20000 });
      await record.selectOption(await option.first().getAttribute("value"));
    };
    const answer = (accept) =>
      new Promise((resolve) =>
        page.once("dialog", async (c) => {
          resolve(c.message());
          await (accept ? c.accept() : c.dismiss());
        }),
      );

    // invalidar sem rede: cancelar não enfileira; confirmar cria uma operação e explica a obsolescência
    await choose("edges", "delete", edge);
    await context.setOffline(true);
    let prompt = answer(false);
    await button("Invalidar relação").click();
    assert.match(await prompt, new RegExp(`^Invalidar relação: ${edge.replaceAll("|", "\\|")}\nProjeto: ${project}\n.*obsoleta`, "s"));
    assert.equal(await dialog.locator("article[data-estado]").count(), 0, "cancelar não enfileira");
    prompt = answer(true);
    await button("Invalidar relação").click();
    await prompt;
    await dialog.getByText(/Invalidar relação: .*obsoleta, sem apagar seu histórico\. Salvo neste dispositivo/).waitFor();
    const article = dialog.locator("article[data-estado=fila]");
    assert.equal(await article.count(), 1, "uma operação");
    await article.getByText(`Relação · invalidação · ${edge}`).waitFor();
    // a cópia local mostra a relação obsoleta, não apagada
    await button("Fechar").click();
    await page.goto(`${origin}/#/p/${project}/graph?sel=${encodeURIComponent(edge)}`);
    const inspector = page.locator(".grafo-inspector");
    await inspector.getByRole("button", { name: "Editar relação", exact: true }).waitFor();
    await inspector.locator(".chip.status").filter({ hasText: "obsolet" }).first().waitFor();
    await context.setOffline(false);
    await indicator.filter({ hasText: "Tudo confirmado" }).waitFor({ timeout: 20000 });
    const invalidated = (await graph()).edges.find((e) => e.id === edge);
    assert.equal(invalidated?.cycle.status, "obsolete", "invalidada no servidor, não apagada");

    // aprovação mantém pessoa, confirmação expressa e o confirm com revisão; cancelar não enfileira
    await indicator.click();
    await choose("workflow", null, "change-descartavel");
    await dialog.getByLabel("Ação", { exact: true }).selectOption("approve");
    await button("Salvar localmente").click();
    await dialog.getByText("Informe a pessoa e a confirmação expressa da revisão.").waitFor();
    await dialog.getByLabel("Pessoa que aprovou", { exact: true }).fill("Pessoa de teste");
    await dialog.getByLabel("Confirmação expressa", { exact: true }).fill("aprovo a revisão 1");
    prompt = answer(false);
    await button("Salvar localmente").click();
    assert.match(await prompt, /^Confirmar aprovação de change-descartavel na revisão 1\?$/);
    await dialog.getByText("Operação cancelada").waitFor();
    assert.equal(await dialog.locator("article[data-estado]").count(), 0);
    await button("Descartar rascunho").click();

    // fechar tarefa e cancelar Change com rede: rótulo, efeito e recibo próprios
    for (const [entity, id, label, effect, noun, check] of [
      ["tasks", "fixture-fechar", "Fechar Trabalho", "mantendo seu dossiê", "fechamento",
        async () => (await graph()).tasks["fixture-fechar"]?.state === "closed"],
      ["changes", "change-descartavel", "Cancelar Change", "mantendo seu histórico", "cancelamento",
        async () => JSON.stringify(await (await fetch(`${api}/changes/change-descartavel`)).json()).includes("cancelada")],
    ]) {
      await choose(entity, "delete", id);
      if (entity === "changes") {
        // o motivo é pedido antes da confirmação; sem ele nada vai à fila
        await button(label).click();
        await dialog.getByText("Informe o motivo do cancelamento.").waitFor();
        assert.equal(await dialog.locator("article[data-estado]").count(), 0);
        await dialog.getByLabel("Motivo", { exact: true }).fill("Fixture descartável");
      }
      prompt = answer(true);
      await button(label).click();
      const message = await prompt;
      assert.ok(message.startsWith(`${label}: ${id}\nProjeto: ${project}\n`), message);
      assert.ok(message.includes(effect));
      await dialog.locator(".recibos li").filter({ hasText: `${noun} · ${id}` }).waitFor({ timeout: 20000 });
      assert.ok(await check(), `${label} aplicado no servidor`);
    }
    await button("Fechar").click();
  }
  done.push("invalidar, fechar, cancelar e aprovar com confirmação por efeito, offline e online");

  // ------------------------------------------------------------------ EDT-03
  {
    const canvasOf = async (id) => (await fetch(`${origin}/live/${project}/canvas/${id}.json`)).json();
    const advanced = [
      { id: "abertura", tipo: "markdown", texto: "Documento com blocos avançados." },
      { id: "itens", tipo: "lista", itens: ["primeiro", "segundo"] },
      { id: "numeros", tipo: "tabela", colunas: ["Campo", "Valor"], linhas: [["a", "1"], ["b", "2"]] },
    ];
    seed(["canvas", "create", "--from-json", "-"], {
      versao: 1, titulo: "Canvas avançado", fontes: ["conversa:escrita"], nos: ["concept:a"], blocos: advanced,
    });
    const before = await canvasOf("canvas-avancado");
    assert.equal(before.blocos.length, 3, JSON.stringify(before));

    // Simula apenas a resposta do modelo. Persistência, revisões e sincronização são reais.
    const ai = page.locator("dialog.baak-ai");
    let response = { titulo: "Guia de retenção", texto: "A política de retenção decide quando apagar eventos." };
    await page.route("http://127.0.0.1:11434/api/chat", route => route.fulfill({
      json: { message: { content: JSON.stringify(response) } },
    }));
    const generate = async () => {
      await ai.locator("textarea").fill("Explique a retenção");
      await ai.locator("input").fill("modelo-teste");
      await ai.getByText("Gerar prévia").click();
      await ai.getByText("Aprovar e publicar").waitFor();
    };
    await page.goto(`${origin}/#/p/${project}/canvas`);
    await page.locator(".canvas-ai-open").first().click();
    assert.equal(await page.getByText("Editar Canvas").count(), 0);
    await ai.getByText("Fechar").click();
    await page.goto(`${origin}/#/p/${project}/graph?sel=concept%3Aa`);
    await page.locator(".grafo-inspector .canvas-ai-open").click();
    await generate();
    await ai.getByText("Descartar").click();
    await generate();
    await ai.getByText("Aprovar e publicar").click();
    const link = ai.getByText("Abrir Canvas");
    await link.waitFor();
    const id = (await link.getAttribute("href")).split("/").pop();
    for (let n = 0; n < 60; n++) {
      if ((await fetch(`${origin}/live/${project}/canvas/${id}.json`)).ok) break;
      await sleep(200);
    }
    const created = await canvasOf(id);
    assert.deepEqual(created.nos, ["concept:a"]);
    assert.equal(created.titulo, response.titulo);
    await link.click();
    await page.locator(".leitor-avulso[data-canvas]").waitFor();
    await page.locator(".doc-acoes a[href*='/graph?']").first().click();
    await page.locator(".canvas-encaixado").waitFor();
    assert.equal(new URLSearchParams(page.url().split("?")[1]).get("sel"), "concept:a");
    await page.goto(`${origin}/#/p/${project}/home`);
    await page.locator(".retomar-canvas").getByText(response.titulo).waitFor();
    await page.goto(`${origin}/#/p/${project}/canvas/canvas-avancado`);
    await page.locator(".doc-acoes .canvas-ai-open").click();
    await ai.locator("select").selectOption("abertura");
    response = { texto: "Revisão do agente." };
    await generate();
    assert.deepEqual((await canvasOf("canvas-avancado")).blocos, before.blocos);
    await ai.getByText("Aprovar e publicar").click();
    await link.waitFor();
    for (let n = 0; n < 60 && (await canvasOf("canvas-avancado")).revisao === before.revisao; n++) await sleep(200);
    const after = await canvasOf("canvas-avancado");
    assert.equal(after.blocos[0].texto, response.texto);
    assert.deepEqual(after.blocos.slice(1), before.blocos.slice(1));
    await ai.getByText("Fechar").click();
    await page.reload();
    await page.locator(".doc-acoes .canvas-ai-open").click();
    await ai.getByText("Só responder").click();
    response = {titulo:"Resposta",texto:"Somente leitura."};
    await ai.locator("textarea").fill("Resuma este documento");
    await ai.getByText("Gerar prévia").click();
    await ai.getByText(response.texto).waitFor();
    assert.equal(await ai.getByText("Aprovar e publicar").count(),0);
    await ai.getByText("Revisar",{exact:true}).click();
    response = {alteracoes:[{index:0,texto:"Nova explicação."}]};
    await generate();
    const selection=ai.locator("article input[type=checkbox]");
    await selection.uncheck();
    assert(await ai.getByText("Aprovar e publicar").isDisabled());
    await selection.check();
    await ai.getByText("Aprovar e publicar").click();
    await link.waitFor();
    assert.equal((await canvasOf("canvas-avancado")).blocos[0].texto,"Nova explicação.");
    await ai.getByText("Fechar").click();
    // perguntar a partir de um trecho: leva a passagem, só responde e aponta o que não veio das fontes
    await page.reload();
    await page.getByText("Nova explicação.").first().click({ clickCount: 3 });
    await page.locator(".passagem-ia button").click();
    await ai.locator("details[open]").getByText("Nova explicação.").waitFor();
    response = { titulo: "Resposta", texto: "A explicação usa o RedisCache em /api/v9/tenants." };
    await ai.locator("textarea").fill("O que isto quer dizer?");
    await ai.getByText("Gerar prévia").click();
    const support = ai.locator(".baak-ai-apoio");
    await support.locator("code").getByText("RedisCache").waitFor();
    assert.equal(await support.getAttribute("data-duvidas"), "1");
    assert.equal(await ai.getByText("Aprovar e publicar").count(), 0);
    assert.equal((await canvasOf("canvas-avancado")).blocos[0].texto, "Nova explicação.");
    await ai.getByText("Fechar").click();
    await page.unroute("http://127.0.0.1:11434/api/chat");

    // o formulário de edição não cria nem edita Canvas, mas remove
    const current = await canvasOf("canvas-avancado");
    await page.goto(`${origin}/#/p/${project}/home`);
    await page.getByRole("button", { name: "Editar", exact: true }).click();
    await button("Nova edição").click();
    await dialog.getByLabel("Entidade", { exact: true }).selectOption("canvases");
    assert.deepEqual(await dialog.getByLabel("Operação", { exact: true }).locator("option").allTextContents(), ["Remover Canvas"]);
    const record = dialog.getByLabel("Registro");
    await record.selectOption(await record.locator("option").filter({ hasText: id }).getAttribute("value"));
    page.once("dialog", (confirmation) => confirmation.accept());
    await button("Remover Canvas").click();
    for (let n = 0; n < 60 && (await fetch(`${origin}/live/${project}/canvas/${id}.json`)).ok; n++) await sleep(200);
    assert.equal((await fetch(`${origin}/live/${project}/canvas/${id}.json`)).ok, false, "o Canvas foi removido");
    assert.equal((await canvasOf("canvas-avancado")).revisao, current.revisao, "os outros Canvases ficam");
    await button("Fechar").click();
    seed(["canvas", "create", "--from-json", "-"], {
      versao: 1, titulo: "Guia de retenção", fontes: ["conversa:escrita"], nos: ["concept:a"], blocos: advanced,
    });
  }
  done.push("Canvas pela IA com descarte, publicação, revisão e preservação dos demais blocos");


  // ------------------------------------------------------------------ EDT-05
  {
    const list = `${origin}/#/p/${project}/tasks?estado=open`;
    // abrir um Trabalho o ativa (visualizador/trabalho-ativo): os endereços seguintes levam `w`, que aqui não importa
    const noWork = (want) => (url) => {
      const u = new URL(url);
      const [path, query = ""] = u.hash.split("?");
      const q = new URLSearchParams(query);
      q.delete("w");
      const rest = q.toString();
      return `${u.origin}/${path}${rest ? `?${rest}` : ""}` === want;
    };
    await page.goto(list);
    await page.getByRole("button", { name: "Novo Trabalho" }).click();
    const idInput = dialog.getByLabel("Identificador", { exact: true });
    await idInput.fill("Tarefa-UI");
    await dialog.getByText("ID canônico:").waitFor();
    await dialog.locator("code", { hasText: /^ui$/ }).waitFor();
    await button("Salvar localmente").click();
    const openTask = dialog.getByRole("link", { name: "Abrir o Trabalho" });
    await openTask.waitFor({ timeout: 20000 });
    await dialog.getByText("Confirmada no projeto: criação de Trabalho ui.").waitFor();
    let tasks = (await graph()).tasks;
    assert.equal(tasks.ui?.state, "open");
    assert.equal(tasks["tarefa-ui"], undefined, "sem tarefa com o prefixo");
    // um vínculo que já existe, feito por outra pessoa, precisa continuar depois do novo
    await remote("tasks", "ui", "update", tasks.ui, { nodes: ["concept:b"], canvases: [], specs: [], remove: { nodes: [], canvases: [], specs: [] } });
    await openTask.click();
    await page.waitForURL(noWork(`${origin}/#/p/${project}/tasks/ui`));
    await page.locator(".pt-hero").getByText("ui", { exact: true }).waitFor();

    // vincular conhecimento e Canvas no dossiê, sem JSON, e reler as seções
    await page.getByRole("button", { name: "Vincular conhecimento, Canvas ou requisitos" }).click();
    await dialog.getByRole("group", { name: "Vincular ao Trabalho ui" }).waitFor();
    await button("Sincronizar").click();
    await dialog.getByText("1 já vinculado(s), mantidos").waitFor({ timeout: 20000 });
    await button("Salvar localmente").click();
    await dialog.getByText("Escolha ao menos um nó, Canvas ou requisito para vincular.").waitFor();
    await dialog.getByLabel("Nó a vincular", { exact: true }).fill("concept:a");
    await button("Vincular").click();
    await dialog.getByLabel("Tipo de vínculo").selectOption("canvases");
    await dialog.getByLabel("Canvas a vincular", { exact: true }).fill("guia-de-retencao");
    await button("Vincular").click();
    await dialog.getByRole("button", { name: "Retirar guia-de-retencao" }).waitFor();
    await button("Salvar localmente").click();
    await dialog.getByText("Confirmada no projeto: vínculo de Trabalho ui.").waitFor({ timeout: 20000 });
    await button("Fechar").click();
    const knowledge = page.locator("section", { has: page.getByRole("heading", { name: /^Outros nós/ }) });
    await knowledge.getByRole("link", { name: "Armazenamento de eventos" }).waitFor();
    await knowledge.getByRole("link", { name: "Política de retenção" }).waitFor();
    await page.locator("section", { has: page.getByRole("heading", { name: /^Canvases/ }) }).getByText("Guia de retenção").first().waitFor();
    const nodes = (await graph()).nodes;
    for (const id of ["concept:a", "concept:b"])
      assert.ok(nodes.find((n) => n.id === id).tags.includes("task-ui"), `${id} vinculado`);

    // fechar com efeito explícito; cancelar não enfileira
    await page.getByRole("button", { name: "Fechar dossiê" }).click();
    let prompt = new Promise((resolve) => page.once("dialog", async (c) => { resolve(c.message()); await c.dismiss(); }));
    await button("Fechar Trabalho").click();
    assert.match(await prompt, /^Fechar Trabalho: ui\nProjeto: escrita\n.*mantendo seu dossiê/s);
    assert.equal(await dialog.locator("article[data-estado]").count(), 0);
    prompt = new Promise((resolve) => page.once("dialog", async (c) => { resolve(c.message()); await c.accept(); }));
    await button("Fechar Trabalho").click();
    await prompt;
    await dialog.locator(".recibos li").filter({ hasText: "fechamento · ui" }).waitFor({ timeout: 20000 });
    assert.equal((await graph()).tasks.ui.state, "closed");
    await button("Fechar").click();
    await page.getByRole("button", { name: "Fechar dossiê" }).waitFor({ state: "detached" });

    // voltar com o filtro anterior
    await page.getByRole("button", { name: "Voltar para Trabalhos" }).click();
    await page.waitForURL(noWork(list));
    assert.equal(await page.getByRole("button", { name: /^Abertos/ }).getAttribute("aria-pressed"), "true");

    // aliases: endereço e busca com tarefa-… chegam ao ID canônico
    await page.goto(`${origin}/#/p/${project}/tasks/tarefa-ui`);
    await page.waitForURL(noWork(`${origin}/#/p/${project}/tasks/ui`));
    await page.locator(".pt-hero").getByText("ui", { exact: true }).waitFor();
    await page.goto(`${origin}/#/p/${project}/tasks?q=tarefa-ui`);
    await page.locator(".pt-cartao", { hasText: "ui" }).first().waitFor();
    assert.equal(await page.locator(".pt-cartao").count(), 1);
  }
  done.push("Nova tarefa com ID canônico, vínculos guiados preservando os existentes, fechar com efeito e voltar ao filtro");

  // EDT-05: vínculo de Spec (uma Spec real, arquivada por uma Change) e retirada de vínculos no modo avançado (JSON)
  {
    const spec = "escrita/retencao";
    const change = {
      esquema: 1, id: "esc-spec", titulo: "Spec de escrita", objetivo: "Fixture", escopo: ["Teste"], naoObjetivos: ["Produção"],
      design: "Fixture", decisoes: [], dependencias: [],
      deltas: [{
        id: "d1", capacidade: spec, operacao: "adicionar", requisito: "req", nome: "Requisito de retenção",
        conteudo: { enunciado: "O sistema DEVE reter eventos.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN algo acontece", "THEN o teste confere"] }], nos: [], fontes: [], depende: [] },
      }],
      tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: [`${spec}#req#c1`], escopo: ["x"], criterios: ["y"] }],
    };
    seed(["change", "create", "--from", "-"], change);
    seed(["change", "classify", "esc-spec", "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
    seed(["change", "propose", "esc-spec", "--revision", "1"]);
    seed(["change", "approve", "esc-spec", "--revision", "1", "--approved-by", "Pessoa de teste", "--confirmation", "aprovo a revisão 1"]);
    seed(["change", "start", "esc-spec", "--revision", "1"]);
    seed(["change", "task", "esc-spec", "t1", "concluida", "--revision", "1"]);
    seed(["change", "evidence", "esc-spec", "--revision", "1", "--scenario", `${spec}#req#c1`, "--kind", "teste", "--result", "aprovado",
      "--environment", "local", "--command", "node apps/web/tests/escrita.mjs", "--commit", "0000000"]);
    seed(["change", "verify", "esc-spec", "--revision", "1"]);
    seed(["change", "archive", "esc-spec", "--revision", "1"]);
    await remote("tasks", "vinc", "create", null, {});
    const linkForm = dialog.getByRole("group", { name: "Vincular ao Trabalho vinc" });
    const specsRow = linkForm.locator(".vinculos", { hasText: "Requisitos" });
    const nodesRow = linkForm.locator(".vinculos", { hasText: "Conhecimento (nós)" });

    // vincular a Spec e dois nós no modo guiado
    await page.goto(`${origin}/#/p/${project}/tasks/vinc`);
    await page.locator(".pt-hero").getByText("vinc", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Vincular conhecimento, Canvas ou requisitos" }).click();
    await linkForm.waitFor();
    await button("Sincronizar").click();
    await dialog.getByLabel("Tipo de vínculo").selectOption("specs");
    await page.waitForFunction((id) => [...document.querySelectorAll(".baak-sync datalist option")].some((o) => o.value === id), spec, { timeout: 20000 });
    await dialog.getByLabel("Requisitos a vincular", { exact: true }).fill(spec);
    await button("Vincular").click();
    await dialog.getByRole("button", { name: `Retirar ${spec}` }).waitFor();
    await dialog.getByLabel("Tipo de vínculo").selectOption("nodes");
    for (const id of ["concept:a", "concept:b"]) {
      await dialog.getByLabel("Nó a vincular", { exact: true }).fill(id);
      await button("Vincular").click();
    }
    await button("Salvar localmente").click();
    await dialog.getByText("Confirmada no projeto: vínculo de Trabalho vinc.").waitFor({ timeout: 20000 });
    let task = (await graph()).tasks.vinc;
    assert.deepEqual(task.specs, [spec], "Spec vinculada no servidor");
    await button("Fechar").click();
    const specsSection = page.locator("section", { has: page.getByRole("heading", { name: /^Requisitos/ }) });
    await specsSection.getByRole("link", { name: spec }).waitFor();

    // reabrir: a Spec e os nós aparecem como já vinculados (mantidos), não como novas escolhas
    await page.getByRole("button", { name: "Vincular conhecimento, Canvas ou requisitos" }).click();
    await linkForm.waitFor();
    await specsRow.getByText("1 já vinculado(s), mantidos").waitFor({ timeout: 20000 });
    await nodesRow.getByText("2 já vinculado(s), mantidos").waitFor({ timeout: 20000 });
    assert.equal(await linkForm.getByRole("button", { name: /^Retirar / }).count(), 0, "nada novo escolhido ao reabrir");
    await dialog.getByLabel("Tipo de vínculo").selectOption("specs");
    await dialog.getByLabel("Requisitos a vincular", { exact: true }).fill(spec);
    await dialog.getByText("Já vinculado a este Trabalho.").waitFor();
    assert.ok(await button("Vincular").isDisabled(), "não vincula de novo");

    // modo avançado (JSON): retirar a Spec e um nó; o outro nó continua
    await button("Modo avançado (JSON)").click();
    await dialog.getByLabel("Vínculos a retirar", { exact: true }).fill(JSON.stringify({ nodes: ["concept:a"], canvases: [], specs: [spec] }));
    assert.equal(await dialog.getByLabel("Requisitos a vincular", { exact: true }).inputValue(), "[]", "o modo avançado não repete os vínculos atuais");
    await button("Salvar localmente").click();
    await dialog.getByText("Confirmada no projeto: vínculo de Trabalho vinc.").waitFor({ timeout: 20000 });
    task = (await graph()).tasks.vinc;
    assert.equal(task.specs, undefined, "Spec retirada no servidor");
    const nodes = (await graph()).nodes;
    assert.ok(!nodes.find((n) => n.id === "concept:a").tags.includes("task-vinc"), "concept:a retirado");
    assert.ok(nodes.find((n) => n.id === "concept:b").tags.includes("task-vinc"), "concept:b mantido");
    await button("Fechar").click();
    await page.reload();
    await page.locator(".pt-hero").getByText("vinc", { exact: true }).waitFor();
    await specsSection.getByText("Nenhuma spec de requisitos vinculada ou citada.", { exact: false }).waitFor();
    const knowledge = page.locator("section", { has: page.getByRole("heading", { name: /^Outros nós/ }) });
    await knowledge.getByRole("link", { name: "Política de retenção" }).waitFor();
    assert.equal(await knowledge.getByRole("link", { name: "Armazenamento de eventos" }).count(), 0, "concept:a saiu do dossiê");
  }
  done.push("vínculo de Spec real no modo guiado, reabertura com vínculos mantidos e retirada de Spec e nó no modo avançado (JSON)");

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

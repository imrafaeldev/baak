// Épico C: revisão de nó/relação (GOV-01), próximo passo da Change (GOV-02) e Roadmap (GOV-03).
// Run from the repository root after
// building baak-cli and the web app. Cada seção usa fixtures descartáveis num banco temporário.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-governanca-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const project = "governanca";
execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const seed = (args, input) =>
  JSON.parse(
    execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], {
      input: input && JSON.stringify(input),
      stdio: ["pipe", "pipe", "ignore"],
    }).toString() || "null",
  );

/** Contrato mínimo completo (um delta, um cenário e uma tarefa). */
const contract = (id, titulo, dependencias = []) => ({
  esquema: 1, id, titulo, objetivo: "Fixture de governança", escopo: ["Teste"], naoObjetivos: ["Produção"], design: "Fixture",
  decisoes: [], dependencias,
  deltas: [{
    id: "d1", capacidade: `teste/${id}`, operacao: "adicionar", requisito: "req", nome: "Requisito de teste",
    conteudo: { enunciado: "O sistema DEVE ser testado.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN algo acontece", "THEN o teste confere"] }], nos: [], fontes: [], depende: [] },
  }],
  tarefas: [{ id: "t1", titulo: "Tarefa de teste", obrigatoria: true, depende: [], cenarios: [`teste/${id}#req#c1`], escopo: ["x"], criterios: ["y"] }],
});
/** Três estados: toda Change nasce `proposta`; `aprovada` só registra a aprovação (o estado continua proposta);
 * `em-implementacao` inicia. */
const change = (id, titulo, dependencias, until) => {
  seed(["change", "create", "--from", "-"], contract(id, titulo, dependencias));
  if (until === "nova") return;
  seed(["change", "classify", id, "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
  if (until === "proposta") return;
  if (until === "aprovada") {
    seed(["change", "approve", id, "--revision", "1", "--approved-by", "Pessoa de teste", "--confirmation", "aprovo a revisão 1"]);
    return;
  }
  seed(["change", "start", id, "--revision", "1"]);
};

let server;
let browser;
const done = [];
try {
  // GOV-03: base em implementação, proposta aprovada que aguarda a base e proposta livre
  change("gov-base", "Base em implementação", [], "em-implementacao");
  change("gov-aprovada", "Aprovada que aguarda", ["gov-base"], "aprovada");
  change("gov-livre", "Proposta livre", [], "proposta");

  // Início: projetos próprios para a retomada (cada um só com o seu índice)
  const seedIn = (proj, args, input) =>
    execFileSync(baak, [...args, ...db, "--project", proj, "--by", "test"], { input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "ignore"] });
  const changeIn = (proj, id, titulo, until, dependencias = []) => {
    seedIn(proj, ["change", "create", "--from", "-"], contract(id, titulo, dependencias));
    if (until === "nova") return;
    seedIn(proj, ["change", "classify", id, "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
    if (until === "em-implementacao") seedIn(proj, ["change", "start", id, "--revision", "1"]);
  };
  for (const p of ["inicio", "propostas", "vazio", "muitas"]) execFileSync(baak, ["project", "create", p, ...db], { stdio: "ignore" });
  changeIn("inicio", "ini-impl-antiga", "Implementação antiga", "em-implementacao");
  await sleep(1100);
  changeIn("inicio", "ini-bloqueada", "Proposta que aguarda", "proposta", ["ini-impl-antiga"]);
  await sleep(1100);
  changeIn("inicio", "ini-revisada", "Proposta revisada", "proposta");
  seedIn("inicio", ["change", "revise", "ini-revisada", "--revision", "1", "--from", "-"], contract("ini-revisada", "Proposta revisada, r2"));
  await sleep(1100);
  changeIn("inicio", "ini-impl-nova", "Implementação recente", "em-implementacao");
  changeIn("propostas", "pro-antiga", "Proposta antiga", "proposta");
  await sleep(1100);
  changeIn("propostas", "pro-nova", "Proposta nova", "proposta");
  for (let n = 1; n <= 30; n++) changeIn("muitas", `mui-${String(n).padStart(2, "0")}`, `Change ${n}`, "nova");

  // Trabalho ↔ Change: duas Changes criadas dentro do Trabalho trab-x (uma em implementação) e uma avulsa
  execFileSync(baak, ["project", "create", "trabalho", ...db], { stdio: "ignore" });
  const seedWork = (args, input, task) =>
    execFileSync(baak, [...args, ...db, "--project", "trabalho", "--by", "test", ...(task ? ["--task", task] : [])], { input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "ignore"] });
  seedWork(["change", "create", "--from", "-"], contract("trab-um", "Primeira do Trabalho"), "trab-x");
  seedWork(["change", "classify", "trab-um", "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
  seedWork(["change", "start", "trab-um", "--revision", "1"]);
  seedWork(["change", "create", "--from", "-"], contract("trab-dois", "Segunda do Trabalho"), "trab-x");
  seedWork(["change", "create", "--from", "-"], contract("trab-avulsa", "Change avulsa"));
  // busca transversal: uma evidência aprovada do cenário de trab-um
  seedWork(["change", "evidence", "trab-um", "--revision", "1", "--scenario", "teste/trab-um#req#c1", "--kind", "teste", "--result", "aprovado",
    "--environment", "local", "--command", "node apps/web/tests/governanca.mjs", "--commit", "0000000"]);
  // Trabalho ativo: um segundo Trabalho (trab-y) e um canvas para navegar entre telas com o contexto
  seedWork(["change", "create", "--from", "-"], contract("trab-tres", "Do outro Trabalho"), "trab-y");
  seedWork(["add-node", "--type", "concept", "--id", "concept:alvo-trab", "--title", "Alvo do Trabalho", "--summary", "Nó citado pelo canvas.",
    "--source", "conversation:trabalho-ativo", "--no-domain"]);
  const guia = JSON.parse(seedWork(["canvas", "create", "--from-json", "-"], {
    titulo: "Guia do Trabalho", versao: 1, nos: ["concept:alvo-trab"], fontes: ["conversa:trabalho-ativo"],
    blocos: [{ id: "intro", tipo: "markdown", texto: "Corpo do guia." }],
  }).toString()).id;
  // painel contextual: o canvas pertence aos dois Trabalhos; uma spec consolidada (trab-base) para o requisito
  seedWork(["task", "link", "trab-x", "--canvas", guia]);
  seedWork(["task", "link", "trab-y", "--canvas", guia]);
  seedWork(["change", "create", "--from", "-"], contract("trab-base", "Base consolidada"));
  seedWork(["change", "start", "trab-base", "--revision", "1"]);
  seedWork(["change", "archive", "trab-base", "--revision", "1"]);
  // foco no Trabalho: um nó registrado em trab-x, um canvas e uma spec que não são dele, e a spec base vinculada a trab-x
  seedWork(["add-node", "--type", "concept", "--id", "concept:do-trab-x", "--title", "Nó do Trabalho X", "--summary", "Registrado dentro do Trabalho.",
    "--source", "conversation:foco", "--no-domain"], undefined, "trab-x");
  seedWork(["canvas", "create", "--from-json", "-"], {
    titulo: "Canvas avulso", versao: 1, nos: ["concept:do-trab-x"], fontes: ["conversa:foco"],
    blocos: [{ id: "intro", tipo: "markdown", texto: "Fora do Trabalho." }],
  });
  seedWork(["change", "create", "--from", "-"], contract("trab-fora", "Spec fora do Trabalho"));
  seedWork(["change", "start", "trab-fora", "--revision", "1"]);
  seedWork(["change", "archive", "trab-fora", "--revision", "1"]);
  seedWork(["task", "link", "trab-x", "--spec", "teste/trab-base"]);
  // revisão após a Change: um nó cita apps/web/src/api.ts, um canvas e um requisito citam o nó; a Change que toca o
  // arquivo é concluída depois (e uma que só toca arquivo sem citação, para a lista vazia)
  execFileSync(baak, ["project", "create", "revisao", ...db], { stdio: "ignore" });
  const seedRev = (args, input) => seedIn("revisao", args, input);
  seedRev(["add-node", "--type", "concept", "--id", "concept:cliente-api", "--title", "Cliente da API", "--summary", "Lê as rotas do servidor.",
    "--source", "code:apps:web/src/api.ts", "--no-domain"]);
  const revCanvas = JSON.parse(seedRev(["canvas", "create", "--from-json", "-"], {
    titulo: "Mapa do cliente", versao: 1, nos: ["concept:cliente-api"], fontes: ["conversa:revisao"],
    blocos: [{ id: "intro", tipo: "markdown", texto: "O cliente da API." }],
  }).toString()).id;
  const touching = (id, titulo, escopo, nos = []) => {
    const c = contract(id, titulo);
    c.deltas[0].conteudo.nos = nos;
    c.tarefas[0].escopo = escopo;
    return c;
  };
  seedRev(["change", "create", "--from", "-"], touching("rev-base", "Requisito que cita o cliente", ["docs"], ["concept:cliente-api"]));
  seedRev(["change", "start", "rev-base", "--revision", "1"]);
  seedRev(["change", "archive", "rev-base", "--revision", "1"]);
  seedRev(["change", "create", "--from", "-"], touching("rev-mudanca", "Muda o cliente", ["apps/web/src/api.ts"]));
  seedRev(["change", "start", "rev-mudanca", "--revision", "1"]);
  const revArchive = JSON.parse(seedRev(["change", "archive", "rev-mudanca", "--revision", "1"]).toString());
  seedRev(["change", "create", "--from", "-"], touching("rev-solta", "Toca arquivo sem citação", ["src/nada/aqui.rs"]));
  seedRev(["change", "start", "rev-solta", "--revision", "1"]);
  const revEmpty = JSON.parse(seedRev(["change", "archive", "rev-solta", "--revision", "1"]).toString());

  // origem das decisões, dúvida em aberto, provas e efeitos fora do contrato: uma Change em implementação e uma concluída
  execFileSync(baak, ["project", "create", "decisoes", ...db], { stdio: "ignore" });
  const seedDec = (args, input) => seedIn("decisoes", args, input);
  const decided = contract("dec-um", "Decisões e provas");
  decided.deltas[0].conteudo.cenarios = [["c1", "Entrada vazia"], ["c2", "Entrada repetida"]]
    .map(([id, nome]) => ({ id, nome, obrigatorio: true, passos: ["WHEN algo acontece", "THEN o teste confere"] }));
  const scenario = (id) => `teste/dec-um#req#${id}`;
  decided.tarefas[0].cenarios = [scenario("c1"), scenario("c2")];
  decided.decisoes = [
    { id: "antiga", titulo: "Decisão antiga", texto: "Escrita antes de haver origem." },
    { id: "da-pessoa", titulo: "Formato", texto: "Usar TOON.", origem: "pessoa", por: "Rafael", confirmacao: "frase reservada da pessoa", cenarios: [scenario("c1")] },
    { id: "palpite", titulo: "Cache", texto: "Sem cache.", origem: "suposicao" },
    { id: "confirmado", titulo: "Limite", texto: "Cem itens.", origem: "suposicao" },
    { id: "duvida", titulo: "Ordem", texto: "Falta decidir a ordem.", situacao: "aberta", pergunta: "Ordenar por data ou por nome?" },
  ];
  seedDec(["change", "create", "--from", "-"], decided);
  seedDec(["change", "start", "dec-um", "--revision", "1"]);
  seedDec(["change", "confirm", "dec-um", "confirmado", "--revision", "1", "--confirmed-by", "Ana", "--confirmation", "outra frase reservada"]);
  const proof = ["change", "evidence", "dec-um", "--revision", "1", "--kind", "teste", "--environment", "local", "--source", "README.md"];
  seedDec([...proof, "--scenario", scenario("c2"), "--result", "aprovado", "--command", "npm test"]);
  // --by e afins vêm antes do `--`: tudo depois dele é o comando executado
  execFileSync(baak, [...proof, "--scenario", scenario("c1"), ...db, "--project", "decisoes", "--by", "test", "--run", "--", "true"], { stdio: "ignore" });
  const effect = JSON.stringify([{ descricao: "Grava um arquivo de log", fontes: ["README.md"] }]);
  // com a tarefa pendente a verificação reprova (saída diferente de zero), e o efeito fica registrado mesmo assim
  const record = (id) => {
    try {
      execFileSync(baak, ["change", "verify", id, "--revision", "1", "--effects", "-", ...db, "--project", "decisoes", "--by", "test"], { input: effect, stdio: ["pipe", "ignore", "ignore"] });
    } catch {
      /* VERIFICACAO_REPROVADA */
    }
  };
  record("dec-um");
  seedDec(["change", "create", "--from", "-"], contract("dec-fim", "Concluída com efeito"));
  seedDec(["change", "start", "dec-fim", "--revision", "1"]);
  record("dec-fim");
  seedDec(["change", "archive", "dec-fim", "--revision", "1"]);

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const failures = [];

  // ------------------------------------------------------------------ GOV-03
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    page.on("pageerror", (e) => failures.push(e.message));
    page.setDefaultTimeout(10000);
    const roadmap = `${origin}/#/p/${project}/roadmap`;
    await page.goto(`${roadmap}?vista=lista`);
    const list = page.getByRole("list", { name: "Changes em ordem de leitura" });
    await list.waitFor();
    // o rótulo nunca diz "pronta": prontidão das dependências e estado lado a lado
    assert.equal(await page.getByText(/\bprontas?\b/i).count(), 0, "nenhum rótulo 'pronta'");
    // só os três estados aparecem: nenhum rótulo de rascunho, aprovada, verificada ou arquivada
    assert.equal(await list.getByText(/^(rascunho|aprovada|verificada|arquivada)$/).count(), 0, "sem estados antigos");
    const row = (id) => list.locator(`li[data-id="${id}"]`);
    await row("gov-livre").getByText("dependências atendidas").waitFor();
    await row("gov-livre").getByText("proposta", { exact: true }).waitFor();
    await row("gov-base").getByText("implementação", { exact: true }).waitFor();
    // a aprovação registrada não muda o estado: continua proposta, e aguarda a base
    await row("gov-aprovada").getByText("proposta", { exact: true }).waitFor();
    assert.equal(await row("gov-aprovada").getByText("dependências atendidas").count(), 0, "proposta bloqueada não aparece com dependências atendidas");
    await row("gov-aprovada").getByText("aguarda 1 Change").waitFor();
    // a ordem da lista é a da linha: a dependência antes da dependente
    const order = await list.locator("li").evaluateAll((lis) => lis.map((li) => li.dataset.id));
    assert.ok(order.indexOf("gov-base") < order.indexOf("gov-aprovada"), order.join());
    await page.getByText(/1 com dependências atendidas/).waitFor();

    // o botão Detalhes, sempre visível, abre o detalhe com os dois eixos
    await row("gov-aprovada").getByRole("button", { name: "Detalhes de Aprovada que aguarda" }).click();
    const detail = page.locator(".rm-corpo > .rm-detalhe");
    await detail.getByRole("heading", { name: "Aprovada que aguarda" }).waitFor();
    await detail.getByText("Proposta, mas ainda não pode iniciar: há dependências não concluídas.").waitFor();
    await detail.getByText("Aguarda 1 de 1 dependências serem concluídas.").waitFor();
    assert.equal(await row("gov-aprovada").getAttribute("aria-current"), "true");
    await row("gov-livre").getByRole("button", { name: /^Detalhes de/ }).click();
    await detail.getByText(/Dependências atendidas: todas as dependências/).waitFor();
    await detail.getByText("Proposta com dependências atendidas: pode iniciar a implementação.").waitFor();
    await row("gov-base").getByRole("button", { name: /^Detalhes de/ }).click();
    await detail.getByText("Em implementação.").waitFor();

    // revelar uma dependência fora do filtro limpa os filtros e avisa
    await page.goto(`${roadmap}?vista=lista&estado=proposta&m=gov-aprovada`);
    await page.getByText("2 Changes nos filtros.").waitFor();
    await detail.getByRole("button", { name: /Base em implementação/ }).click();
    await page.getByRole("status").filter({ hasText: "Os filtros foram limpos para mostrar gov-base, que estava fora deles." }).waitFor();
    assert.ok(!page.url().includes("estado="), page.url());
    await row("gov-base").waitFor();

    // UI-02: filtro sem correspondência diz isso uma vez e oferece limpar, sem confundir com Roadmap vazio
    await page.goto(`${roadmap}?vista=lista&estado=cancelada`);
    await page.getByRole("status").filter({ hasText: "Nenhuma Change passa nos filtros." }).waitFor();
    assert.equal(await page.getByText("Este projeto ainda não tem Changes.").count(), 0);
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await row("gov-base").waitFor();
    assert.ok(!page.url().includes("estado="), page.url());

    // a linha continua disponível e usa os mesmos rótulos
    await page.getByRole("group", { name: "Forma de leitura do Roadmap" }).getByRole("button", { name: "Linha" }).click();
    await page.locator('.rm-cartao[data-id="gov-livre"]').getByText("dependências atendidas").waitFor();
    assert.equal(await page.getByRole("list", { name: "Changes em ordem de leitura" }).count(), 0);
    await context.close();

    // 390 px: tocar em Detalhes abre a folha num toque só; na linha, a alça mostra um controle visível
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const p = await phone.newPage();
    p.on("pageerror", (e) => failures.push(e.message));
    p.setDefaultTimeout(10000);
    await p.goto(`${roadmap}?vista=lista`);
    const phoneRow = p.locator('.rm-l li[data-id="gov-aprovada"]');
    const open = phoneRow.getByRole("button", { name: /^Detalhes de/ });
    const box = await open.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.height >= 44, `Detalhes visível e tocável: ${JSON.stringify(box)}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390), "sem rolagem horizontal a 390 px");
    await open.tap();
    const sheet = p.getByRole("dialog", { name: "Detalhes da Change" });
    await sheet.getByText("Proposta, mas ainda não pode iniciar: há dependências não concluídas.").waitFor();
    await sheet.getByRole("link", { name: "Abrir a Change →" }).waitFor();
    await p.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await p.getByRole("button", { name: "Linha" }).tap();
    await p.locator('.rm-cartao[data-id="gov-livre"]').tap();
    const handle = p.getByRole("button", { name: "Detalhes da Change" });
    await handle.waitFor();
    const hb = await handle.boundingBox();
    assert.ok(hb && hb.y + hb.height <= 844 && hb.width > 0, `alça visível na tela: ${JSON.stringify(hb)}`);
    assert.ok(await handle.locator(".rm-alca-txt").evaluate((el) => el.getBoundingClientRect().width > 20), "o texto da alça é visível");
    await handle.tap();
    await sheet.getByText("Proposta com dependências atendidas: pode iniciar a implementação.").waitFor();
    await phone.close();

    // movimento reduzido: a lista é o padrão, sem depender do "Assistir"
    const calm = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    const c = await calm.newPage();
    c.on("pageerror", (e) => failures.push(e.message));
    await c.goto(roadmap);
    await c.getByRole("list", { name: "Changes em ordem de leitura" }).waitFor();
    assert.equal(await c.getByRole("button", { name: "Lista" }).getAttribute("aria-pressed"), "true");
    assert.equal(await c.getByRole("button", { name: "Assistir" }).count(), 0, "a lista não tem playback");
    await c.getByRole("button", { name: "Linha" }).click();
    assert.ok(c.url().includes("vista=linha"), c.url());
    await c.getByRole("button", { name: "Assistir" }).waitFor();
    await calm.close();
  }
  done.push("Roadmap com três estados separa dependências atendidas do estado, lista em ordem com Detalhes visível em 390 px e movimento reduzido sem playback");

  // ------------------------------------------------------------------ GOV-01
  {
    // suspeita sintética: três nós dependem de uma fonte cujo conteúdo muda
    const node = (n) => seed(["add-node", "--type", "concept", "--id", `concept:gov-${n}`, "--title", `Gov ${n}`, "--summary", `Resumo ${n}`, "--source", "conversation:teste de governança", "--no-domain"]);
    for (const n of ["fonte", "dependente", "outro", "terceiro"]) node(n);
    for (const n of ["dependente", "outro", "terceiro"]) seed(["link", `concept:gov-${n}`, "depends-on", "concept:gov-fonte", "--description", "depende da fonte"]);
    seed(["update-node", "concept:gov-fonte", "--summary", "Resumo novo da fonte"]);
    const edge = "concept:gov-outro|depends-on|concept:gov-fonte";

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    page.on("pageerror", (e) => failures.push(e.message));
    page.setDefaultTimeout(10000);
    // UI-02: aba sem itens distingue filtro vazio de fila vazia e volta a mostrar todos
    await page.goto(`${origin}/#/p/${project}/pending?status=expired`);
    await page.getByText("Nenhum item da fila corresponde a este filtro.").waitFor();
    await page.getByRole("button", { name: "Mostrar todos os itens" }).click();
    assert.ok(!page.url().includes("status=expired"), page.url());
    await page.goto(`${origin}/#/p/${project}/pending`);
    const queue = page.locator(".lista");
    await queue.locator("li.fila-item").first().waitFor();
    const ids = () => queue.locator("li.fila-item").evaluateAll((lis) => lis.map((li) => li.dataset.id));
    const before = await ids();
    const position = before.indexOf("concept:gov-outro");
    assert.ok(position > 0, `o item revisado não é o primeiro da fila: ${before.join()}`);
    const row = queue.locator('li.fila-item[data-id="concept:gov-outro"]');

    // motivo e fonte na própria fila
    await row.getByRole("button", { name: "Revisar Gov outro" }).click();
    assert.ok(page.url().includes("rev=concept%3Agov-outro"), page.url());
    const panel = row.locator(".revisao-handoff");
    await panel.getByRole("heading", { name: "Por que revisar" }).waitFor();
    await panel.getByText("Vizinho mudou:").waitFor();
    await panel.getByRole("link", { name: "concept:gov-fonte" }).waitFor();
    await panel.locator(".revisao-fontes li").filter({ hasText: "teste de governança" }).waitFor();
    // não se confunde com edição; efeitos de alteração e invalidação explícitos
    await panel.getByText(/Editar campos não é revisar/).waitFor();
    await panel.getByText(/nível de confiança rebaixado e os itens que dependem dele ficam suspeitos/).waitFor();
    await panel.getByText(/O item fica obsoleto: sai das leituras de válidos, mas não é apagado/).waitFor();
    // nenhuma decisão vem marcada: registrar só depois de escolher
    assert.equal(await panel.getByRole("radio", { checked: true }).count(), 0);
    assert.equal(await panel.getByRole("button", { name: "Registrar decisão" }).isDisabled(), true);
    await panel.getByRole("radio", { name: /Sem alteração/ }).check();
    // o caminho por terminal continua inteiro, recolhido
    await panel.getByText("Registrar pelo terminal", { exact: true }).click();

    // decisão "sem alteração" com nota: o comando sai com item, projeto e nota
    await panel.getByLabel("Nota da revisão (motivo, opcional)").fill("fonte conferida, nada muda");
    const command = await panel.locator(".comando code").innerText();
    assert.equal(command, `baak revalidate 'concept:gov-outro' --result unchanged --project '${project}' --by "$USER" --note 'fonte conferida, nada muda'`);
    await panel.getByRole("button", { name: "Copiar comando" }).click();
    await panel.getByText("Comando copiado. Rode no terminal e depois atualize o status.").first().waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);

    // atualizar antes de rodar não dá a revisão como feita
    await panel.getByRole("button", { name: "Já rodei: atualizar status" }).click();
    await panel.getByText(/Ainda não há revisão nova registrada/).waitFor();

    // a pessoa roda o comando copiado (o mesmo texto, no shell)
    execFileSync("bash", ["-c", command], {
      env: { ...process.env, PATH: `${join(process.cwd(), "target/debug")}:${process.env.PATH}`, BAAK_DATABASE_URL: db[1], USER: "pessoa-revisora" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await panel.getByRole("button", { name: "Já rodei: atualizar status" }).click();
    await panel.getByText(/Revisão registrada: .*, por pessoa-revisora, .*Agora o item está ativo\./).waitFor();
    // a posição na fila é preservada e o status atualizado
    await row.getByText("Gov outro foi revisado e saiu da fila: agora está ativo.").waitFor();
    const after = await ids();
    assert.equal(after.indexOf("concept:gov-outro"), position, `mesma posição: ${after.join()}`);
    assert.equal(after.length, before.length, "a linha revisada continua no lugar");
    const pending = await (await fetch(`${origin}/api/projects/${project}/pending`)).json();
    assert.ok(!pending.some((p) => p.id === "concept:gov-outro"), "fora da fila no servidor");

    // revisão concorrente: outra pessoa revisa a relação depois que a revisão foi aberta
    const edgeRow = queue.locator(`li.fila-item[data-id="${edge}"]`);
    await edgeRow.getByRole("button", { name: /^Revisar / }).click();
    const edgePanel = edgeRow.locator(".revisao-handoff");
    await edgePanel.getByRole("radio", { name: /Inválido/ }).check();
    await edgePanel.getByText("Registrar pelo terminal", { exact: true }).click();
    assert.match(await edgePanel.locator(".comando code").innerText(), /--result invalid/);
    seed(["revalidate", edge, "--result", "changed"]);
    await edgePanel.getByRole("button", { name: "Copiar comando" }).click();
    const conflict = edgePanel.getByRole("alert");
    await conflict.getByText("O item mudou desde que você abriu a revisão").waitFor();
    await conflict.getByText(/Outra revisão foi registrada: .*, por test/).waitFor();
    await conflict.getByText("Nada foi registrado nem copiado. Releia o motivo e as fontes antes de decidir.").waitFor();
    assert.notEqual(await page.evaluate(() => navigator.clipboard.readText()), await edgePanel.locator(".comando code").innerText());
    // reler adota o estado atual; copiar volta a funcionar
    await conflict.getByRole("button", { name: "Reler o item e continuar" }).click();
    assert.equal(await edgePanel.getByRole("radio", { checked: true }).count(), 0, "a decisão antiga não vale para o que mudou");
    await edgePanel.getByRole("radio", { name: /Sem alteração/ }).check();
    await edgePanel.getByRole("button", { name: "Copiar comando" }).click();
    await edgePanel.getByText("Comando copiado. Rode no terminal e depois atualize o status.").first().waitFor();

    // depois de copiar, uma decisão diferente registrada por outra pessoa também aparece como conflito
    const third = queue.locator('li.fila-item[data-id="concept:gov-terceiro"]');
    await third.getByRole("button", { name: "Revisar Gov terceiro" }).click();
    const thirdPanel = third.locator(".revisao-handoff");
    await thirdPanel.getByRole("radio", { name: /Sem alteração/ }).check();
    await thirdPanel.getByText("Registrar pelo terminal", { exact: true }).click();
    await thirdPanel.getByRole("button", { name: "Copiar comando" }).click();
    await thirdPanel.getByText(/Comando copiado/).first().waitFor();
    seed(["revalidate", "concept:gov-terceiro", "--result", "invalid"]);
    await thirdPanel.getByRole("button", { name: "Já rodei: atualizar status" }).click();
    await thirdPanel.getByRole("alert").getByText(/Outra revisão foi registrada/).waitFor();

    // gravação direta em duas sessões: a primeira confirma no próprio objeto, a segunda não sobrescreve
    node("origem");
    seed(["add-node", "--type", "concept", "--id", "concept:gov-duas", "--title", "Gov duas", "--summary", "Aberto em duas sessões", "--source", "conversation:teste de governança", "--no-domain"]);
    seed(["link", "concept:gov-duas", "depends-on", "concept:gov-origem", "--description", "depende da origem"]);
    seed(["update-node", "concept:gov-origem", "--summary", "Resumo novo da origem"]);
    const session = async () => {
      const p = await context.newPage();
      p.setDefaultTimeout(10000);
      await p.goto(`${origin}/#/p/${project}/pending?rev=${encodeURIComponent("concept:gov-duas")}`);
      const at = p.locator('li.fila-item[data-id="concept:gov-duas"] .revisao-handoff');
      await at.getByRole("radio", { name: /Alterado/ }).check();
      return { p, at };
    };
    const [one, two] = [await session(), await session()];
    await one.at.getByRole("button", { name: "Registrar decisão" }).click();
    await one.at.getByRole("heading", { name: "Decisão registrada" }).waitFor();
    await one.at.getByText(/Revisão registrada: alterad[ao], .*Agora o item está ativo\./).waitFor();
    await two.at.getByRole("button", { name: "Registrar decisão" }).click();
    await two.at.getByRole("alert").getByText("O item mudou desde que você abriu a revisão").waitFor();
    await two.at.getByText("Você leu:").first().waitFor();
    await two.at.getByText("Agora:").first().waitFor();
    const twice = await (await fetch(`${origin}/api/projects/${project}/nodes/${encodeURIComponent("concept:gov-duas")}`)).json();
    assert.equal(twice.cycle.reviews, 1, "só a primeira decisão foi gravada");
    await one.p.close();
    await two.p.close();

    // a revisão aberta pela URL de um item que já saiu da fila é explicada, não some em silêncio
    await page.goto(`${origin}/#/p/${project}/pending?rev=${encodeURIComponent(edge)}`);
    await page.reload();
    await page.getByText(`${edge} não está mais na fila desta visão`, { exact: false }).waitFor();
    // recarregar mantém a revisão aberta pela URL; o inspector leva à fila
    await queue.locator('li.fila-item[data-id="concept:gov-dependente"]').getByRole("button", { name: "Revisar Gov dependente" }).click();
    await page.reload();
    await queue.locator('li.fila-item[data-id="concept:gov-dependente"] .revisao-handoff').waitFor();
    await page.goto(`${origin}/#/p/${project}/graph?sel=${encodeURIComponent("concept:gov-dependente")}`);
    const inspector = page.locator(".grafo-inspector");
    await inspector.locator(".revisao-handoff").waitFor();
    await inspector.getByRole("radio", { name: /Sem alteração/ }).check();
    await inspector.getByText("Registrar pelo terminal", { exact: true }).click();
    assert.match(await inspector.locator(".comando code").innerText(), /^baak revalidate 'concept:gov-dependente' --result unchanged --project 'governanca'/);
    const toQueue = inspector.getByRole("link", { name: "Abrir na Revisão do conhecimento →" });
    assert.match(await toQueue.getAttribute("href"), /\/pending\?rev=concept%3Agov-dependente$/);
    await toQueue.click();
    await queue.locator('li.fila-item[data-id="concept:gov-dependente"] .revisao-handoff').waitFor();
    await context.close();
  }
  done.push("Revisão com motivo e fonte na fila, comando da CLI com item e nota, status atualizado na mesma posição e conflito de revisão concorrente");

  // GOV-02: o detalhe mostra somente o próximo passo da revisão visível. Três estados: proposta inicia, em
  // implementação conclui; aprovação, verificação, tarefas e evidências são avisos, nunca bloqueios.
  {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const detail = `${origin}/#/p/${project}/changes/`;
    const next = page.getByRole("region", { name: "Próximo passo" });
    // proposta livre: iniciar está liberado sem aprovação; a falta dela é só um aviso
    await page.goto(detail + "gov-livre");
    await next.getByRole("heading", { name: "Iniciar a implementação" }).waitFor();
    await next.getByText("Pré-condições atendidas").waitFor();
    assert.equal(await next.getByText("Exige decisão humana expressa").count(), 0, "nenhum passo exige aprovação");
    await next.getByText("Sem aprovação humana registrada para esta revisão").waitFor();
    await next.getByRole("button", { name: /Abrir no editor/ }).waitFor();
    await next.getByText(/Contrato gov-livre · revisão 1 · [0-9a-f]{12} · criada por test/).waitFor();
    assert.match(await next.locator(".ch-proximo-cli code").innerText(), /^baak change start 'gov-livre' --revision 1 /);
    // aprovada que aguarda: a aprovação aparece como registro, e só a dependência bloqueia o início
    await page.goto(detail + "gov-aprovada");
    await next.getByText("Aprovada por Pessoa de teste na revisão 1").waitFor();
    await next.getByText("Dependências ainda não concluídas").waitFor();
    assert.equal(await next.getByRole("button", { name: /Abrir no editor/ }).count(), 0);
    // em implementação: concluir está liberado mesmo com tarefa pendente, sem evidência e sem verificação
    await page.goto(detail + "gov-base");
    await next.getByRole("heading", { name: "Concluir e consolidar nas specs" }).waitFor();
    await next.getByText("Pré-condições atendidas").waitFor();
    const notes = next.locator(".ch-proximo-avisos");
    await notes.getByText(/Tarefas obrigatórias não concluídas/).waitFor();
    await notes.getByText(/Cenários obrigatórios sem evidência aprovada/).waitFor();
    // poucos itens abrem sozinhos; o cenário aparece pelo nome, dentro do requisito, com o comando que o comprova
    const noProof = notes.locator("li[data-codigo='CENARIO_SEM_EVIDENCIA']");
    await noProof.getByText("1 de 1").waitFor();
    await noProof.getByText("Requisito de teste", { exact: true }).waitFor();
    await noProof.getByRole("group", { name: "Copiar o comando de evidência de c1" }).getByRole("button").waitFor();
    await notes.locator("li[data-codigo='TAREFA_PENDENTE']").getByText("Tarefa de teste").waitFor();
    await noProof.getByRole("button", { name: "Ver a conformidade" }).click();
    await page.waitForURL(/secao=conformidade/);
    await notes.getByText("Sem verificação registrada para esta revisão").waitFor();
    await next.getByRole("button", { name: /Abrir no editor/ }).waitFor();
    assert.match(await next.locator(".ch-proximo-cli code").innerText(), /^baak change archive 'gov-base' --revision 1 /);
    // revisão histórica só leitura
    change("gov-revisada", "Revisão anterior", [], "nova");
    seed(["change", "revise", "gov-revisada", "--revision", "1", "--from", "-"], contract("gov-revisada", "Revisão atual"));
    await page.goto(detail + "gov-revisada?rev=1");
    await next.getByText(/Revisão histórica \(r1\)/).waitFor();
    assert.equal(await next.getByRole("button", { name: /Abrir no editor/ }).count(), 0);
    await next.getByRole("button", { name: "Ir para a revisão atual (r2)" }).click();
    await next.getByRole("heading", { name: "Iniciar a implementação" }).waitFor();

    // concluir pela CLI sem verificação consolida a spec; a Change fica concluída e sem próximo passo
    change("gov-exec", "Concluída sem verificação", [], "em-implementacao");
    const concluded = seed(["change", "archive", "gov-exec", "--revision", "1"]);
    assert.equal(concluded.state, "concluida");
    await page.goto(detail + "gov-exec");
    await next.getByText("Sem próximo passo: a Change está encerrada (concluída ou cancelada).").waitFor();
    await page.locator(".ch-ciclo [aria-current=step] .ch-ciclo-rot").getByText("concluída", { exact: true }).waitFor();
    assert.equal(await page.locator(".ch-ciclo li").count(), 3, "o ciclo tem três estados");

    // revisão concorrente: a página aberta na r1 não abre a aprovação depois que a r2 chegou
    change("gov-corrida", "Corrida de revisões", [], "proposta");
    await page.goto(detail + "gov-corrida");
    await next.getByRole("button", { name: /Abrir no editor/ }).waitFor();
    seed(["change", "revise", "gov-corrida", "--revision", "1", "--from", "-"], contract("gov-corrida", "Corrida, revisão 2"));
    await next.getByRole("button", { name: /Abrir no editor/ }).click();
    await next.getByRole("alert").filter({ hasText: /A Change mudou/ }).waitFor();
    assert.equal(await page.locator("dialog.baak-sync[open]").count(), 0, "o editor não abre para a revisão antiga");
    assert.equal(await next.getByRole("button", { name: /Abrir no editor/ }).count(), 0);
    await page.close();

    // no editor, o Fluxo de Change só oferece as ações que o estado admite: proposta só inicia (ou registra a
    // aprovação); em implementação, tarefa, evidência, verificação e concluir
    const editing = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const ed = await editing.newPage();
    ed.on("pageerror", (e) => failures.push(e.message));
    ed.setDefaultTimeout(20000);
    await ed.goto(`${origin}/#/p/${project}/home`);
    const dialog = ed.locator(".baak-sync");
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    await ed.getByRole("button", { name: "Editar", exact: true }).click();
    await ed.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await button("Baixar para editar offline").click();
    await button("Nova edição").click();
    await dialog.getByLabel("Entidade", { exact: true }).selectOption("workflow");
    const options = async (id) => {
      const record = dialog.getByLabel("Registro");
      const option = record.locator("option").filter({ hasText: id });
      await option.first().waitFor({ state: "attached" });
      await record.selectOption(await option.first().getAttribute("value"));
      return dialog.getByLabel("Ação", { exact: true }).locator("option").allInnerTexts();
    };
    assert.deepEqual(await options("gov-livre"), ["Registrar aprovação humana", "Iniciar"]);
    assert.deepEqual(await options("gov-base"), ["Registrar aprovação humana", "Atualizar tarefa", "Registrar evidência", "Registrar verificação", "Concluir e consolidar"]);
    await editing.close();
  }
  done.push("Change com próximo passo por revisão em três estados: proposta inicia sem aprovação, só dependência bloqueia, em implementação conclui com avisos (tarefas, evidência, verificação), concluir sem verificação consolida, histórica só leitura e revisão concorrente não abre a confirmação");

  // ------------------------------------------------------------------ Início: retomada do trabalho
  {
    const home = (p) => `${origin}/#/p/${p}/home`;
    const fresh = async (opts = {}, init) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", ...opts });
      if (init) await ctx.addInitScript(init);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      return [ctx, pg];
    };
    /** Leituras de Changes feitas pela página: índice, next e detalhe por linha. */
    const counter = (pg) => {
      const calls = { index: 0, next: 0, detail: 0 };
      pg.on("request", (r) => {
        const path = new URL(r.url()).pathname;
        if (/\/changes$/.test(path)) calls.index++;
        else if (/\/changes\/[^/]+\/next$/.test(path)) calls.next++;
        else if (/\/changes\/[^/]+$/.test(path)) calls.detail++;
      });
      return calls;
    };
    const card = (pg) => pg.locator(".in-retomar");
    const featured = async (pg) => (await pg.locator(".in-destaque").getAttribute("data-id")) ?? "";
    const situation = (pg) => pg.locator(".in-situacao:not([data-situacao=carregando])");

    // sugerir + avisos + outras + custo: primeira visita, sem memória local
    let [ctx, page] = await fresh();
    let calls = counter(page);
    await page.goto(home("inicio"));
    await situation(page).waitFor();
    assert.equal(await card(page).getAttribute("data-origem"), "progress");
    assert.equal(await featured(page), "ini-impl-nova", "a implementação atualizada mais recentemente");
    await card(page).getByRole("heading", { name: /Em andamento/ }).waitFor();
    await card(page).getByText("Sugestão pela atividade do projeto. Escolha outra abaixo, se preferir.").waitFor();
    await card(page).getByText("revisão 1").waitFor();
    await card(page).getByText("0/1 tarefas").waitFor();
    assert.equal(await situation(page).getAttribute("data-situacao"), "pending");
    await situation(page).getByText("tarefas obrigatórias não concluídas").waitFor();
    assert.equal(await situation(page).getByText(/Bloqueada/).count(), 0, "aviso não é bloqueio");
    assert.equal(await situation(page).getByRole("link", { name: "Revisar pendências" }).getAttribute("href"), "#/p/inicio/changes/ini-impl-nova");
    assert.equal(await card(page).getByRole("button").count(), 0, "o Início não executa transições");
    const others = await page.locator(".in-outras li").evaluateAll((lis) => lis.map((li) => li.dataset.id));
    assert.deepEqual(others, ["ini-revisada", "ini-bloqueada"], "até duas outras, por atualização, sem repetir o destaque");
    assert.equal(await card(page).getByRole("link", { name: /Ver todas as Changes \(4 abertas\)/ }).getAttribute("href"), "#/p/inicio/changes");
    assert.equal(await card(page).getByRole("link", { name: "Roadmap" }).getAttribute("href"), "#/p/inicio/roadmap");
    assert.deepEqual(calls, { index: 1, next: 1, detail: 0 }, JSON.stringify(calls));
    // ordem: retomada, depois busca e exploração, depois atividade
    const order = await page.locator(".in-retomar, .in-comecar, .in-kpis").evaluateAll((els) => els.map((e) => e.className.split(" ").find((c) => c.startsWith("in-") && c !== "in-cartao")));
    assert.deepEqual(order, ["in-retomar", "in-comecar", "in-kpis"], order.join());

    // retomar + bloqueio: abrir a Change vigente, passar pelo grafo e voltar ao Início
    await page.goto(`${origin}/#/p/inicio/changes/ini-bloqueada`);
    await page.locator(".ch-proximo").getByText(/Contrato ini-bloqueada/).waitFor();
    await page.goto(`${origin}/#/p/inicio/graph`);
    await page.waitForTimeout(300);
    await page.goto(home("inicio"));
    await page.locator('.in-destaque[data-id="ini-bloqueada"]').waitFor();
    assert.equal(await card(page).getAttribute("data-origem"), "visit");
    await card(page).getByRole("heading", { name: /Continuar/ }).waitFor();
    await situation(page).waitFor();
    assert.equal(await situation(page).getAttribute("data-situacao"), "blocked");
    await situation(page).getByText("Bloqueada: dependências ainda não concluídas").waitFor();
    assert.equal(await situation(page).getByRole("link", { name: "Ver bloqueio" }).getAttribute("href"), "#/p/inicio/changes/ini-bloqueada");
    await card(page).getByRole("link", { name: "Abrir Change Proposta que aguarda" }).click();
    await page.locator(".ch-proximo").getByText(/Contrato ini-bloqueada · revisão 1/).waitFor();
    assert.ok(!page.url().includes("rev="), "abre a revisão atual");

    // isolamento: leitura histórica não substitui a retomada; outro projeto usa só o seu índice
    await page.goto(`${origin}/#/p/inicio/changes/ini-revisada?rev=1`);
    await page.getByText(/Revisão histórica \(r1\)/).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("baak.change:inicio")), "ini-bloqueada");
    // livre: proposta sem pendências oferece a transição só como link
    calls = counter(page);
    await page.goto(home("propostas"));
    await page.locator('.in-destaque[data-id="pro-nova"]').waitFor();
    assert.equal(await card(page).getAttribute("data-origem"), "proposal");
    await card(page).getByRole("heading", { name: /Proposta recente/ }).waitFor();
    await situation(page).waitFor();
    assert.equal(await situation(page).getAttribute("data-situacao"), "available");
    await situation(page).getByText("Disponível: iniciar a implementação. A decisão é tomada na Change.").waitFor();
    assert.equal(await situation(page).getByRole("link", { name: "Avaliar na Change" }).getAttribute("href"), "#/p/propostas/changes/pro-nova");
    await page.goto(home("inicio"));
    await page.locator('.in-destaque[data-id="ini-bloqueada"]').waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // vazio: sem Changes abertas, sem cartão de retomada; primeiros passos
    [ctx, page] = await fresh();
    await page.goto(home("vazio"));
    await page.getByRole("region", { name: "Comece a registrar o conhecimento" }).getByRole("button", { name: "Criar o primeiro nó" }).waitFor();
    await page.waitForTimeout(500);
    assert.equal(await card(page).count(), 0, "sem cartão vazio");
    assert.equal(await page.locator(".in-comecar").count(), 0, "projeto vazio: primeiros passos no lugar de buscar e explorar");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // armazenamento recusado: vale a sugestão, sem erro de página
    [ctx, page] = await fresh({}, () => {
      const deny = () => { throw new DOMException("bloqueado", "SecurityError"); };
      Object.defineProperty(window, "localStorage", { get: deny });
    });
    await page.goto(`${origin}/#/p/inicio/changes/ini-bloqueada`);
    await page.locator(".ch-proximo").getByText(/Contrato ini-bloqueada/).waitFor();
    await page.goto(home("inicio"));
    await page.locator('.in-destaque[data-id="ini-impl-nova"]').waitFor();
    assert.equal(await card(page).getAttribute("data-origem"), "progress");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // falha: next indisponível, índice indisponível e resposta divergente não afirmam prontidão
    [ctx, page] = await fresh();
    let failNext = true;
    await page.route("**/changes/*/next", (r) => (failNext ? r.abort() : r.continue()));
    await page.goto(home("inicio"));
    await situation(page).getByText("Não foi possível conferir a situação agora.").waitFor();
    await page.locator(".in-comecar").waitFor();
    failNext = false;
    await situation(page).getByRole("button", { name: "Recarregar a situação da Change" }).click();
    await page.locator('.in-situacao[data-situacao="pending"]').waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    [ctx, page] = await fresh();
    await page.route("**/api/projects/inicio/changes", (r) => r.abort());
    await page.goto(home("inicio"));
    await page.getByText("Não foi possível carregar as Changes agora. A exploração continua disponível.").waitFor();
    await page.locator(".in-comecar").waitFor();
    assert.equal(await card(page).count(), 0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    [ctx, page] = await fresh();
    await page.route("**/changes/*/next", async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      await r.fulfill({ response: res, json: { ...body, revision: body.revision + 1 } });
    });
    await page.goto(home("inicio"));
    await page.locator('.in-situacao[data-situacao="diverged"]').getByText(/A Change mudou desde que a lista foi carregada/).waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // dados guardados (marcados pelo service worker): identificados, sem afirmar prontidão
    [ctx, page] = await fresh();
    await page.route("**/api/**", async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, headers: { ...res.headers(), "x-baak-cache": "1", "x-baak-salvo-em": new Date().toISOString() } });
    });
    await page.goto(home("propostas"));
    await page.locator('.in-situacao[data-situacao="salva"]').getByText(/Dados guardados neste aparelho/).waitFor();
    assert.equal(await page.getByText(/Disponível:/).count(), 0, "sem afirmar prontidão");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // resposta tardia de outro projeto é descartada
    [ctx, page] = await fresh();
    await page.route("**/api/projects/inicio/changes", async (r) => {
      await sleep(1500);
      await r.continue().catch(() => {});
    });
    await page.goto(home("inicio"));
    await page.goto(home("propostas"));
    await page.locator('.in-destaque[data-id="pro-nova"]').waitFor();
    await page.waitForTimeout(1800);
    assert.equal(await featured(page), "pro-nova");
    assert.equal(await page.locator('.in-outras li[data-id^="ini-"]').count(), 0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // custo: 30 Changes, cache frio: uma leitura do índice, uma de next e nenhuma por linha
    [ctx, page] = await fresh();
    calls = counter(page);
    await page.goto(home("muitas"));
    await situation(page).waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(calls, { index: 1, next: 1, detail: 0 }, JSON.stringify(calls));
    assert.equal(await page.locator(".in-outras li").count(), 2);
    await card(page).getByRole("link", { name: /\(30 abertas\)/ }).waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();

    // acesso: 390 px em pt-BR e en-US, sem rolagem horizontal, foco visível pelo teclado
    for (const locale of ["pt-BR", "en-US"]) {
      [ctx, page] = await fresh({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await page.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      await page.goto(home("inicio"));
      await situation(page).waitFor();
      await card(page).getByRole("heading", { name: locale === "en-US" ? /Pick up your work/ : /Retomar o trabalho/ }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `sem rolagem horizontal (${locale})`);
      const open = card(page).locator(".in-destaque-acoes a");
      let focused = false;
      for (let n = 0; n < 60 && !focused; n++) {
        await page.keyboard.press("Tab");
        focused = await open.evaluate((a) => a === document.activeElement);
      }
      assert.ok(focused, `"Abrir Change" alcançável por teclado (${locale})`);
      const outline = await open.evaluate((a) => getComputedStyle(a).outlineStyle);
      assert.notEqual(outline, "none", `foco visível (${locale})`);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
    }
  }
  done.push("Início retoma a última Change vigente por projeto, sugere pela atividade, orienta por next (bloqueio, avisos, transição só como link), isola projetos e falhas, custa uma leitura de índice e uma de next, e funciona a 390 px em pt-BR e en-US");

  // ------------------------------------------------------------------ Trabalho ↔ Change (trabalho-vinculo-com-changes)
  {
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-x`);
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      // a seção Changes vem primeiro, com estado, revisão e progresso de cada Change vinculada
      const section = pg.locator("section", { has: pg.getByRole("heading", { name: /^Changes/ }) });
      await section.waitFor();
      const cards = section.locator(".pt-no-change");
      assert.deepEqual(await cards.evaluateAll((l) => l.map((e) => e.dataset.change)), ["trab-um", "trab-dois"], `em implementação primeiro (${locale})`);
      const stateTag = (await cards.first().locator(".pt-tipo").textContent()).trim();
      assert.notEqual(stateTag, "", `estado da Change (${locale})`);
      await cards.first().getByText("0/1").waitFor();
      assert.equal((await pg.locator(".pt-hero-rotulo").textContent()).trim(), en ? "Work item" : "Trabalho");
      // menu e abas usam Trabalhos / Work items; a etapa da Change continua "tarefas"
      await pg.goto(`${origin}/#/p/trabalho/tasks`);
      await pg.getByRole("heading", { name: en ? "Work items" : "Trabalhos", exact: true, level: 1 }).waitFor();
      await pg.locator(".abas-trabalho").getByRole("link", { name: en ? "Work items" : "Trabalhos", exact: true }).waitFor();
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-x`);
      await cards.first().waitFor();
      // Trabalho → Change → Trabalho
      await cards.first().getByRole("link", { name: en ? "Open Change" : "Abrir Change" }).click();
      await pg.waitForURL(/#\/p\/trabalho\/changes\/trab-um\?w=trab-x$/);
      const back = pg.locator(".ch-trabalho");
      await back.waitFor();
      assert.match(await back.textContent(), en ? /Work item:\s*trab-x/ : /Trabalho:\s*trab-x/);
      await back.getByRole("link", { name: "trab-x" }).click();
      await pg.waitForURL(/#\/p\/trabalho\/tasks\/trab-x\?w=trab-x$/);
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      // Change avulsa: sem seção de Trabalho
      await pg.goto(`${origin}/#/p/trabalho/changes/trab-avulsa`);
      await pg.getByRole("heading", { name: "Change avulsa", level: 1 }).waitFor();
      assert.equal(await pg.locator(".ch-trabalho").count(), 0, `Change avulsa sem Trabalho (${locale})`);
      // link antigo da rota de tarefas continua abrindo o Trabalho
      await pg.goto(`${origin}/#/p/trabalho/tasks/task-trab-x`);
      await pg.waitForURL(/#\/p\/trabalho\/tasks\/trab-x(\?w=trab-x)?$/);
      await ctx.close();
    }
    // a API do relatório traz as Changes e a Change traz projectTasks
    const report = await (await fetch(`${origin}/api/projects/trabalho/tasks/trab-x`)).json();
    assert.deepEqual(report.changes.map((c) => c.id), ["trab-um", "trab-dois"]);
    const view = await (await fetch(`${origin}/api/projects/trabalho/changes/trab-um`)).json();
    assert.deepEqual(view.projectTasks, ["trab-x"]);
  }
  done.push("Trabalho lista as Changes vinculadas com estado e progresso, a Change aponta de volta para o Trabalho, a avulsa não mostra vínculo e os rótulos dizem Trabalho/Work item em pt-BR e en-US");

  // ------------------------------------------------------------------ Trabalho ativo entre as telas (trabalho-ativo-no-visualizador)
  {
    const bar = (pg) => pg.locator(".trabalho-ativo");
    const workOf = (pg) => pg.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("w"));
    const stored = (pg) => pg.evaluate(() => localStorage.getItem("baak.work:trabalho"));

    // ativar e navegar: abrir o Trabalho o ativa; Grafo, Canvas e Specs mantêm a barra e os links levam `w`
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript(() => { if (!sessionStorage.getItem("init")) { sessionStorage.setItem("init", "1"); localStorage.setItem("baak.locale", "pt-BR"); } });
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      let reports = 0;
      pg.on("request", (r) => { if (new URL(r.url()).pathname === "/api/projects/trabalho/tasks/trab-x") reports++; });
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.locator(".in-retomar").waitFor();
      assert.equal(await bar(pg).count(), 0, "sem Trabalho ativo, sem barra");
      assert.notEqual(await pg.locator(".in-retomar").getAttribute("data-origem"), "work");
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-x`);
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      await bar(pg).waitFor();
      await pg.waitForFunction(() => location.hash.endsWith("?w=trab-x"));
      assert.equal(await stored(pg), "trab-x", "a entrada explícita fica guardada no navegador");
      assert.equal(await bar(pg).getAttribute("data-work"), "trab-x");
      await bar(pg).locator(".ta-estado").first().waitFor();
      const states = (await bar(pg).locator(".ta-changes").textContent()).replace(/\s+/g, " ").trim();
      assert.match(states, /1/, `estado das Changes vinculadas na barra: ${states}`);
      // pelo menu: Grafo, Biblioteca → um canvas, Specs, Início
      const menuLinks = await pg.locator("nav.menu a[href^='#/p/trabalho/']").evaluateAll((l) => l.map((a) => a.getAttribute("href")));
      assert.ok(menuLinks.length > 3 && menuLinks.every((h) => /[?&]w=trab-x(&|$)/.test(h)), `links do menu preservam w: ${menuLinks.join(" ")}`);
      for (const [view, ready] of [
        ["graph", () => pg.locator(".tela-graph main").waitFor()],
        ["canvas", () => pg.getByRole("link", { name: /Guia do Trabalho/ }).first().waitFor()],
        ["specs", () => pg.locator(".tela-specs main").waitFor()],
      ]) {
        await pg.goto(`${origin}/${(await pg.locator(`nav.menu a[href^='#/p/trabalho/${view}']`).first().getAttribute("href"))}`);
        await ready();
        await bar(pg).waitFor();
        assert.equal(await workOf(pg), "trab-x", `${view} mantém w`);
        assert.equal(await bar(pg).getAttribute("data-work"), "trab-x", `${view} mostra o Trabalho`);
      }
      // um canvas pelo link interno da Biblioteca
      await pg.goto(`${origin}/#/p/trabalho/canvas`);
      await pg.getByRole("link", { name: /Guia do Trabalho/ }).first().click();
      await pg.waitForFunction(() => /\/canvas\/[^?]+\?(.*&)?w=trab-x/.test(location.hash));
      await bar(pg).waitFor();
      // Início: o Trabalho ativo vem primeiro na retomada
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.locator(".in-retomar[data-origem='work']").waitFor();
      assert.equal(await pg.locator(".in-destaque").getAttribute("data-id"), "trab-um", "a Change em implementação do Trabalho");
      assert.ok(reports <= 1, `uma leitura do relatório por troca de Trabalho (${reports})`);
      // abrir uma Change de um só Trabalho troca o Trabalho ativo
      await pg.goto(`${origin}/#/p/trabalho/changes/trab-tres`);
      await pg.waitForFunction(() => location.hash.endsWith("?w=trab-y"));
      await pg.locator(".trabalho-ativo[data-work='trab-y']").waitFor();
      // a Change avulsa não mexe no contexto
      await pg.goto(`${origin}/#/p/trabalho/changes/trab-avulsa`);
      await pg.getByRole("heading", { name: "Change avulsa", level: 1 }).waitFor();
      assert.equal(await stored(pg), "trab-y");

      // sair: a barra some, a URL e o navegador esquecem o Trabalho, o Início volta à retomada atual
      await bar(pg).getByRole("button", { name: "Sair do Trabalho trab-y" }).click();
      await bar(pg).waitFor({ state: "detached" });
      assert.equal(await workOf(pg), null);
      assert.equal(await stored(pg), null);
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.locator(".in-retomar").waitFor();
      assert.notEqual(await pg.locator(".in-retomar").getAttribute("data-origem"), "work");
      assert.equal(await bar(pg).count(), 0);
      assert.ok((await pg.locator("nav.menu a[href^='#/p/trabalho/']").evaluateAll((l) => l.map((a) => a.getAttribute("href")))).every((h) => !/[?&]w=/.test(h)));
      await ctx.close();
    }

    // link compartilhado: mostra o Trabalho do link sem trocar o guardado neste navegador
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-y`);
      await pg.locator(".trabalho-ativo[data-work='trab-y']").waitFor();
      assert.equal(await stored(pg), "trab-y");
      await pg.goto(`${origin}/#/p/trabalho/graph?w=trab-x`);
      await pg.locator(".trabalho-ativo[data-work='trab-x']").waitFor();
      assert.equal(await bar(pg).getAttribute("data-shared"), "true");
      await bar(pg).getByText("aberto por link").waitFor();
      assert.equal(await stored(pg), "trab-y", "o link não troca o Trabalho guardado");
      const links = await pg.locator("nav.menu a[href^='#/p/trabalho/']").evaluateAll((l) => l.map((a) => a.getAttribute("href")));
      assert.ok(links.every((h) => /[?&]w=trab-x(&|$)/.test(h)), "os links seguem o contexto do link");
      // abrir o Trabalho do link pela barra não o guarda; outro endereço sem w volta ao guardado
      await bar(pg).getByRole("link", { name: "Abrir a página do Trabalho trab-x" }).click();
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      assert.equal(await stored(pg), "trab-y");
      await pg.goto(`${origin}/#/p/trabalho/specs`);
      await pg.locator(".trabalho-ativo[data-work='trab-y']").waitFor();
      await pg.waitForFunction(() => location.hash.endsWith("?w=trab-y"));
      await ctx.close();
    }

    // acessibilidade e idiomas: 390 px, teclado, sem cobrir o conteúdo
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-x`);
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      for (const view of ["home", "graph", "specs"]) {
        await pg.goto(`${origin}/#/p/trabalho/${view}`);
        await bar(pg).waitFor();
        await pg.waitForFunction(() => location.hash.includes("w=trab-x"));
        const geo = await pg.evaluate(() => {
          const b = document.querySelector(".trabalho-ativo").getBoundingClientRect();
          const m = document.querySelector("main").getBoundingClientRect();
          return { barBottom: b.bottom, mainTop: m.top, width: b.width, overflow: document.documentElement.scrollWidth - innerWidth,
            position: getComputedStyle(document.querySelector(".trabalho-ativo")).position };
        });
        assert.ok(geo.barBottom <= geo.mainTop + 0.5, `a barra não cobre o conteúdo em ${view} (${locale}): ${JSON.stringify(geo)}`);
        assert.ok(geo.width <= 390 && geo.overflow <= 0, `sem rolagem lateral em ${view} (${locale}): ${JSON.stringify(geo)}`);
        assert.ok(!["fixed", "absolute", "sticky"].includes(geo.position), `barra no fluxo (${locale})`);
      }
      const label = (await bar(pg).locator(".ta-rotulo").textContent()).trim();
      assert.equal(label, en ? "Active work item" : "Trabalho ativo");
      const leave = bar(pg).getByRole("button", { name: en ? "Leave work item trab-x" : "Sair do Trabalho trab-x" });
      assert.equal((await leave.textContent()).trim(), en ? "Leave" : "Sair");
      // teclado: Tab chega ao link e ao botão da barra, com foco visível
      await pg.locator("body").focus();
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) {
        await pg.keyboard.press("Tab");
        reached = await leave.evaluate((b) => b === document.activeElement);
      }
      assert.ok(reached, `Sair alcançável por teclado (${locale})`);
      assert.notEqual(await leave.evaluate((b) => getComputedStyle(b).outlineStyle), "none", `foco visível (${locale})`);
      await pg.keyboard.press("Enter");
      await bar(pg).waitFor({ state: "detached" });
      await ctx.close();
    }
  }
  done.push("Trabalho ativo: abrir o Trabalho ou uma Change de um só Trabalho ativa o contexto, Grafo, Canvas e Specs mantêm a barra e os links levam w, o Início retoma pelo Trabalho, uma leitura do relatório por troca, Sair limpa URL e navegador, o link com w não troca o guardado, e a barra a 390 px fica no fluxo, com teclado e foco visível em pt-BR e en-US");

  // ------------------------------------------------------------------ busca transversal (busca-transversal)
  {
    // compat: a chamada antiga do MCP (sem natures) só traz nós e canvases; as naturezas novas são opt-in
    const mcpSearch = (args) => {
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" } } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "baak_search", arguments: args } },
      ].map((l) => JSON.stringify(l)).join("\n") + "\n";
      const out = execFileSync(baak, ["mcp", ...db], { input: lines, env: { ...process.env, BAAK_PROJECT: "trabalho" }, stdio: ["pipe", "pipe", "ignore"], timeout: 20000 }).toString();
      const reply = out.trim().split("\n").map((l) => JSON.parse(l)).find((m) => m.id === 2);
      const body = reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text);
      return body.results ?? body;
    };
    const old = mcpSearch({ query: "trabalho" });
    assert.ok(old.length > 0 && old.every((h) => ["node", "canvas"].includes(h.nature)), `sem natures, só nós e canvases: ${JSON.stringify(old.map((h) => h.nature))}`);
    const explicit = mcpSearch({ query: "trabalho", natures: ["node", "canvas"] });
    assert.deepEqual(old.map((h) => h.id), explicit.map((h) => h.id), "mesma resposta de antes");
    const withChanges = mcpSearch({ query: "trabalho", natures: ["change"] });
    assert.ok(withChanges.some((h) => h.nature === "change" && h.id === "trab-um"), "opt-in traz Changes");

    // identificador: o ID do Trabalho vira destaque com Changes, requisitos, Canvas, decisões e evidências contados
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/trabalho/search?q=trab-x`);
      const card = pg.locator(".pb-destaque-trabalho[data-id='trab-x']");
      await card.waitFor();
      const count = async (g) => (await card.locator(`[data-grupo='${g}'] dd`).textContent()).trim();
      assert.deepEqual(
        { changes: await count("changes"), requirements: await count("requirements"), canvases: await count("canvases"), decisions: await count("decisions"), evidence: await count("evidence") },
        { changes: "2", requirements: "2", canvases: "1", decisions: "0", evidence: "1" },
        `contagens do Trabalho (${locale})`,
      );
      assert.equal((await card.locator("[data-grupo='changes'] dt").textContent()).trim(), "Changes");
      assert.equal((await card.locator("[data-grupo='requirements'] dt").textContent()).trim(), en ? "Requirements" : "Requisitos");
      const changeLinks = await card.locator("section[data-grupo='changes'] a").evaluateAll((l) => l.map((a) => a.textContent.trim()));
      assert.deepEqual(changeLinks, ["Primeira do Trabalho", "Segunda do Trabalho"]);
      // os resultados de governança mostram a natureza e o Trabalho de cada um
      const um = pg.locator(".pb-res[data-natureza='change'][data-id='trab-um']");
      await um.waitFor();
      await um.getByRole("link", { name: en ? "Work item trab-x" : "Trabalho trab-x" }).waitFor();
      assert.ok(await pg.locator(".pb-res[data-natureza='requirement'][data-id='teste/trab-um#req']").count() === 1, "requisito na lista");
      assert.ok(await pg.locator(".pb-res[data-natureza='evidence']").count() >= 1, "evidência na lista");
      // a faceta de natureza conta as naturezas novas
      const natures = await pg.locator(".pb-facetas fieldset").first().locator("label.chip-filtro").evaluateAll((l) => l.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
      for (const want of en ? ["Work items", "Changes", "Requirements", "Evidence"] : ["Trabalhos", "Changes", "Requisitos", "Evidências"]) {
        assert.ok(natures.some((n) => n.startsWith(want)), `faceta ${want} em ${natures.join(" | ")} (${locale})`);
      }
      await card.getByRole("link", { name: en ? "Open the work item" : "Abrir o Trabalho" }).click();
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      await ctx.close();
    }

    // offline: Changes e Trabalhos vêm da cópia local; requisitos e evidências aparecem como indisponíveis
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addInitScript(() => localStorage.setItem("baak.locale", "pt-BR"));
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(15000);
      const dialog = pg.locator(".baak-sync");
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.getByRole("button", { name: "Editar", exact: true }).first().click();
      await pg.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await pg.getByRole("button", { name: "Baixar para editar offline", exact: true }).first().click();
      await dialog.getByText("Nova edição").waitFor();
      await ctx.setOffline(true);
      await pg.goto(`${origin}/#/p/trabalho/search?q=trabalho`, { waitUntil: "domcontentloaded" });
      const notice = pg.locator(".pb-indisponivel");
      await notice.waitFor();
      assert.equal(await notice.getAttribute("data-naturezas"), "requirement evidence");
      assert.match(await notice.textContent(), /Requisitos, Evidências não têm cópia local/);
      await pg.locator(".pb-res[data-natureza='change']").first().waitFor();
      assert.ok(await pg.locator(".pb-res[data-natureza='change']").count() >= 2, "Changes da cópia local");
      await ctx.setOffline(false);
      await ctx.close();
    }
  }
  done.push("Busca transversal: baak_search sem natures responde como antes (só nós e canvases) e as naturezas novas são opt-in; o ID do Trabalho vira destaque com Changes, requisitos, Canvas, decisões e evidências contados, os resultados mostram natureza e Trabalho em pt-BR e en-US; offline, requisitos e evidências aparecem como indisponíveis");

  // ------------------------------------------------------------------ painel contextual (painel-contextual)
  {
    const panel = (pg) => pg.locator(".painel-contexto");
    const groupsOf = (pg) => panel(pg).locator(".pc-grupo").evaluateAll((l) => l.map((s) =>
      [s.dataset.grupo, s.querySelector(".pc-n").textContent.trim(), [...s.querySelectorAll("li")].map((li) => li.dataset.id)]));
    const ready = async (pg, kind, id) => {
      const p = pg.locator(`.painel-contexto[data-tipo='${kind}'][data-alvo='${id}']`);
      await p.waitFor();
      await p.locator(".pc-grupo, .pc-vazio").first().waitFor();
      return p;
    };
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      let lookups = 0;
      pg.on("request", (r) => { if (new URL(r.url()).pathname === "/api/projects/trabalho/references") lookups++; });
      // mesmo painel: nó no Grafo, Canvas, requisito nas Specs e Change
      await pg.goto(`${origin}/#/p/trabalho/graph?sel=concept:alvo-trab`);
      let p = await ready(pg, "node", "concept:alvo-trab");
      // o canvas aparece uma vez, no alto dos detalhes; o painel diz que não há mais ninguém
      assert.equal(await pg.locator(".grafo-inspector .explicado-em").getByText("Guia do Trabalho").count(), 1);
      assert.deepEqual(await groupsOf(pg), [], `canvas não repetido (${locale})`);
      assert.equal((await p.locator("summary span").first().textContent()).trim(), en ? "Also cited by" : "Quem mais cita");
      await p.getByText(en ? "Apart from the canvases above" : "Além dos canvases acima").waitFor();
      await pg.goto(`${origin}/#/p/trabalho/canvas/${guia}`);
      await ready(pg, "canvas", guia);
      assert.deepEqual(await groupsOf(pg), [["tasks", "2", ["trab-x", "trab-y"]]], `canvas marcado pelos dois Trabalhos (${locale})`);
      await pg.goto(`${origin}/#/p/trabalho/specs/teste/trab-base?req=req`);
      await ready(pg, "requirement", "teste/trab-base#req");
      assert.deepEqual((await groupsOf(pg)).find((g) => g[0] === "changes"), ["changes", "1", ["trab-base"]], `requisito alterado pela Change (${locale})`);
      await pg.goto(`${origin}/#/p/trabalho/changes/trab-um`);
      p = await ready(pg, "change", "trab-um");
      assert.deepEqual(await groupsOf(pg), [["tasks", "1", ["trab-x"]]], `Change vinculada ao Trabalho (${locale})`);
      assert.equal((await p.locator(".pc-grupo h3").first().textContent()).replace(/\s+/g, " ").trim(), en ? "Work items 1" : "Trabalhos 1");
      // abrir a Change ativou trab-x: o item dele aparece marcado
      await p.locator("li[data-id='trab-x'][data-trabalho]").waitFor();
      assert.ok(lookups <= 4, `uma consulta por alvo (${lookups})`);

      // Trabalho ativo: os itens dele primeiro e identificados; o alvo fora dele traz a instrução de vínculo
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-y`);
      await pg.locator(".trabalho-ativo[data-work='trab-y']").waitFor();
      await pg.goto(`${origin}/#/p/trabalho/canvas/${guia}`);
      p = await ready(pg, "canvas", guia);
      await p.locator("li[data-trabalho]").first().waitFor();
      assert.deepEqual(await groupsOf(pg), [["tasks", "2", ["trab-y", "trab-x"]]], `o Trabalho ativo primeiro (${locale})`);
      assert.equal((await p.locator("li[data-id='trab-y'] .pc-meu").textContent()).trim(), en ? "in the active work item" : "do Trabalho ativo");
      assert.equal(await p.locator("li[data-id='trab-x'][data-trabalho]").count(), 0);
      assert.equal(await p.locator(".pc-vincular").count(), 0, "já vinculado: sem instrução");
      await pg.goto(`${origin}/#/p/trabalho/graph?sel=concept:alvo-trab`);
      p = await ready(pg, "node", "concept:alvo-trab");
      assert.equal((await p.locator(".pc-vincular code").textContent()).trim(), "baak task link trab-y --node concept:alvo-trab");

      // falha: a consulta cai, a tela continua utilizável e o painel oferece tentar de novo
      await pg.route("**/api/projects/trabalho/references**", (r) => r.abort());
      await pg.goto(`${origin}/#/p/trabalho/changes/trab-dois`);
      await pg.getByRole("heading", { name: "Segunda do Trabalho", level: 1 }).waitFor();
      const fail = pg.locator(".painel-contexto[data-alvo='trab-dois'] .pc-falha");
      await fail.waitFor();
      assert.match(await fail.textContent(), en ? /Could not look up/ : /Não foi possível consultar/);
      await pg.locator(".ch-proximo, .ch-indice, .ch-conteudo").first().waitFor();
      await pg.unrouteAll({ behavior: "ignoreErrors" });
      await fail.getByRole("button", { name: en ? "Try again" : "Tentar de novo" }).click();
      await ready(pg, "change", "trab-dois");
      assert.deepEqual(await groupsOf(pg), [["tasks", "1", ["trab-x"]]], `tentar de novo recupera (${locale})`);
      await ctx.close();
    }
    // 390 px: o painel abre recolhido, abre por toque e não cria rolagem lateral
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: "block" });
      await ctx.addInitScript(() => localStorage.setItem("baak.locale", "pt-BR"));
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      for (const [url, kind, id] of [[`changes/trab-um`, "change", "trab-um"], [`canvas/${guia}`, "canvas", guia], [`specs/teste/trab-base?req=req`, "requirement", "teste/trab-base#req"]]) {
        await pg.goto(`${origin}/#/p/trabalho/${url}`);
        const p = pg.locator(`.painel-contexto[data-tipo='${kind}'][data-alvo='${id}']`);
        await p.waitFor();
        assert.equal(await p.evaluate((d) => d.open), false, `recolhido no celular (${kind})`);
        await p.locator("summary").click();
        await p.locator(".pc-grupo").first().waitFor();
        const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 0, `sem rolagem lateral em ${kind}: ${overflow}`);
      }
      await ctx.close();
    }
  }
  done.push("Painel contextual: o mesmo painel no Grafo, no Canvas, no requisito e na Change, com grupos, contagens, via e links; os itens do Trabalho ativo primeiro e marcados, com instrução de vínculo para o alvo fora dele; falha da consulta mantém a tela e o painel tenta de novo; recolhido e sem rolagem lateral a 390 px, em pt-BR e en-US");

  // ------------------------------------------------------------------ foco no Trabalho ativo (telas-focadas-no-trabalho)
  {
    const notice = (pg, tela) => pg.locator(`.foco-trabalho[data-tela='${tela}']`);
    const text = async (pg, tela) => (await notice(pg, tela).locator(".ft-texto").textContent()).replace(/\s+/g, " ").trim();
    const cards = (pg) => pg.locator(".lista-canvas .cartao-canvas").evaluateAll((l) => l.map((a) => a.dataset.canvas));
    const specIds = (pg) => pg.locator(".ch-lista-specs code").evaluateAll((l) => l.map((c) => c.textContent.trim()).sort());
    const cy = (pg) => pg.locator(".grafo-mapa");
    const hasAll = (pg) => pg.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("tudo"));
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      let scopes = 0;
      pg.on("request", (r) => { if (new URL(r.url()).pathname === "/api/projects/trabalho/tasks/trab-x/scope") scopes++; });

      // sem Trabalho ativo: as telas ficam como antes (nada esmaecido, listas completas, sem aviso)
      await pg.goto(`${origin}/#/p/trabalho/canvas`);
      await pg.getByRole("link", { name: /Canvas avulso/ }).waitFor();
      assert.equal(await notice(pg, "canvas").count(), 0, "sem aviso sem Trabalho");
      assert.equal((await cards(pg)).length, 2);
      await pg.goto(`${origin}/#/p/trabalho/specs`);
      await pg.locator(".ch-lista-specs").first().waitFor();
      assert.deepEqual(await specIds(pg), ["teste/trab-base", "teste/trab-fora"]);
      assert.equal(await notice(pg, "specs").count(), 0);
      await pg.goto(`${origin}/#/p/trabalho/journal`);
      await pg.locator(".diario .journal-event").first().waitFor();
      assert.equal(await notice(pg, "diario").count(), 0);
      const journalAll = await pg.locator(".diario .journal-event").count();
      await pg.goto(`${origin}/#/p/trabalho/graph`);
      await cy(pg).and(pg.locator("[data-esmaecidos]")).waitFor();
      assert.equal(await cy(pg).getAttribute("data-esmaecidos"), "0", "nada esmaecido sem Trabalho");
      assert.equal(await cy(pg).getAttribute("data-trabalho"), "0");
      assert.equal(await notice(pg, "grafo").count(), 0);

      // com trab-x ativo
      await pg.goto(`${origin}/#/p/trabalho/tasks/trab-x`);
      await pg.locator(".trabalho-ativo[data-work='trab-x']").waitFor();

      // Grafo: o nó do Trabalho em destaque, o resto esmaecido; a lista diz em texto; Ver tudo e voltar ao foco
      await pg.goto(`${origin}/#/p/trabalho/graph`);
      await pg.locator(".grafo-mapa[data-trabalho='1']").waitFor();
      assert.ok(+(await cy(pg).getAttribute("data-esmaecidos")) >= 1, "o restante esmaece");
      assert.equal(await text(pg, "grafo"), en ? `Highlighting 1 node of work item trab-x · ${await cy(pg).getAttribute("data-esmaecidos")} faded`
        : `Destacando 1 nó do Trabalho trab-x · ${await cy(pg).getAttribute("data-esmaecidos")} esmaecidos`);
      await pg.getByRole("tab", { name: en ? "List" : "Lista" }).click();
      const marked = pg.locator(".grafo-lista li[data-trabalho]");
      await marked.first().waitFor();
      assert.equal(await marked.count(), 1);
      assert.match(await marked.textContent(), en ? /Nó do Trabalho X[\s\S]*in the active work item/ : /Nó do Trabalho X[\s\S]*do Trabalho ativo/);
      await pg.getByRole("tab", { name: en ? "Map" : "Mapa" }).click();
      await notice(pg, "grafo").getByRole("button", { name: en ? "Show all" : "Ver tudo" }).click();
      await pg.locator(".grafo-mapa[data-trabalho='0'][data-esmaecidos='0']").waitFor();
      assert.equal(await hasAll(pg), "1");
      assert.equal(await text(pg, "grafo"), en ? "Showing the whole project (work item trab-x active)" : "Mostrando o projeto inteiro (Trabalho trab-x ativo)");
      await notice(pg, "grafo").getByRole("button", { name: en ? "Focus on the work item" : "Focar no Trabalho" }).click();
      await pg.locator(".grafo-mapa[data-trabalho='1']").waitFor();
      assert.equal(await hasAll(pg), null);
      assert.equal(await pg.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("w")), "trab-x", "Focar no Trabalho mantém w");

      // Canvas: só o do Trabalho, quantos ficaram fora e Ver tudo
      await pg.goto(`${origin}/#/p/trabalho/canvas`);
      await notice(pg, "canvas").locator(".ft-tudo:not([disabled])").waitFor();
      assert.deepEqual(await cards(pg), [guia]);
      assert.equal(await text(pg, "canvas"), en ? "Only work item trab-x: 1 of 2 · 1 left out" : "Só do Trabalho trab-x: 1 de 2 · 1 fora");
      await notice(pg, "canvas").getByRole("button", { name: en ? "Show all" : "Ver tudo" }).click();
      await pg.getByRole("link", { name: /Canvas avulso/ }).waitFor();
      assert.equal((await cards(pg)).length, 2);

      // Specs: a capacidade vinculada ao Trabalho
      await pg.goto(`${origin}/#/p/trabalho/specs`);
      await notice(pg, "specs").locator(".ft-tudo:not([disabled])").waitFor();
      assert.deepEqual(await specIds(pg), ["teste/trab-base"]);
      assert.equal(await text(pg, "specs"), en ? "Only work item trab-x: 1 of 2 · 1 left out" : "Só do Trabalho trab-x: 1 de 2 · 1 fora");
      await notice(pg, "specs").getByRole("button", { name: en ? "Show all" : "Ver tudo" }).click();
      await pg.waitForFunction(() => document.querySelectorAll(".ch-lista-specs code").length === 2);

      // Diário: só as entradas do Trabalho
      await pg.goto(`${origin}/#/p/trabalho/journal`);
      await notice(pg, "diario").locator(".ft-tudo:not([disabled])").waitFor();
      const rows = await pg.locator(".diario .journal-event .muted").evaluateAll((l) => l.map((e) => e.textContent.trim()));
      assert.ok(rows.length >= 1 && rows.every((r) => r.endsWith("· trab-x")), `só entradas de trab-x: ${rows.join(" | ")}`);
      assert.equal(await text(pg, "diario"), en ? `Only work item trab-x: ${rows.length} of ${journalAll} · ${journalAll - rows.length} left out`
        : `Só do Trabalho trab-x: ${rows.length} de ${journalAll} · ${journalAll - rows.length} fora`);
      await notice(pg, "diario").getByRole("button", { name: en ? "Show all" : "Ver tudo" }).click();
      await pg.waitForFunction((n) => document.querySelectorAll(".diario .journal-event").length === n, journalAll);
      assert.ok(scopes <= 1, `uma leitura do conjunto por Trabalho (${scopes})`);
      await ctx.close();
    }
  }
  done.push("Foco no Trabalho ativo: o Grafo destaca o nó do Trabalho e esmaece o resto (a lista diz em texto); Canvas, Specs e Diário mostram só o que é do Trabalho, quanto ficou fora e Ver tudo; Focar no Trabalho volta; sem Trabalho ativo, tudo como antes, em pt-BR e en-US");

  // ------------------------------------------------------------------ revisão após a Change (revisao-apos-change)
  {
    const kinds = (items) => items.map((i) => `${i.tipo}:${i.id}`);
    // gerar: o arquivamento devolve a lista com o motivo de cada item; nada citado, lista vazia
    assert.deepEqual(revArchive.review.arquivos, ["apps/web/src/api.ts"]);
    assert.deepEqual(kinds(revArchive.review.itens), ["no:concept:cliente-api", "requisito:teste/rev-base#req"]);
    assert.equal(revArchive.review.itens[0].motivo, "fonte");
    assert.equal(revArchive.review.itens[0].arquivo, "apps/web/src/api.ts");
    assert.deepEqual(revArchive.review.itens[1].nos, ["concept:cliente-api"]);
    assert.deepEqual(revEmpty.review.itens, []);
    const reviews = async () => (await fetch(`${origin}/api/projects/revisao/change-reviews`)).json();
    let open = await reviews();
    assert.deepEqual(open.map((r) => r.change), ["rev-mudanca"], "só a Change com algo a revisar");
    assert.deepEqual(kinds(open[0].items), ["no:concept:cliente-api", "requisito:teste/rev-base#req", `canvas:${revCanvas}`], "o canvas que cita o nó entra na leitura");
    assert.equal(open[0].items[2].titulo, "Mapa do cliente");
    // pendência: baak_pending (MCP) traz os itens com a Change de origem
    const mcpPending = () => {
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" } } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "baak_pending", arguments: {} } },
      ].map((l) => JSON.stringify(l)).join("\n") + "\n";
      const out = execFileSync(baak, ["mcp", ...db], { input: lines, env: { ...process.env, BAAK_PROJECT: "revisao" }, stdio: ["pipe", "pipe", "ignore"], timeout: 20000 }).toString();
      const reply = out.trim().split("\n").map((l) => JSON.parse(l)).find((m) => m.id === 2);
      const body = reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text);
      return (Array.isArray(body) ? body : body.result ?? body.items).filter((i) => i.nature === "review");
    };
    // changes#avisos-agrupados: um aviso por arquivo tocado, com os consumidores (nó, requisito e canvas) dentro
    const pend = mcpPending();
    assert.equal(pend.length, 1, "um aviso para o arquivo, não um por consumidor");
    assert.deepEqual(pend[0].items.map((i) => `${i.type}:${i.id}`), kinds(open[0].items));
    assert.equal(pend[0].consumers, 3);
    assert.ok(pend.every((i) => i.origin.change === "rev-mudanca" && i.status === "review"), "origem na Change");
    assert.equal(pend[0].file, "apps/web/src/api.ts");
    // Início: o cartão lista os itens com tipo, link e motivo, em pt-BR e en-US
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/revisao/home`);
      const card = pg.locator(".in-revisar");
      await card.waitFor();
      assert.equal((await card.locator("h2").textContent()).trim(), en ? "Review after concluded Changes" : "Revisar depois das Changes concluídas");
      const group = card.locator(".in-revisar-change[data-change='rev-mudanca']");
      assert.equal((await group.locator("h3 a").textContent()).trim(), en ? "Concluded: Muda o cliente" : "Concluída: Muda o cliente");
      assert.equal(await card.locator(".in-revisar-change").count(), 1, "a Change sem itens não aparece");
      const node = group.locator("li[data-tipo='no'][data-id='concept:cliente-api']");
      assert.match((await node.textContent()).replace(/\s+/g, " "), en ? /Node Cliente da API — the source apps\/web\/src\/api\.ts was touched by the Change/
        : /Nó Cliente da API — a fonte apps\/web\/src\/api\.ts foi tocada pela Change/);
      assert.match(await node.locator("a").getAttribute("href"), /#\/p\/revisao\/graph\?sel=concept(%3A|:)cliente-api/);
      assert.match((await group.locator("li[data-tipo='canvas']").textContent()).replace(/\s+/g, " "), en ? /Canvas Mapa do cliente — cites concept:cliente-api/ : /Canvas Mapa do cliente — cita concept:cliente-api/);
      assert.match(await group.locator("li[data-tipo='requisito'] a").getAttribute("href"), /#\/p\/revisao\/specs\/teste\/rev-base\?req=req/);
      await ctx.close();
    }
    // revalidado depois da conclusão: os itens somem do baak_pending, da rota e do Início
    await sleep(1100);
    seedIn("revisao", ["revalidate", "concept:cliente-api", "--result", "unchanged"]);
    open = await reviews();
    assert.deepEqual(open, [], "revalidar fecha o nó, o requisito e o canvas");
    assert.deepEqual(mcpPending(), []);
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      await pg.goto(`${origin}/#/p/revisao/home`);
      await pg.locator(".in-retomar, .in-conteudo").first().waitFor();
      await pg.locator(".in-conteudo").waitFor();
      assert.equal(await pg.locator(".in-revisar").count(), 0, "nada a revisar, nenhum cartão");
      await ctx.close();
    }
  }
  done.push("Revisão após a Change: o arquivamento lista o nó que cita o arquivo tocado e o requisito que cita o nó, com motivo; a Change sem citação deixa a lista vazia; baak_pending e o Início mostram os itens (e o Canvas que cita o nó) com origem na Change em pt-BR e en-US, e revalidar o nó os fecha");

  // ------------------------------------------------------------------ navegação por intenção (navegacao-por-intencao)
  let journey;
  {
    const menu = (pg) => pg.locator("nav.menu");
    // grupos: Início, Trabalho, Conhecimento, Requisitos, Atividade (e Buscar global), com as telas de cada grupo
    for (const locale of ["pt-BR", "en-US"]) {
      const en = locale === "en-US";
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await menu(pg).waitFor();
      const top = await menu(pg).locator(":scope > a, :scope > details > summary").allTextContents();
      assert.deepEqual(top, en ? ["Home", "Work", "Knowledge", "Requirements", "Activity", "Search"]
        : ["Início", "Trabalho", "Conhecimento", "Requisitos", "Atividade", "Buscar"], `grupos (${locale})`);
      const groups = await menu(pg).locator(":scope > details").evaluateAll((all) => all.map((d) =>
        [d.dataset.grupo, [...d.querySelectorAll(".nav-destinos > a")].map((a) => new URL(a.href).hash.split("?")[0].split("/")[3])]));
      assert.deepEqual(groups, [["nav-work", ["tasks", "changes", "reviews", "roadmap"]], ["nav-knowledge", ["graph", "canvas"]], ["nav-activity", ["pending", "journal"]]]);
      assert.match(await menu(pg).locator("a[data-grupo='nav-requirements']").getAttribute("href"), /#\/p\/trabalho\/specs/);
      await ctx.close();
    }
    // rotas: cada link salvo abre a tela com o grupo dela selecionado
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      const routes = [
        ["home", "a:home"], ["tasks", "nav-work"], ["tasks/trab-x", "nav-work"], ["changes", "nav-work"], ["changes/trab-um", "nav-work"],
        ["reviews", "nav-work"], ["roadmap", "nav-work"], ["graph", "nav-knowledge"], ["canvas", "nav-knowledge"], [`canvas/${guia}`, "nav-knowledge"],
        ["specs", "nav-requirements"], ["specs/teste/trab-base?req=req", "nav-requirements"], ["pending", "nav-activity"],
        ["journal", "nav-activity"], ["search?q=trab", "a:search"],
      ];
      for (const [path, group] of routes) {
        await pg.goto(`${origin}/#/p/trabalho/${path}`);
        await pg.locator("main h1, main .grafo-barra").first().waitFor();
        const selected = await menu(pg).evaluate((nav) => [
          ...[...nav.querySelectorAll(":scope > details[data-current]")].map((d) => d.dataset.grupo),
          ...[...nav.querySelectorAll(":scope > a[aria-current=page]")].map((a) => a.dataset.grupo ?? `a:${new URL(a.href).hash.split("?")[0].split("/")[3]}`),
        ]);
        assert.deepEqual(selected, [group], `${path} abre com ${group} selecionado`);
      }
      await ctx.close();
    }
    // jornada da demonstração: o que estou mudando, o que já sei e qual o próximo passo
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript(() => localStorage.setItem("baak.locale", "pt-BR"));
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => failures.push(e.message));
      pg.setDefaultTimeout(10000);
      // antes (sem Trabalho ativo, pelo menu de ferramentas): Trabalhos → o Trabalho → a Change
      let clicks = 0;
      let screens = 0;
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.locator(".in-retomar").waitFor();
      await menu(pg).locator("summary", { hasText: "Trabalho" }).click(); clicks++;
      await menu(pg).getByRole("link", { name: "Trabalhos", exact: true }).click(); clicks++; screens++;
      await pg.getByRole("heading", { name: "Trabalhos", level: 1 }).waitFor();
      await pg.locator("main a[href*='/tasks/trab-x']").first().click(); clicks++; screens++;
      await pg.getByText("Nó do Trabalho X").first().waitFor();
      await pg.locator(".pt-no-change[data-change='trab-um']").getByRole("link", { name: "Abrir Change" }).click(); clicks++; screens++;
      await pg.locator(".ch-proximo").first().waitFor();
      const before = { screens, clicks };
      // depois (trab-x ativo): o Início já diz o que muda e o próximo passo; a barra leva ao que já sei
      clicks = 0;
      screens = 0;
      await pg.goto(`${origin}/#/p/trabalho/home`);
      await pg.locator(".in-retomar[data-origem='work']").waitFor();
      assert.equal(await pg.locator(".in-destaque").getAttribute("data-id"), "trab-um", "o que estou mudando");
      await pg.locator(".in-situacao:not([data-situacao=carregando])").waitFor();
      await pg.locator(".trabalho-ativo .ta-id").click(); clicks++; screens++;
      await pg.locator(".pt-hero").getByText("trab-x", { exact: true }).waitFor();
      await pg.getByText("Nó do Trabalho X").first().waitFor();
      const after = { screens, clicks };
      assert.ok(after.screens <= 1, `no máximo uma troca de tela: ${JSON.stringify(after)}`);
      assert.ok(after.screens < before.screens && after.clicks < before.clicks, `jornada mais curta: ${JSON.stringify({ before, after })}`);
      journey = { before, after };
      await ctx.close();
    }
  }
  done.push(`Navegação por intenção: Início, Trabalho, Conhecimento, Requisitos e Atividade (Buscar global) em pt-BR e en-US; as rotas antigas e Revisões abrem com o grupo selecionado; jornada da demonstração antes ${journey.before.screens} telas e ${journey.before.clicks} cliques, depois ${journey.after.screens} tela e ${journey.after.clicks} clique`);

  // ------------------------------------------------------------------ origem das decisões, provas e efeitos
  {
    const txt = async (l) => (await l.textContent()).replace(/\s+/g, " ").trim();
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      for (const locale of ["pt-BR", "en-US"]) {
        const en = locale === "en-US";
        const where = `${locale} ${width}px`;
        const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
        await ctx.addInitScript((l) => localStorage.setItem("baak.locale", l), locale);
        const pg = await ctx.newPage();
        pg.on("pageerror", (e) => failures.push(e.message));
        pg.setDefaultTimeout(10000);
        const fits = async () => assert.ok((await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `sem rolagem lateral (${where})`);
        const shot = async (name) => {
          if (process.env.BAAK_SHOTS) await pg.screenshot({ path: join(process.env.BAAK_SHOTS, `${name}-${locale}-${width}.png`), fullPage: true });
        };

        await pg.goto(`${origin}/#/p/decisoes/changes/dec-um`);
        const card = (title) => pg.locator(".ch-conteudo article.cartao", { has: pg.getByRole("heading", { name: title, exact: true }) });
        await card("Formato").waitFor();
        assert.match(await txt(card("Decisão antiga")), en ? /Origin: origin not informed/ : /Origem: origem não informada/, where);
        assert.match(await txt(card("Formato")), en ? /from the person.*Decided by: Rafael.*Scenarios:.*Entrada vazia/ : /da pessoa.*Decidido por: Rafael.*Cenários:.*Entrada vazia/, where);
        assert.match(await txt(card("Cache")), en ? /assumption, not confirmed yet/ : /suposição, ainda não confirmada/, where);
        assert.match(await txt(card("Limite")), en ? /assumption confirmed by Ana/ : /suposição confirmada por Ana/, where);
        assert.match(await txt(card("Ordem")), en ? /Open question: Ordenar por data ou por nome\?/ : /Dúvida em aberto: Ordenar por data ou por nome\?/, where);

        const proofs = pg.locator(".ch-conteudo [data-secao='conformidade']");
        const all = await txt(proofs);
        assert.match(all, en ? /test approved by test \(run by baak\)/ : /teste aprovado por test \(executado pelo baak\)/, where);
        assert.match(all, en ? /declared by the agent, no recorded output/ : /declarado pelo agente, sem saída gravada/, where);
        for (const label of en ? ["Proved by execution", "Proved by declaration only"] : ["Comprovados por execução", "Comprovados só por declaração"])
          assert.match(await txt(proofs.locator(".metrica", { hasText: label })), /1$/, `${label} (${where})`);
        assert.match(all, en ? /Effects outside the contract.*Grava um arquivo de log.*README\.md.*open/ : /Efeitos fora do contrato.*Grava um arquivo de log.*README\.md.*em aberto/, where);
        assert.doesNotMatch(await txt(pg.locator(".ch-conteudo")), /frase reservada/, "a resposta da pessoa não aparece");

        const next = pg.locator(".ch-proximo-avisos");
        const open = next.locator("li[data-codigo='DECISAO_ABERTA']");
        assert.match(await txt(open), en ? /Decisions with an open question.*duvida/ : /Decisões com dúvida em aberto.*duvida/, where);
        assert.deepEqual(await open.locator("pre code").allTextContents(), [
          "baak change show 'dec-um' --toon --project 'decisoes' > change.toon",
          `baak change revise 'dec-um' --revision 1 --project 'decisoes' --by "$USER" --from change.toon`,
        ], where);
        const outside = next.locator("li[data-codigo='EFEITO_FORA_DO_CONTRATO']");
        assert.match(await txt(outside), en ? /Open effects outside the contract.*ef-1/ : /Efeitos fora do contrato em aberto.*ef-1/, where);
        assert.match(await outside.locator("pre code").textContent(), /"id":"ef-1","situacao":"aceito".*\| baak change verify 'dec-um' --revision 1 .* --effects -$/, where);
        await fits();
        await shot("change");

        // Change concluída: não há transição, mas o efeito em aberto continua avisado, com o comando que o resolve
        await pg.goto(`${origin}/#/p/decisoes/changes/dec-fim`);
        const done_ = pg.locator(".ch-proximo-avisos li[data-codigo='EFEITO_FORA_DO_CONTRATO']");
        await done_.waitFor();
        assert.match(await done_.locator("pre code").textContent(), /baak change verify 'dec-fim' --revision 1 /, where);
        await fits();

        await pg.goto(`${origin}/#/p/decisoes/home`);
        const situation = pg.locator(".in-situacao[data-situacao='pending']");
        await situation.waitFor();
        assert.match(await txt(situation), en ? /decisions with an open question.*open effects outside the contract/ : /decisões com dúvida em aberto.*efeitos fora do contrato em aberto/, where);
        await fits();
        await shot("inicio");
        await ctx.close();
      }
    }
    // o comando sugerido para o efeito funciona como está, só com a pessoa e a resposta preenchidas
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await ctx.addInitScript(() => localStorage.setItem("baak.locale", "pt-BR"));
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => failures.push(e.message));
    pg.setDefaultTimeout(10000);
    await pg.goto(`${origin}/#/p/decisoes/changes/dec-fim`);
    const command = (await pg.locator("li[data-codigo='EFEITO_FORA_DO_CONTRATO'] pre code").textContent())
      .replace("<nome da pessoa>", "Ana").replace("<resposta da pessoa>", "pode ficar")
      .replace("baak change verify", `"${join(process.cwd(), baak)}" change verify`);
    execFileSync("bash", ["-c", `${command} ${db[0]} '${db[1]}'`], { env: { ...process.env, USER: "test" }, stdio: "ignore" });
    await pg.reload();
    await pg.locator(".ch-conteudo [data-secao='conformidade']", { hasText: "aceito" }).waitFor();
    await pg.locator(".ch-proximo-contrato").waitFor();
    assert.equal(await pg.locator("li[data-codigo='EFEITO_FORA_DO_CONTRATO']").count(), 0, "aceito: o aviso some");
    await ctx.close();
  }
  done.push("Decisões e provas: origem (e não informada nas antigas), confirmação, dúvida em aberto, cenários citados, execução ou declaração sem saída, efeitos fora do contrato e avisos com comando no próximo passo e no Início, em pt-BR e en-US, em desktop e celular");

  // ------------------------------------------------------------------ referências reversas: mesma resposta em CLI, MCP e HTTP
  {
    const cli = (id, kind) =>
      JSON.parse(execFileSync(baak, ["references", id, ...(kind ? ["--kind", kind] : []), ...db, "--project", "trabalho"], { stdio: ["ignore", "pipe", "ignore"] }).toString());
    const http = async (id, kind) => {
      const q = new URLSearchParams({ id, ...(kind ? { kind } : {}) });
      const r = await fetch(`${origin}/api/projects/trabalho/references?${q}`);
      return { status: r.status, body: await r.json() };
    };
    const mcp = (id) => {
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" } } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "baak_references", arguments: { id } } },
      ].map((l) => JSON.stringify(l)).join("\n") + "\n";
      const out = execFileSync(baak, ["mcp", ...db], { input: lines, env: { ...process.env, BAAK_PROJECT: "trabalho" }, stdio: ["pipe", "pipe", "ignore"], timeout: 20000 }).toString();
      const reply = out.trim().split("\n").map((l) => JSON.parse(l)).find((m) => m.id === 2);
      return reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text);
    };
    for (const id of ["trab-um", "teste/trab-um#req", "teste/trab-um"]) {
      const a = cli(id);
      const b = (await http(id)).body;
      const c = mcp(id);
      assert.deepEqual(b, a, `HTTP = CLI para ${id}`);
      assert.deepEqual(c, a, `MCP = CLI para ${id}`);
    }
    const um = cli("trab-um");
    assert.deepEqual(um.tasks.map((t) => [t.id, t.via]), [["trab-x", "tarefa.changes"]]);
    const req = cli("teste/trab-um#req");
    assert.deepEqual(req.changes.map((c) => [c.id, c.via]), [["trab-um", "delta.requisito"]]);
    const unknown = await http("nada:aqui");
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.code ?? unknown.body.error?.code, "NOT_FOUND");
    const wrongKind = await http("trab-um", "canvas");
    assert.equal(wrongKind.status, 404);
  }
  done.push("Referências reversas iguais em CLI, MCP e HTTP para Change, requisito e capacidade, com NOT_FOUND para alvo desconhecido ou tipo errado");

  assert.deepEqual(failures, [], "sem erros de página");
  console.log(`OK • governança: ${done.join("; ")}`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

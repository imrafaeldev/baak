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

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_USER: "", BAAK_AUTH_PASSWORD: "", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch();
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
    assert.equal(await panel.getByRole("radio", { name: /Sem alteração/ }).isChecked(), true);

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
    assert.match(await edgePanel.locator(".comando code").innerText(), /--result invalid/);
    seed(["revalidate", edge, "--result", "changed"]);
    await edgePanel.getByRole("button", { name: "Copiar comando" }).click();
    const conflict = edgePanel.getByRole("alert");
    await conflict.getByText("O item mudou desde que você abriu a revisão").waitFor();
    await conflict.getByText(/Outra revisão foi registrada: .*, por test/).waitFor();
    await conflict.getByText("O comando não foi copiado. Releia o motivo e as fontes antes de decidir.").waitFor();
    assert.notEqual(await page.evaluate(() => navigator.clipboard.readText()), await edgePanel.locator(".comando code").innerText());
    // reler adota o estado atual; copiar volta a funcionar
    await conflict.getByRole("button", { name: "Reler o item e continuar" }).click();
    await edgePanel.getByRole("button", { name: "Copiar comando" }).click();
    await edgePanel.getByText("Comando copiado. Rode no terminal e depois atualize o status.").first().waitFor();

    // depois de copiar, uma decisão diferente registrada por outra pessoa também aparece como conflito
    const third = queue.locator('li.fila-item[data-id="concept:gov-terceiro"]');
    await third.getByRole("button", { name: "Revisar Gov terceiro" }).click();
    const thirdPanel = third.locator(".revisao-handoff");
    await thirdPanel.getByRole("button", { name: "Copiar comando" }).click();
    await thirdPanel.getByText(/Comando copiado/).first().waitFor();
    seed(["revalidate", "concept:gov-terceiro", "--result", "invalid"]);
    await thirdPanel.getByRole("button", { name: "Já rodei: atualizar status" }).click();
    await thirdPanel.getByRole("alert").getByText(/Outra revisão foi registrada/).waitFor();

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
    assert.match(await inspector.locator(".comando code").innerText(), /^baak revalidate 'concept:gov-dependente' --result unchanged --project 'governanca'/);
    const toQueue = inspector.getByRole("link", { name: "Revisar na fila de Revisão →" });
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

  assert.deepEqual(failures, [], "sem erros de página");
  console.log(`OK • governança: ${done.join("; ")}`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

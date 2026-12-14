// Épico C (governança): rótulo de prontidão e vista em lista do Roadmap (GOV-03). Run from the repository root after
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

/** Contrato mínimo que passa na validação de proposta (um delta, um cenário e uma tarefa). */
const contract = (id, titulo, dependencias = []) => ({
  esquema: 1, id, titulo, objetivo: "Fixture de governança", escopo: ["Teste"], naoObjetivos: ["Produção"], design: "Fixture",
  decisoes: [], dependencias,
  deltas: [{
    id: "d1", capacidade: `teste/${id}`, operacao: "adicionar", requisito: "req", nome: "Requisito de teste",
    conteudo: { enunciado: "O sistema DEVE ser testado.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN algo acontece", "THEN o teste confere"] }], nos: [], fontes: [], depende: [] },
  }],
  tarefas: [{ id: "t1", titulo: "Tarefa de teste", obrigatoria: true, depende: [], cenarios: [`teste/${id}#req#c1`], escopo: ["x"], criterios: ["y"] }],
});
const change = (id, titulo, dependencias, until) => {
  seed(["change", "create", "--from", "-"], contract(id, titulo, dependencias));
  if (until === "rascunho") return;
  seed(["change", "classify", id, "t1", "--level", "simples", "--reason", "fixture", "--revision", "1"]);
  seed(["change", "propose", id, "--revision", "1"]);
  if (until === "proposta") return;
  seed(["change", "approve", id, "--revision", "1", "--approved-by", "Pessoa de teste", "--confirmation", "aprovo a revisão 1"]);
};

let server;
let browser;
const done = [];
try {
  // GOV-03: rascunho sem dependências, aprovada bloqueada por ele e proposta livre
  change("gov-base", "Base em rascunho", [], "rascunho");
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
    // o rótulo nunca diz "pronta": prontidão das dependências e estado de aprovação lado a lado
    assert.equal(await page.getByText(/\bprontas?\b/i).count(), 0, "nenhum rótulo 'pronta'");
    const row = (id) => list.locator(`li[data-id="${id}"]`);
    await row("gov-base").getByText("dependências atendidas").waitFor();
    await row("gov-base").getByText("rascunho", { exact: true }).waitFor();
    await row("gov-aprovada").getByText("aprovada", { exact: true }).waitFor();
    assert.equal(await row("gov-aprovada").getByText("dependências atendidas").count(), 0, "aprovada bloqueada não aparece com dependências atendidas");
    await row("gov-aprovada").getByText("aguarda 1 Change").waitFor();
    // a ordem da lista é a da linha: a dependência antes da dependente
    const order = await list.locator("li").evaluateAll((lis) => lis.map((li) => li.dataset.id));
    assert.ok(order.indexOf("gov-base") < order.indexOf("gov-aprovada"), order.join());
    await page.getByText(/2 com dependências atendidas/).waitFor();

    // o botão Detalhes, sempre visível, abre o detalhe com os dois eixos
    await row("gov-aprovada").getByRole("button", { name: "Detalhes de Aprovada que aguarda" }).click();
    const detail = page.locator(".rm-corpo > .rm-detalhe");
    await detail.getByRole("heading", { name: "Aprovada que aguarda" }).waitFor();
    await detail.getByText("Aprovada, mas ainda não pode iniciar: há dependências não arquivadas.").waitFor();
    await detail.getByText("Aguarda 1 de 1 dependências serem arquivadas.").waitFor();
    assert.equal(await row("gov-aprovada").getAttribute("aria-current"), "true");
    await row("gov-base").getByRole("button", { name: /^Detalhes de/ }).click();
    await detail.getByText(/Dependências atendidas: todas as dependências/).waitFor();
    await detail.getByText("Rascunho: ainda precisa ser proposta e receber aprovação humana antes de iniciar.").waitFor();
    await row("gov-livre").getByRole("button", { name: /^Detalhes de/ }).click();
    await detail.getByText("Proposta: aguarda a aprovação humana desta revisão antes de iniciar.").waitFor();

    // revelar uma dependência fora do filtro limpa os filtros e avisa
    await page.goto(`${roadmap}?vista=lista&estado=aprovada&m=gov-aprovada`);
    await page.getByText("1 Change nos filtros.").waitFor();
    await detail.getByRole("button", { name: /Base em rascunho/ }).click();
    await page.getByRole("status").filter({ hasText: "Os filtros foram limpos para mostrar gov-base, que estava fora deles." }).waitFor();
    assert.ok(!page.url().includes("estado="), page.url());
    await row("gov-base").waitFor();

    // a linha continua disponível e usa os mesmos rótulos
    await page.getByRole("group", { name: "Forma de leitura do Roadmap" }).getByRole("button", { name: "Linha" }).click();
    await page.locator('.rm-cartao[data-id="gov-base"]').getByText("dependências atendidas").waitFor();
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
    await sheet.getByText("Aprovada, mas ainda não pode iniciar: há dependências não arquivadas.").waitFor();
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
    await sheet.getByText("Proposta: aguarda a aprovação humana desta revisão antes de iniciar.").waitFor();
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
  done.push("Roadmap separa dependências atendidas de aprovação, lista em ordem com Detalhes visível em 390 px e movimento reduzido sem playback");

  assert.deepEqual(failures, [], "sem erros de página");
  console.log(`OK • governança: ${done.join("; ")}`);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

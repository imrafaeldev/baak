// Semântica do texto corrido: cards, PRs, commits, tabelas, rotas, requisitos, regras, siglas, estados, transições,
// medidas, datas, ambientes, ressalvas, rótulos, obrigações, enumerações, trechos repetidos, fontes por repositório e
// saídas de teste. Uma Change e a spec dela, no computador e no celular.
// Run from the repository root after building baak-cli and the web app (BAAK_WEB aponta outra pasta compilada).
// BAAK_FOTOS=<pasta> guarda capturas.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-semantica-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const root = join(temp, "raiz");
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;
const run = (args, input) => execFileSync(baak, [...args, "--project", "semantica", ...db, "--by", "test"], { input: input && JSON.stringify(input), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });
const file = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const git = (repo, ...args) => execFileSync("git", ["-C", join(root, "projetos", repo), "-c", "user.name=Ana", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();

const COMUM = "com acesso liberado e filtros escolhidos";
const cenario = (id, nome, o) => ({ id, nome, passos: [`WHEN a pessoa abre ${o} ${COMUM}`, `THEN o total de ${o} aparece`] });
const fontes = [["billing", "a.go"], ["billing", "b.go"], ["web", "src/c.ts"]].map(([r, p]) => `codigo:${r}:${p}`);

let server;
let browser;
try {
  file("projetos/billing/a.go", "package a\n\n// TotalCheck is RN-05: the total of an order is the sum of its items\nfunc TotalCheck() {}\n\nconst done = \"ORDER_COMPLETED\"\n");
  file("projetos/billing/b.go", "package a\n");
  file("projetos/billing/d.go", "package a\n");
  file("projetos/billing/1.sql", "create table order_facts (id uuid);\n");
  file("projetos/web/src/c.ts", "export const c = 1;\n");
  for (const repo of ["billing", "web"]) {
    git(repo, "init", "-q");
    git(repo, "remote", "add", "origin", `git@github.com:acme/${repo}.git`);
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", `Corrige o total do ${repo}`);
  }
  // o hash curto precisa de letra e número para ser lido como commit
  let sha = git("billing", "rev-parse", "HEAD");
  for (let n = 0; !/^(?=[0-9a-f]*\d)(?=\d*[a-f])/.test(sha.slice(0, 8)) || n < 1; n++) {
    git("billing", "commit", "-q", "--allow-empty", "-m", "Corrige o total do pedido");
    sha = git("billing", "rev-parse", "HEAD");
  }
  const curto = sha.slice(0, 8);
  execFileSync(baak, ["project", "create", "semantica", "--root", root, ...db], { stdio: "ignore" });
  const node = (type, id, title, summary, ...sources) => run(["add-node", "--type", type, "--id", id, "--title", title, "--summary", summary, "--no-domain", ...sources.flatMap((s) => ["--source", s])]);
  node("research", "research:card", "Pedido do total", "Pede o total no card ABC-548.", "research:https://acme.atlassian.net/browse/ABC-548", "research:https://github.com/acme/billing/pull/158");
  node("table", "table:pedidos", "order_facts", "Fatos de pedido.", "code:projetos/billing:1.sql");
  node("module", "module:gravador", "Gravador de pedidos", "Grava os fatos.", ...["a.go", "b.go", "d.go", "1.sql"].flatMap((f) => [`code:projetos/billing:${f}`, `code:projetos/billing:${f}:1-1`]), "code:projetos/web:src/c.ts");
  node("endpoint", "endpoint:pedido", "GET /api/v1/pedidos/{id}", "Devolve um pedido.", "code:projetos/billing:a.go");
  node("concept", "concept:gmv", "GMV (valor bruto vendido)", "Soma dos pedidos pagos.", "code:projetos/billing:a.go");
  run(["link", "module:gravador", "persists-to", "table:pedidos", "--description", "Grava cada pedido"]);
  run(["change", "create", "--from", "-"], {
    id: "pedidos", titulo: "Corrige totais", objetivo: "Card ABC-548 pede o total em produção.", escopo: ["Alterar o total"], naoObjetivos: ["Nada além"],
    design: `Causa: o filtro lia order_facts pelo dia errado. Correção: ler pela hora, como em billing #158 e no commit ${curto}. Descartado: reprocessar todos os fatos a cada consulta, porque a tabela inteira seria lida outra vez e o tempo de resposta passaria do aceito.

A rota GET /api/v1/pedidos/{id} sai de 200 ms para 50 ms. O estado ORDER_COMPLETED não muda, o GMV continua igual e o WAF também. O caso segue teste/pedidos#total e a regra RN-05.

Inventário observado em 01/02/2024 em Dev: 8 GiB livres. O efeito em produção não foi medido.

O pacote cobre: (a) a consulta do total; (b) a exportação do arquivo; (c) o painel de acompanhamento.`,
    decisoes: [],
    deltas: [
      { id: "d1", capacidade: "teste/pedidos", operacao: "adicionar", requisito: "total", nome: "Total do pedido", conteudo: { enunciado: "O sistema SHALL somar os pedidos. O sistema SHALL ignorar os cancelados. O sistema SHALL NOT expor a chave.", fontes: fontes, cenarios: [cenario("c1", "Total do pedido", "lista"), cenario("c2", "Total do dia", "agenda"), cenario("c3", "Total do mês", "resumo")] } },
      { id: "d2", capacidade: "teste/pedidos", operacao: "adicionar", requisito: "exportar", nome: "Exportação", conteudo: { enunciado: "Os arquivos SHALL abrir em planilha.", fontes: fontes.slice(0, 2), cenarios: [cenario("c1", "Exportação", "arquivo"), cenario("c2", "Exportação vazia", "envio")] } },
    ],
    tarefas: [{ id: "t1", titulo: "Tarefa", obrigatoria: true, depende: [], cenarios: ["total#c1", "total#c2", "total#c3", "exportar#c1", "exportar#c2"].map((c) => `teste/pedidos#${c}`), escopo: ["x"], criterios: ["y"] }],
  });
  run(["change", "approve", "pedidos", "--revision", "1", "--approved-by", "Pessoa de teste", "--confirmation", "aprovo a revisão 1"]);
  run(["change", "start", "pedidos", "--revision", "1"]);
  const saida = "      Tests  4 passed | 132 skipped (136)\n   Duration  1.58s\n";
  file("saida.txt", saida);
  for (const c of ["total#c1", "total#c2", "total#c3", "exportar#c1", "exportar#c2"])
    execFileSync(baak, ["change", "evidence", "pedidos", ...db, "--project", "semantica", "--by", "test", "--revision", "1", "--scenario", `teste/pedidos#${c}`, "--kind", "teste", "--environment", "local", "--source", "projetos/billing/a.go", "--run", "--", "cat", join(root, "saida.txt")], { stdio: ["ignore", "ignore", "inherit"] });
  server = spawn(baak, ["serve", "--web", process.env.BAAK_WEB ?? "apps/web/dist", "--addr", addr, ...db], { env: { ...process.env, BAAK_AUTH_MODE: "off" }, stdio: "ignore" });
  for (let n = 0; n < 100 && !(await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)); n++) await sleep(100);

  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "pt-BR", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (p, name) => { if (process.env.BAAK_FOTOS) await p.screenshot({ path: join(process.env.BAAK_FOTOS, `${name}.png`), fullPage: true }); };
  const panel = page.locator("[data-painel-codigo]");
  const body = page.locator(".ch-conteudo");
  const mark = (kind, text) => body.locator(`a.ref-${kind}`, { hasText: text }).first();
  const open = async (kind, text) => { await mark(kind, text).click(); await panel.locator("h3").waitFor(); return panel; };

  await page.goto(`${origin}/#/p/semantica/changes/pedidos`);
  await mark("card", "").waitFor().catch(() => {});
  await mark("pull", "#158").waitFor();
  await page.waitForTimeout(300);
  await shot(page, "semantica");

  // 1–8: referências levam a algum lugar e o painel diz o que são
  const card = page.locator("a.ref-card", { hasText: "ABC-548" }).first();
  assert.equal(await card.getAttribute("href"), "https://acme.atlassian.net/browse/ABC-548");
  await card.click();
  await panel.getByText("Abrir o card").waitFor();
  await panel.getByText("Pedido do total").waitFor();
  assert.match(page.url(), /marca=/);
  assert.equal(await mark("pull", "#158").getAttribute("href"), "https://github.com/acme/billing/pull/158");
  assert.match(await mark("commit", curto).getAttribute("title"), /^Corrige o total do pedido · Ana · .+ · .*billing$/);
  await open("commit", curto);
  await panel.getByText("por Ana").waitFor();
  await panel.getByText("Abrir o commit").waitFor();
  await body.locator(".ref-tabela", { hasText: "order_facts" }).first().click();
  await panel.getByText("Gravador de pedidos").first().waitFor();
  await open("route", "/api/v1/pedidos");
  await panel.getByText("Devolve um pedido.").first().waitFor();
  assert.equal(await mark("route", "/api/v1/pedidos").locator(".ref-verbo").innerText(), "GET");
  assert.equal(await mark("route", "/api/v1/pedidos").locator(".ref-param").innerText(), "{id}");
  await open("requirement", "Total do pedido");
  await panel.getByText("Abrir a Change").waitFor();
  await open("rule", "RN-05");
  await panel.getByText("the total of an order").waitFor();
  await panel.getByText("Ver no código").click();
  await panel.locator(".pc-trecho .citada").first().waitFor();
  await open("term", "GMV");
  await panel.getByText("Soma dos pedidos pagos.").first().waitFor();
  await open("term", "WAF");
  await panel.getByText("Web Application Firewall").waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "WAF");

  // 9–14: estado, transição, medida, data, ambiente e ressalva
  const text = (sel) => body.locator(sel).first();
  assert.equal(await text(".ref-estado").innerText(), "ORDER_COMPLETED");
  assert.deepEqual(await text(".par").evaluate((e) => [e.querySelector(".par-antes").textContent, e.querySelector(".par-depois").textContent, e.querySelector(".variacao-par").dataset.variacao]), ["200 ms", "50 ms", "−75%"]);
  assert.equal(await body.locator(".medida", { hasText: "8 GiB" }).first().evaluate((e) => getComputedStyle(e).whiteSpace), "nowrap");
  assert.match(await text('time[datetime="2024-02-01"]').getAttribute("title"), /confirme antes de confiar/);
  assert.equal(await text('.ambiente[data-ambiente="dev"]').innerText(), "Dev");
  assert.equal(await text('.ambiente[data-ambiente="prod"]').innerText(), "produção");
  const doubts = page.locator(".duvidas");
  await doubts.getByText("1 ponto a confirmar").waitFor();
  await doubts.getByRole("button", { name: /não foi medido/ }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.className), "duvida");

  // 15–17: rótulos em blocos, descarte recolhido, obrigações e enumeração em lista
  assert.deepEqual(await body.locator(".rotulado").evaluateAll((all) => [...new Set(all.map((e) => `${e.tagName} ${e.dataset.grupo}`))]), ["DIV causa", "DIV correcao", "DETAILS descartado"]);
  assert.equal(await body.locator("details.rotulado").first().getAttribute("open"), null);
  assert.equal(await body.locator(".itens-do-texto").first().locator("li").count(), 3);
  const duties = page.locator("[data-secao=requisitos] .obrigacoes").first();
  assert.equal(await duties.locator("li").count(), 3);
  assert.deepEqual(await duties.locator(".ch-rfc").allInnerTexts(), ["DEVE", "DEVE", "NÃO DEVE"]);
  assert.ok((await page.locator("[data-secao=requisitos] .ch-rfc").allInnerTexts()).includes("DEVEM"), "sujeito no plural");

  // 18: nome repetido some e o trecho comum aparece uma vez
  const requirements = page.locator("[data-secao=requisitos]");
  const names = await requirements.locator(".ch-cenario-nome").allInnerTexts();
  assert.ok(names.some((n) => n.trim() === "Cenário (c1)") && names.some((n) => /Total do dia/.test(n)), names.join("|"));
  await requirements.locator(".repetidos", { hasText: COMUM }).waitFor();
  const shown = () => requirements.locator(".repetido").first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  assert.equal(await shown(), 0);
  await requirements.getByRole("button", { name: "Mostrar o texto inteiro" }).click();
  assert.ok(await shown() > 10);

  // 19 e 20: fontes juntas por repositório e contagem da saída de teste
  await requirements.locator("summary", { hasText: "Fontes de todos os requisitos (2)" }).waitFor();
  const outputs = page.locator("[data-secao=conformidade] summary", { hasText: "4 passaram" }).first();
  assert.match(await outputs.innerText(), /4 passaram · 132 pulados · 1,58 s/);
  assert.equal(await outputs.locator(".pulados").innerText(), "132 pulados");

  // a tabela de evidências ocupa a largura toda
  const table = await page.locator("[data-secao=conformidade] .tabela").first().evaluate((e) => [e.clientWidth, e.firstElementChild.getBoundingClientRect().width]);
  assert.ok(Math.abs(table[0] - table[1]) <= 2, table.join(" ≠ "));

  // celular: nada passa da margem e o painel é uma folha que o Voltar fecha
  const phone = await browser.newContext({ viewport: { width: 320, height: 700 }, locale: "pt-BR", isMobile: true, hasTouch: true, serviceWorkers: "block" });
  const small = await phone.newPage();
  small.setDefaultTimeout(8000);
  await small.goto(`${origin}/#/p/semantica/changes/pedidos`);
  await small.locator(".ch-conteudo a.ref-pull").first().waitFor();
  await small.waitForTimeout(300);
  await shot(small, "semantica-celular");
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "a página rola de lado");
  await small.locator(".ch-conteudo a.ref-pull").first().tap();
  await small.getByText("Abrir o PR").waitFor();
  await small.goBack();
  await small.locator("[data-painel-codigo]").waitFor({ state: "detached" });
  await phone.close();

  // inglês: a força normativa no idioma da tela
  const english = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US", serviceWorkers: "block" });
  await english.addInitScript(() => localStorage.setItem("baak.locale", "en-US"));
  const en = await english.newPage();
  en.setDefaultTimeout(8000);
  await en.goto(`${origin}/#/p/semantica/changes/pedidos`);
  await en.locator("[data-secao=requisitos] .obrigacoes").first().waitFor();
  assert.deepEqual(await en.locator("[data-secao=requisitos] .obrigacoes").first().locator(".ch-rfc").allInnerTexts(), ["MUST", "MUST", "MUST NOT"]);
  await english.close();

  // a spec consolidada e o Inspector do grafo
  run(["change", "task", "pedidos", "t1", "concluida", "--revision", "1"]);
  run(["change", "verify", "pedidos", "--revision", "1"]);
  run(["change", "archive", "pedidos", "--revision", "1"]);
  await page.goto(`${origin}/#/p/semantica/specs/teste%2Fpedidos`);
  await page.locator(".ch-requisito").first().waitFor();
  await page.locator(".repetidos", { hasText: COMUM }).waitFor();
  await shot(page, "semantica-spec");
  assert.equal(await page.locator(".ch-cenario h4").first().innerText(), "Cenário");
  await page.locator("summary", { hasText: "Fontes de todos os requisitos (2)" }).waitFor();
  assert.match(await page.locator(".ch-requisito .ch-req-fontes").first().innerText(), /web · 1 arquivo/);
  await page.goto(`${origin}/#/p/semantica/graph?sel=module%3Agravador`);
  await page.locator(".fontes-grupos summary", { hasText: "billing · 8 fontes" }).first().waitFor();

  assert.deepEqual(errors, []);
  console.log("semantica: ok");
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

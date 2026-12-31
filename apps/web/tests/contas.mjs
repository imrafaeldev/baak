// Run from the repository root after building baak-cli and the web app.
// Papéis no visualizador: quem administra adiciona pessoas, quem lê não encontra ações de escrita nem consegue gravar,
// e a mudança de papel vale sem entrar de novo.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-contas-"));
const binary = resolve("target/debug/baak");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("BAAK_")));
Object.assign(env, {
  HOME: join(temp, "home"), XDG_CONFIG_HOME: join(temp, "xdg"), XDG_DATA_HOME: join(temp, "data"),
  BAAK_CONFIG_DIR: join(temp, "config"), BAAK_DEFAULT_DATABASE: "1", BAAK_LOG: "error", BAAK_LANG: "pt-BR", BAAK_READ_CACHE_PATH: "",
});
mkdirSync(env.HOME, { recursive: true });
const run = (...args) => execFileSync(binary, args, { env, cwd: temp, encoding: "utf8" });
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const address = `127.0.0.1:${socket.address().port}`;
await new Promise((done) => socket.close(done));
const base = `http://${address}`;

run("project", "create", "shop");
run("add-node", "--project", "shop", "--type", "service", "--title", "Checkout", "--summary", "Fecha o pedido da loja.",
  "--source", "conversation:teste", "--by", "teste");
const server = spawn(binary, ["serve", "--addr", address, "--web", resolve("apps/web/dist")], { env, cwd: temp, stdio: ["ignore", "ignore", "inherit"] });
const browser = await chromium.launch();
const errors = [];

async function person(options = {}) {
  const context = await browser.newContext({ locale: "pt-BR", serviceWorkers: "block", ...options });
  // os tutoriais do primeiro acesso cobririam os botões
  await context.route("**/api/viewer/tours", (route) => route.fulfill({ status: 404, body: "" }));
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  return page;
}
async function signIn(page, user, password) {
  await page.goto(base);
  await page.getByLabel("Usuário").fill(user);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}
const account = (page) => page.getByRole("button", { name: /^Sua conta: / });

try {
  for (let attempt = 0; ; attempt++) {
    if (await fetch(base + "/api/health").then((r) => r.ok, () => false)) break;
    assert.ok(attempt < 100 && server.exitCode === null, "o visualizador não subiu");
    await sleep(100);
  }

  // a primeira conta administra
  const ana = await person();
  await ana.goto(base);
  await ana.getByLabel("Usuário").fill("ana");
  await ana.getByLabel("Senha", { exact: true }).fill("senha-da-ana");
  await ana.getByLabel("Confirme a senha").fill("senha-da-ana");
  await ana.getByRole("button", { name: "Criar conta" }).click();
  await account(ana).click();
  const dialog = ana.getByRole("dialog", { name: "Sua conta" });
  await dialog.getByLabel("Nome de usuário").fill("rita");
  await dialog.getByRole("button", { name: "Adicionar pessoa" }).click();
  const password = await dialog.locator(".conta-senha code").textContent();
  assert.equal(password.length, 20);
  assert.deepEqual(JSON.parse(run("accounts", "list")).map((a) => [a.user, a.role]), [["ana", "admin"], ["rita", "reader"]]);
  if (process.env.SHOT) await ana.screenshot({ path: process.env.SHOT });

  // quem só lê vê o projeto, sem as ações de escrita
  const rita = await person();
  await signIn(rita, "rita", password);
  await account(rita).waitFor();
  assert.match(await account(rita).getAttribute("aria-label"), /só leitura/);
  await rita.goto(`${base}/#/p/shop/graph?sel=service:checkout`);
  await rita.getByText("Fecha o pedido da loja.").first().waitFor();
  assert.equal(await rita.getByRole("button", { name: /^(Editar|Editar nó|Relacionar|Novo nó)$/ }).count(), 0);
  assert.equal(await rita.locator(".baak-edit, .canvas-ai-open, .novo-no").count(), 0);
  await rita.goto(`${base}/#/p/shop/tasks`);
  await rita.getByRole("heading", { level: 1 }).waitFor();
  assert.equal(await rita.getByRole("button", { name: /Novo/ }).count(), 0);
  // e o servidor recusa mesmo quem tenta por fora da tela
  const write = () => rita.evaluate(async () => {
    const r = await fetch("/api/projects/shop/queries", {
      method: "POST", headers: { "content-type": "application/json", "x-baak-sync": "1" },
      body: JSON.stringify({ titulo: "Pedidos", termos: "pedido" }),
    });
    return [r.status, (await r.json()).error?.code];
  });
  assert.deepEqual(await write(), [403, "ROLE_READ_ONLY"]);
  await account(rita).click();
  assert.equal(await rita.getByRole("heading", { name: "Pessoas" }).count(), 0);

  // promovida, grava sem entrar de novo e encontra as ações ao recarregar
  await dialog.getByLabel("Papel de rita").selectOption("writer");
  await ana.waitForFunction(() => document.querySelector('[data-pessoa="rita"] select')?.disabled === false);
  assert.equal((await write())[0], 200);
  await rita.goto(`${base}/#/p/shop/graph?sel=service:checkout`);
  await rita.reload();
  await rita.locator(".baak-edit").waitFor();

  // troca a própria senha e continua; a antiga deixa de valer
  await account(rita).click();
  await rita.getByText("Trocar a senha").click();
  await rita.getByLabel("Senha atual").fill(password);
  await rita.getByLabel("Nova senha", { exact: true }).fill("senha-da-rita");
  await rita.getByLabel("Confirme a nova senha").fill("senha-da-rita");
  await rita.getByRole("button", { name: "Trocar senha" }).click();
  await rita.getByText("Senha trocada.").waitFor();
  assert.equal((await write())[0], 200);
  const other = await person({ viewport: { width: 390, height: 844 } });
  await signIn(other, "rita", password);
  await other.getByRole("alert").filter({ hasText: "inválidos" }).waitFor();
  await signIn(other, "rita", "senha-da-rita");
  await account(other).click();
  assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "sem rolagem lateral a 390 px");
  await other.getByRole("button", { name: "Sair" }).click();
  await other.getByRole("button", { name: "Entrar" }).waitFor();

  // removida, perde o acesso no pedido seguinte
  await dialog.getByRole("button", { name: "Remover rita" }).click();
  await dialog.getByRole("button", { name: "Confirmar a remoção de rita" }).click();
  await ana.waitForFunction(() => !document.querySelector('[data-pessoa="rita"]'));
  assert.equal((await write())[0], 401);
  assert.deepEqual(errors, []);
  console.log("contas ok: papéis, senha própria, promoção e remoção");
} finally {
  await browser.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}

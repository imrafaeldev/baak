// SET-01. Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-setup-"));
const env = {
  ...process.env,
  HOME: join(temp, "home"),
  // com uma pasta pessoal vazia, o OpenCode da máquina insiste por 20 s atrás de provedores e deixa um serviço aberto
  PATH: process.env.PATH.split(delimiter).filter((dir) => !existsSync(join(dir, "opencode"))).join(delimiter),
  CODEX_HOME: join(temp, "home", ".codex"),
  XDG_CONFIG_HOME: join(temp, "xdg-config"),
  BAAK_CONFIG_DIR: join(temp, "config"),
  XDG_DATA_HOME: join(temp, "data"),
  BAAK_AUTH_MODE: "off",
  BAAK_READ_CACHE_PATH: "",
};
delete env.BAAK_DATABASE_URL;
delete env.BAAK_DATABASE_TOKEN;
delete env.BAAK_LANG;
for (const key of Object.keys(env)) {
  if (key.startsWith("BAAK_") && !["BAAK_CONFIG_DIR", "BAAK_AUTH_MODE", "BAAK_READ_CACHE_PATH"].includes(key)) delete env[key];
}
const setupFile = join(env.BAAK_CONFIG_DIR, "setup.json");
const database = join(temp, "fixture.db");
const databaseUrl = "sqlite:" + database;
let browser;

async function withSetup(check, options = {}) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const addr = "127.0.0.1:" + socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const origin = "http://" + addr;
  const server = spawn("target/debug/baak", ["serve", "--addr", addr, "--web", "apps/web/dist"], { env, stdio: "ignore" });
  const exited = once(server, "exit");
  const context = await browser.newContext({ serviceWorkers: "block", ...options });
  try {
    for (let retry = 0; retry < 60; retry++) {
      if (await fetch(origin + "/api/bootstrap").then((r) => r.ok, () => false)) break;
      await sleep(100);
    }
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(origin);
    await check(page, page.frameLocator(".baak-setup-frame"));
  } finally {
    await context.close();
    server.kill();
    await exited;
  }
}

async function verifyMcpJourney(page, language) {
  execFileSync("target/debug/baak", ["--database-url", databaseUrl, "project", "create", "example", "--root", temp], { env, stdio: "ignore" });
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "journey-test", version: "1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "baak_record", arguments: {
      project: "example", operations: [{ op: "create_node", type: "concept", title: "Journey example fact", summary: "A fact recorded through MCP.",
        sources: [{ kind: "conversation", reference: "journey test" }], isolatedAllowed: "Standalone example" }],
    } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "baak_context", arguments: { project: "example", query: "Journey example fact" } } },
  ];
  const mcp = spawnSync("target/debug/baak", ["--database-url", databaseUrl, "mcp"], {
    env: { ...env, BAAK_AGENT: "journey-test", BAAK_LANG: language }, input: requests.map((request) => JSON.stringify(request)).join("\n") + "\n", encoding: "utf8",
  });
  assert.equal(mcp.status, 0, mcp.stderr);
  const replies = mcp.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.match(replies[0].result.instructions, language === "en-US" ? /Before exploring code/ : /Antes de explorar código/);
  assert.ok(replies[1].result.tools.some((tool) => tool.name === "baak_record"));
  assert.equal(replies[2].result.isError, false);
  assert.match(JSON.stringify(replies[3].result), /Journey example fact/);
  await page.goto(`${new URL(page.url()).origin}/#/p/example/search?q=Journey%20example%20fact`);
  await page.getByText("Journey example fact").first().waitFor();
}

try {
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });
  await withSetup(async (page, wizard) => {
    await wizard.getByLabel("URL de conexão").fill("sqlite:");
    await wizard.getByLabel("Token Turso (quando necessário)").fill("temporary-fixture-token");
    await wizard.getByLabel("Idioma").selectOption("en-US");
    await wizard.getByRole("heading", { name: "Baak initial setup" }).waitFor();
    assert.equal(await wizard.getByLabel("Connection URL").inputValue(), "sqlite:");
    assert.equal(await wizard.getByLabel("Turso token (when required)").inputValue(), "temporary-fixture-token");
    await wizard.getByLabel("Language").selectOption("pt-BR");
    assert.equal(await wizard.getByLabel("URL de conexão").inputValue(), "sqlite:");
    await wizard.getByLabel("Idioma").selectOption("en-US");
    await wizard.getByLabel("Turso token (when required)").fill("");
    assert.equal(await page.evaluate(() => localStorage.getItem("baak.locale")), "en-US");
    await page.waitForFunction(() => document.documentElement.lang === "en-US");
    const failed = page.waitForResponse((r) => r.url().endsWith("/api/setup/testar"));
    await wizard.getByRole("button", { name: "Test connection" }).click();
    assert.equal((await failed).ok(), false);
    await wizard.getByText(/Enter a database URL compatible|The connection test failed/).waitFor();
    await wizard.getByLabel("Connection URL").fill(databaseUrl);
    await wizard.getByRole("button", { name: "Test connection" }).click();
    await wizard.getByText("Test complete. A new SQLite file will be created when the database opens.").waitFor();
    await wizard.getByRole("group", { name: "Role Simple" }).waitFor();
    await wizard.getByRole("button", { name: "Review configuration" }).click();
    await wizard.getByText(/The configuration will be used the next time the database opens/).waitFor();
    assert.equal(existsSync(setupFile), false);
    await wizard.getByLabel("Language").selectOption("pt-BR");
    assert.equal(await wizard.getByLabel("URL de conexão").inputValue(), databaseUrl);
    await wizard.getByRole("button", { name: "Confirmar e salvar" }).click();
    await wizard.getByText(/A configuração será usada na próxima abertura do banco/).waitFor();
    assert.equal(existsSync(setupFile), false);
    await wizard.getByLabel("Idioma").selectOption("en-US");
    await wizard.getByRole("button", { name: "Confirm and save" }).click();
    await wizard.getByText(/The configuration will be used the next time the database opens/).waitFor();
    assert.equal(existsSync(setupFile), false);
    await wizard.getByRole("button", { name: "Confirm and save" }).click();
    await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    assert.equal(JSON.parse(readFileSync(setupFile, "utf8")).language, "en-US");
    await verifyMcpJourney(page, "en-US");
    await page.goto(`${new URL(page.url()).origin}/#/`);
    await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    await page.evaluate(() => localStorage.removeItem("baak.locale"));
    await page.reload();
    await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
    await page.evaluate(() => localStorage.setItem("baak.locale", "pt-BR"));
    await page.reload();
    await page.getByRole("heading", { name: "Projetos", exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "pt-BR");
  });
  rmSync(setupFile, { force: true });
  rmSync(database, { force: true });
  mkdirSync(env.BAAK_CONFIG_DIR, { recursive: true });
  writeFileSync(setupFile, JSON.stringify({
    revision: 1, complete: false, database_url: databaseUrl,
    pending_harnesses: ["claude"], language: "en-US",
  }), { mode: 0o600 });
  await withSetup(async (page, wizard) => {
    await wizard.getByRole("heading", { name: "Baak initial setup" }).waitFor();
    assert.equal(await wizard.locator("html").getAttribute("lang"), "en-US");
    assert.equal(await page.evaluate(() => localStorage.getItem("baak.locale")), null);
  });
  rmSync(setupFile, { force: true });
  // nothing chosen yet: the setup follows the language of the browser
  await withSetup(async (page, wizard) => {
    await wizard.getByRole("heading", { name: "Baak initial setup" }).waitFor();
    await wizard.getByLabel("Connection URL").waitFor();
    assert.equal(await wizard.locator("html").getAttribute("lang"), "en-US");
    assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
  }, { locale: "en-GB" });
  await withSetup(async (page, wizard) => {
    const step = wizard.locator('[aria-current="step"]');
    const url = wizard.getByLabel("URL de conexão");
    const test = wizard.getByRole("button", { name: "Testar conexão" });
    const review = wizard.getByRole("button", { name: "Revisar configuração" });
    await step.filter({ hasText: "Banco de dados" }).waitFor();
    assert.equal(await review.isDisabled(), true);
    await url.fill("sqlite:");
    const failure = page.waitForResponse((r) => r.url().endsWith("/api/setup/testar"));
    await test.click();
    assert.equal((await failure).ok(), false);
    assert.equal(await review.isDisabled(), true);
    assert.equal(existsSync(setupFile), false);

    await url.fill(databaseUrl);
    await test.click();
    await step.filter({ hasText: "Perfis dos agentes" }).waitFor();
    assert.equal(existsSync(database), false);
    await review.click();
    await step.filter({ hasText: "Revisão e conclusão" }).waitFor();
    // a revisão diz o efeito da troca de banco antes de gravar qualquer coisa
    await wizard.getByText(/A configuração será usada na próxima abertura do banco\. Os dados continuam no banco de origem\./).waitFor();
    assert.equal(existsSync(setupFile), false);

    await url.fill("sqlite:" + join(temp, "outro.db"));
    await step.filter({ hasText: "Banco de dados" }).waitFor();
    assert.equal(await review.isDisabled(), true);
    await url.fill(databaseUrl);
    await test.click();
    await review.click();
    await wizard.getByRole("button", { name: "Confirmar e salvar" }).click();
    await page.getByRole("heading", { name: "Projetos", exact: true }).waitFor();
    assert.equal(JSON.parse(readFileSync(setupFile, "utf8")).complete, true);
    assert.equal(existsSync(database), true);
    await verifyMcpJourney(page, "pt-BR");
  });

  mkdirSync(env.BAAK_CONFIG_DIR, { recursive: true });
  writeFileSync(setupFile, JSON.stringify({
    revision: 2, complete: false, database_url: databaseUrl, pending_harnesses: ["claude"],
  }), { mode: 0o600 });
  await withSetup(async (page, wizard) => {
    await wizard.getByText("Aplique os perfis pendentes: claude.").waitFor();
    await wizard.locator('[aria-current="step"]').filter({ hasText: "Revisão e conclusão" }).waitFor();
    const request = page.waitForResponse((r) => r.url().endsWith("/api/setup/finalizar"));
    await wizard.getByRole("button", { name: "Verificar perfis e concluir" }).click();
    assert.equal((await request).ok(), false);
    assert.equal(JSON.parse(readFileSync(setupFile, "utf8")).complete, false);
  });

  // erro de conexão sem segredo e falha ao iniciar o banco com caminho de recuperação
  rmSync(setupFile, { force: true });
  await withSetup(async (page, wizard) => {
    const url = wizard.getByLabel("URL de conexão");
    await wizard.getByLabel("Tipo de banco").selectOption("postgres");
    await url.fill("postgres://pessoa:segredo-123@127.0.0.1:1/baak");
    const failed = page.waitForResponse((r) => r.url().endsWith("/api/setup/testar"), { timeout: 90000 });
    await wizard.getByRole("button", { name: "Testar conexão" }).click();
    const response = await failed;
    assert.equal(response.ok(), false);
    assert.ok(!(await response.text()).includes("segredo-123"), "a resposta do teste não devolve a senha");
    const shown = wizard.locator("#setup-resultado");
    await shown.filter({ hasText: /\S/ }).waitFor();
    const shownText = await shown.innerText();
    if (process.env.BAAK_TEST_VERBOSE) console.log("erro mostrado:", shownText);
    assert.ok(!shownText.includes("segredo-123"), "o erro mostrado não revela a senha");
    assert.equal(await wizard.getByRole("button", { name: "Revisar configuração" }).isDisabled(), true);
    assert.equal(existsSync(setupFile), false);

    await wizard.getByLabel("Tipo de banco").selectOption("sqlite");
    await url.fill(databaseUrl);
    await wizard.getByRole("button", { name: "Testar conexão" }).click();
    await wizard.locator('[aria-current="step"]').filter({ hasText: "Perfis dos agentes" }).waitFor();
    await page.route("**/api/setup/continuar", (route) => route.fulfill({ status: 500, body: "{}" }));
    await wizard.getByRole("button", { name: "Revisar configuração" }).click();
    await wizard.getByRole("button", { name: "Confirmar e salvar" }).click();
    await page.getByText("Não foi possível continuar. Reabra a configuração para tentar novamente.").waitFor();
    await page.getByRole("button", { name: "Tentar de novo" }).waitFor();
  });
  console.log("OK • SET-01: teste SQLite, revisão explícita com efeito da troca de banco, retomada, perfis pendentes, erro sem segredo e recuperação");
} finally {
  await browser?.close();
  rmSync(temp, { recursive: true, force: true });
}

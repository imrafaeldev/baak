// SET-01. Run from the repository root after building baak-cli and the web app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const temp = mkdtempSync(join(tmpdir(), "baak-setup-"));
const env = {
  ...process.env,
  BAAK_CONFIG_DIR: join(temp, "config"),
  XDG_DATA_HOME: join(temp, "data"),
  BAAK_AUTH_USER: "",
  BAAK_AUTH_PASSWORD: "",
  BAAK_READ_CACHE_PATH: "",
};
delete env.BAAK_DATABASE_URL;
delete env.BAAK_DATABASE_TOKEN;
const setupFile = join(env.BAAK_CONFIG_DIR, "setup.json");
const database = join(temp, "fixture.db");
const databaseUrl = "sqlite:" + database;
let browser;

async function withSetup(check) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const addr = "127.0.0.1:" + socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const origin = "http://" + addr;
  const server = spawn("target/debug/baak", ["serve", "--addr", addr, "--web", "apps/web/dist"], { env, stdio: "ignore" });
  const exited = once(server, "exit");
  const context = await browser.newContext({ serviceWorkers: "block" });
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

try {
  browser = await chromium.launch();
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

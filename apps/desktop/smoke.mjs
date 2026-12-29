// Checks an installed Baak with an empty home: node smoke.mjs <baak> [<baak-desktop>]
// The command creates a project and answers as an MCP server; the app starts the service on first use and takes it
// down with it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [baak, desktop] = process.argv.slice(2);
const home = realpathSync(mkdtempSync(join(tmpdir(), "baak-smoke-")));
// Windows reports the folders of the account as unknown when they do not exist; every real account has them
if (process.platform === "win32") for (const dir of ["Local", "Roaming"]) mkdirSync(join(home, "AppData", dir), { recursive: true });
const env = { ...process.env, HOME: home, USERPROFILE: home };
for (const key of Object.keys(env)) if (/^(BAAK_|XDG_(CONFIG|DATA|CACHE)_HOME|CODEX_HOME|CLAUDE_CONFIG_DIR)/.test(key)) delete env[key];
const health = () => fetch("http://127.0.0.1:7420/api/health", { signal: AbortSignal.timeout(2000) }).then((r) => r.json(), () => null);
async function until(what, check, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) if (await check()) return;
  throw new Error(`timed out: ${what}`);
}

const version = execFileSync(baak, ["--version"], { env }).toString().trim();
// the app must also work on the very first use, with nothing configured
if (!desktop) execFileSync(baak, ["project", "create", "smoke", "--root", home], { env, stdio: "ignore" });
const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } };
const reply = JSON.parse(execFileSync(baak, ["mcp"], { env, input: `${JSON.stringify(request)}\n` }).toString().split("\n")[0]);
assert.equal(`baak ${reply.result.serverInfo.version}`, version);
console.log(`${version}: command and MCP ok`);

assert.equal(await health(), null, "port 7420 is in use: stop the running Baak first");
const program = desktop ?? baak;
const child = spawn(program, desktop ? ["--minimized"] : ["serve"], { env: { ...env, BAAK_EXIT_WITH_PARENT: "1" }, stdio: ["pipe", "inherit", "inherit"] });
try {
  await until("service start", health);
  assert.equal(`baak ${(await health()).version}`, version);
  // a fresh installation asks for the viewer account before it shows any project
  assert.equal((await fetch("http://127.0.0.1:7420/api/projects")).status, 401);
  assert.equal((await (await fetch("http://127.0.0.1:7420/api/auth/session")).json()).setupRequired, true);
  const page = await fetch("http://127.0.0.1:7420/");
  assert.match(await page.text(), /<div id="root"/, "the web app is not in the package");
  // a crash of the app must not leave the service behind
  if (desktop) child.kill("SIGKILL");
  else child.stdin.end();
  await until("service end", async () => !(await health()), 15);
  console.log(`${desktop ? "app" : "server"}: service, web app and shutdown ok`);
} finally {
  child.kill("SIGKILL");
}
await sleep(500);
try {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
} catch (error) {
  // the web view of the killed app may still be writing there; every check above has already passed
  console.warn(`temporary folder left behind: ${error.message}`);
}

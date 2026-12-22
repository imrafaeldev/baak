// Builds what the installers carry: the web app and the `baak` binary, named with its target triple as Tauri expects.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const windows = process.platform === "win32";
const run = (program, args, options = {}) => execFileSync(program, args, { cwd: root, stdio: "inherit", ...options });
const npm = (...args) => run("npm", ["--prefix", "apps/web", ...args], { shell: windows });

const triple = process.env.BAAK_TARGET || run("rustc", ["--print", "host-tuple"], { stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
npm("ci");
npm("run", "build");
run("cargo", ["build", "--release", "--locked", "-p", "baak-cli", "--features", "bundled-openssl", "--target", triple]);

const extension = triple.includes("windows") ? ".exe" : "";
const binaries = join(here, "src-tauri/binaries");
mkdirSync(binaries, { recursive: true });
copyFileSync(join(process.env.CARGO_TARGET_DIR || join(root, "target"), triple, "release", `baak${extension}`), join(binaries, `baak-${triple}${extension}`));

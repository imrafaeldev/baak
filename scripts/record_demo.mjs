#!/usr/bin/env node
// Records the feature video and the pictures of the README from the sample shop.
//
//   python3 scripts/demo_shop.py --port 7533        (leave it open)
//   node scripts/record_demo.mjs --lang en-US --out /tmp/baak-video
//
// Needs `npm install` in apps/web (Playwright), Google Chrome with a GPU, ffmpeg and Pillow. The screen is captured in real time.
// `--capture --only <scene>` redoes one scene and `--compose` builds the video from the scenes already captured;
// `--assets` writes the files the README uses to docs/assets.
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = createRequire(join(root, "apps/web/package.json"))("playwright");
const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const lang = option("--lang", "en-US");
const out = resolve(option("--out", "/tmp/baak-video"), lang);
const origin = option("--origin", "http://127.0.0.1:7533");
const only = option("--only", "");
const page0 = `${origin}/#/p/shop/`;
const RULE = "business-rule:payments-a-retried-payment-charges-once";
const FADE = 0.35;
const en = lang === "en-US";
const say = (english, portuguese) => (en ? english : portuguese);

const pause = (p, seconds) => p.waitForTimeout(seconds * 1000);
/** Moves in small steps, with a soft start and stop. */
async function glide(p, from, to, seconds) {
  const steps = Math.round(seconds * 60);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t * t * (3 - 2 * t);
    await p.mouse.move(from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e);
    await p.waitForTimeout(1000 / 60);
  }
}
async function scrollTo(p, selector, top, seconds) {
  await p.evaluate(([selector, top, ms]) => new Promise((done) => {
    const el = document.querySelector(selector);
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    box ??= document.scrollingElement;
    const from = box.scrollTop, to = from + el.getBoundingClientRect().top - top, start = performance.now();
    const step = (now) => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      box.scrollTo({ top: from + (to - from) * t * t * (3 - 2 * t), behavior: "instant" });
      t < 1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  }), [selector, top, seconds * 1000]);
}
const open3d = async (p) => { await p.locator(".abrir-3d").click(); await p.locator("dialog.space .space-doca").waitFor(); };

const scenes = [
  {
    name: "space", path: "graph", title: say("Your system, as a graph your agent can read", "Seu sistema, em um grafo que o agente consegue ler"),
    text: say("Services, rules, flows and decisions, with the relations between them", "Serviços, regras, fluxos e decisões, com as relações entre eles"),
    run: async (p) => {
      await open3d(p); await pause(p, 2.2);
      await p.mouse.move(760, 330); await p.mouse.down();
      await glide(p, [760, 330], [520, 400], 2.2);
      await p.mouse.up(); await pause(p, 0.9);
    },
  },
  {
    name: "grow", path: "graph", title: say("Watch what the team learned, day by day", "Veja o que a equipe aprendeu, dia a dia"),
    text: say("Every fact has a date, an author and a source", "Todo fato tem data, autor e fonte"),
    before: async (p) => { await open3d(p); await pause(p, 2.5); },
    run: async (p) => { await p.locator(".space-tocar").click(); await pause(p, 7.4); },
  },
  {
    name: "tour", path: "graph", title: say("Travel from one part of the system to the next", "Viaje de uma parte do sistema para outra"),
    text: say("Each community opens with what it knows", "Cada comunidade abre com o que ela sabe"),
    before: async (p) => { await open3d(p); await pause(p, 2.5); },
    run: async (p) => { await p.locator(".space-passeio").click(); await pause(p, 5.4); },
  },
  {
    name: "graph", path: "graph", title: say("The code changed. Baak asks for a review.", "O código mudou. O Baak pede uma revisão."),
    text: say("The rule stays suspect until someone checks it against its source", "A regra fica suspeita até alguém conferir com a fonte"),
    before: (p) => pause(p, 1.5),
    run: async (p) => {
      await pause(p, 0.8);
      await glide(p, [560, 420], [900, 260], 0.8);
      await p.evaluate((hash) => { location.hash = hash; }, `#/p/shop/graph?sel=${RULE}`);
      await pause(p, 0.9);
      // the zoom buttons of the map: in, out, fit, center on the selection
      const tools = p.locator(".grafo-centro button.icone");
      await tools.nth(3).click(); await pause(p, 0.6);
      for (let i = 0; i < 5; i++) { await tools.nth(0).click(); await pause(p, 0.28); }
      await pause(p, 2.8);
    },
  },
  {
    name: "canvas", path: "canvas/retry-charges-once", title: say("Explain a flow step by step", "Explique um fluxo passo a passo"),
    text: say("A Canvas joins the diagram, the code and the facts behind it", "O Canvas junta o diagrama, o código e os fatos por trás dele"),
    before: async (p) => { await scrollTo(p, "#bloco-path", 96, 0); await pause(p, 0.6); },
    run: async (p) => { await pause(p, 0.5); await p.locator('[data-rt="tocar"]').click(); await pause(p, 8.2); },
  },
  {
    name: "line", path: "roadmap?vista=linha", title: say("See where the work is going", "Veja para onde o trabalho vai"),
    text: say("The roadmap plays the Changes in the order they depend on each other", "O roadmap percorre as Changes na ordem das dependências"),
    before: (p) => pause(p, 0.8),
    run: async (p) => { await pause(p, 0.5); await p.locator(".rm-play").click(); await pause(p, 5); },
  },
  {
    name: "lanes", path: "roadmap?vista=raias", title: say("Or read it in lanes, phase by phase", "Ou leia em raias, fase por fase"),
    text: say("Done, in progress and waiting, side by side", "Concluído, em andamento e esperando, lado a lado"),
    before: (p) => pause(p, 0.8),
    run: async (p) => { await pause(p, 3.8); },
  },
  {
    name: "change", path: "changes/reserve-stock-at-checkout", title: say("Each scenario keeps its evidence", "Cada cenário guarda a sua evidência"),
    text: say("The command that ran, its output and the revision it proves", "O comando executado, a saída e a revisão que ele prova"),
    before: async (p) => { await scrollTo(p, "#secao-requisitos", 96, 0); await pause(p, 0.6); },
    run: async (p) => { await pause(p, 1.2); await scrollTo(p, "#secao-conformidade", 96, 1.6); await pause(p, 2.8); },
  },
].filter((scene) => !only || only.split(",").includes(scene.name));

const run = promisify(execFile);
const ffmpeg = (...args) => run("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", ...args]);

async function launch(size = "1280,807") {
  return chromium.launch({ channel: "chrome", args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--force-device-scale-factor=1.5", `--window-size=${size}`, "--hide-scrollbars"] });
}

async function prepare(browser) {
  const context = await browser.newContext({ viewport: null, serviceWorkers: "block", colorScheme: "dark" });
  await context.addInitScript((locale) => { localStorage.setItem("baak.locale", locale); localStorage.setItem("baak.roadmap-dica", "1"); }, lang);
  return context;
}

async function capture() {
  const browser = await launch();
  try {
    const context = await prepare(browser);
    for (const scene of scenes) {
      const p = await context.newPage();
      await p.goto(page0 + scene.path);
      await p.locator("main").waitFor();
      await pause(p, 1.6);
      await scene.before?.(p);
      const folder = join(out, scene.name);
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder, { recursive: true });
      const client = await context.newCDPSession(p);
      const frames = [];
      client.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
        const name = `${String(frames.length).padStart(5, "0")}.jpg`;
        frames.push({ name, at: metadata.timestamp });
        writeFileSync(join(folder, name), Buffer.from(data, "base64"));
        client.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      });
      await client.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
      const started = Date.now() / 1000;
      await scene.run(p);
      const seconds = Date.now() / 1000 - started;
      await client.send("Page.stopScreencast");
      await p.screenshot({ path: join(out, `${scene.name}.png`) });
      await p.close();
      const list = frames.map((frame, i) => `file '${frame.name}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? Math.max(started + seconds, frame.at + 0.05)) - frame.at).toFixed(4)}`);
      writeFileSync(join(folder, "frames.txt"), `${list.join("\n")}\nfile '${frames.at(-1).name}'\n`);
      console.log(`${lang} ${scene.name}: ${frames.length} frames, ${seconds.toFixed(1)} s`);
    }
  } finally { await browser.close(); }
}

/** One picture per scene: caption on top, window frame under it. The capture goes over the empty window. */
async function cards() {
  const font = readFileSync(join(root, "apps/web/node_modules/@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2")).toString("base64");
  const icon = readFileSync(join(root, "apps/web/public/icon.svg"), "utf8");
  const style = `@font-face{font-family:P;src:url(data:font/woff2;base64,${font});font-weight:100 700}
    *{margin:0;box-sizing:border-box}body{width:1920px;height:1080px;font-family:P;color:#f1f5f9;background:radial-gradient(1200px 700px at 78% -10%,#12395a 0,#0b1424 55%,#070c16 100%)}
    header{position:absolute;left:170px;right:170px;top:34px}h1{font-size:50px;font-weight:640;letter-spacing:-.8px;line-height:1.15}p{font-size:28px;color:#a9b8cc;margin-top:6px}
    .w{position:absolute;left:168px;top:166px;width:1584px;height:892px;border-radius:18px;background:#0b1220;border:2px solid #29405c;box-shadow:0 30px 90px #000a}
    main{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:26px}main svg{width:150px;height:150px}main h1{font-size:72px;max-width:1300px}main p{font-size:34px;margin:0}main b{color:#38bdf8;font-weight:600}`;
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const card = async (name, body, options = {}) => {
      await p.setContent(`<style>${style}</style>${body}`);
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: join(out, name), ...options });
    };
    for (const scene of scenes) await card(`card-${scene.name}.png`, `<header><h1>${scene.title}</h1><p>${scene.text}</p></header><div class="w"></div>`);
    await card("card-end.png", `<main>${icon}<h1>${say("Connect what your system does to what you change.", "Conecte o que o sistema faz ao que você muda.")}</h1><p>${say("Open source. Your data stays on your computer.", "Código aberto. Seus dados ficam no seu computador.")}</p><p><b>github.com/imrafaeldev/baak</b></p></main>`);
    await p.setViewportSize({ width: 1580, height: 888 });
    await p.setContent(`<style>*{margin:0}body{background:#000}div{width:1580px;height:888px;border-radius:16px;background:#fff}</style><div></div>`);
    await p.screenshot({ path: join(out, "mask.png") });
  } finally { await browser.close(); }
}

async function compose() {
  const still = (name) => ["-loop", "1", "-framerate", "30", "-i", join(out, name)];
  const clip = async (scene) => {
    const list = join(out, scene.name, "frames.txt");
    const seconds = Math.floor([...readFileSync(list, "utf8").matchAll(/^duration (.+)$/gm)].reduce((sum, [, value]) => sum + Number(value), 0) * 30) / 30;
    // the looped pictures never end: -t is what stops the clip
    await ffmpeg("-f", "concat", "-safe", "0", "-i", list, ...still(`card-${scene.name}.png`), ...still("mask.png"), "-filter_complex",
      "[0]fps=30,scale=1580:888:flags=lanczos,tpad=stop_mode=clone:stop_duration=1,format=rgba[v];[2]format=gray[m];[v][m]alphamerge[r];[1][r]overlay=170:168,format=yuv420p",
      "-t", seconds.toFixed(3), "-c:v", "libx264", "-crf", "14", "-preset", "veryfast", "-threads", "3", join(out, `${scene.name}.mp4`));
    return seconds;
  };
  const lengths = [];
  for (let i = 0; i < scenes.length; i += 4) lengths.push(...await Promise.all(scenes.slice(i, i + 4).map(clip)));
  await ffmpeg(...still("card-end.png"), "-t", "3.2", "-vf", "format=yuv420p", "-c:v", "libx264", "-crf", "14", join(out, "end.mp4"));
  const clips = [...scenes.map((scene) => scene.name), "end"];
  let at = 0, last = "0";
  const graph = clips.slice(1).map((_, i) => {
    at += lengths[i] - FADE;
    const step = `[${last}][${i + 1}]xfade=transition=fade:duration=${FADE}:offset=${at.toFixed(3)}[x${i}]`;
    last = `x${i}`;
    return step;
  });
  const video = join(out, `baak-features.${en ? "en" : "pt-BR"}.mp4`);
  await ffmpeg(...clips.flatMap((name) => ["-i", join(out, `${name}.mp4`)]), "-filter_complex", graph.join(";"), "-map", `[${last}]`, "-c:v", "libx264", "-crf", "25", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", video);
  console.log(`${video}: ${(at + 3.2).toFixed(1)} s`);
}

/** What the README shows: a light animated preview, the video it links to and one picture per screen. */
async function assets() {
  const folder = join(root, "docs/assets"), code = en ? "en" : "pt-BR";
  const video = join(out, `baak-features.${code}.mp4`);
  const stills = { grow: `graph-3d.${code}`, graph: `graph-${code}`, canvas: `canvas.${code}`, lanes: `lanes.${code}`, change: `change.${code}` };
  await Promise.all([
    ffmpeg("-i", video, "-vf", "scale=1600:-2:flags=lanczos", "-c:v", "libx264", "-crf", "27", "-preset", "slow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-map_metadata", "-1", join(folder, `baak-features.${code}.mp4`)),
    run("python3", [join(root, "scripts/animated_preview.py"), video, join(folder, `baak-features.${code}.webp`)]),
    ...Object.entries(stills).map(([scene, name]) => ffmpeg("-i", join(out, `${scene}.png`), "-vf", "crop=1920:1080:0:0,scale=1280:-2:flags=lanczos", "-c:v", "libwebp", "-quality", "80", join(folder, `${name}.webp`))),
  ]);
}

mkdirSync(out, { recursive: true });
const step = (name) => process.argv.includes(name) || !["--capture", "--compose", "--assets"].some((other) => process.argv.includes(other));
if (step("--capture")) await capture();
if (step("--compose")) {
  await cards();
  await compose();
}
if (process.argv.includes("--assets")) await assets();

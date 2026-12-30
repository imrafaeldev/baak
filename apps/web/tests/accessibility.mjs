// UI-03: contraste por tema, transição de tema, reflow a 320 CSS px e a 200%, foco visível, alvos de toque e
// alternativas a arrasto nas superfícies críticas. Run from the repository root after building baak-cli and the web app.
// Imprime as medições por tema e termina com "OK •" quando os mínimos passam; o laudo fica em accessibility.md.
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const THEMES = ["grafite", "forja", "ultravioleta", "acido", "papel", "pergaminho", "algodao-doce", "maresia"];
const project = "a11y";
const temp = mkdtempSync(join(tmpdir(), "baak-a11y-"));
const db = ["--database-url", "sqlite:" + join(temp, "test.db")];
const baak = "target/debug/baak";
const seed = (args, input) =>
  execFileSync(baak, [...args, ...db, "--project", project, "--by", "test"], { input: input && JSON.stringify(input), stdio: ["pipe", "pipe", "ignore"] });

const ROUTES = {
  Projetos: "#/",
  Início: `#/p/${project}/home`,
  Busca: `#/p/${project}/search?q=gateway`,
  Grafo: `#/p/${project}/graph`,
  "Roadmap em linha": `#/p/${project}/roadmap?vista=linha`,
  "Roadmap em lista": `#/p/${project}/roadmap?vista=lista`,
  Pendências: `#/p/${project}/pending`,
  Diário: `#/p/${project}/journal`,
};

const contract = (id, titulo, dependencias = []) => ({
  esquema: 1, id, titulo, objetivo: "Fixture de acessibilidade", escopo: ["Teste"], naoObjetivos: ["Produção"], design: "Fixture",
  decisoes: [], dependencias,
  deltas: [{
    id: "d1", capacidade: `teste/${id}`, operacao: "adicionar", requisito: "req", nome: "Requisito de teste",
    conteudo: { enunciado: "O sistema DEVE ser testado.", cenarios: [{ id: "c1", nome: "c1", obrigatorio: true, passos: ["WHEN algo acontece", "THEN o teste confere"] }], nos: [], fontes: [], depende: [] },
  }],
  tarefas: [{ id: "t1", titulo: "Tarefa de teste", obrigatoria: true, depende: [], cenarios: [`teste/${id}#req#c1`], escopo: ["x"], criterios: ["y"] }],
});

// ------------------------------------------------------------------ medições no navegador

/** Contraste WCAG entre cores CSS já resolvidas, com composição de alfa sobre o fundo efetivo. */
const PAGE_HELPERS = () => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const over = (top, bottom) => {
    const a = top[3];
    return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1);
  };
  const lum = ([r, g, b]) =>
    [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  /** Fundo efetivo do elemento: compõe os fundos dos ancestrais até a raiz. */
  const background = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      if (c && c[3] === 1) break;
    }
    let bg = [255, 255, 255, 1];
    for (const layer of layers.reverse()) bg = over(layer, bg);
    return bg;
  };
  const resolve = (value) => {
    const probe = document.createElement("i");
    probe.style.color = value;
    document.body.append(probe);
    const c = parse(getComputedStyle(probe).color);
    probe.remove();
    return c;
  };
  return { parse, over, ratio, background, resolve };
};

async function helpers(page) {
  await page.evaluate(`window.__a11y = (${PAGE_HELPERS})()`);
}

/** Menor contraste de cada token contra as superfícies básicas do tema ativo. */
async function tokenContrast(page) {
  await helpers(page);
  return page.evaluate(() => {
    const { resolve, ratio, over } = window.__a11y;
    const surfaces = ["--sup-0", "--sup-1", "--sup-2"].map((s) => resolve(`var(${s})`));
    const min = (token, on = surfaces) => {
      const c = resolve(`var(${token})`);
      return Math.min(...on.map((s) => ratio(over(c, s), s)));
    };
    return {
      texto: min("--texto"),
      "texto-2": min("--texto-2"),
      "texto-3": min("--texto-3"),
      link: min("--azul-forte"),
      primario: ratio(resolve("var(--texto-inverso)"), resolve("var(--azul)")),
      foco: min("--foco"),
      "borda-controle": min("--borda-controle"),
    };
  });
}

/** Transborda a largura da janela: rolagem lateral do documento e elementos visíveis cortados fora de rolagem própria. */
async function reflow(page) {
  return page.evaluate(() => {
    // tabelas de dados recolhidas contam: abertas, também precisam caber
    for (const d of document.querySelectorAll("details:not([open])")) d.open = true;
    const width = innerWidth;
    const clipped = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.right <= width + 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.position === "fixed") continue;
      let scrolled = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a);
        if (o.overflowX !== "visible" || o.position === "fixed") {
          scrolled = true;
          break;
        }
      }
      if (!scrolled && !el.closest(".vh, .skip, [aria-hidden='true']")) clipped.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`);
    }
    return { scroll: document.scrollingElement.scrollWidth - width, clipped: [...new Set(clipped)].slice(0, 5) };
  });
}

/** Percorre a página com Tab e confere, para cada parada, um indicador visível e com contraste ≥ 3:1 quando é contorno. */
async function focusWalk(page, stops = 30) {
  await helpers(page);
  await page.evaluate(() => document.activeElement?.blur());
  const result = { stops: 0, missing: [], weak: [], minOutline: Infinity };
  const seen = new Set();
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const { parse, ratio, background } = window.__a11y;
      const pick = (e) => {
        const s = getComputedStyle(e);
        return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine].join("|");
      };
      // o indicador pode estar no próprio controle, no rótulo que o envolve ou numa parte interna (nó do Roadmap)
      const chain = [el, el.parentElement, el.parentElement?.parentElement, ...[...el.querySelectorAll("*")].slice(0, 30)].filter(Boolean);
      const focused = chain.map(pick);
      el.blur();
      const blurred = chain.map(pick);
      el.focus({ focusVisible: true });
      const marked = chain.find((e, i) => focused[i] !== blurred[i]);
      const s = marked && getComputedStyle(marked);
      const outline = s && s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 ? ratio(parse(s.outlineColor), background(marked.parentElement ?? marked)) : null;
      const name = `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${[...el.classList].join(".")} “${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}”`;
      return { name, changed: !!marked, outline };
    });
    if (!info) continue;
    if (seen.has(info.name)) break;
    seen.add(info.name);
    result.stops++;
    if (!info.changed) result.missing.push(info.name);
    if (info.outline !== null) {
      result.minOutline = Math.min(result.minOutline, info.outline);
      if (info.outline < 3) result.weak.push(`${info.name} ${info.outline.toFixed(2)}:1`);
    }
  }
  return result;
}

/** Alvos interativos visíveis menores que 24 e que 44 CSS px; links dentro de texto ficam de fora (exceção do 2.5.8). */
async function targets(page) {
  return page.evaluate(() => {
    const small = [];
    let total = 0;
    let comfortable = 0;
    for (const el of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [tabindex='0']")) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!r.width || !r.height || s.visibility === "hidden" || el.closest("[inert], [aria-hidden='true'], .vh")) continue;
      if (el.tagName === "A" && s.display === "inline" && el.parentElement && /^(P|LI|SPAN|SMALL|TD|DD)$/.test(el.parentElement.tagName) && el.parentElement.textContent.trim() !== el.textContent.trim()) continue;
      total++;
      if (r.width >= 44 && r.height >= 44) comfortable++;
      if (r.width < 24 || r.height < 24) small.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return { total, comfortable, small };
  });
}

/** Amostra quadro a quadro o contraste de botões e links durante a troca de tema feita pelo seletor. */
async function themeSwitch(page, origin, from, to, disableFix) {
  await page.goto(`${origin}/${ROUTES.Pendências}`);
  await page.evaluate((t) => localStorage.setItem("baak.tema", t), from);
  await page.reload();
  await page.locator(".fila-item").first().waitFor();
  await helpers(page);
  if (disableFix) {
    // controle: o mesmo fluxo sem a classe que suspende as transições
    await page.evaluate(() => {
      const add = DOMTokenList.prototype.add;
      DOMTokenList.prototype.add = function (...names) {
        return add.apply(this, names.filter((n) => n !== "baak-trocando-tema"));
      };
    });
  }
  await page.getByRole("button", { name: "Escolher tema" }).click();
  await page.evaluate(() => {
    const { parse, ratio, background } = window.__a11y;
    const sample = () =>
      [...document.querySelectorAll(".pagina button, .pagina a[href], header button")]
        .filter((e) => !e.closest("[data-tema]:not(html)") && e.getBoundingClientRect().width)
        .map((e) => ratio(parse(getComputedStyle(e).color), background(e)));
    window.__frames = [];
    let n = 0;
    const tick = () => {
      window.__frames.push(Math.min(...sample()));
      if (++n < 40) requestAnimationFrame(tick);
    };
    window.__start = () => requestAnimationFrame(tick);
  });
  await page.evaluate((t) => {
    window.__start();
    document.querySelector(`.tema-cartao[data-tema="${t}"]`).click();
  }, to);
  await page.waitForFunction(() => window.__frames.length >= 40);
  const frames = await page.evaluate(() => window.__frames);
  return { min: Math.min(...frames.slice(1)), first: frames[1], last: frames.at(-1) };
}

/**
 * Indicadores de status e de lente (GRA-05) na página aberta: texto (≥ 4,5:1) e amostras/marcas gráficas (≥ 3:1, WCAG
 * 1.4.11) contra o fundo efetivo. Lê qualquer formato de cor (rgb, color-mix, cores de sistema) pelo canvas 2D. Também
 * confere que cada indicador tem texto, para o significado não depender só da cor. `probes` acrescenta, no lugar real,
 * selos dos status que a fixture não produz (vencido, obsoleto) e os remove depois.
 */
async function indicators(page, { scope, text, graphic = [], probes, labelled = [] }) {
  return page.evaluate(({ scope, text, graphic, probes, labelled }) => {
    const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgb = (c) => {
      if (!c || c === "transparent") return null;
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = "#000";
      pen.fillStyle = c;
      pen.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      return a ? [r, g, b, a / 255] : null;
    };
    const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
    const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const bgOf = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c) layers.push(c);
        if (c && c[3] === 1) break;
      }
      let bg = rgb(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
      if (bg[3] < 1) bg = over(bg, [255, 255, 255, 1]);
      for (const layer of layers.reverse()) bg = over(layer, bg);
      return bg;
    };
    const root = document.querySelector(scope);
    if (!root) return { missing: scope };
    const added = [];
    if (probes) {
      const host = root.querySelector(probes.host);
      for (const [token, label] of probes.items) {
        const chip = document.createElement("span");
        chip.className = "chip status";
        chip.style.setProperty("--c", `var(${token})`);
        chip.textContent = label;
        chip.dataset.sonda = token;
        host.append(chip);
        added.push(chip);
      }
    }
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
    const name = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}${el.dataset.sonda ? "[" + el.dataset.sonda + "]" : ""} “${el.textContent.trim().slice(0, 24)}”`;
    const texts = [];
    for (const el of root.querySelectorAll(text)) {
      if (!visible(el)) continue;
      const bg = bgOf(el);
      texts.push({ name: name(el), ratio: ratio(over(rgb(getComputedStyle(el).color), bg), bg) });
    }
    const graphics = [];
    for (const [selector, prop] of graphic) {
      for (const el of root.querySelectorAll(selector)) {
        if (!visible(el)) continue;
        const s = getComputedStyle(el);
        // a marca vale pelo preenchimento (ou borda) e, com cores forçadas, pelo contorno que a desenha
        const bg = bgOf(el.parentElement);
        const marks = [rgb(s[prop])];
        if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) marks.push(rgb(s.outlineColor));
        const best = Math.max(...marks.filter(Boolean).map((c) => ratio(over(c, bg), bg)), 1);
        graphics.push({ name: name(el.closest("li, span.chip, button") ?? el), ratio: best });
      }
    }
    const unlabeled = [];
    for (const selector of labelled) for (const el of root.querySelectorAll(selector)) if (visible(el) && !el.textContent.trim()) unlabeled.push(name(el));
    for (const chip of added) chip.remove();
    return { texts, graphics, unlabeled };
  }, { scope, text, graphic, probes, labelled });
}

// ------------------------------------------------------------------ execução

const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const addr = `127.0.0.1:${socket.address().port}`;
socket.close();
const origin = `http://${addr}`;

let server;
let browser;
const failures = [];
const fail = (msg) => failures.push(msg);
try {
  execFileSync(baak, ["project", "create", project, ...db], { stdio: "ignore" });
  seed(["add-node", "--type", "concept", "--id", "concept:gateway", "--title", "Gateway de pagamento",
    "--summary", "Passa as cobranças ao provedor externo.", "--source", "conversation:a11y", "--no-domain"]);
  seed(["add-node", "--type", "concept", "--id", "concept:fila", "--title", "Fila de cobranças",
    "--summary", "Guarda as cobranças até o gateway responder.", "--source", "conversation:a11y", "--no-domain"]);
  seed(["link", "concept:fila", "depends-on", "concept:gateway", "--description", "A fila entrega ao gateway"]);
  seed(["update-node", "concept:gateway", "--summary", "Passa as cobranças ao provedor externo com nova regra."]);
  seed(["change", "create", "--from", "-"], contract("a11y-base", "Base do pagamento"));
  seed(["change", "create", "--from", "-"], contract("a11y-fila", "Fila depois da base", ["a11y-base"]));

  server = spawn(baak, ["serve", ...db, "--addr", addr, "--web", "apps/web/dist"], {
    env: { ...process.env, BAAK_AUTH_MODE: "off", BAAK_READ_CACHE_PATH: "" },
    stdio: "ignore",
  });
  for (let n = 0; n < 50; n++) {
    if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  browser = await chromium.launch({ args: ["--accept-lang=pt-BR"] });

  const open = async (page, route, theme) => {
    await page.goto(`${origin}/${ROUTES[route]}`);
    await page.evaluate((t) => localStorage.setItem("baak.tema", t), theme);
    await page.reload();
    await page.locator("h1").first().waitFor({ state: "attached" });
    await page.waitForLoadState("networkidle");
    await page.locator(".estado.carregando").first().waitFor({ state: "detached" }).catch(() => {});
    await sleep(150);
  };

  // 1) tokens, axe (contraste e tamanho de alvo) e foco por tema, em desktop com movimento reduzido
  const rows = [];
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    for (const theme of THEMES) {
      await open(page, "Pendências", theme);
      const tokens = await tokenContrast(page);
      for (const [token, value] of Object.entries(tokens)) {
        const min = token === "foco" || token === "borda-controle" ? 3 : 4.5;
        if (value < min) fail(`${theme}: ${token} ${value.toFixed(2)}:1 < ${min}:1`);
      }
      let axeNodes = 0;
      let focus = { stops: 0, minOutline: Infinity };
      const other = new Set();
      for (const route of Object.keys(ROUTES)) {
        await open(page, route, theme);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
        for (const v of axe.violations) {
          if (v.id === "color-contrast" || v.id === "target-size") {
            axeNodes += v.nodes.length;
            fail(`${theme} · ${route}: ${v.id} em ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
          } else {
            other.add(v.id);
            fail(`${theme} · ${route}: ${v.id} (${v.help}) em ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
          }
        }
        const walk = await focusWalk(page);
        focus = { stops: focus.stops + walk.stops, minOutline: Math.min(focus.minOutline, walk.minOutline) };
        for (const m of walk.missing) fail(`${theme} · ${route}: foco sem indicador em ${m}`);
        for (const w of walk.weak) fail(`${theme} · ${route}: contorno de foco fraco em ${w}`);
      }
      rows.push({ theme, ...tokens, axe: axeNodes, focusStops: focus.stops, focusMin: focus.minOutline });
    }
    await context.close();
  }
  const f = (n) => (Number.isFinite(n) ? n.toFixed(2).replace(".", ",") : "—");
  console.log("Tema | Texto | Texto 2 | Texto 3 | Link | Primário | Foco | Borda | Paradas de foco | Menor contorno | Axe");
  for (const r of rows) {
    console.log(
      [r.theme, f(r.texto), f(r["texto-2"]), f(r["texto-3"]), f(r.link), f(r.primario), f(r.foco), f(r["borda-controle"]), r.focusStops, f(r.focusMin), r.axe].join(" | "),
    );
  }

  // 2) transição Grafite → Papel → Grafite no seletor, com movimento normal; controle sem a correção
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "no-preference", serviceWorkers: "block" });
    const report = [];
    for (const [from, to] of [["grafite", "papel"], ["papel", "grafite"]]) {
      for (const control of [true, false]) {
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const r = await themeSwitch(page, origin, from, to, control);
        await page.close();
        report.push(`${from}→${to}${control ? " sem correção" : ""}: menor ${f(r.min)}:1, 1º quadro ${f(r.first)}:1, final ${f(r.last)}:1`);
        if (!control && r.min < 4.5) fail(`transição ${from}→${to}: contraste caiu a ${f(r.min)}:1`);
      }
    }
    console.log("Transição de tema (menor contraste de botões e links em 40 quadros):\n  " + report.join("\n  "));
    await context.close();
  }

  // 3) reflow a 320 CSS px (toque) e a 640 CSS px (1.280 px a 200%); alvos de toque e alternativas a arrasto
  {
    const lines = [];
    for (const [label, options] of [
      ["320 px", { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true }],
      ["200%", { viewport: { width: 640, height: 400 }, hasTouch: false }],
    ]) {
      const context = await browser.newContext({ ...options, reducedMotion: "reduce", serviceWorkers: "block" });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      for (const theme of ["grafite", "papel"]) {
        for (const route of Object.keys(ROUTES)) {
          await open(page, route, theme);
          const r = await reflow(page);
          if (r.scroll > 1) fail(`${label} · ${theme} · ${route}: rolagem lateral de ${r.scroll}px`);
          if (r.clipped.length) fail(`${label} · ${theme} · ${route}: cortado ${r.clipped.join(", ")}`);
          if (theme === "grafite") {
            const t = await targets(page);
            lines.push(`${label} · ${route}: ${t.total} alvos, ${t.comfortable} com 44×44 ou mais, ${t.small.length} abaixo de 24 px${t.small.length ? " (" + t.small.slice(0, 3).join(", ") + ")" : ""}`);
            if (label === "320 px" && t.small.length) fail(`${route}: alvos abaixo de 24 px a 320 px: ${t.small.join(", ")}`);
          }
        }
      }
      // alternativas a arrasto: botões de zoom e Lista no Grafo; Lista e Change anterior/seguinte no Roadmap
      await open(page, "Grafo", "grafite");
      const more = page.getByRole("button", { name: "Mais controles do grafo" });
      if (await more.count()) await more.click();
      for (const name of ["Aproximar", "Afastar", "Ajustar à tela"]) {
        if (!(await page.getByRole("button", { name, exact: true }).count())) fail(`${label}: Grafo sem o botão ${name}`);
      }
      if (!(await page.getByRole("tab", { name: /Lista/ }).or(page.getByRole("button", { name: /^Lista/ })).count())) fail(`${label}: Grafo sem a Lista`);
      await open(page, "Roadmap em linha", "grafite");
      for (const name of ["Lista", "Change anterior", "Change seguinte"]) {
        if (!(await page.getByRole("button", { name, exact: true }).count())) fail(`${label}: Roadmap em linha sem o botão ${name}`);
      }
      await context.close();
    }
    console.log("Alvos (tema Grafite):\n  " + lines.join("\n  "));
  }

  // 4) status e lentes (GRA-05): Inspector, legenda do Grafo e fila de Revisão, por tema e com cores forçadas
  {
    const STATUS = [["--st-vencido", "vencido"], ["--st-suspeito", "suspeito"], ["--st-obsoleto", "obsoleto"]];
    const LENSES = ["tipo", "confianca", "idade", "procedencia", "autor", "cobertura"];
    const lines = [];
    const scenarios = [
      ...THEMES.map((theme) => ({ label: theme, theme, options: {} })),
      { label: "cores forçadas, claro", theme: "papel", options: { forcedColors: "active", colorScheme: "light" } },
      { label: "cores forçadas, escuro", theme: "grafite", options: { forcedColors: "active", colorScheme: "dark" } },
    ];
    for (const { label, theme, options } of scenarios) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", serviceWorkers: "block", ...options });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const min = (list) => (list.length ? Math.min(...list.map((x) => x.ratio)) : NaN);
      const check = (surface, r) => {
        if (r.missing) return fail(`${label} · ${surface}: ${r.missing} não encontrado`);
        for (const t of r.texts) if (t.ratio < 4.5) fail(`${label} · ${surface}: texto ${t.name} com ${f(t.ratio)}:1`);
        for (const g of r.graphics) if (g.ratio < 3) fail(`${label} · ${surface}: marca ${g.name} com ${f(g.ratio)}:1`);
        for (const u of r.unlabeled) fail(`${label} · ${surface}: indicador sem texto ${u}`);
      };

      // Inspector: nó suspeito real (validade, motivos, prazo) e selos sintéticos dos três status
      await page.goto(`${origin}/#/p/${project}/graph?sel=concept:fila`);
      await page.evaluate((t) => localStorage.setItem("baak.tema", t), theme);
      await page.reload();
      await page.locator(".grafo-inspector .fatos-revisao .validade").waitFor();
      await page.locator(".grafo-inspector .motivo-tipo").first().waitFor();
      const inspector = await indicators(page, {
        scope: ".grafo-inspector",
        text: ".validade, .motivo-tipo, .motivos li, .prazo-vencido, .chip.status, .fatos-revisao dt",
        graphic: [[".motivos li", "borderLeftColor"]],
        probes: { host: ".fatos-revisao dd", items: STATUS },
        labelled: [".validade", ".chip.status", ".motivo-tipo"],
      });
      check("Inspector", inspector);

      // legenda: cada lente, rótulo e contagem em texto, amostra com contraste de objeto gráfico
      await page.locator("#sec-visao > summary").click();
      let legendTexts = [];
      let swatches = [];
      for (const lens of LENSES) {
        await page.locator(".grafo-lateral").getByLabel("Lente").selectOption(lens);
        await page.locator(".grafo-lateral .legenda-faixas li").first().waitFor();
        const legend = await indicators(page, {
          scope: ".grafo-lateral .legenda",
          text: ".legenda-faixas button:enabled .rot, .legenda-faixas button:enabled .n",
          graphic: [[".legenda-faixas .amostra", "backgroundColor"]],
          labelled: [".legenda-faixas button"],
        });
        check(`legenda ${lens}`, legend);
        legendTexts = legendTexts.concat(legend.texts ?? []);
        swatches = swatches.concat((legend.graphics ?? []).map((g) => ({ ...g, name: `${lens}: ${g.name}` })));
      }

      // fila de Revisão: item suspeito real com motivos e selos sintéticos dos três status
      await page.goto(`${origin}/#/p/${project}/pending`);
      await page.locator(".fila-item .motivo-tipo").first().waitFor();
      const queue = await indicators(page, {
        scope: ".pagina",
        text: ".lista-meta .chip, .lista-meta .muted, .motivo-tipo, .motivos li",
        graphic: [[".motivos li", "borderLeftColor"]],
        probes: { host: ".fila-item .lista-meta", items: STATUS },
        labelled: [".chip.status", ".motivo-tipo"],
      });
      check("fila de Revisão", queue);
      const weakest = swatches.sort((a, b) => a.ratio - b.ratio)[0];
      lines.push([label, f(min(inspector.texts)), f(min(inspector.graphics)), f(min(legendTexts)), f(min(swatches)), weakest ? weakest.name.replace(/ “.*$/, "") : "—",
        f(min(queue.texts)), f(min(queue.graphics))].join(" | "));
      await context.close();
    }
    console.log("Status e lentes (menor contraste) | Inspector texto | Inspector marca | Legenda texto | Amostra | Amostra mais fraca | Fila texto | Fila marca\n  " + lines.join("\n  "));
  }

  assert.deepEqual(failures, [], failures.join("\n"));
  console.log(
    "OK • contraste AA de texto, links, foco e bordas nos 8 temas; axe sem violação nas rotas críticas; foco visível pelo teclado; troca de tema sem queda de contraste; reflow a 320 px e a 200%; alvos ≥ 24 px a 320 px; alternativas a arrasto no Grafo e no Roadmap",
  );
} finally {
  await browser?.close();
  server?.kill();
  rmSync(temp, { recursive: true, force: true });
}

// Fontes da interface: pares (texto e código) hospedados pelo próprio baak, lembrados no navegador.
//
// - Arquivos e tokens (`--fonte-ui`, `--fonte-mono`) moram em `fonts.css`, um bloco `[data-fonte="<id>"]` por par.
// - Diagramas e o grafo medem ou desenham texto em <canvas>, que não espera a fonte chegar: por isso `applyFont()`
//   só avisa quem depende dela depois do carregamento, e a primeira pintura espera `applyFont()` (main.tsx).
// - Nova fonte: @font-face e bloco em fonts.css, a entrada em FONTS e a dica em i18n (`T.fonts.hints`).
import { useSyncExternalStore } from "react";

export interface FontInfo {
  id: string;
  /** nome no seletor; vazio usa o texto traduzido (`T.fonts.system`) */
  name: string;
  ui?: string;
  mono?: string;
}

export const FONTS: FontInfo[] = [
  { id: "plex", name: "IBM Plex", ui: "IBM Plex Sans", mono: "IBM Plex Mono" },
  { id: "inter", name: "Inter", ui: "Inter", mono: "JetBrains Mono" },
  { id: "geist", name: "Geist", ui: "Geist", mono: "Geist Mono" },
  { id: "atkinson", name: "Atkinson", ui: "Atkinson Hyperlegible Next", mono: "Atkinson Hyperlegible Mono" },
  { id: "sistema", name: "" },
];
export const DEFAULT_FONT = "plex";

const KEY = "baak.fonte";
/** Quanto a tela espera a fonte antes de aparecer com a reserva do sistema. */
const LOAD_TIMEOUT = 1500;
const find = (id: string | null | undefined) => FONTS.find((f) => f.id === id);
const active = () => find(document.documentElement.dataset.fonte) ?? find(DEFAULT_FONT)!;

export function storedFont(): string {
  try {
    return find(localStorage.getItem(KEY))?.id ?? DEFAULT_FONT;
  } catch {
    return DEFAULT_FONT;
  }
}

const listeners = new Set<() => void>();
let request = 0;
// muda a cada fonte aplicada e quando uma fonte lenta termina de chegar: é o que manda medir o texto de novo
let version = 0;

function commit(id: string) {
  document.documentElement.dataset.fonte = id;
  version++;
  listeners.forEach((l) => l());
}

/** Carrega o par e o aplica ao documento. Se ele demorar, aplica com a reserva e avisa de novo quando chegar. */
export async function applyFont(id: string = storedFont()): Promise<void> {
  const font = find(id) ?? find(DEFAULT_FONT)!;
  const mine = ++request;
  const specs = [font.ui, font.mono].flatMap((family) => (family ? [`400 14px "${family}"`, `600 14px "${family}"`] : []));
  let done = false;
  const load = Promise.all(specs.map((spec) => document.fonts.load(spec)))
    .catch(() => undefined) // sem rede e sem cópia: fica a reserva do sistema
    .then(() => {
      done = true;
    });
  await Promise.race([load, new Promise((ok) => setTimeout(ok, LOAD_TIMEOUT))]);
  if (mine !== request) return; // outra escolha veio depois
  commit(font.id);
  if (!done) void load.then(() => mine === request && commit(font.id));
}

export function setFont(id: string): Promise<void> {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
  return applyFont(id);
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** Fonte vigente. `fontVersion` entra nas dependências de quem mede ou desenha texto. */
export function useFont(): { font: string; fontVersion: number; setFont: (id: string) => Promise<void> } {
  const fontVersion = useSyncExternalStore(subscribe, () => version, () => 0);
  return { font: active().id, fontVersion, setFont };
}

/** Família para os nomes do mapa: vai sem aspas para a folha de letras da placa de vídeo, com reservas do sistema. */
export const graphFont = () => [active().ui, "Helvetica Neue", "Helvetica", "Arial", "sans-serif"].filter(Boolean).join(", ");

// ------------------------------------------------------------------ fontes embutidas na exportação

const embedded = new Map<string, Promise<string>>();

function dataUrl(url: string): Promise<string> {
  let hit = embedded.get(url);
  if (!hit) {
    hit = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${url}`);
        return r.blob();
      })
      .then(
        (blob) =>
          new Promise<string>((ok, fail) => {
            const reader = new FileReader();
            reader.onload = () => ok(String(reader.result).replace(/^data:[^;,]*/, "data:font/woff2"));
            reader.onerror = () => fail(reader.error);
            reader.readAsDataURL(blob);
          }),
      );
    embedded.set(url, hit);
    hit.catch(() => embedded.delete(url));
  }
  return hit;
}

const faceKey = (family: string, style: string, weight: string, range: string) =>
  [family.replace(/["']/g, ""), style || "normal", weight || "normal", range.replace(/\s+/g, "").toLowerCase()].join("|");

/**
 * @font-face do par vigente com os arquivos embutidos: imagens SVG não buscam nada fora delas, e o HTML exportado
 * abre em máquinas sem estas fontes. Leva só os arquivos que a página já usou; o que falhar fica na reserva.
 */
export async function embeddedFontCss(which: "all" | "ui" = "all"): Promise<string> {
  const { ui, mono } = active();
  const families = new Set([ui, which === "all" ? mono : undefined].filter(Boolean) as string[]);
  if (!families.size) return "";
  const used = new Set(Array.from(document.fonts, (f) => (f.status === "loaded" ? faceKey(f.family, f.style, f.weight, f.unicodeRange) : "")));
  const out: Promise<string>[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // folha de outra origem
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const p = (name: string) => rule.style.getPropertyValue(name).trim();
      const family = p("font-family").replace(/["']/g, "");
      if (!families.has(family) || !used.has(faceKey(family, p("font-style"), p("font-weight"), p("unicode-range")))) continue;
      const src = /url\(\s*["']?([^"')]+)/.exec(p("src"))?.[1];
      if (!src) continue;
      out.push(
        dataUrl(new URL(src, sheet.href ?? document.baseURI).href).then(
          (data) =>
            `@font-face { font-family: "${family}"; font-style: ${p("font-style") || "normal"}; font-weight: ${p("font-weight")}; src: url("${data}") format("woff2"); unicode-range: ${p("unicode-range")}; }`,
          () => "",
        ),
      );
    }
  }
  return (await Promise.all(out)).filter(Boolean).join("\n");
}

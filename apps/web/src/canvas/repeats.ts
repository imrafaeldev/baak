// Trechos que se repetem nos passos dos cenários de uma Change ("com acesso liberado e filtros escolhidos" em 17
// deles): a tela os diz uma vez e, em cada cenário, mostra o que muda. Puro.
import { createContext } from "react";

export interface Repeat {
  text: string;
  /** em quantos passos ele aparece */
  count: number;
}

/** Trechos a encolher em cada passo de cenário. */
export const RepeatContext = createContext<readonly string[]>([]);

const MIN_WORDS = 5;
const MIN_STEPS = 4;
const MAX_REPEATS = 4;

/** Passos de cenário (`- WHEN …`) de um Markdown, sem a palavra de papel (a tela a separa do texto). */
export const stepsOf = (markdown: string) =>
  [...markdown.matchAll(/^\s*- (?:WHEN|THEN|AND|GIVEN|BUT|QUANDO|ENTÃO|DADOS?|MAS|E)[\s:,]+(.*)$/gm)].map((m) => m[1].trim());

/** Os trechos mais longos, de cinco palavras ou mais, que aparecem em boa parte dos passos e nunca são o passo inteiro. */
export function findRepeats(steps: string[]): Repeat[] {
  const need = Math.max(MIN_STEPS, Math.ceil(steps.length * 0.2));
  if (steps.length < need) return [];
  const words = steps.map((s) => s.split(" "));
  const seen = new Map<string, number>();
  for (const step of words) {
    const own = new Set<string>();
    for (let from = 0; from + MIN_WORDS <= step.length; from++)
      for (let size = MIN_WORDS; from + size <= step.length && size <= 40; size++) if (size < step.length) own.add(step.slice(from, from + size).join(" "));
    for (const text of own) seen.set(text, (seen.get(text) ?? 0) + 1);
  }
  const out: Repeat[] = [];
  const found = [...seen].filter(([, n]) => n >= need).sort((a, b) => b[0].length - a[0].length || b[1] - a[1]);
  for (const [text, count] of found) {
    if (out.length >= MAX_REPEATS) break;
    if (/`|\*\*/.test(text)) continue; // a marcação do Markdown parte o texto
    if (!out.some((r) => overlaps(r.text, text))) out.push({ text, count });
  }
  return out;
}

/** Um contém o outro, ou o fim de um é o começo do outro: marcar os dois cortaria a frase duas vezes. */
function overlaps(a: string, b: string): boolean {
  if (a.includes(b) || b.includes(a)) return true;
  const [x, y] = [a.split(" "), b.split(" ")];
  for (let n = Math.min(x.length, y.length) - 1; n > 0; n--) {
    if (x.slice(-n).join(" ") === y.slice(0, n).join(" ") || y.slice(-n).join(" ") === x.slice(0, n).join(" ")) return true;
  }
  return false;
}

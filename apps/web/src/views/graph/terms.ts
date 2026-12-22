// Palavras que distinguem um conjunto de nós dos demais (TF-IDF sobre título, apelidos, tags e resumo). Conta local e
// determinística: aproxima assuntos pela escrita, não prova relação nenhuma.
import type { Node } from "../../api";
import type { GraphIndex } from "./model";

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const STOP = new Set(
  (
    "a o e as os um uma uns umas de do da dos das em no na nos nas por para pela pelo com sem sob sobre entre ate que se ao aos cada como mais menos muito ja nao sim so " +
    "ser sao era foi esta este isso essa esse aquele seu sua seus suas quando onde qual quais quem todo toda todos todas outro outra outros outras mesmo mesma tem ter " +
    "ha pode podem deve devem usa usam via apos antes depois tambem ainda apenas " +
    "the an and or of to in on at by for from with without is are was were be been it its this that these those as not no if then than when where which who what how " +
    "can may must should will has have had do does uses use used using into over under after before only also each all any other same new"
  ).split(" "),
);

export const words = (text: string) => fold(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));

export type Vector = Map<string, number>;
export interface Corpus {
  /** vetor de cada nó, já com o peso de raridade */
  of: Map<string, Vector>;
  /** forma escrita de cada termo (com acento), para mostrar */
  shown: Map<string, string>;
}

function counted(n: Node): Vector {
  const out: Vector = new Map();
  const add = (text: string, weight: number) => {
    for (const w of words(text)) out.set(w, (out.get(w) ?? 0) + weight);
  };
  add(n.title, 3);
  for (const a of n.aliases ?? []) add(a, 2);
  for (const t of n.tags) if (!/^(task|tarefa)-/.test(t)) add(t, 1);
  add(n.summary, 1);
  return out;
}

export function corpus(idx: GraphIndex, ids: string[]): Corpus {
  const raw = new Map<string, Vector>();
  const seen = new Map<string, number>();
  const shown = new Map<string, string>();
  for (const id of ids) {
    const n = idx.nodes.get(id);
    if (!n) continue;
    const v = counted(n);
    raw.set(id, v);
    for (const w of v.keys()) seen.set(w, (seen.get(w) ?? 0) + 1);
    for (const w of `${n.title} ${n.summary}`.split(/[^\p{L}\p{N}]+/u)) if (!shown.has(fold(w))) shown.set(fold(w), w.toLowerCase());
  }
  for (const v of raw.values()) for (const [w, n] of v) v.set(w, (1 + Math.log(n)) * Math.log(1 + raw.size / seen.get(w)!));
  return { of: raw, shown };
}

export function sum(c: Corpus, ids: string[]): Vector {
  const out: Vector = new Map();
  for (const id of ids) for (const [w, n] of c.of.get(id) ?? []) out.set(w, (out.get(w) ?? 0) + n);
  return out;
}

const norm = (v: Vector) => Math.sqrt([...v.values()].reduce((s, n) => s + n * n, 0));
export function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [w, n] of small) dot += n * (large.get(w) ?? 0);
  return dot ? dot / (norm(a) * norm(b)) : 0;
}

/** Termos que mais pesam no vetor. */
export const strongest = (c: Corpus, v: Vector, limit: number) =>
  [...v]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([w]) => c.shown.get(w) ?? w);

/** Termos fortes nos dois lados ao mesmo tempo. */
export function shared(c: Corpus, a: Vector, b: Vector, limit: number): string[] {
  const both: Vector = new Map();
  for (const [w, n] of a) if (b.has(w)) both.set(w, Math.min(n, b.get(w)!));
  return strongest(c, both, limit);
}

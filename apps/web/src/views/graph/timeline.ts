// Mapa numa data: o que já existia em cada dia, pela criação registrada e pela validade declarada de cada item. Só isso
// se reconstrói: o texto e a situação são os de hoje, e o que foi removido não aparece.
import type { Edge, Node } from "../../api";
import type { GraphIndex, GraphView } from "./model";

export interface Timeline {
  /** dias (AAAA-MM-DD) em que algo surgiu nesta visão, em ordem, com quantos nós */
  days: { day: string; count: number }[];
  first: string;
  last: string;
}

const dayOf = (iso: string) => iso.slice(0, 10);
export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function timeline(idx: GraphIndex, ids: string[], now = Date.now()): Timeline | null {
  const count = new Map<string, number>();
  for (const id of ids) {
    const at = idx.nodes.get(id)?.cycle.createdAt;
    if (at) count.set(dayOf(at), (count.get(dayOf(at)) ?? 0) + 1);
  }
  if (!count.size) return null;
  const days = [...count].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, n]) => ({ day, count: n }));
  const end = today(now);
  return { days, first: days[0].day, last: days[days.length - 1].day > end ? days[days.length - 1].day : end };
}

/** Existia (e valia) ao fim do dia. */
export function existed(item: Pick<Node | Edge, "cycle" | "validade">, day: string): boolean {
  if (item.cycle.createdAt && dayOf(item.cycle.createdAt) > day) return false;
  const { desde, ate } = item.validade ?? {};
  return !(desde && dayOf(desde) > day) && !(ate && dayOf(ate) <= day);
}

/** O que some do mapa nesse dia e o que surgiu desde `since` (exclusivo). */
export function at(idx: GraphIndex, view: Pick<GraphView, "ids" | "realEdges">, day: string, since?: string) {
  const absent = new Set<string>();
  const recent = new Set<string>();
  for (const id of view.ids) {
    const n = idx.nodes.get(id);
    if (!n) continue;
    if (!existed(n, day)) absent.add(id);
    else if (since && dayOf(n.cycle.createdAt) > since) recent.add(id);
  }
  for (const e of view.realEdges) if (absent.has(e.from) || absent.has(e.to) || !existed(e, day)) absent.add(e.id);
  return { absent, recent, shown: view.ids.filter((id) => !absent.has(id)).length };
}

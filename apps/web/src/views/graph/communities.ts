// Panorama do mapa: comunidades calculadas pelas ligações da visão atual (nunca gravadas nem tratadas como relação), o
// que cada uma tem a revisar, com quais outras mais se liga e os objetos sem ligação nenhuma. Puro, sem DOM.
import { communities, type GraphIndex, type GraphView } from "./model";

export interface Community {
  key: string;
  /** nó mais ligado dentro da comunidade: dá o nome a ela */
  hub: string;
  title: string;
  members: string[];
  /** membros vencidos ou suspeitos */
  review: number;
  /** domínio de mais da metade dos membros, se houver */
  domain?: string;
  /** ligações que partem do hub até cobrir a comunidade (uma por membro): a silhueta do desenho */
  spine: [string, string][];
  /** comunidades mais ligadas a esta, com quantas relações reais as unem */
  near: { key: string; title: string; count: number }[];
}
export interface PanoramaData {
  communities: Community[];
  loose: string[];
}

/** abaixo disso é um fragmento: junta-se à comunidade vizinha com mais relações, se houver */
const FRAGMENT = 4;

/** Louvain para na primeira passada e deixa pares e trios soltos ao redor de um grupo; aqui eles entram no vizinho. */
function cohesive(ids: string[], edges: GraphView["realEdges"]): Map<string, string> {
  const of = communities(ids, edges);
  const size = new Map<string, number>();
  const across = new Map<string, Map<string, number>>();
  for (const id of ids) size.set(of.get(id)!, (size.get(of.get(id)!) ?? 0) + 1);
  const add = (a: string, b: string, n: number) => {
    if (!across.has(a)) across.set(a, new Map());
    across.get(a)!.set(b, (across.get(a)!.get(b) ?? 0) + n);
  };
  for (const e of edges) {
    const a = of.get(e.from);
    const b = of.get(e.to);
    if (!a || !b || a === b) continue;
    add(a, b, 1);
    add(b, a, 1);
  }
  const into = new Map<string, string>();
  for (const small of [...size.keys()].sort((a, b) => size.get(a)! - size.get(b)! || (a < b ? -1 : 1))) {
    if (size.get(small)! >= FRAGMENT) continue;
    const near = [...(across.get(small) ?? [])].sort((a, b) => b[1] - a[1] || size.get(b[0])! - size.get(a[0])! || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    if (!near) continue;
    into.set(small, near);
    size.set(near, size.get(near)! + size.get(small)!);
    for (const [other, n] of across.get(small)!) {
      across.get(other)!.delete(small);
      if (other !== near) {
        add(other, near, n);
        add(near, other, n);
      }
    }
    across.delete(small);
    size.delete(small);
  }
  const final = (key: string): string => (into.has(key) ? final(into.get(key)!) : key);
  return new Map(ids.map((id) => [id, final(of.get(id)!)]));
}

export function panorama(idx: GraphIndex, view: Pick<GraphView, "ids" | "realEdges">): PanoramaData {
  const of = cohesive(view.ids, view.realEdges);
  const members = new Map<string, string[]>();
  const loose: string[] = [];
  for (const id of view.ids) {
    const key = of.get(id)!;
    if (key === "__isolados") loose.push(id);
    else members.set(key, [...(members.get(key) ?? []), id]);
  }
  const inner = new Map<string, Set<string>>();
  const across = new Map<string, Map<string, number>>();
  const count = (a: string, b: string) => {
    if (!across.has(a)) across.set(a, new Map());
    across.get(a)!.set(b, (across.get(a)!.get(b) ?? 0) + 1);
  };
  for (const e of view.realEdges) {
    const a = of.get(e.from);
    const b = of.get(e.to);
    if (!a || !b || e.from === e.to) continue;
    if (a !== b) {
      count(a, b);
      count(b, a);
      continue;
    }
    for (const [x, y] of [[e.from, e.to], [e.to, e.from]]) {
      if (!inner.has(x)) inner.set(x, new Set());
      inner.get(x)!.add(y);
    }
  }
  const list = [...members].map(([key, ids]): Community => {
    const hub = ids.reduce((best, id) => ((inner.get(id)?.size ?? 0) > (inner.get(best)?.size ?? 0) ? id : best));
    const spine: [string, string][] = [];
    const seen = new Set([hub]);
    const queue = [hub];
    for (const at of queue)
      for (const next of inner.get(at) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
          spine.push([at, next]);
        }
    const domains = new Map<string, number>();
    for (const id of ids) {
      const d = idx.nodes.get(id)?.domain;
      if (d) domains.set(d, (domains.get(d) ?? 0) + 1);
    }
    const top = [...domains].sort((a, b) => b[1] - a[1])[0];
    return {
      key,
      hub,
      title: idx.nodes.get(hub)?.title ?? hub,
      members: ids,
      review: ids.filter((id) => ["expired", "suspect"].includes(idx.status.get(id) ?? "")).length,
      domain: top && top[1] * 2 > ids.length ? top[0] : undefined,
      spine,
      near: [],
    };
  });
  list.sort((a, b) => b.members.length - a.members.length || (a.key < b.key ? -1 : 1));
  const titles = new Map(list.map((c) => [c.key, c.title]));
  for (const c of list)
    c.near = [...(across.get(c.key) ?? [])]
      .map(([key, n]) => ({ key, title: titles.get(key) ?? key, count: n }))
      .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1))
      .slice(0, 3);
  return { communities: list, loose };
}

/** Quanto do panorama aparece neste zoom: inteiro de longe, nada quando os nomes dos nós já se leem. */
export const farness = (zoom: number) => Math.max(0, Math.min(1, (0.9 - zoom) / 0.2));

export interface Placed {
  community: Community;
  /** centro da comunidade no palco, em pixels */
  x: number;
  y: number;
}
/** até aqui o mapa inteiro ainda se lê no celular */
export const READABLE = 60;
/** menor lugar em que cabem o círculo e duas linhas de nome */
const SLOT = { w: 112, h: 98, stagger: 20 };

/**
 * Comunidades numa tela estreita: as maiores que cabem, cada uma num lugar só seu (nada se sobrepõe), com as mais
 * ligadas entre si lado a lado. `links` são só as ligações mais fortes entre as que aparecem.
 */
export function arrange(list: Community[], width: number, height: number): { placed: Placed[]; links: { from: number; to: number; count: number }[] } {
  const cols = Math.max(1, Math.floor(width / SLOT.w));
  const stagger = cols > 1 ? SLOT.stagger : 0;
  const fit = Math.max(1, Math.floor((height - stagger) / SLOT.h));
  const rows = Math.min(fit, Math.ceil(list.length / cols));
  const cellW = width / cols;
  const cellH = Math.min((height - stagger) / rows, SLOT.h * 1.4);
  const top = Math.max(0, (height - stagger - cellH * rows) / 2);
  const shown = list.slice(0, cols * rows);
  // colunas desencontradas: uma ligação entre vizinhos de vizinhos não passa pelo meio de quem está no caminho
  const slots = Array.from({ length: cols * rows }, (_, i) => ({
    x: ((i % cols) + 0.5) * cellW,
    y: top + (Math.floor(i / cols) + 0.5) * cellH + (i % cols) % 2 * stagger,
  }));
  if (shown.length < slots.length) slots.length = shown.length;
  const at = new Map(shown.map((c, i) => [c.key, i]));
  const pairs = new Map<string, { from: number; to: number; count: number }>();
  shown.forEach((c, i) => {
    for (const n of c.near) {
      const j = at.get(n.key);
      if (j !== undefined) pairs.set(`${Math.min(i, j)}|${Math.max(i, j)}`, { from: Math.min(i, j), to: Math.max(i, j), count: n.count });
    }
  });
  const links = [...pairs.values()];
  const slotOf = shown.map((_, i) => i);
  const cost = () => links.reduce((sum, l) => {
    const a = slots[slotOf[l.from]];
    const b = slots[slotOf[l.to]];
    return sum + Math.log2(1 + l.count) * Math.hypot(a.x - b.x, a.y - b.y);
  }, 0);
  let best = cost();
  for (let pass = 0, better = true; better && pass < 8; pass++) {
    better = false;
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++) {
        [slotOf[i], slotOf[j]] = [slotOf[j], slotOf[i]];
        const now = cost();
        if (now < best - 1e-6) {
          best = now;
          better = true;
        } else [slotOf[i], slotOf[j]] = [slotOf[j], slotOf[i]];
      }
  }
  return { placed: shown.map((community, i) => ({ community, ...slots[slotOf[i]] })), links };
}

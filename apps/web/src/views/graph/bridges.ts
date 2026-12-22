// Conexões que faltam: grupos que falam do mesmo assunto e quase não se ligam. É um palpite por palavras em comum, para
// a pessoa conferir: nada aqui vira relação sem que alguém a escreva.
import { type GraphIndex, giants } from "./model";
import type { Community, PanoramaData } from "./communities";
import { corpus, cosine, shared, sum } from "./terms";

export interface Bridge {
  /** identifica o par, em qualquer ordem, para lembrar o que a pessoa dispensou */
  id: string;
  a: Community;
  b: Community;
  /** relações que já unem os dois grupos nesta visão, sem contar as dos nós dominantes */
  links: number;
  similarity: number;
  terms: string[];
  /** os dois objetos mais parecidos entre os grupos, sem relação direta */
  pair: { from: string; to: string };
}

const SMALLEST = 3;
const SIMILAR = 0.12;
/** até uma relação para cada tantos membros do grupo menor ainda conta como "quase não se ligam" */
const SPARSE = 6;

export function bridges(idx: GraphIndex, data: PanoramaData, limit = 12): Bridge[] {
  const groups = data.communities.filter((c) => c.members.length >= SMALLEST);
  const c = corpus(idx, groups.flatMap((g) => g.members));
  const of = new Map(groups.flatMap((g) => g.members.map((id) => [id, g.key] as const)));
  const between = new Map<string, number>();
  const id = (x: string, y: string) => (x < y ? `${x}~${y}` : `${y}~${x}`);
  const linked = new Set<string>();
  // um nó ligado a quase tudo aproxima todos os grupos sem dizer nada sobre nenhum par
  const wide = new Set(giants(idx));
  for (const e of idx.graph.edges) {
    linked.add(id(e.from, e.to));
    if (wide.has(e.from) || wide.has(e.to)) continue;
    const [x, y] = [of.get(e.from), of.get(e.to)];
    if (x && y && x !== y) between.set(id(x, y), (between.get(id(x, y)) ?? 0) + 1);
  }
  const vectors = new Map(groups.map((g) => [g.key, sum(c, g.members)]));
  const found: Omit<Bridge, "pair">[] = [];
  groups.forEach((a, i) => {
    for (const b of groups.slice(i + 1)) {
      const links = between.get(id(a.key, b.key)) ?? 0;
      if (links * SPARSE > Math.min(a.members.length, b.members.length)) continue;
      const [va, vb] = [vectors.get(a.key)!, vectors.get(b.key)!];
      const similarity = cosine(va, vb);
      const terms = shared(c, va, vb, 5);
      if (similarity >= SIMILAR && terms.length >= 2) found.push({ id: id(a.key, b.key), a, b, links, similarity, terms });
    }
  });
  found.sort((x, y) => y.similarity / (1 + y.links) - x.similarity / (1 + x.links) || (x.id < y.id ? -1 : 1));
  return found.slice(0, limit).flatMap((f) => {
    let best: { from: string; to: string; value: number } | null = null;
    for (const from of f.a.members)
      for (const to of f.b.members) {
        if (linked.has(id(from, to))) continue;
        const value = cosine(c.of.get(from) ?? new Map(), c.of.get(to) ?? new Map());
        if (value > (best?.value ?? 0)) best = { from, to, value };
      }
    return best ? [{ ...f, pair: { from: best.from, to: best.to } }] : [];
  });
}

// Do que trata um conjunto de nós, contado: tipos, situação, palavras que o distinguem, decisões e última mudança. Nada
// é inferido por IA aqui; quem quiser a explicação em texto pede à parte.
import type { GraphIndex, StatusId } from "./model";
import { corpus, strongest, sum } from "./terms";

export interface Digest {
  types: [type: string, count: number][];
  status: Partial<Record<StatusId, number>>;
  terms: string[];
  decisions: string[];
  sources: number;
  updatedAt?: string;
}

export function digest(idx: GraphIndex, ids: string[], among: string[]): Digest {
  const types = new Map<string, number>();
  const status: Digest["status"] = {};
  let updatedAt: string | undefined;
  let sources = 0;
  for (const id of ids) {
    const n = idx.nodes.get(id);
    if (!n) continue;
    types.set(n.type, (types.get(n.type) ?? 0) + 1);
    const s = idx.status.get(id) ?? "active";
    status[s] = (status[s] ?? 0) + 1;
    if (n.sources.length) sources++;
    const at = n.provenance?.updatedAt ?? n.cycle.createdAt;
    if (at && (!updatedAt || at > updatedAt)) updatedAt = at;
  }
  // a raridade é medida contra o mapa todo: o que todo grupo diz não distingue nenhum
  const c = corpus(idx, among);
  return {
    types: [...types].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    status,
    terms: strongest(c, sum(c, ids), 6),
    decisions: ids
      .filter((id) => idx.nodes.get(id)?.type === "decision")
      .sort((a, b) => (idx.degree.get(b) ?? 0) - (idx.degree.get(a) ?? 0) || (a < b ? -1 : 1))
      .slice(0, 5),
    sources,
    updatedAt,
  };
}

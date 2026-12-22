// Bússola: o objeto em foco no centro e cada vizinho sempre do mesmo lado, pelo que a relação quer dizer. Acima, de onde
// ele vem; abaixo, o que depende dele; à esquerda, o que o sustenta (regras, decisões, documentos); à direita, partes e
// o que só se relaciona. Puro: serve ao motor (posições) e ao palco (nomes das regiões).
import { categoryOf, type GraphIndex, type GraphView } from "./model";

export type Side = "norte" | "sul" | "oeste" | "leste";
export const SIDES: Side[] = ["norte", "sul", "oeste", "leste"];
export interface CompassRegion {
  side: Side;
  count: number;
  /** ponto do nome da região, no plano do grafo */
  x: number;
  y: number;
}
export interface Compass {
  at: Map<string, { x: number; y: number }>;
  regions: CompassRegion[];
}

/** Lado do vizinho; `outgoing`: a relação parte do objeto em foco. */
export function sideOf(type: string, outgoing: boolean): Side {
  switch (categoryOf(type)) {
    case "knowledge":
      return "oeste";
    case "dependency":
      return outgoing ? "norte" : "sul";
    case "production":
      return outgoing ? "sul" : "norte";
    default:
      return "leste";
  }
}

// cada lado é um setor que se abre: fileiras cada vez mais largas, sem invadir o vizinho
const ROW = { first: 180, step: 112, gap: 156 };
const COLUMN = { first: 240, step: 185, gap: 70 };
const OPEN = 1.35;

function rows(count: number, vertical: boolean) {
  const { first, step, gap } = vertical ? ROW : COLUMN;
  const out: { away: number; size: number; gap: number }[] = [];
  for (let k = 0; count > 0; k++) {
    const away = first + k * step;
    const half = vertical ? away * OPEN - gap / 2 : away / OPEN - gap * 0.7;
    const size = Math.min(count, Math.max(1, Math.floor((2 * half) / gap) + 1));
    out.push({ away, size, gap });
    count -= size;
  }
  return out;
}

export function compass(idx: GraphIndex, view: Pick<GraphView, "ids" | "realEdges">, root: string, scale = 1): Compass {
  const near = new Map<string, { other: string; type: string; outgoing: boolean }[]>();
  const link = (a: string, b: string, type: string, outgoing: boolean) => near.set(a, [...(near.get(a) ?? []), { other: b, type, outgoing }]);
  for (const e of view.realEdges) {
    if (e.from === e.to) continue;
    link(e.from, e.to, e.type, true);
    link(e.to, e.from, e.type, false);
  }
  const side = new Map<string, Side>();
  for (const s of SIDES) for (const n of near.get(root) ?? []) if (!side.has(n.other) && sideOf(n.type, n.outgoing) === s) side.set(n.other, s);
  const depth = new Map([[root, 0], ...[...side.keys()].map((id) => [id, 1] as const)]);
  const queue = [...side.keys()];
  for (const id of queue)
    for (const n of near.get(id) ?? [])
      if (!depth.has(n.other)) {
        depth.set(n.other, depth.get(id)! + 1);
        side.set(n.other, side.get(id)!);
        queue.push(n.other);
      }
  const name = (id: string) => `${depth.get(id) ?? 9}|${idx.nodes.get(id)?.type ?? ""}|${idx.nodes.get(id)?.title ?? id}|${id}`;
  const sorted = (ids: string[]) => ids.map((id) => [name(id), id]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, id]) => id);
  const at = new Map([[root, { x: 0, y: 0 }]]);
  const regions: CompassRegion[] = [];
  let south = ROW.first;
  for (const s of SIDES) {
    const ids = sorted(view.ids.filter((id) => side.get(id) === s));
    if (!ids.length) continue;
    const vertical = s === "norte" || s === "sul";
    const sign = s === "norte" || s === "oeste" ? -1 : 1;
    const lines = rows(ids.length, vertical);
    let i = 0;
    for (const line of lines) {
      for (let k = 0; k < line.size; k++, i++) {
        const along = (k - (line.size - 1) / 2) * line.gap * scale;
        const away = sign * line.away * scale;
        at.set(ids[i], vertical ? { x: along, y: away } : { x: away, y: along });
      }
    }
    const last = lines[lines.length - 1];
    if (s === "sul") south = last.away;
    regions.push({
      side: s,
      count: ids.length,
      ...(vertical
        ? { x: 0, y: sign * (last.away + 78) * scale }
        : { x: sign * last.away * scale, y: -(((last.size - 1) / 2) * last.gap + 62) * scale }),
    });
  }
  // sem ligação com o foco nesta visão (trazidos por outra análise): ao pé do mapa, fora das regiões
  sorted(view.ids.filter((id) => !at.has(id))).forEach((id, i) => {
    at.set(id, { x: ((i % 9) - 4) * ROW.gap * scale, y: (south + 230 + Math.floor(i / 9) * 100) * scale });
  });
  return { at, regions };
}

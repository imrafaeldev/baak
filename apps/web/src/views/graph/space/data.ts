// O recorte do mapa preparado para o espaço 3D: objetos, relações, comunidades calculadas e o instante em que cada um
// surgiu. Puro, sem DOM nem WebGL. Entra tudo o que o recorte tem, também o que o mapa 2D recolhe em hubs e grupos.
import { panorama } from "../communities";
import { CATEGORY_TOKEN, categoryOf, type GraphIndex, type GraphView, type StatusId } from "../model";

export interface SpaceLink {
  other: number;
  edge: number;
  /** a relação sai deste objeto */
  out: boolean;
}
export interface SpaceNode {
  id: string;
  title: string;
  type: string;
  /** token de cor vigente no mapa: tipo, domínio, lente ou busca colorida */
  token: string;
  status: StatusId;
  links: SpaceLink[];
  /** posição em `communities`; -1 sem ligação nenhuma */
  community: number;
  /** dia (posição em `days`) mais a ordem dentro dele, de 0 a 1 */
  birth: number;
  /** onde o objeto está no mapa 2D agora */
  flat: { x: number; y: number } | null;
}
export interface SpaceEdge {
  a: number;
  b: number;
  type: string;
  token: string;
  proximity: number;
  description: string;
  birth: number;
}
export interface SpaceCommunity {
  title: string;
  hub: number;
  members: number[];
  token: string;
  review: number;
  near: { community: number; count: number }[];
  /** tipos presentes, do mais comum ao menos comum */
  mix: { token: string; count: number }[];
}
export interface SpaceData {
  nodes: SpaceNode[];
  edges: SpaceEdge[];
  communities: SpaceCommunity[];
  loose: number[];
  days: { day: string; count: number }[];
}

const tally = (tokens: string[]) => {
  const count = new Map<string, number>();
  for (const t of tokens) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count].map(([token, n]) => ({ token, count: n })).sort((a, b) => b.count - a.count || (a.token < b.token ? -1 : 1));
};

export function spaceData(
  idx: GraphIndex,
  view: Pick<GraphView, "vis">,
  token: (id: string) => string,
  flat: (id: string) => { x: number; y: number } | null,
): SpaceData {
  const ids = [...view.vis.visible].filter((id) => idx.nodes.has(id)).sort();
  const at = new Map(ids.map((id, i) => [id, i]));
  const { communities, loose } = panorama(idx, { ids, realEdges: view.vis.edges });
  const relations = view.vis.edges.filter((e) => e.from !== e.to && at.has(e.from) && at.has(e.to));

  const byDay = new Map<string, string[]>();
  for (const id of ids) {
    const created = idx.nodes.get(id)!.cycle.createdAt ?? "";
    const day = created.slice(0, 10);
    const list = byDay.get(day);
    if (list) list.push(id);
    else byDay.set(day, [id]);
  }
  for (const e of relations) {
    const day = e.cycle.createdAt?.slice(0, 10);
    if (day && !byDay.has(day)) byDay.set(day, []);
  }
  const days = [...byDay].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const dayIndex = new Map(days.map(([day], i) => [day, i]));
  const birth = new Map<string, number>();
  days.forEach(([, list], d) => {
    const when = (id: string) => idx.nodes.get(id)!.cycle.createdAt ?? "";
    list.sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : a < b ? -1 : 1));
    list.forEach((id, i) => birth.set(id, d + i / list.length));
  });

  const nodes = ids.map((id): SpaceNode => {
    const n = idx.nodes.get(id)!;
    return { id, title: n.title, type: n.type, token: token(id), status: idx.status.get(id) ?? "active", links: [], community: -1, birth: birth.get(id)!, flat: flat(id) };
  });
  const edges: SpaceEdge[] = [];
  for (const e of relations) {
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    nodes[a].links.push({ other: b, edge: edges.length, out: true });
    nodes[b].links.push({ other: a, edge: edges.length, out: false });
    // a relação só existe depois das duas pontas e do dia em que foi registrada
    const day = (e.cycle.createdAt ?? "").slice(0, 10);
    const own = dayIndex.get(day) ?? -1;
    edges.push({
      a,
      b,
      type: e.type,
      token: CATEGORY_TOKEN[categoryOf(e.type)],
      proximity: e.proximity,
      description: e.description,
      birth: Math.max(nodes[a].birth, nodes[b].birth, own),
    });
  }
  const order = new Map(communities.map((c, i) => [c.key, i]));
  return {
    nodes,
    edges,
    communities: communities.map((c, i): SpaceCommunity => {
      const members = c.members.map((id) => at.get(id)!);
      for (const m of members) nodes[m].community = i;
      members.sort((a, b) => nodes[b].links.length - nodes[a].links.length || a - b);
      const mix = tally(members.map((m) => nodes[m].token));
      return {
        title: c.title,
        hub: at.get(c.hub)!,
        members,
        token: mix[0].token,
        review: c.review,
        near: c.near.map((n) => ({ community: order.get(n.key)!, count: n.count })),
        mix,
      };
    }),
    loose: loose.map((id) => at.get(id)!),
    days: days.map(([day, list]) => ({ day, count: list.length })),
  };
}

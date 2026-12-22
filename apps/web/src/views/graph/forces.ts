// Forças do mapa (d3-force), puras e determinísticas: servem à tela (grafos pequenos e o arraste) e ao worker de layout.
// Cada nó parte de um lugar que depende só do próprio id e do domínio dele, então um nó novo não embaralha os outros.
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from "d3-force";

export interface ForceNode {
  id: string;
  /** posição de partida; sem ela, vale o lugar próprio do id */
  x?: number;
  y?: number;
  /** raio ocupado, com o rótulo */
  r: number;
  /** ordem do domínio no vocabulário; -1 sem domínio */
  sector: number;
  /** não se move: fixado pela pessoa ou âncora */
  fixed?: boolean;
}
export interface ForceLink {
  source: string;
  target: string;
  proximity: number;
}
export interface ForceInput {
  nodes: ForceNode[];
  links: ForceLink[];
  /** quantidade de setores (domínios mais "sem domínio") */
  sectors: number;
  repulsion: number;
  /** 1 parte do zero; menor só acomoda o que já está no lugar */
  alpha: number;
}

type Body = ForceNode & SimulationNodeDatum;
export type Settling = Simulation<Body, undefined>;

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Raio em que o grafo inteiro cabe sem se amontoar; em degraus, para um nó a mais não mudar a escala de todos. */
const spread = (n: number, repulsion: number) => Math.sqrt(1.3 ** Math.ceil(Math.log(Math.max(1, n)) / Math.log(1.3))) * 58 * (1 + (repulsion - 1) * 0.45);

/** Lugar de partida do id: o setor do domínio dele e um ponto fixo dentro do setor. */
function home(id: string, sector: number, sectors: number, radius: number) {
  const a = (2 * Math.PI * (sector < 0 ? sectors - 1 : sector)) / Math.max(1, sectors);
  const away = sectors > 1 ? radius * 0.5 : 0;
  const inner = (hash(id) % 10007) / 10007;
  const turn = ((hash(`${id}#`) % 10007) / 10007) * 2 * Math.PI;
  const r = Math.sqrt(inner) * radius * 0.5;
  return { x: Math.cos(a) * away + Math.cos(turn) * r, y: Math.sin(a) * away + Math.sin(turn) * r };
}
export const start = (id: string, sector: number, sectors: number, count: number, repulsion: number) => home(id, sector, sectors, spread(count, repulsion));

export function settling({ nodes, links, sectors, repulsion, alpha }: ForceInput): Settling {
  const radius = spread(nodes.length, repulsion);
  // a ordem dos nós entra na conta do d3: ordenar por id mantém o resultado igual para o mesmo conjunto
  const bodies = [...nodes]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((n): Body => {
      const at = n.x === undefined || n.y === undefined ? home(n.id, n.sector, sectors, radius) : { x: n.x, y: n.y };
      return { ...n, ...at, ...(n.fixed ? { fx: at.x, fy: at.y } : {}) };
    });
  const known = new Set(bodies.map((b) => b.id));
  const degree = new Map(bodies.map((b) => [b.id, 0]));
  const lines = links
    .filter((l) => l.source !== l.target && known.has(l.source) && known.has(l.target))
    .sort((a, b) => (a.source + a.target < b.source + b.target ? -1 : 1))
    .map((l) => ({ ...l }));
  for (const l of lines) for (const end of [l.source, l.target]) degree.set(end, degree.get(end)! + 1);
  const slack = 1 + (repulsion - 1) * 0.45;
  // sem ligação nada puxa o nó de volta: o centro puxa mais, para ele não esticar o mapa sozinho
  const pull = (b: Body, usual: number) => (degree.get(b.id) ? usual : 0.08) / repulsion;
  const reach = new Map(bodies.map((b) => [b.id, Math.max(0, b.r - 40)]));
  const ends = lines.map((l) => ({ wide: reach.get(l.source)! + reach.get(l.target)!, least: Math.min(degree.get(l.source)!, degree.get(l.target)!), most: Math.max(degree.get(l.source)!, degree.get(l.target)!) }));
  return forceSimulation(bodies)
    .alpha(alpha)
    .alphaDecay(1 - Math.pow(0.001, 1 / 260))
    .velocityDecay(0.35)
    .force(
      "link",
      forceLink<Body, (typeof lines)[number]>(lines)
        .id((b) => b.id)
        // quem tem muitas ligações precisa de um anel maior para caber a vizinhança; e um nó grande, de folga em volta dele
        .distance((l, i) => (70 + (1 - l.proximity) * 60 + Math.sqrt(ends[i].most) * 9 + ends[i].wide) * slack)
        .strength((l, i) => (0.35 + l.proximity * 0.5) / Math.max(1, Math.min(ends[i].least, 6)))
        .iterations(2),
    )
    .force("charge", forceManyBody<Body>()
      // os maiores abrem espaço em volta: além das ligações, conta o tamanho com que são desenhados
      .strength((b) => -(170 + Math.min(degree.get(b.id)!, 40) * 14 + Math.max(0, b.r - 40) * 24) * repulsion).distanceMax(1100 * slack).theta(0.9))
    .force("collide", forceCollide<Body>((b) => b.r * slack).strength(0.85).iterations(2))
    .force("x", forceX<Body>((b) => home(b.id, b.sector, sectors, radius).x * 0.25).strength((b) => pull(b, 0.035)))
    .force("y", forceY<Body>((b) => home(b.id, b.sector, sectors, radius).y * 0.25).strength((b) => pull(b, 0.045)))
    .stop();
}

export const done = (s: Settling) => s.alpha() < s.alphaMin();

/** Posições finais de uma vez (grafos pequenos). */
export function settle(input: ForceInput): Map<string, { x: number; y: number }> {
  const s = settling(input);
  while (!done(s)) s.tick();
  return new Map(s.nodes().map((b) => [b.id, { x: b.x!, y: b.y! }]));
}

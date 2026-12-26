// Lugar de cada objeto no espaço. Cada comunidade se arruma sozinha em volta do objeto mais ligado; depois as
// comunidades inteiras se acomodam, perto das que mais se ligam a elas. O que não tem ligação fica num cinturão por
// fora. Determinístico: o mesmo recorte dá sempre o mesmo espaço.
import type { SpaceData } from "./data";

export interface Cluster {
  x: number;
  y: number;
  z: number;
  r: number;
}
export interface SpaceLayout {
  /** x, y e z de cada objeto, em sequência */
  home: Float32Array;
  radius: Float32Array;
  clusters: Cluster[];
  /** raio da esfera que contém tudo */
  extent: number;
  /** altura do ponto mais baixo */
  floor: number;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Ponto `i` de `n` numa esfera de raio 1, espalhados por igual. */
export function onSphere(i: number, n: number): [number, number, number] {
  const y = n < 2 ? 0 : 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  return [Math.cos(i * GOLDEN) * r, y, Math.sin(i * GOLDEN) * r];
}

interface Spring {
  a: number;
  b: number;
  rest: number;
  k: number;
}

/** Repulsão entre todos, molas nas ligações e um puxão para o centro, esfriando até parar. */
function relax(p: Float64Array, size: number[], springs: Spring[], repulsion: number, pull: [number, number, number]) {
  const n = size.length;
  const steps = Math.max(70, Math.min(260, Math.round(3e7 / (n * n + 1))));
  const v = new Float64Array(n * 3);
  const busy = new Float64Array(n);
  for (const { a, b } of springs) {
    busy[a]++;
    busy[b]++;
  }
  for (let step = 0; step < steps; step++) {
    const heat = (1 - step / steps) ** 1.4;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = p[i * 3] - p[j * 3];
        const dy = p[i * 3 + 1] - p[j * 3 + 1];
        const dz = p[i * 3 + 2] - p[j * 3 + 2];
        const d = Math.max(0.5, Math.hypot(dx, dy, dz));
        const touching = size[i] + size[j];
        // quem se sobrepõe se afasta mesmo com o resto já frio
        const push = (repulsion * touching * heat) / (d * d) + (d < touching ? (touching - d) * 0.45 : 0);
        const mass = size[i] ** 2 + size[j] ** 2;
        const pi = ((push / d) * size[j] ** 2) / mass;
        const pj = ((push / d) * size[i] ** 2) / mass;
        v[i * 3] += dx * pi;
        v[i * 3 + 1] += dy * pi;
        v[i * 3 + 2] += dz * pi;
        v[j * 3] -= dx * pj;
        v[j * 3 + 1] -= dy * pj;
        v[j * 3 + 2] -= dz * pj;
      }
    }
    for (const { a, b, rest, k } of springs) {
      const dx = p[b * 3] - p[a * 3];
      const dy = p[b * 3 + 1] - p[a * 3 + 1];
      const dz = p[b * 3 + 2] - p[a * 3 + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-3;
      const f = ((d - rest) * k * (0.15 + 0.85 * heat)) / d;
      // quem tem mais ligações se move menos: somadas, elas não o arremessam
      const fa = (f * busy[b]) / (busy[a] + busy[b]) / Math.max(1, busy[a] / 4);
      const fb = (f * busy[a]) / (busy[a] + busy[b]) / Math.max(1, busy[b] / 4);
      v[a * 3] += dx * fa;
      v[a * 3 + 1] += dy * fa;
      v[a * 3 + 2] += dz * fa;
      v[b * 3] -= dx * fb;
      v[b * 3 + 1] -= dy * fb;
      v[b * 3 + 2] -= dz * fb;
    }
    for (let i = 0; i < n * 3; i++) {
      v[i] = Math.max(-6, Math.min(6, v[i] - p[i] * pull[i % 3] * heat));
      p[i] += v[i];
      v[i] *= 0.55;
    }
  }
}

/** Tamanho pelas ligações, como no mapa 2D. */
export const sizeOf = (links: number) => Math.min(4.6, 1.25 + 0.52 * Math.sqrt(links));

/** `tall`: tela em pé (celular), com o conjunto mais alto do que largo. */
export function layoutSpace(data: SpaceData, tall: boolean): SpaceLayout {
  const { nodes, communities, loose, edges } = data;
  const home = new Float32Array(nodes.length * 3);
  const radius = Float32Array.from(nodes, (n) => sizeOf(n.links.length));
  const local = communities.map((c) => {
    const slot = new Map(c.members.map((m, i) => [m, i]));
    const p = new Float64Array(c.members.length * 3);
    const spread = 3.4 * Math.cbrt(c.members.length) + 3;
    c.members.forEach((m, i) => {
      if (m === c.hub) return;
      const s = onSphere(i, c.members.length);
      for (let k = 0; k < 3; k++) p[i * 3 + k] = s[k] * spread;
    });
    const springs: Spring[] = [];
    for (const e of edges) {
      const a = slot.get(e.a);
      const b = slot.get(e.b);
      if (a === undefined || b === undefined) continue;
      const busy = Math.min(nodes[e.a].links.length, nodes[e.b].links.length);
      springs.push({ a, b, rest: radius[e.a] + radius[e.b] + 4.5 + Math.sqrt(Math.max(nodes[e.a].links.length, nodes[e.b].links.length)), k: 0.5 / Math.max(1, Math.min(4, busy)) });
    }
    relax(p, c.members.map((m) => radius[m] + 1.5), springs, 5, [0.02, 0.028, 0.02]);
    const mid = [0, 0, 0];
    for (let i = 0; i < p.length; i++) mid[i % 3] += p[i] / c.members.length;
    let r = 0;
    for (let i = 0; i < c.members.length; i++) {
      for (let k = 0; k < 3; k++) p[i * 3 + k] -= mid[k];
      r = Math.max(r, Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]) + radius[c.members[i]]);
    }
    return { p, r };
  });

  const centers = new Float64Array(communities.length * 3);
  const reach = 1.5 * Math.cbrt(local.reduce((sum, l) => sum + l.r ** 3, 0));
  communities.forEach((_, i) => {
    if (!i) return; // a maior começa no centro
    const s = onSphere(i, communities.length);
    for (let k = 0; k < 3; k++) centers[i * 3 + k] = s[k] * reach;
  });
  const pairs = new Map<string, Spring>();
  communities.forEach((c, a) => {
    for (const { community: b, count } of c.near) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      pairs.set(key, { a, b, rest: (local[a].r + local[b].r) * 1.12 + 16, k: Math.min(0.12, 0.02 + 0.015 * Math.log2(1 + count)) });
    }
  });
  relax(centers, local.map((l) => l.r * 1.12 + 7), [...pairs.values()], 1.5, tall ? [0.06, 0.014, 0.05] : [0.012, 0.075, 0.032]);

  const clusters = communities.map((c, i): Cluster => {
    c.members.forEach((m, j) => {
      for (let k = 0; k < 3; k++) home[m * 3 + k] = centers[i * 3 + k] + local[i].p[j * 3 + k];
    });
    return { x: centers[i * 3], y: centers[i * 3 + 1], z: centers[i * 3 + 2], r: local[i].r };
  });
  let extent = clusters.reduce((m, c) => Math.max(m, Math.hypot(c.x, c.y, c.z) + c.r), 0);
  if (loose.length) {
    const inner = extent ? extent + 8 : 0;
    // o cinturão se alarga quando há muitos soltos, em vez de amontoá-los
    const wide = Math.max(4, (loose.length * 14) / (2 * Math.PI * Math.max(10, inner)));
    loose.forEach((m, i) => {
      const a = i * GOLDEN;
      const at = inner + wide * Math.sqrt((i + 0.5) / loose.length);
      const lift = Math.sin(i * 2.4) * 3;
      const flatTo = tall ? 0.62 : 1;
      home[m * 3] = Math.cos(a) * at * flatTo;
      home[m * 3 + 1] = tall ? Math.sin(a) * at * 0.9 : lift;
      home[m * 3 + 2] = tall ? lift * 2 : Math.sin(a) * at;
    });
    extent = inner + wide;
  }
  let floor = 0;
  for (let i = 0; i < nodes.length; i++) floor = Math.min(floor, home[i * 3 + 1] - radius[i]);
  return { home, radius, clusters, extent: Math.max(12, extent), floor };
}

export interface Slot {
  x: number;
  y: number;
  z: number;
  /** 0 esconde o objeto */
  scale: number;
}

/** acima disso as coroas ficariam largas demais */
const CROWD = 34;
/**
 * Vizinhos em volta do foco no desktop: coroas de frente para a câmera, as de fora mais ao fundo (z negativo). Uma
 * multidão se arruma como as sementes de um girassol, que enchem o disco por igual.
 */
export function crown(count: number): Slot[] {
  if (count > CROWD)
    return Array.from({ length: count }, (_, i) => {
      const r = 4.5 * Math.sqrt(i + 15);
      const a = i * GOLDEN;
      return { x: Math.cos(a) * r * 1.12, y: Math.sin(a) * r * 0.9, z: -(r - 17) * 0.3, scale: 0.86 };
    });
  const out: Slot[] = [];
  for (let ring = 0, left = count; left > 0; ring++) {
    const room = Math.min(left, 9 + ring * 7);
    const rx = 17 + ring * 9.5 + (ring ? 0 : room * 0.45);
    for (let i = 0; i < room; i++) {
      const a = Math.PI / 2 + (2 * Math.PI * (i + (ring % 2) * 0.5)) / room;
      out.push({ x: Math.cos(a) * rx * 1.18, y: Math.sin(a) * rx * 0.86, z: -ring * 7 + Math.sin(a) * 3.5, scale: 1 - Math.min(0.4, ring * 0.12) });
    }
    left -= room;
  }
  return out;
}

const SEATS = 11;
/** Vizinhos no celular: uma roda deitada com o vizinho `active` à frente; deslizar o baralho gira a roda. */
export function wheel(count: number, active: number): Slot[] {
  const step = (2 * Math.PI) / Math.max(3, Math.min(SEATS, count));
  const r = 12.5 + Math.min(SEATS, count) * 0.35;
  return Array.from({ length: count }, (_, i) => {
    // pelo caminho mais curto quando todos cabem na roda; senão, os distantes esperam atrás
    let turn = i - active;
    if (count <= SEATS) turn = ((((turn + count / 2) % count) + count) % count) - count / 2;
    const a = Math.max(-Math.PI, Math.min(Math.PI, turn * step));
    const front = (1 + Math.cos(a)) / 2;
    return { x: Math.sin(a) * r, y: -8.5 * front + 7.5 * (1 - front), z: Math.cos(a) * r * 0.8, scale: Math.abs(turn * step) > Math.PI + 0.01 ? 0 : 0.72 + 0.6 * front ** 3 };
  });
}

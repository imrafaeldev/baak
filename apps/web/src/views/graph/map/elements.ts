// O que o mapa tem, em memória: nós, grupos e arestas com posição, dados e classes de estado. O motor (engine.ts) mexe
// aqui; o desenho (renderer.ts) só recebe o resultado. Coordenadas do plano do grafo, com y para baixo.
export type Pos = { x: number; y: number };
export type Box = { x1: number; y1: number; x2: number; y2: number };
/** `n` nó, `g` grupo aberto (uma caixa em volta dos membros), `gc` grupo recolhido */
export type NodeKind = "n" | "g" | "gc";

export interface NodeData {
  label: string;
  title: string;
  degree: number;
  type?: string;
  shape?: string;
  fill?: string;
  border?: string;
  borderWidth?: number;
  borderStyle?: "solid" | "dashed" | "dotted";
  tint?: string;
  /** selos: revisão, canvas e risco da lente (cor, ou vazio) */
  badge?: string;
  canvas?: string;
  risk?: string;
  size?: number;
  nameScale?: number;
  opacity?: number;
}

export interface EdgeData {
  color: string;
  arrow: string;
  width: number;
  widthHi: number;
  prox: number;
  typeLabel: string;
  aggLabel?: string;
  /** texto da sugestão de tipo */
  label?: string;
}

class Marked {
  readonly classes = new Set<string>();
  /** mudou desde o último desenho */
  dirty = true;
  selected = false;
  has(name: string) {
    return this.classes.has(name);
  }
  /** Liga ou desliga uma classe; devolve se mudou. */
  toggle(name: string, on: boolean) {
    if (this.classes.has(name) === on) return false;
    if (on) this.classes.add(name);
    else this.classes.delete(name);
    this.dirty = true;
    return true;
  }
  private base: string[] = [];
  /** Troca as classes que vêm dos dados; as de estado (seleção, busca, análise) ficam. */
  rebase(names: string) {
    for (const name of this.base) this.classes.delete(name);
    this.base = names.split(" ").filter(Boolean);
    for (const name of this.base) this.classes.add(name);
    this.dirty = true;
  }
  select(on: boolean) {
    if (this.selected === on) return;
    this.selected = on;
    this.dirty = true;
  }
}

/** lado do nó em que o nome fica */
export type Side = "bottom" | "top" | "right" | "left";

export class MapNode extends Marked {
  x = 0;
  y = 0;
  parent: MapNode | null = null;
  readonly children = new Set<MapNode>();
  readonly edges = new Set<MapEdge>();
  sig = "";
  /** no celular, o nome tem tamanho de leitura em qualquer zoom, quebra em linhas e vai para o lado livre */
  name: { size: number; side: Side } | null = null;
  constructor(
    readonly id: string,
    readonly kind: NodeKind,
    public data: NodeData,
  ) {
    super();
  }
  get group() {
    return this.kind === "g";
  }
  get size() {
    return this.data.size ?? 24;
  }
  /** meia largura e meia altura do desenho */
  get half(): Pos {
    if (this.kind === "gc") return { x: 32, y: 17 };
    return { x: this.size / 2, y: this.size / 2 };
  }
  /** nós ligados a este, sem repetir e sem ele mesmo */
  neighbors(): Set<MapNode> {
    const out = new Set<MapNode>();
    for (const e of this.edges) if (!e.overlay) out.add(e.source === this ? e.target : e.source);
    out.delete(this);
    return out;
  }
  get degree() {
    let n = 0;
    for (const e of this.edges) if (!e.overlay) n++;
    return n;
  }
}

export class MapEdge extends Marked {
  sig = "";
  constructor(
    readonly id: string,
    readonly source: MapNode,
    readonly target: MapNode,
    public data: EdgeData,
    /** desenhada por cima do grafo (sugestão, ponte): não conta como ligação nem recebe toque */
    readonly overlay = false,
  ) {
    super();
  }
}

/** margem da caixa de um grupo em volta dos membros */
const GROUP_PAD = 26;

export class Elements {
  readonly nodes = new Map<string, MapNode>();
  readonly edges = new Map<string, MapEdge>();

  /** nós que têm lugar próprio (tudo, menos a caixa dos grupos abertos) */
  places(): MapNode[] {
    return [...this.nodes.values()].filter((n) => !n.group);
  }
  get(id: string): MapNode | MapEdge | undefined {
    return this.nodes.get(id) ?? this.edges.get(id);
  }
  all(): (MapNode | MapEdge)[] {
    return [...this.nodes.values(), ...this.edges.values()];
  }
  withClass(name: string): (MapNode | MapEdge)[] {
    return this.all().filter((e) => e.has(name));
  }

  addNode(node: MapNode) {
    this.nodes.set(node.id, node);
    return node;
  }
  addEdge(edge: MapEdge) {
    this.edges.set(edge.id, edge);
    edge.source.edges.add(edge);
    edge.target.edges.add(edge);
    return edge;
  }
  removeEdge(edge: MapEdge) {
    this.edges.delete(edge.id);
    edge.source.edges.delete(edge);
    edge.target.edges.delete(edge);
  }
  /** Tira o nó e as arestas dele; os membros de um grupo ficam soltos. Devolve as arestas que saíram. */
  removeNode(node: MapNode): MapEdge[] {
    const gone = [...node.edges];
    gone.forEach((e) => this.removeEdge(e));
    node.children.forEach((c) => {
      c.parent = null;
    });
    node.parent?.children.delete(node);
    this.nodes.delete(node.id);
    return gone;
  }
  setParent(node: MapNode, parent: MapNode | null) {
    if (node.parent === parent) return false;
    node.parent?.children.delete(node);
    node.parent = parent;
    parent?.children.add(node);
    return true;
  }

  /** Caixa de um grupo aberto: os membros e uma margem. */
  groupBox(group: MapNode): Box | null {
    const box = emptyBox();
    for (const c of group.children) if (!c.has("ausente")) grow(box, c, c.half.x + GROUP_PAD, c.half.y + GROUP_PAD);
    return box.x1 <= box.x2 ? box : null;
  }
}

export const emptyBox = (): Box => ({ x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
export function grow(box: Box, at: Pos, rx: number, ry = rx) {
  box.x1 = Math.min(box.x1, at.x - rx);
  box.y1 = Math.min(box.y1, at.y - ry);
  box.x2 = Math.max(box.x2, at.x + rx);
  box.y2 = Math.max(box.y2, at.y + ry);
}

// ------------------------------------------------------------------ traçado das arestas

export type Curve = "automatico" | "retas" | "suaves" | "curvas";

/** Desvio do ponto de controle em relação à reta, no plano do grafo; positivo para a esquerda de quem vai à ponta. */
export function bend(e: MapEdge, style: Curve, many: boolean): number {
  if (e.source === e.target || e.has("ponte") || style === "retas" || (style === "automatico" && many && !e.has("agregada"))) return 0;
  const siblings = [...e.source.edges].filter((o) => !o.overlay && (o.source === e.target || o.target === e.target)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const i = Math.max(0, siblings.indexOf(e));
  // o lado não depende do sentido: ida e volta não caem uma em cima da outra
  const dir = e.source.id <= e.target.id ? 1 : -1;
  if (style === "automatico") {
    // a sugestão corre ao lado da relação que ela corrige
    if (e.overlay) return dir * (siblings.length + 1) * 20;
    return dir * (i - (siblings.length - 1) / 2) * 40;
  }
  const smooth = style === "suaves";
  const length = Math.hypot(e.target.x - e.source.x, e.target.y - e.source.y);
  const base = Math.max(smooth ? 12 : 30, Math.min(smooth ? 48 : 120, length * (smooth ? 0.07 : 0.18)));
  const at = e.overlay ? siblings.length : i;
  return dir * (at % 2 ? -1 : 1) * (base + Math.floor(at / 2) * (smooth ? 24 : 48));
}

/** Ponto da aresta em `t` (0 a 1), pela mesma curva que a GPU desenha. */
export function along(e: MapEdge, offset: number, t: number): Pos {
  const { source: a, target: b } = e;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const cx = (a.x + b.x) / 2 + (dy / length) * offset;
  const cy = (a.y + b.y) / 2 - (dx / length) * offset;
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y };
}

// ------------------------------------------------------------------ o que está sob o ponteiro

/** Nó sob o ponto, com folga `slack`; entre vários, o de centro mais perto. */
export function nodeAt(els: Elements, p: Pos, slack: number): MapNode | null {
  let best: MapNode | null = null;
  let distance = Infinity;
  for (const n of els.nodes.values()) {
    if (n.group || n.has("ausente")) continue;
    const dx = Math.abs(p.x - n.x);
    const dy = Math.abs(p.y - n.y);
    const { x: hx, y: hy } = n.half;
    if (dx > hx + slack || dy > hy + slack) continue;
    const d = Math.hypot(dx, dy);
    // um nó cabe no círculo, com um pouco dos cantos das formas quadradas
    if (n.kind === "n" && d > hx * 1.12 + slack) continue;
    if (d < distance) {
      distance = d;
      best = n;
    }
  }
  return best;
}

/** Aresta a até `reach` do ponto; entre várias, a mais perto. `offset` dá o desvio da curva de cada uma. */
export function edgeAt(els: Elements, p: Pos, reach: number, offset: (e: MapEdge) => number): MapEdge | null {
  let best: MapEdge | null = null;
  let distance = Infinity;
  for (const e of els.edges.values()) {
    if (e.overlay || e.has("ausente") || e.source.has("ausente") || e.target.has("ausente")) continue;
    const off = offset(e);
    const room = reach + e.data.width / 2;
    const pad = room + Math.abs(off) / 2;
    const { source: a, target: b } = e;
    if (p.x < Math.min(a.x, b.x) - pad || p.x > Math.max(a.x, b.x) + pad || p.y < Math.min(a.y, b.y) - pad || p.y > Math.max(a.y, b.y) + pad) continue;
    const steps = off ? 16 : 1;
    let from: Pos = a;
    for (let i = 1; i <= steps; i++) {
      const to = i === steps ? b : along(e, off, i / steps);
      const vx = to.x - from.x;
      const vy = to.y - from.y;
      const t = Math.max(0, Math.min(1, ((p.x - from.x) * vx + (p.y - from.y) * vy) / (vx * vx + vy * vy || 1)));
      const d = Math.hypot(p.x - from.x - vx * t, p.y - from.y - vy * t);
      if (d <= room && d < distance) {
        distance = d;
        best = e;
      }
      from = to;
    }
  }
  return best;
}

/** Grupo aberto cuja caixa contém o ponto. */
export function groupAt(els: Elements, p: Pos): MapNode | null {
  for (const n of els.nodes.values()) {
    if (!n.group) continue;
    const b = els.groupBox(n);
    if (b && p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2) return n;
  }
  return null;
}

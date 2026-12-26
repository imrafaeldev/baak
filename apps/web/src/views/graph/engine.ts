// Motor do grafo: UM mapa por montagem da tela, sincronizado por diferença. Ele decide; o desenho é da placa de vídeo.
// - `map/elements.ts` guarda nós, grupos e arestas; `map/look.ts` diz a aparência de cada estado; `map/renderer.ts`
//   desenha com o Sigma; `map/gestures.ts` reconhece toque, arraste, pinça e roda; `map/names.ts` escolhe os nomes.
// - `render(view, …)` adiciona, remove e atualiza só o que mudou (assinatura por elemento); filtros, lentes e
//   agrupamentos nunca recriam o mapa.
// - Layout determinístico: forças (forces.ts, no worker quando o grafo é grande), empacotamento de grupos, por domínio e
//   bússola. As posições e os nós fixados ficam guardados por chave (agrupamento|layout|repulsão) neste navegador
//   (positions.ts); nó novo entra em espiral perto dos vizinhos e só ele se acomoda.
// - Classes de estado por diferença (`applyClasses`), nomes sem um cobrir o outro, pulso, câmera, nó mais próximo (toque
//   tolerante) e vizinho na direção (setas).
// Nada disso passa pelo React: o motor chama os `handlers`, e quem desenha por quadro (minimapa, fundo, barra flutuante)
// assina `onViewport`.
import { relationLabel } from "../../i18n";
import { graphFont } from "../../fonts";
import { cssToken, TYPE_SHAPE } from "../../theme";
import { compass } from "./compass";
import { type ForceInput, settle, start } from "./forces";
import type { LayoutFrame, LayoutJob } from "./layout.worker";
import { concentric, layered, type Placed } from "./map/arrange";
import { along, bend, type Box, edgeAt, type EdgeData, Elements, emptyBox, groupAt, grow, MapEdge, MapNode, nodeAt, type NodeData, type NodeKind, type Pos } from "./map/elements";
import { listen, type Target } from "./map/gestures";
import { MOBILE_LEGIBLE_ZOOM, placeEdgeNames, placeNames, type View } from "./map/names";
import { MapRenderer } from "./map/renderer";
import {
  bandOf,
  categoryOf,
  CATEGORY_ARROW,
  CATEGORY_TOKEN,
  domainOf,
  type GraphIndex,
  type GraphView,
  health,
  lensActive,
  localForces,
  NO_DOMAIN,
  pack,
  shortLabel,
  typeToken,
} from "./model";
import { loadLayout, saveLayout } from "./positions";
import type { EdgeStyle, GraphState } from "./state";

export const MANY = 800;
/** até aqui o layout cabe num quadro da tela; acima, vai para o worker */
const SYNC = 160;
/** até aqui as trocas de estado são graduais; acima, valem na hora */
const LIVELY = { wide: 1500, mobile: 600, slow: 250 };
/** espera antes de esmaecer o resto em volta do nó sob o cursor */
const HOVER_FADE = 90;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
/** Zoom máximo de um enquadramento: de mais perto, poucos nós viram um cartaz. */
const FIT_ZOOM = 1.6;
/** diâmetro pelas ligações: a raiz separa 5 de 25 e também 25 de 250; sem ícone, o celular parte de menos */
const DIAMETER = { base: 16, step: 6, max: 84 };
const MOBILE_DIAMETER = { base: 10, step: 6.8, max: 84 };
const diameter = (degree: number, mobile: boolean) => {
  const d = mobile ? MOBILE_DIAMETER : DIAMETER;
  return Math.min(d.max, d.base + d.step * Math.sqrt(Math.max(1, degree)));
};
/** o nome acompanha o nó, em passo mais curto: até 1,6 vez */
const nameScale = (degree: number) => 1 + 0.6 * Math.min(1, Math.sqrt(degree) / 8);
/** altura das duas linhas de controles sobre o mapa no celular */
const MOBILE_CHROME = 116;
/** alcance do toque e do cursor em volta de um nó e de uma aresta, na tela */
const TOUCH_RADIUS = 24;
const REACH = { touch: { node: 8, edge: 24 }, mouse: { node: 2, edge: 8 } };
/** afastamento de um grupo recolhido em relação aos vizinhos */
const COLLAPSED_RADIUS = 28;

// ------------------------------------------------------------------ utilidades determinísticas

export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hex(c: string): [number, number, number] | null {
  const m = c.trim().match(/^#([0-9a-f]{3,8})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((x) => x + x).join("");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Mistura `b` sobre `a` na proporção `t` (cores do tema em hexadecimal). */
export function mix(a: string, b: string, t: number): string {
  const x = hex(a);
  const y = hex(b);
  if (!x || !y) return b;
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

// ------------------------------------------------------------------ cores do tema

export interface Tokens {
  sup0: string;
  sup1: string;
  sup2: string;
  sup3: string;
  text: string;
  text2: string;
  text3: string;
  border: string;
  edge: string;
  grid: string;
  gridStrong: string;
  violet: string;
  st: Record<string, string>;
  est: Record<string, string>;
  aggregated: string;
  font: string;
  get: (token: string) => string;
}

function readTokens(): Tokens {
  const cache = new Map<string, string>();
  const get = (t: string) => {
    if (!cache.has(t)) cache.set(t, cssToken(t));
    return cache.get(t)!;
  };
  return {
    sup0: get("--sup-0"),
    sup1: get("--sup-1"),
    sup2: get("--sup-2"),
    sup3: get("--sup-3"),
    text: get("--texto"),
    text2: get("--texto-2"),
    text3: get("--texto-3"),
    border: get("--borda-forte"),
    edge: get("--aresta"),
    grid: get("--grade"),
    gridStrong: get("--grade-forte"),
    violet: get("--violeta"),
    st: { active: get("--st-ativo"), expired: get("--st-vencido"), suspect: get("--st-suspeito"), obsolete: get("--st-obsoleto") },
    est: {
      selection: get("--est-selecao"),
      path: get("--est-caminho"),
      impact: get("--est-impacto"),
      search: get("--est-busca"),
      out: get("--est-saida"),
      in: get("--est-entrada"),
      hover: get("--est-hover"),
      canvas: get("--est-canvas"),
    },
    aggregated: get("--cat-agregada"),
    font: graphFont(),
    get,
  };
}

export const domainToken = (domains: string[], id?: string) => {
  const i = id && id !== NO_DOMAIN ? domains.indexOf(id) : -1;
  return i < 0 ? "--dom-nenhum" : `--dom-${(i % 8) + 1}`;
};

// ------------------------------------------------------------------ tipos públicos

export interface HoverInfo {
  kind: "node" | "edge";
  id: string;
  /** posição na tela, relativa ao contêiner */
  x: number;
  y: number;
}

export interface EngineHandlers {
  tap: (id: string | null) => void;
  dblTap: (id: string) => void;
  hold: (id: string) => void;
  hover: (info: HoverInfo | null) => void;
  pinned: (id: string) => void;
  /** o mapa acabou de se acomodar; `densest`: no celular, a câmera foi para a região mais conectada */
  settled: (densest: boolean) => void;
}

export interface EngineOptions {
  edgeStyle: EdgeStyle;
  reducedMotion: boolean;
  mobile: boolean;
  /** onde guardar as posições (conta e projeto); vazio não guarda */
  scope: string;
  onRenderFallback?: () => void;
}

export interface RenderOptions {
  /** refaz o layout do zero e solta os nós fixados */
  force?: boolean;
  /** o grafo inteiro já chegou: o mapa salvo pode esquecer nós que não existem mais */
  complete?: boolean;
  /** cor dos nós que casam com as buscas coloridas (id → token) */
  paint?: Map<string, string> | null;
}

export interface RenderResult {
  first: boolean;
  /** no celular, o primeiro enquadramento ficou ilegível e a câmera foi para a região mais conectada */
  densest: boolean;
}

interface NodeDef {
  kind: NodeKind;
  data: NodeData;
  classes: string;
  parent?: string;
  sig: string;
}
interface EdgeDef {
  source: string;
  target: string;
  data: EdgeData;
  classes: string;
  sig: string;
}
/** caminho da câmera até o alvo; `anchor` mantém um ponto da tela parado enquanto aproxima */
interface CameraMove {
  zoom: [number, number];
  pan: [Pos, Pos];
  anchor: Pos | null;
  start: number;
  duration: number;
  ease: (t: number) => number;
  frame: number;
}
const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const out = (t: number) => 1 - (1 - t) ** 3;

// ------------------------------------------------------------------ motor

export class GraphEngine {
  readonly els = new Elements();
  private renderer: MapRenderer;
  private zoom = 1;
  private pan: Pos = { x: 0, y: 0 };
  private size = { width: 0, height: 0 };
  private move: CameraMove | null = null;
  /** nós a caminho de um lugar novo */
  private gliding: { nodes: { n: MapNode; from: Pos; to: Pos }[]; start: number; frame: number } | null = null;
  private dead = false;
  private handlers: EngineHandlers;
  private opts: EngineOptions;
  private tokens: Tokens;
  private epoch = 0;
  private idx: GraphIndex | null = null;
  view: GraphView | null = null;
  private byKey = new Map<string, Map<string, Pos>>();
  private positions = new Map<string, Pos>();
  private key: string | null = null;
  private fitted = new Set<string>();
  private hierRoot: string | null = null;
  private pinsByKey = new Map<string, Set<string>>();
  pinnedIds = new Set<string>();
  private paint: Map<string, string> | null = null;
  private complete = false;
  /** a câmera acompanha o mapa inteiro até alguém mexer nela */
  private following = true;
  /** o que a câmera enquadra ao abrir, no lugar do mapa inteiro: os nós do Trabalho ativo */
  private preferred: string[] = [];
  private worker: Worker | null = null;
  private settlingNow: { job: number; ids: string[]; key: string; first: boolean; quiet: boolean; movable: Set<string> | null; view: GraphView; state: GraphState } | null = null;
  private job = 0;
  private absent = new Set<string>();
  private recent = new Set<string>();
  private saveTimer = 0;
  private fadeTimer = 0;
  private shape: Pick<GraphState, "layout" | "group"> | null = null;
  private grabbed: Pos | null = null;
  private pull: { n: MapNode; from: Pos; follow: { n: MapNode; from: Pos; weight: number }[]; frame: number; free: boolean } | null = null;
  private fills = new Map<string, string>();
  private labelFrame = 0;
  private labelTimer = 0;
  private hoverTimer = 0;
  private viewportListeners = new Set<() => void>();
  private tapListeners = new Set<() => void>();
  private viewportFrame = 0;
  private lastPathPulse = "";
  private holdAt = 0;
  private resizeObserver: ResizeObserver;
  private stopListening: () => void;

  constructor(
    readonly stage: HTMLElement,
    handlers: EngineHandlers,
    opts: EngineOptions,
  ) {
    this.handlers = handlers;
    this.opts = opts;
    this.tokens = readTokens();
    this.measure();
    this.renderer = new MapRenderer(stage, this.els, { palette: this.tokens, font: this.tokens.font, mobile: opts.mobile, curve: opts.edgeStyle, many: false, animate: !opts.reducedMotion }, opts.onRenderFallback);
    this.renderer.setView(this.zoom, this.pan);
    this.stopListening = this.listen();
    // painéis redimensionados ou recolhidos mudam o tamanho do palco
    this.resizeObserver = new ResizeObserver(() => {
      this.measure();
      this.renderer.resize();
      this.viewportChanged();
    });
    this.resizeObserver.observe(stage);
    // legível fora do desenho (testes e diagnóstico): o mapa vivo no elemento do palco
    (stage as HTMLElement & { graphEngine?: GraphEngine }).graphEngine = this;
  }

  /** Outra tela cobre o mapa: posições e estados seguem em dia, e o desenho espera. */
  cover(covered: boolean) {
    this.renderer.cover(covered);
  }

  setHandlers(h: EngineHandlers) {
    this.handlers = h;
  }

  get many() {
    return (this.idx?.graph.nodes.length ?? 0) > MANY;
  }
  /** Poucos elementos à vista: dá para animar cada um. */
  private get lively() {
    return !this.opts.reducedMotion && this.els.nodes.size <= (this.renderer.slow ? LIVELY.slow : this.opts.mobile ? LIVELY.mobile : LIVELY.wide);
  }
  private measure() {
    this.size = { width: this.stage.clientWidth, height: this.stage.clientHeight };
  }

  // -------------------------------------------------------------- coordenadas

  private toModel(p: Pos): Pos {
    return { x: (p.x - this.pan.x) / this.zoom, y: (p.y - this.pan.y) / this.zoom };
  }
  private toScreen(p: Pos): Pos {
    return { x: p.x * this.zoom + this.pan.x, y: p.y * this.zoom + this.pan.y };
  }
  /** Parte do plano do grafo à vista. */
  extent(): Box {
    const a = this.toModel({ x: 0, y: 0 });
    const b = this.toModel({ x: this.size.width, y: this.size.height });
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  private bend = (e: MapEdge) => bend(e, this.opts.edgeStyle, this.many);
  /** Lugar do elemento na tela: o centro do nó ou o meio da aresta. */
  screenPosition(id: string): Pos | null {
    const e = this.els.get(id);
    if (!e) return null;
    if (e instanceof MapEdge) return this.toScreen(along(e, this.bend(e), 0.5));
    const b = e.group ? this.els.groupBox(e) : null;
    return this.toScreen(b ? { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 } : e);
  }
  position(id: string): Pos | null {
    const n = this.els.nodes.get(id);
    return n ? { x: n.x, y: n.y } : null;
  }
  /** O que está desenhado de um elemento (testes e diagnóstico). */
  look(id: string) {
    return this.renderer.look(id);
  }

  // -------------------------------------------------------------- eventos

  /** O que há sob um ponto da tela: nó, depois aresta, depois a caixa de um grupo. */
  private target(p: Pos, touch: boolean): Target {
    const q = this.toModel(p);
    const reach = touch ? REACH.touch : REACH.mouse;
    return nodeAt(this.els, q, reach.node / this.zoom) ?? edgeAt(this.els, q, reach.edge / this.zoom, this.bend) ?? groupAt(this.els, q);
  }

  private listen() {
    return listen(this.stage, {
      at: (p, touch) => this.target(p, touch),
      // qualquer interação direta interrompe a câmera
      start: () => {
        this.stopCamera();
        this.clearHover();
      },
      tap: (target, p, touch) => {
        this.tapListeners.forEach((l) => l());
        // um toque logo após segurar (menu do nó) não seleciona de novo
        if (target instanceof MapNode && Date.now() - this.holdAt < 400) return;
        const onNode = target instanceof MapNode;
        if (this.opts.mobile && (onNode ? touch : !target) && this.tolerantTap(p, onNode)) return;
        this.handlers.tap(target?.id ?? null);
      },
      doubleTap: (target) => {
        if (target instanceof MapNode) this.handlers.dblTap(target.id);
      },
      hold: (target) => {
        if (!this.opts.mobile || !(target instanceof MapNode) || target.group) return false;
        this.holdAt = Date.now();
        this.handlers.hold(target.id);
        return true;
      },
      grab: (n) => {
        this.finishGlide();
        this.grabbed = { x: n.x, y: n.y };
      },
      drag: (n, dx, dy) => {
        if (this.grabbed) this.startPull(n, this.grabbed);
        this.grabbed = null;
        const moved = n.group ? [...n.children] : [n];
        for (const m of moved) {
          m.x += dx / this.zoom;
          m.y += dy / this.zoom;
        }
        this.shift(moved);
        this.pullNeighbors();
      },
      drop: (n) => this.dropped(n),
      pan: (dx, dy) => this.panBy(dx, dy),
      zoom: (p, factor, eased) => {
        this.following = false;
        if (eased && !this.opts.reducedMotion) this.zoomAt(p, factor, 140);
        else this.setView(...this.zoomed(p, this.zoom * factor));
      },
      over: (target) => this.pointed(target),
    });
  }

  private dropped(n: MapNode) {
    this.grabbed = null;
    if (this.pull) this.pull.free = true;
    this.pullNeighbors();
    this.following = false;
    const moved = n.group ? [...n.children] : [n];
    for (const m of moved) this.positions.set(m.id, { x: m.x, y: m.y });
    this.scheduleSave();
    if (n.group) return;
    this.pinnedIds.add(n.id);
    this.handlers.pinned(n.id);
  }

  private pointed(target: Target) {
    for (const n of this.els.nodes.values()) {
      n.toggle("hover", false);
      n.toggle("hover-grupo", false);
    }
    for (const e of this.els.edges.values()) e.toggle("hover-aresta", false);
    this.clearHover();
    if (target instanceof MapNode) {
      target.toggle(target.group ? "hover-grupo" : "hover", true);
      if (!target.group) {
        if (this.lively) for (const e of target.edges) if (!e.overlay) e.toggle("hover-aresta", true);
        this.scheduleHover("node", target.id);
      }
    } else if (target) {
      target.toggle("hover-aresta", true);
      this.scheduleHover("edge", target.id);
    }
    this.fadeAround(target instanceof MapNode && !target.group && this.lively ? target : null);
    this.renderer.paint();
  }

  private scheduleHover(kind: "node" | "edge", id: string) {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = window.setTimeout(() => {
      const p = this.screenPosition(id);
      if (p && !this.dead) this.handlers.hover({ kind, id, ...p });
    }, 300);
  }

  private clearHover() {
    clearTimeout(this.hoverTimer);
    this.handlers.hover(null);
  }

  /** Com o cursor num nó, o resto recua e a vizinhança fica; numa seleção ou análise, o destaque dela manda. */
  private fadeAround(n: MapNode | null) {
    clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(
      () => {
        if (this.dead) return;
        const busy = !n || this.els.nodes.get(n.id) !== n || this.pull || this.els.all().some((e) => e.has("esmaecido"));
        const near = busy ? null : new Set<MapNode | MapEdge>([n, ...n.neighbors(), ...n.edges]);
        for (const e of this.els.all()) e.toggle("hover-fora", !!near && !near.has(e) && !(e instanceof MapNode && e.group) && !(e instanceof MapEdge && e.overlay));
        this.renderer.paint();
      },
      n ? HOVER_FADE : 40,
    );
  }

  // -------------------------------------------------------------- arrastar com elasticidade

  /** Os vizinhos seguem o nó arrastado: a folha vai quase junto; quem tem muitas outras ligações fica no lugar. */
  private startPull(n: MapNode, from: Pos) {
    this.fadeAround(null);
    if (n.group) return;
    this.stopSettling();
    cancelAnimationFrame(this.pull?.frame ?? 0);
    this.pull = null;
    if (!this.free || !this.lively) return;
    const follow = [...n.neighbors()]
      .filter((v) => !v.group && !this.pinnedIds.has(v.id))
      .map((v) => ({ n: v, from: { x: v.x, y: v.y }, weight: 0.9 / Math.sqrt(v.degree) }))
      .filter((v) => v.weight >= 0.25);
    this.pull = { n, from, follow, frame: 0, free: false };
  }

  private pullNeighbors() {
    const pull = this.pull;
    if (!pull || pull.frame) return;
    const alive = (n: MapNode) => this.els.nodes.get(n.id) === n;
    const step = () => {
      pull.frame = 0;
      if (this.pull !== pull || !alive(pull.n)) return;
      let far = 0;
      for (const v of pull.follow) {
        if (!alive(v.n)) continue;
        const dx = v.from.x + (pull.n.x - pull.from.x) * v.weight - v.n.x;
        const dy = v.from.y + (pull.n.y - pull.from.y) * v.weight - v.n.y;
        far = Math.max(far, Math.abs(dx), Math.abs(dy));
        v.n.x += dx * 0.3;
        v.n.y += dy * 0.3;
      }
      if (pull.follow.length) this.shift(pull.follow.map((v) => v.n));
      if (far > 0.5) {
        pull.frame = requestAnimationFrame(step);
        return;
      }
      if (!pull.free) return;
      this.pull = null;
      if (!far && !pull.follow.length) return;
      const moved = new Set(pull.follow.filter((v) => alive(v.n)).map((v) => v.n.id));
      this.removeOverlap(this.els.places(), moved, 1);
      for (const id of moved) this.positions.set(id, this.position(id)!);
      this.shift(null);
      this.scheduleSave();
    };
    pull.frame = requestAnimationFrame(step);
  }

  /** Avisa quem desenha por quadro (minimapa, fundo, barra flutuante); no máximo uma vez por quadro. */
  onViewport(cb: () => void): () => void {
    this.viewportListeners.add(cb);
    return () => this.viewportListeners.delete(cb);
  }
  /** Avisa de qualquer toque no mapa, em nó, relação ou fundo. */
  onTap(cb: () => void): () => void {
    this.tapListeners.add(cb);
    return () => this.tapListeners.delete(cb);
  }

  private viewportChanged() {
    if (this.viewportFrame) return;
    clearTimeout(this.labelTimer);
    cancelAnimationFrame(this.labelFrame);
    this.labelFrame = 0;
    // os nomes são escolhidos de novo quando a câmera para
    this.labelTimer = window.setTimeout(() => this.scheduleLabels(), 120);
    this.viewportFrame = requestAnimationFrame(() => {
      this.viewportFrame = 0;
      this.viewportListeners.forEach((l) => l());
    });
  }

  /** Nós mudaram de lugar: leva ao desenho. `around` limita as curvas refeitas; `null` refaz todas. */
  private shift(around: Iterable<MapNode> | null) {
    this.renderer.moved(around);
    this.viewportChanged();
  }

  /** Toque no celular "quase em cima" de um nó: seleciona o mais próximo; num aglomerado, aproxima. */
  private tolerantTap(p: Pos, onNode = false): boolean {
    const z = this.zoom;
    if (onNode && z >= MOBILE_LEGIBLE_ZOOM) return false;
    let nearby = 0;
    let closest: string | undefined;
    let distance = TOUCH_RADIUS;
    for (const n of this.els.places()) {
      if (n.has("ausente")) continue;
      const q = this.toScreen(n);
      const d = Math.hypot(q.x - p.x, q.y - p.y) - n.half.x * z;
      if (d <= TOUCH_RADIUS * 2) nearby++;
      if (d <= distance) {
        distance = d;
        closest = n.id;
      }
    }
    if (z < MOBILE_LEGIBLE_ZOOM && nearby >= 4) {
      this.zoomAt(p, Math.max(2.5, (MOBILE_LEGIBLE_ZOOM + 0.2) / z));
      return true;
    }
    if (onNode || !closest) return false;
    this.handlers.tap(closest);
    return true;
  }

  // -------------------------------------------------------------- opções e tema

  setOptions(opts: Partial<EngineOptions>) {
    const before = this.opts;
    this.opts = { ...this.opts, ...opts };
    if (before.edgeStyle === this.opts.edgeStyle && before.reducedMotion === this.opts.reducedMotion && before.mobile === this.opts.mobile) return;
    if (before.mobile !== this.opts.mobile) {
      // tamanho e cor dos nós mudam com a tela: a próxima sincronização regrava todos
      this.epoch++;
      if (!this.opts.mobile) for (const n of this.els.nodes.values()) n.name = null;
      this.scheduleLabels();
    }
    this.renderer.setOptions({ curve: this.opts.edgeStyle, mobile: this.opts.mobile, animate: this.lively });
    this.renderer.paint();
  }

  /** Troca de tema ou de fonte: relê os tokens e regrava a aparência dos elementos. */
  retheme() {
    this.tokens = readTokens();
    this.epoch++;
    this.fills.clear();
    this.renderer.setOptions({ palette: this.tokens, font: this.tokens.font, animate: false });
    this.renderer.paint();
    this.renderer.setOptions({ animate: this.lively }, false);
  }

  get colors(): Tokens {
    return this.tokens;
  }

  // -------------------------------------------------------------- dados visuais

  private fill(base: string, strong: boolean) {
    const k = base + (strong ? "d" : "t");
    if (!this.fills.has(k)) this.fills.set(k, mix(this.tokens.sup2, base, strong ? 0.42 : 0.24));
    return this.fills.get(k)!;
  }

  /** Token da cor que o objeto tem no mapa agora: busca colorida, lente, domínio ou tipo. */
  colorToken(idx: GraphIndex, state: GraphState, id: string): string {
    const n = idx.nodes.get(id)!;
    const lens = lensActive(state.filters.lens) ? state.filters.lens : null;
    if (!lens && !this.paint && state.color === "dominio") return domainToken(idx.domains, domainOf(n));
    return this.paint?.get(id) || (lens && bandOf(idx, n, lens).token) || (this.paint ? "--texto-3" : typeToken(n.type));
  }

  private nodeDef(idx: GraphIndex, state: GraphState, id: string, label: string, extra: number, parent?: string): NodeDef {
    const T = this.tokens;
    const { mobile } = this.opts;
    const n = idx.nodes.get(id)!;
    const h = health(idx, n);
    const lens = lensActive(state.filters.lens) ? state.filters.lens : null;
    const band = lens ? bandOf(idx, n, lens) : null;
    const lensColor = band ? T.get(band.token) : "";
    const painted = this.paint?.get(id);
    // com buscas coloridas, o que não casa recua para o neutro; uma lente ligada continua valendo para ele
    const accent = painted ? T.get(painted) : lensColor || T.get(this.paint ? "--texto-3" : typeToken(n.type));
    const byDomain = !lens && !this.paint && state.color === "dominio";
    const base = byDomain ? T.get(domainToken(idx.domains, domainOf(n))) : accent;
    const degree = idx.degree.get(id) ?? 0;
    const risk = band?.risk ? lensColor : "";
    const data: NodeData = {
      title: n.title,
      label: shortLabel(label) + (extra ? ` (+${extra})` : ""),
      degree,
      type: n.type,
      shape: TYPE_SHAPE[n.type] ?? "ellipse",
      // no celular não há ícone: o tipo é a cor cheia e a forma, e a borda só fala quando há algo a revisar
      fill: mobile ? mix(T.sup2, base, 0.8) : painted ? mix(T.sup2, base, 0.68) : this.fill(base, byDomain || !!lens),
      tint: painted ? T.text : accent,
      badge: h.badge === "expired" ? T.st.expired : h.badge ? T.st.suspect : "",
      canvas: idx.canvasesOf.has(id) ? T.est.canvas : "",
      risk,
      border: mobile && h.status === "active" ? base : T.st[h.status],
      borderWidth: mobile ? 2 : 1.5 + (n.cycle.level ?? 0) * 1.3,
      borderStyle: h.status === "suspect" ? "dashed" : h.status === "obsolete" ? "dotted" : "solid",
      size: diameter(degree, mobile),
      nameScale: nameScale(degree),
      opacity: h.status === "obsolete" ? 0.45 : 1,
    };
    const classes = [STATUS_CLASS[h.status], h.high ? "alto-grau" : "", h.critical ? "critico" : "", risk ? "risco-lente" : ""].filter(Boolean).join(" ");
    const { type, fill, tint, badge, canvas, border, borderWidth, borderStyle, size } = data;
    return { kind: "n", data, classes, parent, sig: [data.label, type, fill, tint, badge, canvas, risk, border, borderWidth, borderStyle, size, classes, this.epoch].join("\u0001") };
  }

  private defs(idx: GraphIndex, view: GraphView, state: GraphState): { nodes: Map<string, NodeDef>; edges: Map<string, EdgeDef> } {
    const T = this.tokens;
    const nodes = new Map<string, NodeDef>();
    const edges = new Map<string, EdgeDef>();
    for (const v of view.nodes) {
      if (v.kind === "node") nodes.set(v.id, this.nodeDef(idx, state, v.id, v.label, v.extra, v.parent));
      else {
        const collapsed = v.kind === "group-collapsed";
        const label = collapsed ? shortLabel(v.label, 22) : v.label;
        nodes.set(v.id, { kind: collapsed ? "gc" : "g", classes: collapsed ? "grupo-colapsado" : "grupo", data: { label, title: v.label, degree: v.members ?? 0 }, sig: v.label });
      }
    }
    for (const e of view.edges) {
      if (e.edge) {
        const a = e.edge;
        const cat = categoryOf(a.type);
        const data: EdgeData = {
          typeLabel: relationLabel(a.type),
          color: T.get(CATEGORY_TOKEN[cat]),
          arrow: CATEGORY_ARROW[cat],
          width: 0.6 + a.proximity * 1.6,
          widthHi: 1.2 + a.proximity * 2.6,
          prox: a.proximity,
        };
        const classes = STATUS_CLASS[idx.status.get(a.id) ?? "active"] + (e.interGroup ? " inter-grupo" : "");
        edges.set(a.id, { source: a.from, target: a.to, data, classes, sig: [data.width, data.color, classes, this.epoch].join("|") });
      } else if (e.aggregated) {
        const g = e.aggregated;
        const w = Math.min(4, Math.log2(1 + g.real.length));
        const count = `${g.real.length}×`;
        edges.set(g.id, {
          source: g.from,
          target: g.to,
          classes: "agregada",
          data: { typeLabel: count, aggLabel: count, color: T.aggregated, arrow: "triangle", width: 1 + w, widthHi: 1.5 + w, prox: 0.5 },
          sig: [g.real.length, g.real[0], this.epoch].join("|"),
        });
      }
    }
    return { nodes, edges };
  }

  // -------------------------------------------------------------- sincronização incremental

  /** Leva a visão aos elementos por diferença. Devolve quantos entraram ou saíram. */
  private sync({ nodes, edges }: ReturnType<GraphEngine["defs"]>): number {
    const { els } = this;
    let changed = 0;
    for (const n of [...els.nodes.values()]) if (nodes.get(n.id)?.kind !== n.kind) changed += 1 + els.removeNode(n).length;
    for (const e of [...els.edges.values()]) {
      const d = edges.get(e.id);
      if (e.overlay || (d && d.source === e.source.id && d.target === e.target.id)) continue;
      els.removeEdge(e);
      changed++;
    }
    // grupos antes dos membros; na mesma ordem sempre, para o mesmo mapa ter o mesmo desenho
    const ordered = [...nodes].sort((a, b) => Number(a[1].kind === "n") - Number(b[1].kind === "n") || (a[0] < b[0] ? -1 : 1));
    for (const [id, d] of ordered) {
      let n = els.nodes.get(id);
      if (!n) {
        n = els.addNode(new MapNode(id, d.kind, d.data));
        Object.assign(n, this.positions.get(id));
        changed++;
      }
      if (els.setParent(n, (d.parent && els.nodes.get(d.parent)) || null)) n.dirty = true;
      if (n.sig === d.sig) continue;
      n.data = d.data;
      n.rebase(d.classes);
      n.sig = d.sig;
    }
    for (const [id, d] of [...edges].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      let e = els.edges.get(id);
      if (!e) {
        const source = els.nodes.get(d.source);
        const target = els.nodes.get(d.target);
        if (!source || !target) continue;
        e = els.addEdge(new MapEdge(id, source, target, d.data));
        changed++;
      }
      if (e.sig === d.sig) continue;
      e.data = d.data;
      e.rebase(d.classes);
      e.sig = d.sig;
    }
    this.drawSuggestion();
    if (this.absent.size) {
      this.diffClass("ausente", this.absent);
      this.diffClass("recem", this.recent);
    }
    return changed;
  }

  // -------------------------------------------------------------- layout

  private radius(n: MapNode) {
    if (n.kind === "gc") return COLLAPSED_RADIUS;
    // a folga cresce com o nó: em volta de um grande sobra espaço para ele se destacar e para o nome dele
    return n.size / 2 + 22 + Math.max(0, n.size - 40) * 0.4;
  }

  /** Pós-passe determinístico: distância mínima entre pares próximos (× repInter entre grupos diferentes). */
  private removeOverlap(nodes: MapNode[], movable: Set<string> | null, gap: number, groupKey?: (id: string) => string, repInter = 1) {
    const list = [...nodes].sort((a, b) => (a.id < b.id ? -1 : 1));
    const g = groupKey && repInter > 1 ? new Map(list.map((n) => [n.id, groupKey(n.id)])) : null;
    const p = new Map(list.map((n) => [n.id, { x: n.x, y: n.y }]));
    const r = new Map(list.map((n) => [n.id, this.radius(n) * gap]));
    // a célula cobre o maior par possível: só as vizinhas são conferidas
    const cell = Math.max(64 * Math.max(gap, repInter), 2 * Math.max(0, ...r.values()) * repInter);
    for (let it = 0; it < 120; it++) {
      const grid = new Map<string, string[]>();
      for (const n of list) {
        const q = p.get(n.id)!;
        const k = `${Math.floor(q.x / cell)},${Math.floor(q.y / cell)}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(n.id);
      }
      let moved = false;
      for (const { id } of list) {
        const a = p.get(id)!;
        const cx = Math.floor(a.x / cell);
        const cy = Math.floor(a.y / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++)
          for (let gy = cy - 1; gy <= cy + 1; gy++) {
            for (const oid of grid.get(`${gx},${gy}`) ?? []) {
              if (oid <= id) continue;
              const b = p.get(oid)!;
              const min = (r.get(id)! + r.get(oid)!) * (g && g.get(id) !== g.get(oid) ? repInter : 1);
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              let d = Math.hypot(dx, dy);
              if (d >= min) continue;
              const ma = !movable || movable.has(id);
              const mb = !movable || movable.has(oid);
              if (!ma && !mb) continue;
              if (d < 0.01) {
                const ang = ((hash32(id + oid) % 360) * Math.PI) / 180;
                dx = Math.cos(ang);
                dy = Math.sin(ang);
                d = 1;
              }
              const push = min - d + 0.5;
              const ux = dx / d;
              const uy = dy / d;
              const share = ma && mb ? 0.5 : 1;
              if (ma) {
                a.x -= ux * push * share;
                a.y -= uy * push * share;
              }
              if (mb) {
                b.x += ux * push * share;
                b.y += uy * push * share;
              }
              moved = true;
            }
          }
      }
      if (!moved) break;
    }
    for (const n of nodes) if (!movable || movable.has(n.id)) Object.assign(n, p.get(n.id));
  }

  private fullLayout(view: GraphView, state: GraphState) {
    const idx = this.idx!;
    const rep = state.rep;
    const slack = 1 + (rep - 1) * 0.45;
    const nodes = this.els.places();
    const groupKey = (id: string) => view.groupOf.get(id) ?? idx.nodes.get(id)?.domain ?? NO_DOMAIN;
    const placed = (): Placed[] => nodes.map((n) => ({ id: n.id, size: n.half.x * 2, degree: idx.degree.get(n.id) ?? n.data.degree }));
    const put = (at: Map<string, Pos>) => nodes.forEach((n) => Object.assign(n, at.get(n.id) ?? { x: 0, y: 0 }));
    if (state.layout === "concentrico") put(concentric(placed(), 14 * rep, 0.9 * slack));
    else if (state.layout === "hierarquico") {
      const links = [...this.els.edges.values()].filter((e) => !e.overlay).map((e) => ({ source: e.source.id, target: e.target.id }));
      let roots = this.hierRoot && this.els.nodes.has(this.hierRoot) ? [this.hierRoot] : [];
      if (!roots.length) {
        const pointed = new Set(links.filter((l) => l.source !== l.target).map((l) => l.target));
        roots = nodes.map((n) => n.id).filter((id) => !pointed.has(id)).sort();
      }
      put(layered(placed(), links, roots, 26, 1.15 * slack));
    } else if (state.layout === "dominio") {
      this.layoutByDomain(nodes, rep);
    } else if (state.layout === "bussola" && view.local?.hops) {
      // as regiões já reservam lugar para cada nó: afastar daqui tiraria alguém do lado certo
      put(compass(idx, view, view.local.root, slack).at);
      return;
    } else {
      this.layoutGrouped(nodes, view, state);
      return;
    }
    this.removeOverlap(nodes, null, slack, state.repInter > 1 ? groupKey : undefined, state.repInter);
  }

  /** Agrupado + forças: cada grupo vira um bloco compacto (forças locais) e os blocos são empacotados em fileiras. */
  private layoutGrouped(nodes: MapNode[], view: GraphView, state: GraphState) {
    const slack = 1 + (state.rep - 1) * 0.45;
    const byBlock = new Map<string, MapNode[]>();
    for (const n of nodes) {
      const g = n.parent?.id ?? n.id;
      if (!byBlock.has(g)) byBlock.set(g, []);
      byBlock.get(g)!.push(n);
    }
    const boxes: { id: string; w: number; h: number }[] = [];
    const blocks: { g: string; members: MapNode[]; x1: number; y1: number }[] = [];
    for (const [g, members] of [...byBlock].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const ids = new Set(members.map((n) => n.id));
      const inner = view.realEdges.filter((e) => ids.has(e.from) && ids.has(e.to));
      const pos = localForces([...ids], inner, 80 * slack);
      for (const n of members) Object.assign(n, pos.get(n.id));
      if (members.length > 1) this.removeOverlap(members, null, slack);
      const box = emptyBox();
      for (const n of members) grow(box, n, n.kind === "gc" ? 34 : this.radius(n));
      if (view.groups.has(g) && members[0].parent) {
        box.x1 -= 26;
        box.x2 += 26;
        box.y1 -= 44;
        box.y2 += 26;
      }
      boxes.push({ id: g, w: box.x2 - box.x1, h: box.y2 - box.y1 });
      blocks.push({ g, members, x1: box.x1, y1: box.y1 });
    }
    const place = pack(boxes, 70 * state.repInter, this.size.width / Math.max(1, this.size.height) || 1.6);
    for (const b of blocks) {
      const l = place.get(b.g)!;
      for (const n of b.members) {
        n.x += l.x - b.x1;
        n.y += l.y - b.y1;
      }
    }
  }

  /** Uma célula de grade por domínio (ordem do vocabulário, sem domínio por último), anéis por grau dentro. */
  private layoutByDomain(nodes: MapNode[], rep: number) {
    const idx = this.idx!;
    const slack = 1 + (rep - 1) * 0.45;
    const order = [...idx.domains, NO_DOMAIN];
    const by = new Map<string, MapNode[]>(order.map((d) => [d, []]));
    for (const n of nodes) {
      const domain = idx.nodes.get(n.id)?.domain;
      by.get(domain && by.has(domain) ? domain : NO_DOMAIN)!.push(n);
    }
    const cells = order.filter((d) => by.get(d)!.length);
    if (!cells.length) return;
    const cols = Math.max(1, Math.ceil(Math.sqrt(cells.length)));
    const radiusOf = (q: number) => 60 + Math.sqrt(q) * 70;
    const size = (Math.max(...cells.map((d) => radiusOf(by.get(d)!.length))) * 2 + 90) * slack;
    cells.forEach((d, i) => {
      const cx = (i % cols) * size;
      const cy = Math.floor(i / cols) * size;
      const list = by.get(d)!.sort((a, b) => (idx.degree.get(b.id) ?? 0) - (idx.degree.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1));
      Object.assign(list[0], { x: cx, y: cy });
      let at = 1;
      let ring = 1;
      while (at < list.length) {
        const r = ring * 90 * slack;
        const cap = Math.max(6, Math.floor((2 * Math.PI * r) / 80));
        const q = Math.min(cap, list.length - at);
        for (let k = 0; k < q; k++) {
          const a = (2 * Math.PI * k) / q + ring * 0.4;
          Object.assign(list[at + k], { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
        }
        at += q;
        ring++;
      }
    });
  }

  /** Muitos nós de uma vez brotam de um vizinho já no mapa (ou do lugar próprio); as forças abrem espaço em seguida. */
  private sprout(missing: MapNode[], view: GraphView, state: GraphState) {
    const idx = this.idx!;
    const at = new Map(this.positions);
    let wait = missing;
    for (let pass = 0; pass < 4 && at.size && wait.length; pass++) {
      const next: MapNode[] = [];
      for (const n of wait) {
        const from = [...n.neighbors()].find((v) => !v.group && at.has(v.id));
        if (!from) {
          next.push(n);
          continue;
        }
        const h = hash32(n.id);
        const a = ((h % 360) * Math.PI) / 180;
        const p = at.get(from.id)!;
        const r = 40 + (h % 97);
        at.set(n.id, { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
      }
      wait = next;
    }
    const order = new Map(idx.domains.map((d, i) => [d, i]));
    for (const n of wait) at.set(n.id, start(n.id, order.get(idx.nodes.get(n.id)?.domain ?? "") ?? -1, view.local ? 1 : idx.domains.length + 1, view.nodes.length, state.rep));
    for (const n of missing) this.settleAt(n, at.get(n.id)!);
  }
  private settleAt(n: MapNode, { x, y }: Pos) {
    Object.assign(n, { x, y });
    this.positions.set(n.id, { x, y });
  }

  /** Nós novos perto dos vizinhos já posicionados (espiral áurea até achar lugar livre). */
  private incremental(missing: MapNode[], nodes: MapNode[], view: GraphView) {
    const pos = this.positions;
    const taken = new Map<string, { x: number; y: number; r: number }[]>();
    const reg = (x: number, y: number, r: number) => {
      const k = `${Math.floor(x / 64)},${Math.floor(y / 64)}`;
      if (!taken.has(k)) taken.set(k, []);
      taken.get(k)!.push({ x, y, r });
    };
    const widest = Math.max(0, ...nodes.map((n) => this.radius(n)));
    const free = (x: number, y: number, r: number) => {
      const reach = r + widest;
      for (let gx = Math.floor((x - reach) / 64); gx <= Math.floor((x + reach) / 64); gx++)
        for (let gy = Math.floor((y - reach) / 64); gy <= Math.floor((y + reach) / 64); gy++)
          for (const o of taken.get(`${gx},${gy}`) ?? []) if (Math.hypot(o.x - x, o.y - y) < o.r + r) return false;
      return true;
    };
    const missingSet = new Set(missing);
    const bb = emptyBox();
    for (const n of nodes) {
      const p = pos.get(n.id);
      if (missingSet.has(n) || !p) continue;
      reg(p.x, p.y, this.radius(n));
      grow(bb, n, n.half.x, n.half.y);
    }
    const center = { x: (bb.x1 + bb.x2) / 2 || 0, y: (bb.y1 + bb.y2) / 2 || 0 };
    for (const n of [...missing].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const near = view.groups.get(n.id)?.members ?? [...n.neighbors()].map((v) => v.id);
      const ps = near.flatMap((id) => pos.get(id) ?? []);
      const base = ps.length ? { x: ps.reduce((s, q) => s + q.x, 0) / ps.length, y: ps.reduce((s, q) => s + q.y, 0) / ps.length } : center;
      const r = this.radius(n);
      let p = base;
      for (let k = 0; k < 400; k++) {
        const ang = k * 2.399963;
        const rad = k === 0 ? 0 : 22 * Math.sqrt(k);
        p = { x: base.x + rad * Math.cos(ang), y: base.y + rad * Math.sin(ang) };
        if (free(p.x, p.y, r)) break;
      }
      this.settleAt(n, p);
      reg(p.x, p.y, r);
    }
  }

  /** Layout livre: forças, sem grupos (o único em que o mapa se acomoda e os vizinhos seguem o arraste). */
  private get free() {
    return !!this.shape && (this.shape.layout === "forcas" || (this.shape.layout === "bussola" && !this.view?.local?.hops)) && this.shape.group === "nenhum";
  }

  private forceInput(nodes: MapNode[], view: GraphView, state: GraphState, movable: Set<string> | null, alpha: number): ForceInput {
    const idx = this.idx!;
    const order = new Map(idx.domains.map((d, i) => [d, i]));
    return {
      alpha,
      repulsion: state.rep,
      sectors: view.local ? 1 : idx.domains.length + 1,
      nodes: nodes.map((n) => {
        const { id } = n;
        const root = view.local?.root === id;
        const at = root ? { x: 0, y: 0 } : this.positions.get(id);
        return {
          id,
          r: this.radius(n),
          sector: view.local ? -1 : (order.get(idx.nodes.get(id)?.domain ?? "") ?? -1),
          fixed: root || this.pinnedIds.has(id) || (!!movable && !movable.has(id)),
          ...at,
        };
      }),
      links: view.edges.map((e) => ({ source: e.source, target: e.target, proximity: e.edge?.proximity ?? 0.5 })),
    };
  }

  /** Acomoda pelas forças: na hora, se couber num quadro; senão no worker, com o mapa se arrumando à vista. */
  private settleForces(nodes: MapNode[], view: GraphView, state: GraphState, opts: { movable: Set<string> | null; alpha: number; first: boolean; quiet: boolean }) {
    const input = this.forceInput(nodes, view, state, opts.movable, opts.alpha);
    const worker = nodes.length > SYNC ? this.layoutWorker() : null;
    if (!worker) {
      const at = settle(input);
      for (const n of nodes) Object.assign(n, at.get(n.id));
      this.tidy(nodes, view, state, opts.movable);
      return;
    }
    // sem placa de vídeo, cada passo de um mapa grande seria um desenho inteiro: ele vai direto ao lugar final
    const quiet = opts.quiet || this.opts.reducedMotion || (this.renderer.slow && !this.lively);
    this.settlingNow = { job: ++this.job, ids: input.nodes.map((n) => n.id), key: this.key!, first: opts.first, quiet, movable: opts.movable, view, state };
    this.mark("acomodando");
    worker.postMessage({ job: this.job, input, quiet } satisfies LayoutJob);
  }

  /** Um worker por acomodação: parar é encerrá-lo, sem esperar a conta antiga. */
  private layoutWorker(): Worker | null {
    this.worker?.terminate();
    this.worker = null;
    if (typeof Worker === "undefined") return null;
    try {
      this.worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return null;
    }
    this.worker.onmessage = (e: MessageEvent<LayoutFrame>) => this.showFrame(e.data);
    this.worker.onerror = () => {
      const now = this.settlingNow;
      if (!now) return;
      // sem worker (bloqueado ou sem o arquivo): a mesma conta na tela, uma vez
      this.worker?.terminate();
      this.worker = null;
      const at = settle(this.forceInput(this.els.places(), now.view, now.state, null, 1));
      const flat = new Float32Array(now.ids.length * 2);
      now.ids.forEach((id, i) => flat.set([at.get(id)?.x ?? 0, at.get(id)?.y ?? 0], i * 2));
      this.showFrame({ job: now.job, at: flat, last: true });
    };
    return this.worker;
  }

  private showFrame({ job, at, last }: LayoutFrame) {
    const now = this.settlingNow;
    if (!now || now.job !== job || this.dead) return;
    const from = last && now.quiet ? this.currentPositions() : null;
    now.ids.forEach((id, i) => {
      const n = this.els.nodes.get(id);
      if (n) Object.assign(n, { x: at[i * 2], y: at[i * 2 + 1] });
    });
    if (!last) {
      this.shift([]);
      if (this.following) this.follow(at);
      return;
    }
    this.settlingNow = null;
    this.worker?.terminate();
    this.worker = null;
    const nodes = this.els.places();
    this.tidy(nodes, now.view, now.state, now.movable);
    this.remember(nodes);
    this.scheduleSave();
    const densest = this.following ? this.frameAll(!from) : false;
    if (!from || !this.glide(from)) this.shift(null);
    this.mark("pronto");
    this.handlers.settled(densest);
  }

  /** Para a acomodação onde ela está: o que se vê vira o lugar de cada nó. */
  private stopSettling() {
    const now = this.settlingNow;
    if (!now) return;
    this.settlingNow = null;
    this.worker?.terminate();
    this.worker = null;
    this.mark("pronto");
    // nada chegou a ser mostrado neste layout: ele recomeça do zero na próxima vez
    if (now.quiet && now.first) this.byKey.get(now.key)?.clear();
    // só quem estava na conta: quem chegou no meio dela ainda não tem lugar
    else if (now.key === this.key) this.remember(now.ids.flatMap((id) => this.els.nodes.get(id) ?? []));
  }

  /** Estado do layout legível fora do desenho (testes, diagnóstico e o panorama, que espera o mapa parar). */
  private mark(state: "acomodando" | "pronto") {
    this.stage.dataset.layout = state;
  }

  /** Separa o que ainda se sobrepõe; grupos diferentes ficam mais longe quando a pessoa pede. */
  private tidy(nodes: MapNode[], view: GraphView, state: GraphState, movable: Set<string> | null) {
    const free = new Set(nodes.map((n) => n.id).filter((id) => !this.pinnedIds.has(id) && (!movable || movable.has(id))));
    const groupKey = (id: string) => view.groupOf.get(id) ?? this.idx!.nodes.get(id)?.domain ?? NO_DOMAIN;
    this.removeOverlap(nodes, free, 1 + (state.rep - 1) * 0.45, state.repInter > 1 ? groupKey : undefined, state.repInter);
  }

  private currentPositions(): Map<string, Pos> {
    return new Map(this.els.places().map((n) => [n.id, { x: n.x, y: n.y }]));
  }
  private remember(nodes: MapNode[]) {
    for (const n of nodes) this.positions.set(n.id, { x: n.x, y: n.y });
  }

  /** Leva cada nó de onde estava até o lugar novo, para dar para acompanhar a mudança. Devolve se há o que levar. */
  private glide(from: Map<string, Pos>): boolean {
    this.finishGlide();
    if (!this.lively) return false;
    const nodes = this.els.places().flatMap((n) => {
      const f = from.get(n.id);
      return f && Math.hypot(f.x - n.x, f.y - n.y) > 0.5 ? [{ n, from: f, to: { x: n.x, y: n.y } }] : [];
    });
    if (!nodes.length) return false;
    const glide = { nodes, start: performance.now(), frame: 0 };
    this.gliding = glide;
    const step = () => {
      const t = Math.min(1, (performance.now() - glide.start) / 500);
      if (t >= 1) {
        this.finishGlide();
        return;
      }
      const k = inOut(t);
      for (const g of nodes) Object.assign(g.n, { x: g.from.x + (g.to.x - g.from.x) * k, y: g.from.y + (g.to.y - g.from.y) * k });
      this.shift([]);
      glide.frame = requestAnimationFrame(step);
    };
    step();
    return true;
  }
  private finishGlide() {
    const glide = this.gliding;
    if (!glide) return;
    cancelAnimationFrame(glide.frame);
    this.gliding = null;
    for (const g of glide.nodes) Object.assign(g.n, g.to);
    this.shift(null);
  }
  /** Os nós ainda estão a caminho do lugar deles. */
  get moving() {
    return !!this.gliding || !!this.settlingNow || !!this.move;
  }

  private runLayout(force: boolean, quiet: boolean, view: GraphView, state: GraphState): boolean {
    const nodes = this.els.places();
    if (!nodes.length) return false;
    if (force) {
      this.stopSettling();
      this.positions.clear();
      this.pinnedIds.clear();
    }
    const missing = nodes.filter((n) => !this.positions.has(n.id));
    if (!missing.length) return false;
    const first = missing.length === nodes.length;
    const most = first || (missing.length >= 20 && missing.length > nodes.length * 0.3);
    if (this.settlingNow) {
      if (!most) {
        // o mapa ainda se acomoda: quem chegou espera a vez perto dos vizinhos
        this.incremental(missing, nodes, view);
        return false;
      }
      this.stopSettling();
      return this.runLayout(false, quiet, view, state);
    }
    if (this.free) {
      if (most) {
        if (!first || !quiet) this.sprout(missing, view, state);
        this.settleForces(nodes, view, state, { movable: null, alpha: first ? 1 : 0.9, first, quiet: first && quiet });
      } else {
        this.incremental(missing, nodes, view);
        // poucos nós novos: os outros ficam exatamente onde estavam
        if (missing.length > 3) this.settleForces(nodes, view, state, { movable: new Set(missing.map((n) => n.id)), alpha: 0.5, first: false, quiet: false });
      }
    } else if (most) {
      const kept = [...this.pinnedIds].flatMap((id) => (this.positions.has(id) ? [[id, this.positions.get(id)!] as const] : []));
      this.fullLayout(view, state);
      for (const [id, p] of kept) Object.assign(this.els.nodes.get(id) ?? {}, p);
    } else this.incremental(missing, nodes, view);
    if (!this.settlingNow) this.mark("pronto");
    this.remember(nodes);
    this.scheduleSave();
    return first;
  }

  layoutKey(state: GraphState, view = this.view) {
    return (
      (view?.local ? `perto:${view.local.scope ?? ""}${view.local.root}:${view.local.hops}|` : "") +
      `${state.group}|${state.layout === "bussola" && !view?.local?.hops ? "forcas" : state.layout}` +
      (state.layout === "hierarquico" ? `|${this.hierRoot ?? ""}` : "") +
      (state.rep !== 1 ? `|rep${state.rep}` : "") +
      (state.repInter !== 1 ? `|repi${state.repInter}` : "")
    );
  }

  /** O recorte em volta de um nó e a hierarquia a partir dele se refazem na hora: só o mapa do projeto é guardado. */
  private storable(key: string) {
    return !!this.opts.scope && !key.startsWith("perto:") && !key.includes("|hierarquico|");
  }

  private scheduleSave() {
    if (this.saveTimer || !this.key || !this.storable(this.key)) return;
    this.saveTimer = window.setTimeout(() => this.saveNow(), 500);
  }

  /** Guarda o mapa neste navegador (já parado: no meio da acomodação não há o que guardar). */
  saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    const key = this.key;
    if (!key || !this.storable(key) || this.settlingNow || !this.positions.size) return;
    if (this.complete && this.idx) {
      const { nodes } = this.idx;
      for (const id of this.positions.keys()) if (!nodes.has(id) && !this.view?.groups.has(id)) this.positions.delete(id);
      for (const id of this.pinnedIds) if (!nodes.has(id)) this.pinnedIds.delete(id);
    }
    saveLayout(this.opts.scope, key, { at: this.positions, pinned: this.pinnedIds });
  }

  /** Posições e nós fixados deste layout: os da tela ou, na primeira vez, os guardados neste navegador. */
  private openKey(key: string) {
    const old = this.key;
    if (old !== key) {
      this.stopSettling();
      if (this.saveTimer) this.saveNow();
      if (old?.startsWith("perto:")) {
        this.byKey.delete(old);
        this.fitted.delete(old);
      }
    }
    this.key = key;
    if (!this.byKey.has(key)) {
      const saved = this.storable(key) ? loadLayout(this.opts.scope, key) : null;
      this.byKey.set(key, saved?.at ?? new Map());
      this.pinsByKey.set(key, saved?.pinned ?? new Set());
    }
    this.positions = this.byKey.get(key)!;
    this.pinnedIds = this.pinsByKey.get(key)!;
  }

  /** Sincroniza a visão, posiciona o que faltar e enquadra na primeira vez de cada chave de layout. */
  render(idx: GraphIndex, view: GraphView, state: GraphState, opts: RenderOptions = {}): RenderResult {
    const force = !!opts.force;
    const growing = this.idx?.graph.revision === idx.graph.revision && this.idx.graph.nodes.length < idx.graph.nodes.length;
    const manyBefore = this.many;
    this.idx = idx;
    this.complete = opts.complete !== false;
    this.paint = opts.paint ?? null;
    this.view = view;
    this.shape = { layout: state.layout, group: state.group };
    if (!this.settlingNow) this.mark("pronto");
    if (state.layout === "hierarquico") {
      if (this.hierRoot === null || force) this.hierRoot = state.sel || "";
    } else this.hierRoot = null;
    const key = this.layoutKey(state, view);
    const changedKey = this.key !== null && this.key !== key;
    this.openKey(key);
    this.finishGlide();
    const before = changedKey || force ? this.currentPositions() : null;
    const changed = this.sync(this.defs(idx, view, state));
    if (manyBefore !== this.many) this.renderer.setOptions({ many: this.many });
    this.renderer.setOptions({ animate: this.lively }, false);
    if (changedKey) for (const n of this.els.places()) Object.assign(n, this.positions.get(n.id));
    const missing = this.els.places().some((n) => !this.positions.has(n.id));
    const first = this.runLayout(force, !!before?.size, view, state);
    let densest = false;
    if (this.els.nodes.size && (force || !this.fitted.has(key))) {
      this.fitted.add(key);
      this.following = true;
      // com a conta no worker, enquadrar agora mostraria o lugar antigo: a câmera vai no fim
      if (!this.settlingNow?.quiet) densest = this.frameAll(false);
    } else if (growing && this.following && !this.settlingNow) densest = this.frameAll(true);
    this.renderer.paint();
    if (changed || missing || force || changedKey) {
      if (!before || this.settlingNow || !this.glide(before)) this.shift(null);
    }
    this.viewportChanged();
    this.scheduleLabels();
    return { first, densest };
  }

  // -------------------------------------------------------------- sugestão de tipo

  private suggestion: { edge: string; label: string } | null = null;

  /** Mostra (ou tira, com `null`) a sugestão de tipo da relação selecionada; ela não é um elemento do grafo. */
  showSuggestion(s: { edge: string; label: string } | null) {
    this.suggestion = s;
    this.drawSuggestion();
    this.renderer.paint();
  }

  private bridges: { from: string; to: string }[] = [];

  /** Ligações que a pessoa está avaliando (tracejadas, fora do grafo); a lista vazia as tira. */
  showBridges(pairs: { from: string; to: string }[]) {
    this.bridges = pairs;
    this.drawSuggestion();
    this.renderer.paint();
  }

  private drawSuggestion() {
    const { els } = this;
    for (const e of [...els.edges.values()]) if (e.overlay) els.removeEdge(e);
    const draw = (id: string, source: MapNode, target: MapNode, name: string, label?: string) => {
      const e = new MapEdge(id, source, target, { color: "", arrow: "", width: 1.5, widthHi: 1.5, prox: 0, typeLabel: "", label }, true);
      e.toggle(name, true);
      els.addEdge(e);
    };
    this.bridges.forEach(({ from, to }, i) => {
      const a = els.nodes.get(from);
      const b = els.nodes.get(to);
      if (a && b) draw(`__ponte__:${i}`, a, b, "ponte");
    });
    const s = this.suggestion;
    const edge = s && els.edges.get(s.edge);
    // legível fora do desenho (testes e diagnóstico): qual sugestão está à vista
    this.stage.dataset.sugestao = edge ? s.label : "";
    if (edge) draw(`__sug__:${edge.id}`, edge.source, edge.target, "sugestao", s.label);
  }

  // -------------------------------------------------------------- classes de estado

  private diffClass(name: string, ids: Set<string>) {
    for (const e of this.els.all()) e.toggle(name, ids.has(e.id));
  }
  private count(name: string) {
    let n = 0;
    for (const e of this.els.nodes.values()) if (e.has(name)) n++;
    return String(n);
  }

  /** Aplica as classes de estado por diferença; com `keep`, o resto esmaece. */
  applyClasses(classes: Record<string, Set<string>>, keep: Set<string> | null, selected: string) {
    for (const [name, ids] of Object.entries(classes)) this.diffClass(name, ids);
    for (const e of this.els.all()) {
      e.toggle("esmaecido", !!keep && !keep.has(e.id) && !(e instanceof MapNode ? e.group : e.overlay));
      e.select(e.id === selected);
    }
    // contagens legíveis fora do desenho (testes e diagnóstico): nós esmaecidos e destacados pelo Trabalho
    const { dataset } = this.stage;
    dataset.esmaecidos = this.count("esmaecido");
    dataset.trabalho = this.count("trabalho-no");
    dataset.consulta = this.count("consulta-no");
    this.renderer.paint();
    this.scheduleLabels();
  }

  /** Pulso único no caminho novo, escalonado por salto. */
  pulsePath(edgeIds: string[]) {
    const key = edgeIds.join(">");
    if (key === this.lastPathPulse) return;
    this.lastPathPulse = key;
    if (!this.lively) return;
    edgeIds.forEach((id, i) => this.renderer.pulse([id], 0.75, 450 - 60 * Math.min(edgeIds.length, 4), 60 * i));
  }

  /** Pulso nas conexões do nó em foco (sem mover nós nem zoom). */
  pulseFocus(id: string) {
    const n = this.els.nodes.get(id);
    if (n && this.lively) this.renderer.pulse([...n.edges].map((e) => e.id), 0.6, 450, 0);
  }

  // -------------------------------------------------------------- nomes

  scheduleLabels() {
    clearTimeout(this.labelTimer);
    if (this.labelFrame) return;
    this.labelFrame = requestAnimationFrame(() => {
      this.labelFrame = 0;
      if (!this.dead) this.updateLabels();
    });
  }

  private updateLabels() {
    const { mobile } = this.opts;
    const view: View = { zoom: this.zoom, pan: this.pan, ...this.size };
    const local = this.view?.local;
    const nodes = [...this.els.nodes.values()];
    const { font, shown } = placeNames(this.els, view, { mobile, community: local?.hops === 0, root: local?.root, anySelected: this.els.all().some((e) => e.selected) });
    for (const n of nodes) {
      if (n.kind !== "n") continue;
      const side = shown.get(n);
      n.toggle("sem-rotulo", !side);
      if (!side || !mobile) continue;
      const size = font * (n.data.nameScale ?? 1);
      if (n.name?.side === side && Math.abs(n.name.size - size) < 0.01) continue;
      n.name = { size, side };
      n.dirty = true;
    }
    const named = placeEdgeNames(this.els, view, this.bend);
    for (const e of this.els.edges.values()) e.toggle("rot-tipo", named.has(e));
    this.renderer.paint();
  }

  // -------------------------------------------------------------- câmera

  camera() {
    return { pan: { ...this.pan }, zoom: this.zoom };
  }

  private setView(zoom: number, pan: Pos) {
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.pan = pan;
    this.renderer.setView(this.zoom, pan);
    this.viewportChanged();
  }
  /** Câmera em `level` com o ponto `p` da tela parado. */
  private zoomed(p: Pos, level: number): [number, Pos] {
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, level));
    const k = zoom / this.zoom;
    return [zoom, { x: p.x - (p.x - this.pan.x) * k, y: p.y - (p.y - this.pan.y) * k }];
  }
  private stopCamera() {
    if (this.move) cancelAnimationFrame(this.move.frame);
    this.move = null;
  }

  private animateTo(target: { zoom: number; pan: Pos }, duration = 350, anchor: Pos | null = null, ease = inOut) {
    this.stopCamera();
    if (this.opts.reducedMotion) {
      this.setView(target.zoom, target.pan);
      return;
    }
    const move: CameraMove = { zoom: [this.zoom, target.zoom], pan: [this.pan, target.pan], anchor, start: performance.now(), duration, ease, frame: 0 };
    this.move = move;
    const step = () => {
      const t = Math.min(1, (performance.now() - move.start) / duration);
      const k = ease(t);
      if (t >= 1) this.move = null;
      if (anchor) this.setView(...this.zoomed(anchor, move.zoom[0] * (move.zoom[1] / move.zoom[0]) ** k));
      else {
        const [a, b] = move.pan;
        this.setView(move.zoom[0] + (move.zoom[1] - move.zoom[0]) * k, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
      }
      if (t < 1) move.frame = requestAnimationFrame(step);
    };
    move.frame = requestAnimationFrame(step);
  }

  /** Parte do palco que nada cobre: prévia ou folha no celular, painel de análise ao lado e barra do tempo embaixo. */
  private uncovered() {
    const container = this.stage;
    const area = { ...this.size };
    const at = container.getBoundingClientRect();
    const near = container.closest(".grafo");
    const below = this.opts.mobile
      ? [near?.querySelector(".previa-no") ?? document.querySelector(".folha.metade"), near?.querySelector(".barra-tempo"), near?.querySelector(".analise"), near?.querySelector(".cores-mapa")]
      : [near?.querySelector(".barra-tempo")];
    for (const el of below) {
      const box = el?.getBoundingClientRect();
      if (box?.height) area.height = Math.min(area.height, box.top - at.top);
    }
    const beside = this.opts.mobile ? null : near?.querySelector(".invest-tools");
    if (beside) area.width = Math.min(area.width, beside.getBoundingClientRect().left - at.left);
    // coberto quase todo, melhor enquadrar como se nada cobrisse do que espremer o mapa
    if (area.width < 160) area.width = this.size.width;
    if (area.height < 120) area.height = this.size.height;
    return area;
  }

  /** Caixa a enquadrar. No celular o nome tem tamanho fixo na tela: contá-lo afastaria a câmera e ele cresceria de novo. */
  private boxOf(list: Iterable<MapNode | MapEdge>): Box {
    const bb = emptyBox();
    // no meio de uma mudança de lugar vale o destino: medir em trânsito deixaria o mapa fora do centro
    const going = new Map(this.gliding?.nodes.map((g) => [g.n, g.to]));
    for (const e of list) {
      if (e.has("ausente")) continue;
      if (e instanceof MapEdge) {
        grow(bb, along(e, this.bend(e), 0.5), 2);
        for (const n of [e.source, e.target]) grow(bb, going.get(n) ?? n, 2);
        continue;
      }
      if (e.group) {
        const b = this.els.groupBox(e);
        if (b) grow(bb, { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }, (b.x2 - b.x1) / 2, (b.y2 - b.y1) / 2 + 32);
        continue;
      }
      const p = going.get(e) ?? e;
      grow(bb, p, e.half.x + 4, e.half.y + 4);
      if (this.opts.mobile || e.kind === "gc" || e.has("sem-rotulo")) continue;
      const scale = e.data.nameScale ?? 1;
      grow(bb, { x: p.x, y: p.y + e.half.y + 4 + 7 * scale }, (e.data.label.length * 5.4 * scale) / 2, 7 * scale);
    }
    return bb;
  }

  /** Câmera que centra a caixa na área descoberta; com `padding`, também escolhe o zoom em que ela cabe. */
  private frame(bb: Box, padding: number | null, zoom = this.zoom) {
    const { width, height: free } = this.uncovered();
    // comunidade aberta no celular: tudo dela cabe abaixo dos controles do alto do palco
    const top = this.opts.mobile && this.view?.local?.hops === 0 && free > 2 * MOBILE_CHROME ? MOBILE_CHROME : 0;
    const height = free - top;
    if (padding !== null) zoom = Math.min(FIT_ZOOM, (width - 2 * padding) / Math.max(1, bb.x2 - bb.x1), (height - 2 * padding) / Math.max(1, bb.y2 - bb.y1));
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    return { zoom, pan: { x: (width - (bb.x1 + bb.x2) * zoom) / 2, y: top + (height - (bb.y1 + bb.y2) * zoom) / 2 } };
  }
  private show(frame: { zoom: number; pan: Pos }, animate: boolean) {
    if (animate) this.animateTo(frame, 300);
    else {
      this.stopCamera();
      this.setView(frame.zoom, frame.pan);
    }
  }

  /** Enquadramento do próprio mapa: a câmera segue acompanhando até alguém mexer nela. */
  private frameAll(animate: boolean) {
    const wanted = this.view?.local ? [] : this.preferred.flatMap((id) => this.els.nodes.get(id) ?? []);
    // uma vizinhança é pequena e a bússola só se entende inteira
    let densest = false;
    if (wanted.length) this.show(this.frame(this.boxOf(wanted), this.opts.mobile ? 24 : 120), animate);
    else densest = this.fitAll(this.opts.mobile && !this.view?.local, animate);
    this.following = true;
    return densest;
  }

  /** Durante a acomodação basta a caixa dos centros: medir cada nome por quadro custaria mais que o layout. */
  private follow(at: Float32Array) {
    const bb = emptyBox();
    for (let i = 0; i < at.length; i += 2) grow(bb, { x: at[i], y: at[i + 1] }, 30);
    this.show(this.frame(bb, 30), false);
  }

  /** Nós que abrem no centro da tela; não tira a câmera de quem já a moveu. */
  prefer(ids: string[]) {
    if (ids.join("|") === this.preferred.join("|")) return;
    this.preferred = ids;
    if (this.els.nodes.size) this.refit();
  }

  /** Um painel abriu ou fechou sobre o palco: enquadra de novo, a menos que a pessoa já tenha mexido na câmera. */
  refit() {
    if (this.following && !this.settlingNow) this.frameAll(true);
  }

  /** Câmera pedida de fora (volta de um canvas, visão anterior). */
  setCamera(vp: { zoom: number; pan: Pos }) {
    this.following = false;
    this.show(vp, false);
  }

  /** Caixa do mapa inteiro. No mapa numa data ela conta também com quem ainda não surgiu: reproduzir não move a câmera. */
  private whole() {
    const bb = this.boxOf(this.els.all());
    if (this.absent.size) for (const n of this.els.nodes.values()) if (n.has("ausente")) grow(bb, n, 30);
    return bb;
  }

  /** Enquadra tudo; no celular, sem deixar ilegível (vai à região mais conectada). Devolve se foi para a região. */
  fitAll(legible = false, animate = true): boolean {
    if (!this.els.nodes.size) return false;
    this.following = true;
    this.measure();
    let frame = this.frame(this.whole(), this.opts.mobile ? 24 : 40);
    const partial = this.opts.mobile && legible && frame.zoom < MOBILE_LEGIBLE_ZOOM;
    if (partial) {
      const hub = this.els.places().reduce((a, b) => (b.degree > a.degree ? b : a));
      frame = this.frame(this.boxOf([hub, ...hub.neighbors()].filter((n) => !n.group)), null, MOBILE_LEGIBLE_ZOOM);
    }
    this.show(frame, animate);
    return partial;
  }

  zoomBy(factor: number) {
    const { width, height } = this.uncovered();
    this.zoomAt({ x: width / 2, y: height / 2 }, factor);
  }

  private zoomAt(p: Pos, factor: number, duration = 180) {
    this.following = false;
    // passos seguidos somam sobre o destino do passo anterior, não sobre o meio do caminho
    const from = this.move?.anchor ? this.move.zoom[1] : this.zoom;
    const level = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from * factor));
    this.animateTo({ zoom: level, pan: this.zoomed(p, level)[1] }, duration, p, out);
  }

  /** Leva a câmera até os elementos (zoom mínimo 1,1 para um nó; `fit` enquadra o conjunto). */
  goTo(ids: string[], opts: { fit?: boolean; zoomMin?: number; padding?: number } = {}) {
    this.following = false;
    const list = ids.flatMap((id) => this.els.get(id) ?? []);
    if (!list.length) return;
    const zoom = Math.max(this.zoom, opts.zoomMin ?? 1.1);
    this.animateTo(this.frame(this.boxOf(list), opts.fit ? (opts.padding ?? (this.opts.mobile ? 24 : 70)) : null, zoom));
  }

  /** Centraliza a seleção (ou tudo) sem forçar zoom. */
  centerOn(id: string) {
    this.following = false;
    const one = this.els.get(id);
    if (!this.els.nodes.size) return;
    this.animateTo(this.frame(this.boxOf(one ? [one] : this.els.all()), null));
  }

  /** Centraliza num ponto do modelo sem mudar o zoom (minimapa). */
  centerAt(p: Pos) {
    this.setCamera({ zoom: this.zoom, pan: { x: this.size.width / 2 - p.x * this.zoom, y: this.size.height / 2 - p.y * this.zoom } });
  }

  panBy(dx: number, dy: number) {
    this.following = false;
    this.setView(this.zoom, { x: this.pan.x + dx, y: this.pan.y + dy });
  }

  /** Caixa do elemento na tela (relativa ao contêiner), para a barra flutuante. */
  renderedBox(id: string): Box | null {
    const e = this.els.get(id);
    if (!e || e.has("ausente")) return null;
    let bb = emptyBox();
    if (e instanceof MapEdge) {
      grow(bb, e.source, 0);
      grow(bb, e.target, 0);
      grow(bb, along(e, this.bend(e), 0.5), 0);
    } else if (e.group) bb = this.els.groupBox(e) ?? bb;
    else grow(bb, e, e.half.x, e.half.y);
    if (bb.x1 > bb.x2) return null;
    const a = this.toScreen({ x: bb.x1, y: bb.y1 });
    const b = this.toScreen({ x: bb.x2, y: bb.y2 });
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }

  /** Vizinho visível mais próximo na direção (setor de ±60°, custo distância × (1 + desvio/45°)). */
  neighborInDirection(id: string, dx: number, dy: number): string | null {
    const n = this.els.nodes.get(id);
    let best: string | null = null;
    let cost = Infinity;
    for (const v of n?.neighbors() ?? []) {
      if (v.group || v.has("ausente")) continue;
      const vx = v.x - n!.x;
      const vy = v.y - n!.y;
      const d = Math.hypot(vx, vy);
      if (d < 0.01) continue;
      const dev = (Math.acos(Math.max(-1, Math.min(1, (vx * dx + vy * dy) / d))) * 180) / Math.PI;
      if (dev > 60) continue;
      const k = d * (1 + dev / 45);
      if (k < cost || (k === cost && best && v.id < best)) {
        cost = k;
        best = v.id;
      }
    }
    return best;
  }

  /** O nó de maior grau dentro da visão (setas sem seleção). */
  mostConnectedInView(): string | null {
    const ext = this.extent();
    const list = this.els.places().filter((n) => !n.has("ausente") && n.x >= ext.x1 && n.x <= ext.x2 && n.y >= ext.y1 && n.y <= ext.y2);
    list.sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1));
    return list[0]?.id ?? null;
  }

  has(id: string) {
    return !!this.els.get(id);
  }

  unpin(id: string) {
    this.pinnedIds.delete(id);
    this.scheduleSave();
  }

  /** Mapa numa data: some o que ainda não existia, sem mover o resto; `recent` marca o que acabou de surgir. */
  showOnly(absent: Set<string>, recent: Set<string>) {
    this.absent = absent;
    this.recent = recent;
    this.diffClass("ausente", absent);
    this.diffClass("recem", recent);
    // uma linha some junto com as pontas dela
    for (const e of this.els.edges.values()) e.dirty = true;
    this.stage.dataset.ausentes = this.count("ausente");
    this.renderer.paint();
    this.scheduleLabels();
  }

  coordinates(): Map<string, Pos> {
    return this.currentPositions();
  }

  markInvestigation(ids: string[], changes: { id: string; kind: string }[]) {
    if (this.dead) return;
    this.diffClass("recorte-ia", new Set(ids));
    this.diffClass("rev-adicionado", new Set(changes.filter((c) => c.kind === "+").map((c) => c.id)));
    this.diffClass("rev-editado", new Set(changes.filter((c) => c.kind === "Δ").map((c) => c.id)));
    this.renderer.paint();
  }

  destroy() {
    if (this.saveTimer) this.saveNow();
    this.dead = true;
    this.worker?.terminate();
    this.settlingNow = null;
    this.pull = null;
    this.stopCamera();
    if (this.gliding) cancelAnimationFrame(this.gliding.frame);
    clearTimeout(this.fadeTimer);
    cancelAnimationFrame(this.labelFrame);
    cancelAnimationFrame(this.viewportFrame);
    clearTimeout(this.labelTimer);
    clearTimeout(this.hoverTimer);
    this.viewportListeners.clear();
    this.tapListeners.clear();
    this.resizeObserver.disconnect();
    this.stopListening();
    this.renderer.destroy();
  }
}

const STATUS_CLASS: Record<string, string> = { active: "ativo", expired: "vencido", suspect: "suspeito", obsolete: "obsoleto" };

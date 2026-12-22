// Motor do grafo: UMA instância do cytoscape por montagem da tela, sincronizada por diferença (render.js do viewer).
// - `render(view, …)` adiciona, remove e atualiza só o que mudou (assinatura por elemento), dentro de `cy.batch`;
//   filtros, lentes e agrupamentos nunca recriam a instância.
// - Layout determinístico: forças (forces.ts, no worker quando o grafo é grande), empacotamento de grupos, por domínio e
//   bússola. As posições e os nós fixados ficam guardados por chave (agrupamento|layout|repulsão) neste navegador
//   (positions.ts); nó novo entra em espiral perto dos vizinhos e só ele se acomoda.
// - Classes de estado por diferença (`applyClasses`), rótulos inteligentes com grade de colisão, ícones por tipo,
//   pulso, câmera, nó mais próximo (toque tolerante) e vizinho na direção (setas).
// Eventos do cytoscape não passam pelo React: o motor chama os `handlers`, e quem desenha por quadro (minimapa, fundo,
// barra flutuante) assina `onViewport`.
import cytoscape, { type Core, type EdgeSingular, type NodeSingular } from "cytoscape";
import { iconPaths, typeIcon } from "../../components/Icon";
import { relationLabel } from "../../i18n";
import { cssToken, TYPE_SHAPE } from "../../theme";
import { compass } from "./compass";
import { type ForceInput, settle, start } from "./forces";
import type { LayoutFrame, LayoutJob } from "./layout.worker";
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

// coleção genérica (nós, arestas ou os dois): os tipos do cytoscape não aceitam NodeCollection onde pedem Collection
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Collection = cytoscape.Collection<any, any>;
/** `updateStyle` existe nas coleções do cytoscape, mas falta nos tipos publicados. */
const restyle = (eles: unknown) => (eles as { updateStyle: () => void }).updateStyle();

export const MANY = 800;
/** até aqui o layout cabe num quadro da tela; acima, vai para o worker */
const SYNC = 160;
/** espera antes de esmaecer o resto em volta do nó sob o cursor */
const HOVER_FADE = 90;
/** Zoom máximo de um enquadramento: de mais perto, poucos nós viram um cartaz. */
const FIT_ZOOM = 1.6;
const MOBILE_LEGIBLE_ZOOM = 0.6;
/** nome do nó: tamanho no plano do grafo e, no celular, o menor tamanho na tela */
const LABEL_FONT = 10;
const MOBILE_LABEL = 11;
/** diâmetro pelas ligações: a raiz separa 5 de 25 e também 25 de 250; sem ícone, o celular parte de menos */
const DIAMETER = { base: 16, step: 6, max: 84 };
const MOBILE_DIAMETER = { base: 10, step: 6.8, max: 84 };
const diameter = (degree: number, mobile: boolean) => {
  const d = mobile ? MOBILE_DIAMETER : DIAMETER;
  return Math.min(d.max, d.base + d.step * Math.sqrt(Math.max(1, degree)));
};
/** o nome acompanha o nó, em passo mais curto: até 1,6 vez */
const nameScale = (degree: number) => 1 + 0.6 * Math.min(1, Math.sqrt(degree) / 8);
/** largura de uma linha do nome no celular, na escala de LABEL_FONT */
const MOBILE_LINE = 96;
/** lado do nó em que o nome fica */
type Side = "bottom" | "top" | "right" | "left";
const TEXT_SIDE: Record<Side, Record<string, string | number>> = {
  bottom: { "text-valign": "bottom", "text-halign": "center", "text-margin-x": 0, "text-margin-y": 4 },
  top: { "text-valign": "top", "text-halign": "center", "text-margin-x": 0, "text-margin-y": -4 },
  right: { "text-valign": "center", "text-halign": "right", "text-margin-x": 4, "text-margin-y": 0 },
  left: { "text-valign": "center", "text-halign": "left", "text-margin-x": -4, "text-margin-y": 0 },
};
/** daqui para cima o nome orienta mais do que um nó pequeno que ele cubra */
const HUB_SIZE = 40;
/** altura das duas linhas de controles sobre o mapa no celular */
const MOBILE_CHROME = 116;
const TOUCH_RADIUS = 24;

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
    // o cytoscape não aceita aspas nem system-ui em font-family
    font: "Helvetica Neue, Helvetica, Arial, sans-serif",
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

type Pos = { x: number; y: number };

interface ElementDef {
  group: "nodes" | "edges";
  kind: string;
  data: Record<string, unknown>;
  classes: string;
  parent?: string;
  sig: string;
}

// ------------------------------------------------------------------ motor

export class GraphEngine {
  readonly cy: Core;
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
  private pull: { id: string; from: Pos; follow: { n: NodeSingular; from: Pos; weight: number }[]; frame: number; free: boolean } | null = null;
  private recreated = 0;
  private icons = new Map<string, string>();
  private fills = new Map<string, string>();
  private labelFrame = 0;
  private labelTimer = 0;
  private hoverTimer = 0;
  private viewportListeners = new Set<() => void>();
  private viewportFrame = 0;
  private lastPathPulse = "";
  private holdAt = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, handlers: EngineHandlers, opts: EngineOptions, totalNodes: number) {
    this.handlers = handlers;
    this.opts = opts;
    this.tokens = readTokens();
    const largeGraph = totalNodes > MANY;
    this.cy = cytoscape({
      container,
      minZoom: 0.05,
      maxZoom: 4,
      wheelSensitivity: 0.3,
      hideEdgesOnViewport: largeGraph,
      textureOnViewport: largeGraph,
      // na tela densa do celular, 1 ponto por pixel borra nomes e ícones; o palco é pequeno e 2 bastam
      pixelRatio: largeGraph ? (opts.mobile ? Math.min(2, window.devicePixelRatio || 1) : 1) : undefined,
      style: this.style(),
      boxSelectionEnabled: false,
    });
    this.bind(container);
    // painéis redimensionados ou recolhidos mudam o tamanho do palco: o cytoscape precisa saber
    this.resizeObserver = new ResizeObserver(() => {
      this.cy.resize();
      this.viewportChanged();
    });
    this.resizeObserver.observe(container);
  }

  setHandlers(h: EngineHandlers) {
    this.handlers = h;
  }

  get many() {
    return (this.idx?.graph.nodes.length ?? 0) > MANY;
  }

  // -------------------------------------------------------------- eventos

  private bind(container: HTMLElement) {
    const cy = this.cy;
    cy.on("tap", "node", (e) => {
      // um toque logo após segurar (menu do nó) não seleciona de novo
      if (Date.now() - this.holdAt < 400) return;
      if (this.opts.mobile && e.originalEvent?.type.startsWith("touch") && this.tolerantTap(e.renderedPosition, true)) return;
      this.handlers.tap(e.target.id());
    });
    cy.on("tap", "edge", (e) => this.handlers.tap(e.target.id()));
    cy.on("tap", (e) => {
      if (e.target !== cy) return;
      if (this.opts.mobile && this.tolerantTap(e.renderedPosition)) return;
      this.handlers.tap(null);
    });
    cy.on("dbltap", "node", (e) => this.handlers.dblTap(e.target.id()));
    cy.on("taphold", "node", (e) => {
      if (!this.opts.mobile || e.target.isParent()) return;
      this.holdAt = Date.now();
      this.handlers.hold(e.target.id());
    });
    cy.on("mouseover", "node", (e) => {
      const n = e.target as NodeSingular;
      if (n.isParent()) {
        n.addClass("hover-grupo");
        return;
      }
      n.addClass("hover");
      if (cy.nodes().length <= MANY) {
        n.connectedEdges().addClass("hover-aresta");
        this.fadeAround(n);
      }
      this.scheduleHover("node", n);
    });
    cy.on("mouseout", "node", (e) => {
      (e.target as NodeSingular).removeClass("hover hover-grupo");
      cy.edges(".hover-aresta").removeClass("hover-aresta");
      this.fadeAround(null);
      this.clearHover();
    });
    cy.on("mouseover", "edge", (e) => {
      const ed = e.target as EdgeSingular;
      ed.addClass("hover-aresta");
      this.scheduleHover("edge", ed);
    });
    cy.on("mouseout", "edge", (e) => {
      (e.target as EdgeSingular).removeClass("hover-aresta");
      this.clearHover();
    });
    // qualquer interação direta interrompe a câmera
    cy.on("tapstart grab", () => {
      cy.stop();
      this.clearHover();
    });
    container.addEventListener("wheel", () => cy.stop(), { passive: true, capture: true });
    cy.on("dragpan scrollzoom pinchzoom", () => {
      this.following = false;
    });
    cy.on("grab", "node", (e) => {
      this.grabbed = { ...(e.target as NodeSingular).position() };
    });
    cy.on("drag", "node", (e) => {
      if (this.grabbed) this.startPull(e.target as NodeSingular, this.grabbed);
      this.grabbed = null;
      this.pullNeighbors();
    });
    cy.on("free", "node", () => {
      this.grabbed = null;
      if (this.pull) this.pull.free = true;
      this.pullNeighbors();
    });
    cy.on("dragfree", "node", (e) => {
      const n = e.target as NodeSingular;
      if (n.isParent()) return;
      this.positions.set(n.id(), { ...n.position() });
      this.pinnedIds.add(n.id());
      this.following = false;
      if (this.curved()) restyle(n.connectedEdges());
      this.scheduleSave();
      this.handlers.pinned(n.id());
    });
    cy.on("viewport", () => this.viewportChanged());
    cy.on("position", "node", () => this.viewportChanged());
  }

  private scheduleHover(kind: "node" | "edge", ele: NodeSingular | EdgeSingular) {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = window.setTimeout(() => {
      if (!ele.cy() || ele.removed()) return;
      const p = ele.isNode() ? (ele as NodeSingular).renderedPosition() : (ele as EdgeSingular).renderedMidpoint();
      this.handlers.hover({ kind, id: ele.id(), x: p.x, y: p.y });
    }, 300);
  }

  private clearHover() {
    clearTimeout(this.hoverTimer);
    this.handlers.hover(null);
  }

  /** Com o cursor num nó, o resto recua e a vizinhança fica; numa seleção ou análise, o destaque dela manda. */
  private fadeAround(n: NodeSingular | null) {
    clearTimeout(this.fadeTimer);
    const cy = this.cy;
    this.fadeTimer = window.setTimeout(
      () => {
        if (cy.destroyed()) return;
        const busy = !n || n.removed() || this.pull || cy.elements(".esmaecido").length > 0;
        const out = busy ? cy.collection() : cy.elements().not(n.closedNeighborhood()).filter((e) => !(e.isNode() && (e as NodeSingular).isParent()));
        cy.batch(() => {
          cy.elements(".hover-fora").not(out).removeClass("hover-fora");
          out.not(".hover-fora").addClass("hover-fora");
        });
      },
      n ? HOVER_FADE : 40,
    );
  }

  // -------------------------------------------------------------- arrastar com elasticidade

  /** Os vizinhos seguem o nó arrastado: a folha vai quase junto; quem tem muitas outras ligações fica no lugar. */
  private startPull(n: NodeSingular, from: Pos) {
    this.fadeAround(null);
    if (n.isParent()) return;
    this.stopSettling();
    cancelAnimationFrame(this.pull?.frame ?? 0);
    this.pull = null;
    if (this.opts.reducedMotion || !this.free || this.cy.nodes().length > MANY) return;
    const follow = n
      .neighborhood("node:childless")
      .filter((v) => !this.pinnedIds.has(v.id()))
      .map((v) => ({ n: v as NodeSingular, from: { ...(v as NodeSingular).position() }, weight: 0.9 / Math.sqrt((v as NodeSingular).degree(false)) }))
      .filter((v) => v.weight >= 0.25);
    this.pull = { id: n.id(), from, follow, frame: 0, free: false };
  }

  private pullNeighbors() {
    const pull = this.pull;
    if (!pull || pull.frame) return;
    const step = () => {
      pull.frame = 0;
      const n = this.cy.getElementById(pull.id) as unknown as NodeSingular;
      if (this.pull !== pull || !n.length) return;
      const at = n.position();
      let far = 0;
      this.cy.batch(() => {
        for (const v of pull.follow) {
          if (v.n.removed()) continue;
          const p = v.n.position();
          const dx = v.from.x + (at.x - pull.from.x) * v.weight - p.x;
          const dy = v.from.y + (at.y - pull.from.y) * v.weight - p.y;
          far = Math.max(far, Math.abs(dx), Math.abs(dy));
          v.n.position({ x: p.x + dx * 0.3, y: p.y + dy * 0.3 });
        }
      });
      if (far > 0.5) {
        pull.frame = requestAnimationFrame(step);
        return;
      }
      if (!pull.free) return;
      this.pull = null;
      if (!far && !pull.follow.length) return;
      const moved = new Set(pull.follow.filter((v) => !v.n.removed()).map((v) => v.n.id()));
      this.removeOverlap(this.cy.nodes(":childless"), moved, 1);
      for (const id of moved) this.positions.set(id, { ...(this.cy.getElementById(id) as unknown as NodeSingular).position() });
      if (this.curved()) restyle(this.cy.edges());
      this.scheduleSave();
    };
    pull.frame = requestAnimationFrame(step);
  }

  /** Avisa quem desenha por quadro (minimapa, fundo, barra flutuante); no máximo uma vez por quadro. */
  onViewport(cb: () => void): () => void {
    this.viewportListeners.add(cb);
    return () => this.viewportListeners.delete(cb);
  }

  private viewportChanged() {
    if (this.viewportFrame) return;
    clearTimeout(this.labelTimer);
    cancelAnimationFrame(this.labelFrame);
    this.labelFrame = 0;
    // Como no viewer original, atualiza rótulos e ícones quando a câmera para.
    this.labelTimer = window.setTimeout(() => this.scheduleLabels(), 120);
    this.viewportFrame = requestAnimationFrame(() => {
      this.viewportFrame = 0;
      this.viewportListeners.forEach((l) => l());
    });
  }

  /** Toque no celular "quase em cima" de um nó: seleciona o mais próximo; num aglomerado, aproxima. */
  private tolerantTap(p: Pos | undefined, onNode = false): boolean {
    const z = this.cy.zoom();
    if (!p || (onNode && z >= MOBILE_LEGIBLE_ZOOM)) return false;
    let nearby = 0;
    let closest: string | undefined;
    let distance = TOUCH_RADIUS;
    this.cy.nodes(":childless:visible").forEach((n) => {
      const q = n.renderedPosition();
      const d = Math.hypot(q.x - p.x, q.y - p.y) - n.renderedOuterWidth() / 2;
      if (d <= TOUCH_RADIUS * 2) nearby++;
      if (d <= distance) {
        distance = d;
        closest = n.id();
      }
    });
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
    if (before.edgeStyle !== this.opts.edgeStyle || before.reducedMotion !== this.opts.reducedMotion) {
      this.cy.style(this.style());
      if (this.curved()) restyle(this.cy.edges());
    }
    if (before.mobile !== this.opts.mobile) {
      // tamanho e cor dos nós mudam com a tela: a próxima sincronização regrava todos
      this.epoch++;
      if (!this.opts.mobile) this.cy.nodes().removeStyle("font-size text-wrap text-max-width text-valign text-halign text-margin-x text-margin-y");
      this.scheduleLabels();
    }
  }

  /** Troca de tema: relê os tokens e regrava as cores dos elementos. */
  retheme() {
    this.tokens = readTokens();
    this.epoch++;
    this.icons.clear();
    this.fills.clear();
    this.cy.style(this.style());
  }

  get colors(): Tokens {
    return this.tokens;
  }

  private curved() {
    return this.opts.edgeStyle === "suaves" || this.opts.edgeStyle === "curvas";
  }

  private style(): cytoscape.StylesheetJson {
    const T = this.tokens;
    const style = this.opts.edgeStyle;
    const curve = this.curved();
    const many = this.many;
    const geometry: Record<string, unknown> = curve
      ? { "curve-style": "unbundled-bezier", "control-point-distances": (e: EdgeSingular) => curveDistance(e, style === "suaves"), "control-point-weights": 0.5 }
      : { "curve-style": style === "retas" || (style === "automatico" && many) ? "straight" : "bezier" };
    const trans = !this.opts.reducedMotion && !many;
    const tn = trans ? { "transition-property": "opacity, underlay-opacity, underlay-padding, outline-opacity, text-opacity", "transition-duration": 200 } : {};
    const te = trans ? { "transition-property": "opacity, underlay-opacity, line-color", "transition-duration": 200 } : {};
    // a ordem dos seletores define a precedência dos estados: do menos ao mais prioritário
    const blocks = [
      {
        selector: "node",
        style: {
          shape: "data(shape)",
          "background-color": "data(fill)",
          "background-image": "data(img)",
          "background-width": "100%",
          "background-height": "100%",
          "background-clip": "none",
          "background-image-containment": "over",
          "bounds-expansion": 6,
          "border-color": "data(border)",
          "border-width": "data(borderWidth)",
          "border-style": "data(borderStyle)",
          width: "data(size)",
          height: "data(size)",
          opacity: "data(opacity)",
          label: "data(label)",
          "font-size": LABEL_FONT,
          "font-family": T.font,
          color: T.text,
          "text-valign": "bottom",
          "text-margin-y": 4,
          "min-zoomed-font-size": 0,
          "text-background-color": T.sup0,
          "text-background-opacity": 0.85,
          "text-background-padding": 2,
          "text-background-shape": "round-rectangle",
          "underlay-opacity": 0,
          "underlay-shape": "ellipse",
          "outline-opacity": 0,
          "overlay-color": T.est.hover,
          "overlay-opacity": 0,
          "overlay-padding": 5,
          ...tn,
        },
      },
      { selector: "node[font]", style: { "font-size": "data(font)" } },
      { selector: "node.sem-icone", style: { "background-image": "none" } },
      {
        selector: ":parent",
        style: {
          "background-color": T.sup2,
          "background-opacity": 0.4,
          "background-image": "none",
          "border-width": 1,
          "border-style": "solid",
          "border-color": T.border,
          "border-opacity": 0.7,
          shape: "round-rectangle",
          padding: 26,
          "text-valign": "top",
          "text-halign": "center",
          "text-margin-y": -10,
          "font-size": 20,
          "font-weight": "bold",
          color: T.text2,
          opacity: 1,
          "text-background-opacity": 0,
        },
      },
      { selector: ":parent.hover-grupo", style: { "border-color": T.text3, "border-opacity": 1, color: T.text } },
      {
        selector: "node.grupo-colapsado",
        style: {
          shape: "round-rectangle",
          width: 64,
          height: 34,
          "background-color": T.sup3,
          "background-image": "none",
          "border-color": T.border,
          "border-width": 1.5,
          "border-style": "solid",
          "text-valign": "center",
          "text-margin-y": 0,
          "font-weight": "bold",
          "text-background-opacity": 0,
          "text-wrap": "none",
        },
      },
      { selector: "node.sem-rotulo", style: { label: "" } },
      {
        selector: "edge",
        style: {
          width: "data(width)",
          "line-color": T.edge,
          "target-arrow-color": T.edge,
          "target-arrow-shape": "data(arrow)",
          "arrow-scale": 0.6,
          ...geometry,
          opacity: 0.5,
          "font-size": 9,
          "font-family": T.font,
          color: T.text2,
          "text-rotation": "autorotate",
          "text-background-color": T.sup0,
          "text-background-opacity": 0.9,
          "text-background-padding": 2,
          "text-background-shape": "round-rectangle",
          "underlay-color": T.est.selection,
          "underlay-opacity": 0,
          "underlay-padding": 3,
          ...te,
        },
      },
      // grafo-conhecimento/confianca#natureza-da-relacao: a sugestão de tipo é desenhada à parte, tracejada e rotulada
      {
        selector: "edge.sugestao",
        style: {
          "line-style": "dashed",
          "line-dash-pattern": [6, 4],
          "line-color": T.text2,
          "target-arrow-color": T.text2,
          "target-arrow-shape": "triangle",
          width: 1.5,
          opacity: 0.9,
          label: "data(label)",
          "z-index": 11,
          events: "no",
        },
      },
      // ligação que ainda não existe: só um palpite, para a pessoa conferir (nunca parece relação gravada)
      {
        selector: "edge.ponte",
        style: {
          "line-style": "dashed",
          "line-dash-pattern": [4, 6],
          "line-color": T.violet,
          "target-arrow-shape": "none",
          "curve-style": "straight",
          width: 2.5,
          opacity: 1,
          "z-index": 13,
          events: "no",
        },
      },
      { selector: "edge.rot-tipo", style: { label: "data(typeLabel)" } },
      {
        selector: "edge.agregada",
        style: {
          "line-color": T.aggregated,
          "target-arrow-color": T.aggregated,
          "target-arrow-shape": "triangle",
          label: "data(aggLabel)",
          ...(style === "automatico" ? { "curve-style": "bezier" } : geometry),
          opacity: 0.7,
        },
      },
      { selector: "edge.obsoleto", style: { "line-style": "dotted", opacity: 0.3 } },
      { selector: "edge.inter-grupo", style: { opacity: 0.2 } },
      {
        selector: "edge.hover-aresta, edge.destaque, edge.caminho, edge:selected",
        style: { "line-color": "data(color)", "target-arrow-color": "data(color)", width: "data(widthHi)", "arrow-scale": 0.9 },
      },
      { selector: "edge.hover-aresta", style: { opacity: 0.95, "z-index": 9 } },
      {
        selector:
          "edge.vencido.destaque, edge.suspeito.destaque, edge.vencido.hover-aresta, edge.suspeito.hover-aresta, edge.vencido:selected, edge.suspeito:selected",
        style: { "line-style": "dashed" },
      },
      { selector: "node.alto-grau", style: { "outline-color": T.border, "outline-width": 1, "outline-offset": 3, "outline-opacity": 1, "outline-style": "solid" } },
      {
        selector: "node.risco-lente",
        style: { "outline-color": "data(riskColor)", "outline-width": 3.5, "outline-offset": 2, "outline-opacity": 1, "outline-style": "double" },
      },
      {
        selector: "node.mud-criado",
        style: {
          "outline-color": T.est.canvas,
          "outline-width": 4,
          "outline-offset": 3,
          "outline-opacity": 1,
          "outline-style": "solid",
          "underlay-color": T.est.canvas,
          "underlay-opacity": 0.22,
          "underlay-padding": 6,
        },
      },
      {
        selector: "node.mud-alterado",
        style: {
          "outline-color": T.est.impact,
          "outline-width": 3.5,
          "outline-offset": 3,
          "outline-opacity": 1,
          "outline-style": "dashed",
          "underlay-color": T.est.impact,
          "underlay-opacity": 0.22,
          "underlay-padding": 6,
        },
      },
      {
        selector: "node.mud-revalidado",
        style: {
          "outline-color": T.est.out,
          "outline-width": 3.5,
          "outline-offset": 3,
          "outline-opacity": 1,
          "outline-style": "dotted",
          "underlay-color": T.est.out,
          "underlay-opacity": 0.22,
          "underlay-padding": 6,
        },
      },
      { selector: "node.mud-fora", style: { opacity: 0.3, "text-opacity": 0.35 } },
      { selector: "edge.mud-fora", style: { opacity: 0.08 } },
      { selector: "node.recorte-ia", style: {"outline-width":3,"outline-offset":5,"outline-color":T.est.path,"outline-style":"solid"} },
      { selector: ".rev-adicionado", style: {"underlay-color":T.est.out,"underlay-opacity":0.55,"underlay-padding":9} },
      { selector: ".rev-editado", style: {"underlay-color":T.st.expired,"underlay-opacity":0.55,"underlay-padding":9} },
      { selector: "node.obsoleto", style: { "background-opacity": 0.5 } },
      { selector: "node.hover", style: { "overlay-opacity": 0.08 } },
      { selector: "edge.destaque", style: { opacity: 1, "z-index": 10 } },
      { selector: "node.viz-saida", style: { "underlay-color": T.est.out, "underlay-opacity": 0.3, "underlay-padding": 7 } },
      { selector: "node.viz-entrada", style: { "underlay-color": T.est.in, "underlay-opacity": 0.3, "underlay-padding": 7 } },
      { selector: "node.busca-hit", style: { "underlay-color": T.est.search, "underlay-opacity": 0.3, "underlay-padding": 8 } },
      { selector: "node.impacto-transitivo", style: { "underlay-color": T.est.impact, "underlay-opacity": 0.25, "underlay-padding": 7 } },
      { selector: "node.impacto-direto", style: { "underlay-color": T.est.impact, "underlay-opacity": 0.45, "underlay-padding": 8 } },
      { selector: "node.caminho", style: { "underlay-color": T.est.path, "underlay-opacity": 0.45, "underlay-padding": 8 } },
      {
        selector: "edge.caminho",
        style: { width: 4, "z-index": 12, opacity: 1, "underlay-color": T.est.path, "underlay-opacity": 0.35, "underlay-padding": 4 },
      },
      { selector: "edge.contramao", style: { "underlay-color": T.st.expired, "underlay-opacity": 0.45, "underlay-padding": 4, "line-style": "dashed" } },
      {
        selector: "node.forcado",
        style: { "outline-width": 1.5, "outline-color": T.violet, "outline-style": "dotted", "outline-offset": 4, "outline-opacity": 0.9 },
      },
      {
        selector: "node.canvas-no",
        style: { "outline-width": 2.5, "outline-color": T.est.canvas, "outline-style": "dashed", "outline-offset": 6, "outline-opacity": 1 },
      },
      { selector: "node.canvas-no.forcado", style: { "outline-style": "dotted" } },
      // foco no Trabalho ativo: um halo discreto, para não competir com a seleção nem com o canvas aberto
      { selector: "node.trabalho-no", style: { "underlay-color": T.violet, "underlay-opacity": 0.22, "underlay-padding": 7 } },
      { selector: "node.rastro-lido", style: { "outline-width": 3, "outline-color": T.est.path, "outline-style": "solid", "outline-offset": 4, "outline-opacity": 1 } },
      {
        selector: "node.rastro-escrito",
        style: {
          "outline-width": 4,
          "outline-color": T.est.canvas,
          "outline-style": "double",
          "outline-offset": 4,
          "outline-opacity": 1,
          "underlay-color": T.est.canvas,
          "underlay-opacity": 0.3,
          "underlay-padding": 9,
        },
      },
      { selector: "node.ponte-no", style: { "underlay-color": T.violet, "underlay-opacity": 0.4, "underlay-padding": 10 } },
      { selector: "node.recem", style: { "underlay-color": T.est.out, "underlay-opacity": 0.5, "underlay-padding": 10 } },
      { selector: "node.consulta-no", style: { "border-width": 3, "border-color": T.est.search, "underlay-color": T.est.search, "underlay-opacity": 0.25, "underlay-padding": 8 } },
      {
        selector: "node.risco-lente.forcado, node.risco-lente.canvas-no",
        style: { "underlay-color": "data(riskColor)", "underlay-opacity": 0.35, "underlay-padding": 7 },
      },
      {
        selector: "edge:selected",
        style: { "underlay-color": T.est.selection, "underlay-opacity": 0.35, "underlay-padding": 4, label: "data(typeLabel)", opacity: 1 },
      },
      {
        selector: "node:selected",
        style: {
          "outline-color": T.est.selection,
          "outline-width": 2.5,
          "outline-offset": 3,
          "outline-opacity": 1,
          "outline-style": "solid",
          "underlay-color": T.est.selection,
          "underlay-opacity": 0.35,
          "underlay-padding": 11,
        },
      },
      { selector: "node.risco-lente:selected", style: { "underlay-color": "data(riskColor)", "underlay-opacity": 0.4, "underlay-padding": 11 } },
      { selector: ".esmaecido", style: { opacity: 0.18, "text-opacity": 0.18 } },
      { selector: "edge.esmaecido", style: { opacity: 0.06 } },
      { selector: "node.hover-fora", style: { opacity: 0.22, "text-opacity": 0.22 } },
      { selector: "edge.hover-fora", style: { opacity: 0.06 } },
      { selector: ".ausente", style: { display: "none" } },
    ];
    return blocks as unknown as cytoscape.StylesheetJson;
  }

  // -------------------------------------------------------------- dados visuais

  private fill(base: string, strong: boolean) {
    const k = base + (strong ? "d" : "t");
    if (!this.fills.has(k)) this.fills.set(k, mix(this.tokens.sup2, base, strong ? 0.42 : 0.24));
    return this.fills.get(k)!;
  }

  /** Ícone do tipo desenhado no nó, com selo de status, marca de canvas e marca de risco da lente. */
  private icon(type: string, stroke: string, badge: string, canvas: string, risk: string) {
    const k = [type, stroke, badge, canvas, risk].join("|");
    let uri = this.icons.get(k);
    if (!uri) {
      const T = this.tokens;
      const extras = [
        badge ? `<circle cx="39" cy="9" r="6" fill="${badge}" stroke="${T.sup0}" stroke-width="2"/>` : "",
        canvas ? `<rect x="3" y="3" width="10" height="10" rx="2" fill="${canvas}" stroke="${T.sup0}" stroke-width="2"/>` : "",
        risk ? `<path d="M39 33l6 6-6 6-6-6z" fill="${risk}" stroke="${T.sup0}" stroke-width="2"/>` : "",
      ].join("");
      // width/height são obrigatórios: só com viewBox, o tamanho informado pelo navegador difere do usado no drawImage e o ícone sai do centro
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><g transform="translate(12 12)" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconPaths(typeIcon(type))}</g>${extras}</svg>`;
      uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
      this.icons.set(k, uri);
    }
    return uri;
  }

  private nodeDef(idx: GraphIndex, state: GraphState, id: string, label: string, extra: number, parent?: string): ElementDef {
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
    const badge = h.badge === "expired" ? T.st.expired : h.badge ? T.st.suspect : "";
    const risk = band?.risk ? lensColor : "";
    const status = STATUS_CLASS[h.status];
    const data = {
      id,
      title: n.title,
      label: shortLabel(label) + (extra ? ` (+${extra})` : ""),
      shape: TYPE_SHAPE[n.type] ?? "ellipse",
      // no celular não há ícone: o tipo é a cor cheia e a forma, e a borda só fala quando há algo a revisar
      fill: mobile ? mix(T.sup2, base, 0.8) : painted ? mix(T.sup2, base, 0.68) : this.fill(base, byDomain || !!lens),
      img: this.icon(n.type, painted ? T.text : accent, badge, idx.canvasesOf.has(id) ? T.est.canvas : "", risk),
      border: mobile && h.status === "active" ? base : T.st[h.status],
      borderWidth: mobile ? 2 : 1.5 + (n.cycle.level ?? 0) * 1.3,
      size: diameter(idx.degree.get(id) ?? 0, mobile),
      nameScale: nameScale(idx.degree.get(id) ?? 0),
      font: LABEL_FONT * nameScale(idx.degree.get(id) ?? 0),
      borderStyle: h.status === "suspect" ? "dashed" : h.status === "obsolete" ? "dotted" : "solid",
      opacity: h.status === "obsolete" ? 0.45 : 1,
      riskColor: risk || T.sup0,
      degree: idx.degree.get(id) ?? 0,
    };
    const classes = [status, h.high ? "alto-grau" : "", h.critical ? "critico" : "", risk ? "risco-lente" : ""].filter(Boolean).join(" ");
    return {
      group: "nodes",
      kind: "n",
      data,
      classes,
      parent,
      sig: [data.label, data.fill, data.img, data.border, data.borderWidth, data.size, data.borderStyle, classes, this.epoch].join("\u0001"),
    };
  }

  private defs(idx: GraphIndex, view: GraphView, state: GraphState): Map<string, ElementDef> {
    const T = this.tokens;
    const out = new Map<string, ElementDef>();
    for (const v of view.nodes) {
      if (v.kind === "node") {
        out.set(v.id, this.nodeDef(idx, state, v.id, v.label, v.extra, v.parent));
      } else {
        const collapsed = v.kind === "group-collapsed";
        out.set(v.id, {
          group: "nodes",
          kind: collapsed ? "gc" : "g",
          classes: collapsed ? "grupo-colapsado" : "grupo",
          data: { id: v.id, label: collapsed ? shortLabel(v.label, 22) : v.label, title: v.label, group: true, members: v.members, degree: v.members },
          sig: v.label,
        });
      }
    }
    for (const e of view.edges) {
      if (e.edge) {
        const a = e.edge;
        const st = STATUS_CLASS[idx.status.get(a.id) ?? "active"];
        const cat = categoryOf(a.type);
        const data = {
          id: a.id,
          source: a.from,
          target: a.to,
          typeLabel: relationLabel(a.type),
          color: T.get(CATEGORY_TOKEN[cat]),
          arrow: CATEGORY_ARROW[cat],
          width: 0.6 + a.proximity * 1.6,
          widthHi: 1.2 + a.proximity * 2.6,
          prox: a.proximity,
        };
        const classes = st + (e.interGroup ? " inter-grupo" : "");
        out.set(a.id, { group: "edges", kind: "e", data, classes, sig: [data.width, data.color, classes, this.epoch].join("|") });
      } else if (e.aggregated) {
        const g = e.aggregated;
        const w = Math.min(4, Math.log2(1 + g.real.length));
        out.set(g.id, {
          group: "edges",
          kind: "e",
          classes: "agregada",
          data: {
            id: g.id,
            source: g.from,
            target: g.to,
            typeLabel: `${g.real.length}×`,
            aggLabel: `${g.real.length}×`,
            color: T.aggregated,
            arrow: "triangle",
            width: 1 + w,
            widthHi: 1.5 + w,
            prox: 0.5,
          },
          sig: [g.real.length, g.real[0], this.epoch].join("|"),
        });
      }
    }
    return out;
  }

  // -------------------------------------------------------------- sincronização incremental

  private sync(defs: Map<string, ElementDef>) {
    const cy = this.cy;
    const pos = this.positions;
    cy.batch(() => {
      let remove = cy.collection();
      cy.elements().forEach((e) => {
        const d = defs.get(e.id());
        if (!d || (e.isNode() && e.scratch("_kind") !== d.kind)) remove = remove.union(e);
      });
      remove = remove.union(remove.nodes().connectedEdges());
      remove.nodes(":parent").forEach((p) => {
        (p as NodeSingular).children().forEach((c) => {
          if (!remove.contains(c)) (c as NodeSingular).move({ parent: null });
        });
      });
      this.recreated += remove.length;
      cy.remove(remove);
      const existing = new Set(cy.elements().map((e) => e.id()));
      const ordered = [...defs].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const z = cy.zoom();
      const withIcon = (d: ElementDef) => (d.kind === "n" && (this.opts.mobile || ((d.data.size as number) || 24) * z < 14) ? `${d.classes} sem-icone` : d.classes);
      const toAdd = (filter: (d: ElementDef) => boolean) =>
        ordered
          .filter(([id, d]) => !existing.has(id) && filter(d))
          .map(([id, d]) => {
            const o: cytoscape.ElementDefinition = { group: d.group, data: { ...d.data, id } as cytoscape.ElementDataDefinition, classes: withIcon(d) };
            if (d.parent) o.data.parent = d.parent;
            if (d.group === "nodes" && pos.has(id)) o.position = { ...pos.get(id)! };
            return o;
          });
      const mark = (added: Collection) => {
        added.forEach((e) => {
          const d = defs.get(e.id())!;
          e.scratch("_kind", d.kind);
          e.scratch("_sig", d.sig);
        });
        this.recreated += added.length;
      };
      const groups = toAdd((d) => d.kind === "g" || d.kind === "gc");
      if (groups.length) mark(cy.add(groups));
      const nodes = toAdd((d) => d.kind === "n");
      if (nodes.length) mark(cy.add(nodes));
      cy.nodes().forEach((e) => {
        const d = defs.get(e.id());
        if (!d) return;
        const current = e.parent().length ? e.parent().first().id() : null;
        if (d.kind === "n" && current !== (d.parent ?? null)) e.move({ parent: d.parent ?? null });
        if (e.scratch("_sig") !== d.sig) {
          e.data({ ...d.data });
          e.classes(withIcon(d));
          e.scratch("_sig", d.sig);
        }
      });
      const edges = toAdd((d) => d.group === "edges");
      if (edges.length) mark(cy.add(edges));
      cy.edges().forEach((e) => {
        const d = defs.get(e.id());
        if (d && e.scratch("_sig") !== d.sig) {
          e.data({ ...d.data });
          e.classes(d.classes);
          e.scratch("_sig", d.sig);
        }
      });
    });
    this.drawSuggestion();
    if (this.absent.size) {
      this.diffClass("ausente", this.absent);
      this.diffClass("recem", this.recent);
    }
  }

  // -------------------------------------------------------------- layout

  private radius(n: NodeSingular) {
    const size = (n.data("size") as number) || 24;
    // a folga cresce com o nó: em volta de um grande sobra espaço para ele se destacar e para o nome dele
    return size / 2 + 22 + Math.max(0, size - 40) * 0.4;
  }

  /** Pós-passe determinístico: distância mínima entre pares próximos (× repInter entre grupos diferentes). */
  private removeOverlap(nodes: Collection, movable: Set<string> | null, gap: number, groupKey?: (id: string) => string, repInter = 1) {
    const list = nodes.toArray().sort((a, b) => (a.id() < b.id() ? -1 : 1)) as NodeSingular[];
    const g = groupKey && repInter > 1 ? new Map(list.map((n) => [n.id(), groupKey(n.id())])) : null;
    const p = new Map(list.map((n) => [n.id(), { ...n.position() }]));
    const r = new Map(list.map((n) => [n.id(), (n.hasClass("grupo-colapsado") ? 28 : this.radius(n)) * gap]));
    // a célula cobre o maior par possível: só as vizinhas são conferidas
    const cell = Math.max(64 * Math.max(gap, repInter), 2 * Math.max(0, ...r.values()) * repInter);
    for (let it = 0; it < 120; it++) {
      const grid = new Map<string, string[]>();
      for (const n of list) {
        const q = p.get(n.id())!;
        const k = `${Math.floor(q.x / cell)},${Math.floor(q.y / cell)}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(n.id());
      }
      let moved = false;
      for (const n of list) {
        const a = p.get(n.id())!;
        const cx = Math.floor(a.x / cell);
        const cy = Math.floor(a.y / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++)
          for (let gy = cy - 1; gy <= cy + 1; gy++) {
            for (const oid of grid.get(`${gx},${gy}`) ?? []) {
              if (oid <= n.id()) continue;
              const b = p.get(oid)!;
              const min = (r.get(n.id())! + r.get(oid)!) * (g && g.get(n.id()) !== g.get(oid) ? repInter : 1);
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              let d = Math.hypot(dx, dy);
              if (d >= min) continue;
              const ma = !movable || movable.has(n.id());
              const mb = !movable || movable.has(oid);
              if (!ma && !mb) continue;
              if (d < 0.01) {
                const ang = ((hash32(n.id() + oid) % 360) * Math.PI) / 180;
                dx = Math.cos(ang);
                dy = Math.sin(ang);
                d = 1;
              }
              const push = min - d + 0.5;
              const ux = dx / d;
              const uy = dy / d;
              if (ma && mb) {
                a.x -= (ux * push) / 2;
                a.y -= (uy * push) / 2;
                b.x += (ux * push) / 2;
                b.y += (uy * push) / 2;
              } else if (ma) {
                a.x -= ux * push;
                a.y -= uy * push;
              } else {
                b.x += ux * push;
                b.y += uy * push;
              }
              moved = true;
            }
          }
      }
      if (!moved) break;
    }
    nodes.forEach((n) => {
      if (!movable || movable.has(n.id())) (n as NodeSingular).position(p.get(n.id())!);
    });
  }

  private fullLayout(view: GraphView, state: GraphState) {
    const cy = this.cy;
    const idx = this.idx!;
    const rep = state.rep;
    const slack = 1 + (rep - 1) * 0.45;
    const nodes = cy.nodes(":childless");
    const groupKey = (id: string) => view.groupOf.get(id) ?? idx.nodes.get(id)?.domain ?? NO_DOMAIN;
    if (state.layout === "concentrico") {
      cy.layout({
        name: "concentric",
        eles: cy.elements(),
        animate: false,
        fit: false,
        avoidOverlap: true,
        minNodeSpacing: 14 * rep,
        concentric: (n: NodeSingular) => idx.degree.get(n.id()) ?? 0,
        levelWidth: () => 2,
        startAngle: Math.PI * 1.5,
        spacingFactor: 0.9 * slack,
      } as unknown as cytoscape.LayoutOptions).run();
    } else if (state.layout === "hierarquico") {
      let roots = this.hierRoot && cy.getElementById(this.hierRoot).length ? [this.hierRoot] : null;
      if (!roots) {
        roots = nodes
          .filter((n) => (n as NodeSingular).incomers("edge").length === 0)
          .map((n) => n.id())
          .sort();
        if (!roots.length && nodes.length)
          roots = [(nodes.toArray() as NodeSingular[]).sort((a, b) => b.degree(false) - a.degree(false) || (a.id() < b.id() ? -1 : 1))[0].id()];
      }
      cy.layout({
        name: "breadthfirst",
        eles: cy.elements(),
        directed: true,
        roots: roots.map((r) => `#${CSS.escape(r)}`).join(","),
        animate: false,
        fit: false,
        avoidOverlap: true,
        spacingFactor: 1.15 * slack,
      } as unknown as cytoscape.LayoutOptions).run();
    } else if (state.layout === "dominio") {
      this.layoutByDomain(nodes, rep);
    } else if (state.layout === "bussola" && view.local?.hops) {
      // as regiões já reservam lugar para cada nó: afastar daqui tiraria alguém do lado certo
      const { at } = compass(idx, view, view.local.root, slack);
      nodes.forEach((n) => {
        (n as NodeSingular).position({ ...(at.get(n.id()) ?? { x: 0, y: 0 }) });
      });
      return;
    } else {
      this.layoutGrouped(nodes, view, state);
      return;
    }
    this.removeOverlap(nodes, null, slack, state.repInter > 1 ? groupKey : undefined, state.repInter);
  }

  /** Agrupado + forças: cada grupo vira um bloco compacto (forças locais) e os blocos são empacotados em fileiras. */
  private layoutGrouped(nodes: Collection, view: GraphView, state: GraphState) {
    const cy = this.cy;
    const slack = 1 + (state.rep - 1) * 0.45;
    const byBlock = new Map<string, NodeSingular[]>();
    nodes.forEach((n) => {
      const node = n as NodeSingular;
      const g = node.parent().length ? node.parent().first().id() : node.id();
      if (!byBlock.has(g)) byBlock.set(g, []);
      byBlock.get(g)!.push(node);
    });
    const boxes: { id: string; w: number; h: number }[] = [];
    const blocks: { g: string; col: Collection; x1: number; y1: number }[] = [];
    for (const [g, members] of [...byBlock].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const ids = new Set(members.map((n) => n.id()));
      const inner = view.realEdges.filter((e) => ids.has(e.from) && ids.has(e.to));
      const pos = localForces([...ids], inner, 80 * slack);
      const col = cy.collection(members as unknown as cytoscape.CollectionArgument);
      col.forEach((n) => {
        (n as NodeSingular).position(pos.get(n.id())!);
      });
      if (members.length > 1) this.removeOverlap(col, null, slack);
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      col.forEach((n) => {
        const node = n as NodeSingular;
        const p = node.position();
        const r = node.hasClass("grupo-colapsado") ? 34 : this.radius(node);
        x1 = Math.min(x1, p.x - r);
        y1 = Math.min(y1, p.y - r);
        x2 = Math.max(x2, p.x + r);
        y2 = Math.max(y2, p.y + r);
      });
      if (view.groups.has(g) && members[0].parent().length) {
        x1 -= 26;
        x2 += 26;
        y1 -= 44;
        y2 += 26;
      }
      boxes.push({ id: g, w: x2 - x1, h: y2 - y1 });
      blocks.push({ g, col, x1, y1 });
    }
    const place = pack(boxes, 70 * state.repInter, cy.width() / Math.max(1, cy.height()) || 1.6);
    for (const b of blocks) {
      const l = place.get(b.g)!;
      const dx = l.x - b.x1;
      const dy = l.y - b.y1;
      b.col.forEach((n) => {
        const p = (n as NodeSingular).position();
        (n as NodeSingular).position({ x: p.x + dx, y: p.y + dy });
      });
    }
  }

  /** Uma célula de grade por domínio (ordem do vocabulário, sem domínio por último), anéis por grau dentro. */
  private layoutByDomain(nodes: Collection, rep: number) {
    const idx = this.idx!;
    const slack = 1 + (rep - 1) * 0.45;
    const order = [...idx.domains, NO_DOMAIN];
    const by = new Map<string, NodeSingular[]>(order.map((d) => [d, []]));
    nodes.forEach((n) => {
      const node = idx.nodes.get(n.id());
      const d = node?.domain && by.has(node.domain) ? node.domain : NO_DOMAIN;
      by.get(d)!.push(n as NodeSingular);
    });
    const cells = order.filter((d) => by.get(d)!.length);
    if (!cells.length) return;
    const cols = Math.max(1, Math.ceil(Math.sqrt(cells.length)));
    const radiusOf = (q: number) => 60 + Math.sqrt(q) * 70;
    const size = (Math.max(...cells.map((d) => radiusOf(by.get(d)!.length))) * 2 + 90) * slack;
    cells.forEach((d, i) => {
      const cx = (i % cols) * size;
      const cy = Math.floor(i / cols) * size;
      const list = by.get(d)!.sort((a, b) => (idx.degree.get(b.id()) ?? 0) - (idx.degree.get(a.id()) ?? 0) || (a.id() < b.id() ? -1 : 1));
      list[0].position({ x: cx, y: cy });
      let at = 1;
      let ring = 1;
      while (at < list.length) {
        const r = ring * 90 * slack;
        const cap = Math.max(6, Math.floor((2 * Math.PI * r) / 80));
        const q = Math.min(cap, list.length - at);
        for (let k = 0; k < q; k++) {
          const a = (2 * Math.PI * k) / q + ring * 0.4;
          list[at + k].position({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
        }
        at += q;
        ring++;
      }
    });
  }

  /** Muitos nós de uma vez brotam de um vizinho já no mapa (ou do lugar próprio); as forças abrem espaço em seguida. */
  private sprout(missing: Collection, view: GraphView, state: GraphState) {
    const idx = this.idx!;
    const at = new Map(this.positions);
    let wait = missing.toArray() as NodeSingular[];
    for (let pass = 0; pass < 4 && at.size && wait.length; pass++) {
      const next: NodeSingular[] = [];
      for (const n of wait) {
        const from = n.neighborhood("node:childless").toArray().find((v) => at.has(v.id()));
        if (!from) {
          next.push(n);
          continue;
        }
        const h = hash32(n.id());
        const a = ((h % 360) * Math.PI) / 180;
        const p = at.get(from.id())!;
        const r = 40 + (h % 97);
        at.set(n.id(), { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
      }
      wait = next;
    }
    const order = new Map(idx.domains.map((d, i) => [d, i]));
    for (const n of wait) at.set(n.id(), start(n.id(), order.get(idx.nodes.get(n.id())?.domain ?? "") ?? -1, view.local ? 1 : idx.domains.length + 1, view.nodes.length, state.rep));
    missing.forEach((n) => {
      const p = at.get(n.id())!;
      (n as NodeSingular).position({ ...p });
      this.positions.set(n.id(), { ...p });
    });
  }

  /** Nós novos perto dos vizinhos já posicionados (espiral áurea até achar lugar livre). */
  private incremental(missing: Collection, nodes: Collection, view: GraphView) {
    const pos = this.positions;
    const taken = new Map<string, { x: number; y: number; r: number }[]>();
    const reg = (x: number, y: number, r: number) => {
      const k = `${Math.floor(x / 64)},${Math.floor(y / 64)}`;
      if (!taken.has(k)) taken.set(k, []);
      taken.get(k)!.push({ x, y, r });
    };
    let widest = 0;
    nodes.forEach((n) => {
      widest = Math.max(widest, this.radius(n as NodeSingular));
    });
    const free = (x: number, y: number, r: number) => {
      const reach = r + widest;
      for (let gx = Math.floor((x - reach) / 64); gx <= Math.floor((x + reach) / 64); gx++)
        for (let gy = Math.floor((y - reach) / 64); gy <= Math.floor((y + reach) / 64); gy++)
          for (const o of taken.get(`${gx},${gy}`) ?? []) if (Math.hypot(o.x - x, o.y - y) < o.r + r) return false;
      return true;
    };
    const missingSet = new Set(missing.map((n) => n.id()));
    nodes.forEach((n) => {
      if (!missingSet.has(n.id()) && pos.has(n.id())) reg(pos.get(n.id())!.x, pos.get(n.id())!.y, this.radius(n as NodeSingular));
    });
    const bb = nodes.filter((n) => !missingSet.has(n.id())).boundingBox();
    const center = { x: (bb.x1 + bb.x2) / 2 || 0, y: (bb.y1 + bb.y2) / 2 || 0 };
    for (const n of (missing.toArray() as NodeSingular[]).sort((a, b) => (a.id() < b.id() ? -1 : 1))) {
      const members = view.groups.get(n.id())?.members;
      const cand = members ?? n.neighborhood("node").map((v) => v.id());
      const ps = cand.filter((id) => pos.has(id)).map((id) => pos.get(id)!);
      const base = ps.length ? { x: ps.reduce((s, q) => s + q.x, 0) / ps.length, y: ps.reduce((s, q) => s + q.y, 0) / ps.length } : center;
      const r = n.hasClass("grupo-colapsado") ? 28 : this.radius(n);
      let p = base;
      for (let k = 0; k < 400; k++) {
        const ang = k * 2.399963;
        const rad = k === 0 ? 0 : 22 * Math.sqrt(k);
        const c = { x: base.x + rad * Math.cos(ang), y: base.y + rad * Math.sin(ang) };
        p = c;
        if (free(c.x, c.y, r)) break;
      }
      n.position(p);
      pos.set(n.id(), { ...p });
      reg(p.x, p.y, r);
    }
  }

  /** Layout livre: forças, sem grupos (o único em que o mapa se acomoda e os vizinhos seguem o arraste). */
  private get free() {
    return !!this.shape && (this.shape.layout === "forcas" || (this.shape.layout === "bussola" && !this.view?.local?.hops)) && this.shape.group === "nenhum";
  }

  private forceInput(nodes: Collection, view: GraphView, state: GraphState, movable: Set<string> | null, alpha: number): ForceInput {
    const idx = this.idx!;
    const order = new Map(idx.domains.map((d, i) => [d, i]));
    return {
      alpha,
      repulsion: state.rep,
      sectors: view.local ? 1 : idx.domains.length + 1,
      nodes: (nodes.toArray() as NodeSingular[]).map((n) => {
        const id = n.id();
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
  private settleForces(nodes: Collection, view: GraphView, state: GraphState, opts: { movable: Set<string> | null; alpha: number; first: boolean; quiet: boolean }) {
    const input = this.forceInput(nodes, view, state, opts.movable, opts.alpha);
    const worker = nodes.length > SYNC ? this.layoutWorker() : null;
    if (!worker) {
      const at = settle(input);
      nodes.forEach((n) => {
        (n as NodeSingular).position(at.get(n.id())!);
      });
      this.tidy(nodes, view, state, opts.movable);
      return;
    }
    const quiet = opts.quiet || this.opts.reducedMotion;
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
      const at = settle(this.forceInput(this.cy.nodes(":childless"), now.view, now.state, null, 1));
      const flat = new Float32Array(now.ids.length * 2);
      now.ids.forEach((id, i) => flat.set([at.get(id)?.x ?? 0, at.get(id)?.y ?? 0], i * 2));
      this.showFrame({ job: now.job, at: flat, last: true });
    };
    return this.worker;
  }

  private showFrame({ job, at, last }: LayoutFrame) {
    const now = this.settlingNow;
    const cy = this.cy;
    if (!now || now.job !== job || cy.destroyed()) return;
    const from = last && now.quiet ? this.currentPositions() : null;
    cy.batch(() =>
      now.ids.forEach((id, i) => {
        const n = cy.getElementById(id);
        if (n.length) (n as unknown as NodeSingular).position({ x: at[i * 2], y: at[i * 2 + 1] });
      }),
    );
    if (!last) {
      if (this.following) this.follow(at);
      return;
    }
    this.settlingNow = null;
    this.worker?.terminate();
    this.worker = null;
    const nodes = cy.nodes(":childless");
    this.tidy(nodes, now.view, now.state, now.movable);
    this.remember(nodes);
    this.scheduleSave();
    const densest = this.following ? this.frameAll(!from) : false;
    if (from) this.glide(from);
    if (this.curved()) restyle(cy.edges());
    this.mark("pronto");
    this.viewportChanged();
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
    else if (now.key === this.key) this.remember(this.cy.nodes(":childless"));
  }

  /** Estado do layout legível fora do canvas (testes, diagnóstico e o panorama, que espera o mapa parar). */
  private mark(state: "acomodando" | "pronto") {
    const box = this.cy.container();
    if (box) box.dataset.layout = state;
  }

  /** Separa o que ainda se sobrepõe; grupos diferentes ficam mais longe quando a pessoa pede. */
  private tidy(nodes: Collection, view: GraphView, state: GraphState, movable: Set<string> | null) {
    const free = new Set(nodes.map((n) => n.id()).filter((id) => !this.pinnedIds.has(id) && (!movable || movable.has(id))));
    const groupKey = (id: string) => view.groupOf.get(id) ?? this.idx!.nodes.get(id)?.domain ?? NO_DOMAIN;
    this.removeOverlap(nodes, free, 1 + (state.rep - 1) * 0.45, state.repInter > 1 ? groupKey : undefined, state.repInter);
  }

  private currentPositions(): Map<string, Pos> {
    return new Map(this.cy.nodes(":childless").map((n) => [n.id(), { ...(n as NodeSingular).position() }]));
  }
  private remember(nodes: Collection) {
    nodes.forEach((n) => {
      this.positions.set(n.id(), { ...(n as NodeSingular).position() });
    });
  }

  /** Leva cada nó de onde estava até o lugar novo, para dar para acompanhar a mudança. */
  private glide(from: Map<string, Pos>) {
    if (this.opts.reducedMotion || this.cy.nodes().length > MANY) return;
    const target = this.cy.nodes(":childless").filter((n) => from.has(n.id()));
    const dest = new Map(target.map((n) => [n.id(), { ...(n as NodeSingular).position() }]));
    this.cy.batch(() =>
      target.forEach((n) => {
        (n as NodeSingular).position(from.get(n.id())!);
      }),
    );
    target.forEach((n) => {
      (n as NodeSingular).animate({ position: dest.get(n.id())! }, { duration: 500, easing: "ease-in-out-cubic" });
    });
  }

  private runLayout(force: boolean, quiet: boolean, view: GraphView, state: GraphState): boolean {
    const nodes = this.cy.nodes(":childless");
    if (!nodes.length) return false;
    if (force) {
      this.stopSettling();
      this.positions.clear();
      this.pinnedIds.clear();
    }
    const missing = nodes.filter((n) => !this.positions.has(n.id()));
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
        if (missing.length > 3) this.settleForces(nodes, view, state, { movable: new Set(missing.map((n) => n.id())), alpha: 0.5, first: false, quiet: false });
      }
    } else if (most) {
      const kept = new Map([...this.pinnedIds].flatMap((id) => (this.positions.has(id) ? [[id, this.positions.get(id)!] as const] : [])));
      this.fullLayout(view, state);
      for (const [id, p] of kept) {
        const n = this.cy.getElementById(id);
        if (n.length) (n as unknown as NodeSingular).position({ ...p });
      }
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
    const cy = this.cy;
    const force = !!opts.force;
    const manyBefore = this.many;
    const growing = this.idx?.graph.revision === idx.graph.revision && this.idx.graph.nodes.length < idx.graph.nodes.length;
    this.idx = idx;
    this.complete = opts.complete !== false;
    this.paint = opts.paint ?? null;
    if (manyBefore !== this.many) this.cy.style(this.style());
    this.view = view;
    this.shape = { layout: state.layout, group: state.group };
    if (!this.settlingNow) this.mark("pronto");
    if (state.layout === "hierarquico") {
      if (this.hierRoot === null || force) this.hierRoot = state.sel || "";
    } else this.hierRoot = null;
    const key = this.layoutKey(state, view);
    const changedKey = this.key !== null && this.key !== key;
    this.openKey(key);
    const before = changedKey || force ? this.currentPositions() : null;
    const recreated = this.recreated;
    this.sync(this.defs(idx, view, state));
    if (changedKey) {
      cy.batch(() =>
        cy.nodes(":childless").forEach((n) => {
          const p = this.positions.get(n.id());
          if (p) (n as NodeSingular).position({ ...p });
        }),
      );
    }
    const first = this.runLayout(force, !!before?.size, view, state);
    if ((first || force || changedKey || recreated !== this.recreated) && this.curved()) restyle(cy.edges());
    let densest = false;
    if (cy.nodes().length && (force || !this.fitted.has(key))) {
      this.fitted.add(key);
      this.following = true;
      // com a conta no worker, enquadrar agora mostraria o lugar antigo: a câmera vai no fim
      if (!this.settlingNow?.quiet) densest = this.frameAll(false);
    } else if (growing && this.following && !this.settlingNow) densest = this.frameAll(true);
    if (before && !this.settlingNow) this.glide(before);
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
  }

  private bridges: { from: string; to: string }[] = [];

  /** Ligações que a pessoa está avaliando (tracejadas, fora do grafo); a lista vazia as tira. */
  showBridges(pairs: { from: string; to: string }[]) {
    this.bridges = pairs;
    this.drawSuggestion();
  }

  private drawSuggestion() {
    const cy = this.cy;
    cy.remove(cy.edges(".sugestao, .ponte"));
    this.bridges.forEach(({ from, to }, i) => {
      if (this.has(from) && this.has(to)) cy.add({ group: "edges", data: { id: `__ponte__:${i}`, source: from, target: to }, classes: "ponte" });
    });
    const s = this.suggestion;
    const edge = s ? cy.getElementById(s.edge) : cy.collection();
    const box = cy.container();
    // legível fora do canvas (testes e diagnóstico): qual sugestão está desenhada
    if (box) box.dataset.sugestao = s && edge.length ? s.label : "";
    if (!s || !edge.length || !edge.isEdge()) return;
    cy.add({ group: "edges", data: { id: `__sug__:${s.edge}`, source: edge.source().id(), target: edge.target().id(), label: s.label }, classes: "sugestao" });
  }

  // -------------------------------------------------------------- classes de estado

  private diffClass(name: string, ids: Set<string>) {
    const cy = this.cy;
    cy.elements(`.${name}`).forEach((e) => {
      if (!ids.has(e.id())) e.removeClass(name);
    });
    for (const id of ids) {
      const e = cy.getElementById(id);
      if (e.length && !e.hasClass(name)) e.addClass(name);
    }
  }

  /** Aplica as classes de estado por diferença; com `keep`, o resto esmaece. */
  applyClasses(classes: Record<string, Set<string>>, keep: Set<string> | null, selected: string) {
    const cy = this.cy;
    cy.batch(() => {
      for (const [name, ids] of Object.entries(classes)) this.diffClass(name, ids);
      const fade = keep ? cy.elements().filter((e) => !keep.has(e.id()) && !(e.isNode() && (e as NodeSingular).isParent())) : cy.collection();
      cy.elements(".esmaecido").not(fade).removeClass("esmaecido");
      fade.not(".esmaecido").addClass("esmaecido");
      // contagens legíveis fora do canvas (testes e diagnóstico): nós esmaecidos e destacados pelo Trabalho
      const box = cy.container();
      if (box) {
        box.dataset.esmaecidos = String(cy.nodes(".esmaecido").length);
        box.dataset.trabalho = String(cy.nodes(".trabalho-no").length);
        box.dataset.consulta = String(cy.nodes(".consulta-no").length);
      }
      cy.elements(":selected").forEach((e) => {
        if (e.id() !== selected) e.unselect();
      });
      const s = selected ? cy.getElementById(selected) : cy.collection();
      if (s.length && !s.selected()) s.select();
    });
    this.scheduleLabels();
  }

  /** Pulso único no caminho novo, escalonado por salto. */
  pulsePath(edgeIds: string[]) {
    const key = edgeIds.join(">");
    if (key === this.lastPathPulse) return;
    this.lastPathPulse = key;
    if (!edgeIds.length) return;
    edgeIds.forEach((id, i) => this.pulse(this.cy.getElementById(id), 0.75, 450 - 60 * Math.min(edgeIds.length, 4), 60 * i));
  }

  /** Pulso nas conexões do nó em foco (sem mover nós nem zoom). */
  pulseFocus(id: string) {
    const n = this.cy.getElementById(id);
    if (!n.length || !n.isNode()) return;
    this.pulse((n as NodeSingular).connectedEdges(), 0.6, 450, 0);
  }

  private pulse(eles: Collection, peak: number, duration: number, delay: number) {
    if (this.opts.reducedMotion || !eles.length || this.cy.nodes().length > MANY) return;
    window.setTimeout(() => {
      eles.forEach((e) => {
        if (e.removed()) return;
        e.animation({ style: { "underlay-opacity": peak, "underlay-padding": 6 }, duration: duration / 2 } as cytoscape.AnimationOptions)
          .play()
          .promise()
          .then(() => e.animation({ style: { "underlay-opacity": 0, "underlay-padding": 3 }, duration: duration / 2 } as cytoscape.AnimationOptions).play().promise())
          .then(() => e.removeStyle("underlay-opacity underlay-padding"));
      });
    }, delay);
  }

  // -------------------------------------------------------------- rótulos inteligentes (rotulos.js)

  scheduleLabels() {
    clearTimeout(this.labelTimer);
    if (this.labelFrame) return;
    this.labelFrame = requestAnimationFrame(() => {
      this.labelFrame = 0;
      this.updateLabels();
    });
  }

  private updateLabels() {
    const cy = this.cy;
    if (cy.destroyed()) return;
    const z = cy.zoom();
    const ext = cy.extent();
    const pad = 60 / z;
    const inView = (p: Pos) => p.x >= ext.x1 - pad && p.x <= ext.x2 + pad && p.y >= ext.y1 - pad && p.y <= ext.y2 + pad;
    const nodes = cy.nodes(":childless").filter((n) => !n.hasClass("grupo-colapsado") && !n.hasClass("ausente"));
    const priority = (n: NodeSingular) =>
      n.selected() ||
      n.hasClass("recorte-ia") ||
      n.hasClass("busca-hit") ||
      n.hasClass("caminho") ||
      n.hasClass("impacto-direto") ||
      n.hasClass("hover") ||
      n.hasClass("canvas-no") ||
      n.hasClass("trabalho-no") ||
      n.hasClass("forcado") ||
      n.hasClass("consulta-no") ||
      n.hasClass("rastro-escrito") ||
      n.hasClass("ponte-no") ||
      n.hasClass("recem") ||
      ((n.hasClass("viz-saida") || n.hasClass("viz-entrada")) && z >= 0.5) ||
      (n.hasClass("impacto-transitivo") && z >= 0.7);
    const mobileSmall = this.opts.mobile && z < MOBILE_LEGIBLE_ZOOM;
    const onDemand = z < 0.9;
    // abaixo disso o nome do nó não se lê: quem orienta é o panorama das comunidades
    const unreadable = z < 0.55;
    // no celular o nome tem tamanho de leitura em qualquer zoom; o que não couber fica de fora
    const font = this.opts.mobile ? Math.max(LABEL_FONT, Math.min(MOBILE_LABEL / z, LABEL_FONT * 4)) : LABEL_FONT;
    const community = this.view?.local?.hops === 0;
    const candidates: { n: NodeSingular; pri: boolean }[] = [];
    nodes.forEach((n) => {
      const node = n as NodeSingular;
      if (!inView(node.position())) return;
      const pri = priority(node);
      const deg = (node.data("degree") as number) ?? 0;
      if (community || (mobileSmall ? deg >= 10 || node.selected() : !onDemand || pri || (deg >= 10 && !unreadable))) candidates.push({ n: node, pri });
    });
    candidates.sort((a, b) => Number(b.pri) - Number(a.pri) || ((b.n.data("degree") as number) ?? 0) - ((a.n.data("degree") as number) ?? 0) || (a.n.id() < b.n.id() ? -1 : 1));
    const cell = 64;
    type Spot = { x1: number; y1: number; x2: number; y2: number; small?: boolean };
    const grid = new Map<string, Spot[]>();
    const shown = new Map<string, Side>();
    const reserve = (box: Spot) => {
      for (let gx = Math.floor(box.x1 / cell); gx <= Math.floor(box.x2 / cell); gx++)
        for (let gy = Math.floor(box.y1 / cell); gy <= Math.floor(box.y2 / cell); gy++) {
          const k = `${gx},${gy}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k)!.push(box);
        }
    };
    // no celular o nome é grande perto dos nós: ele também não pode cobrir nenhum
    if (this.opts.mobile)
      nodes.forEach((n) => {
        if (!inView((n as NodeSingular).position())) return;
        const p = (n as NodeSingular).renderedPosition();
        const r = (n as NodeSingular).renderedWidth() / 2 - 1;
        reserve({ x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r, small: ((n.data("size") as number) || 24) < HUB_SIZE });
      });
    for (const { n, pri } of candidates) {
      const p = n.renderedPosition();
      const label = String(n.data("label") ?? "");
      // a fonte acompanha o zoom sem teto; a caixa de colisão também, senão os rótulos se sobrepõem de perto
      const scale = (font / LABEL_FONT) * z * ((n.data("nameScale") as number) || 1);
      // no celular o nome quebra em linhas curtas: cabe entre os vizinhos e na largura da tela
      const lines = this.opts.mobile ? Math.ceil((label.length * 6 * 1.1) / MOBILE_LINE) : 1;
      const w = Math.max(20, Math.min(label.length * 6, lines > 1 ? MOBILE_LINE : Infinity) * scale);
      const h = (lines * 12 + 2) * scale;
      const hub = ((n.data("size") as number) || 24) >= HUB_SIZE;
      const half = n.renderedHeight() / 2 + 4 * z;
      const spots: Record<Side, Spot> = {
        bottom: { x1: p.x - w / 2, y1: p.y + half, x2: p.x + w / 2, y2: p.y + half + h },
        top: { x1: p.x - w / 2, y1: p.y - half - h, x2: p.x + w / 2, y2: p.y - half },
        right: { x1: p.x + half, y1: p.y - h / 2, x2: p.x + half + w, y2: p.y + h / 2 },
        left: { x1: p.x - half - w, y1: p.y - h / 2, x2: p.x - half, y2: p.y + h / 2 },
      };
      const fits = (box: Spot, over: boolean) => {
        if (this.opts.mobile && (box.x1 < 0 || box.x2 > cy.width())) return false;
        for (let gx = Math.floor(box.x1 / cell); gx <= Math.floor(box.x2 / cell); gx++)
          for (let gy = Math.floor(box.y1 / cell); gy <= Math.floor(box.y2 / cell); gy++)
            if ((grid.get(`${gx},${gy}`) ?? []).some((o) => !(over && o.small) && o.x1 < box.x2 && o.x2 > box.x1 && o.y1 < box.y2 && o.y2 > box.y1)) return false;
        return true;
      };
      // no celular o nome vai para o lado livre do nó; só o de um nó grande pode cobrir um pequeno
      const sides: Side[] = this.opts.mobile ? ["bottom", "top", "right", "left"] : ["bottom"];
      let side = sides.find((s) => fits(spots[s], false)) ?? (hub && this.opts.mobile ? sides.find((s) => fits(spots[s], true)) : undefined);
      // no celular os destacados só têm a vez antes dos outros: sempre com nome, o selecionado ou quem nomeia a parte à vista
      const always = this.opts.mobile ? n.selected() || (community && !cy.nodes(":selected").length && n.id() === this.view?.local?.root) : pri;
      if (!side && !always) continue;
      side ??= "bottom";
      shown.set(n.id(), side);
      reserve(spots[side]);
    }
    const edgeLabels = new Set<string>();
    if (z >= 1.6) {
      cy.edges()
        // aresta escondida não tem meio calculado
        .filter((e) => !e.hasClass("agregada") && e.visible() && inView((e as EdgeSingular).midpoint()))
        .sort((a, b) => ((b.data("prox") as number) ?? 0) - ((a.data("prox") as number) ?? 0))
        .slice(0, 200)
        .forEach((e) => {
          edgeLabels.add(e.id());
        });
    }
    cy.batch(() => {
      nodes.forEach((n) => {
        const node = n as NodeSingular;
        const hide = !shown.has(node.id());
        if (hide !== node.hasClass("sem-rotulo")) node.toggleClass("sem-rotulo", hide);
        if (!hide && this.opts.mobile) {
          const size = font * ((node.data("nameScale") as number) || 1);
          node.style({ "font-size": size, "text-wrap": "wrap", "text-max-width": `${(size / LABEL_FONT) * MOBILE_LINE}px`, ...TEXT_SIDE[shown.get(node.id())!] });
        }
        const small = this.opts.mobile || ((node.data("size") as number) || 24) * z < 14;
        if (small !== node.hasClass("sem-icone")) node.toggleClass("sem-icone", small);
      });
      cy.edges().forEach((e) => {
        const on = edgeLabels.has(e.id());
        if (on !== e.hasClass("rot-tipo")) e.toggleClass("rot-tipo", on);
      });
    });
  }

  // -------------------------------------------------------------- câmera

  private animateTo(target: { zoom: number; pan: Pos }, duration = 350) {
    const cy = this.cy;
    cy.stop(true, false);
    if (this.opts.reducedMotion) {
      cy.viewport(target);
      return;
    }
    cy.animate(target as cytoscape.AnimateOptions, { duration, easing: "ease-in-out-cubic" } as cytoscape.AnimationOptions);
  }

  /** Parte do palco que nada cobre: prévia ou folha no celular, painel de análise ao lado e barra do tempo embaixo. */
  private uncovered() {
    const cy = this.cy;
    const container = cy.container()!;
    const area = { width: cy.width(), height: cy.height() };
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
    if (area.width < 160) area.width = cy.width();
    if (area.height < 120) area.height = cy.height();
    return area;
  }

  /** Caixa a enquadrar. No celular o nome tem tamanho fixo na tela: contá-lo afastaria a câmera e ele cresceria de novo. */
  private boxOf(eles: Collection) {
    const moving = eles.nodes().some((n) => (n as NodeSingular).animated());
    if (!moving) return eles.boundingBox({ includeLabels: !this.opts.mobile });
    // no meio de uma mudança de lugar vale o destino: medir em trânsito deixaria o mapa fora do centro
    const bb = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    eles.nodes(":childless").forEach((e) => {
      const n = e as NodeSingular;
      const { x, y } = this.positions.get(n.id()) ?? n.position();
      const r = ((n.data("size") as number) || 24) / 2 + 4;
      bb.x1 = Math.min(bb.x1, x - r);
      bb.y1 = Math.min(bb.y1, y - r);
      bb.x2 = Math.max(bb.x2, x + r);
      bb.y2 = Math.max(bb.y2, y + r);
    });
    return bb;
  }

  /** Câmera que centra a caixa na área descoberta; com `padding`, também escolhe o zoom em que ela cabe. */
  private frame(bb: { x1: number; y1: number; x2: number; y2: number }, padding: number | null, zoom = this.cy.zoom()) {
    const { width, height: free } = this.uncovered();
    // comunidade aberta no celular: tudo dela cabe abaixo dos controles do alto do palco
    const top = this.opts.mobile && this.view?.local?.hops === 0 && free > 2 * MOBILE_CHROME ? MOBILE_CHROME : 0;
    const height = free - top;
    if (padding !== null) zoom = Math.min(FIT_ZOOM, (width - 2 * padding) / Math.max(1, bb.x2 - bb.x1), (height - 2 * padding) / Math.max(1, bb.y2 - bb.y1));
    zoom = Math.max(this.cy.minZoom(), Math.min(this.cy.maxZoom(), zoom));
    return { zoom, pan: { x: (width - (bb.x1 + bb.x2) * zoom) / 2, y: top + (height - (bb.y1 + bb.y2) * zoom) / 2 } };
  }

  /** Enquadramento do próprio mapa: a câmera segue acompanhando até alguém mexer nela. */
  private frameAll(animate: boolean) {
    const wanted = this.view?.local ? [] : this.preferred.filter((id) => this.has(id));
    if (wanted.length) {
      let eles = this.cy.collection();
      for (const id of wanted) eles = eles.union(this.cy.getElementById(id));
      const frame = this.frame(this.boxOf(eles), this.opts.mobile ? 24 : 120);
      if (animate) this.animateTo(frame, 300);
      else {
        this.cy.stop(true, false);
        this.cy.viewport(frame);
      }
      this.following = true;
      return false;
    }
    // uma vizinhança é pequena e a bússola só se entende inteira
    const densest = this.fitAll(this.opts.mobile && !this.view?.local, animate);
    this.following = true;
    return densest;
  }

  /** Durante a acomodação basta a caixa dos centros: medir cada aresta e rótulo por quadro custaria mais que o layout. */
  private follow(at: Float32Array) {
    let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < at.length; i += 2) {
      x1 = Math.min(x1, at[i]);
      x2 = Math.max(x2, at[i]);
      y1 = Math.min(y1, at[i + 1]);
      y2 = Math.max(y2, at[i + 1]);
    }
    this.cy.viewport(this.frame({ x1: x1 - 30, y1: y1 - 30, x2: x2 + 30, y2: y2 + 30 }, 30));
  }

  /** Nós que abrem no centro da tela; não tira a câmera de quem já a moveu. */
  prefer(ids: string[]) {
    if (ids.join("|") === this.preferred.join("|")) return;
    this.preferred = ids;
    if (this.cy.nodes().length) this.refit();
  }

  /** Um painel abriu ou fechou sobre o palco: enquadra de novo, a menos que a pessoa já tenha mexido na câmera. */
  refit() {
    if (this.following && !this.settlingNow) this.frameAll(true);
  }

  /** Câmera pedida de fora (volta de um canvas, visão anterior). */
  setCamera(vp: { zoom: number; pan: Pos }) {
    this.following = false;
    this.cy.stop(true, false);
    this.cy.viewport(vp);
  }

  /** Caixa do mapa inteiro. No mapa numa data ela conta também com quem ainda não surgiu: reproduzir não move a câmera. */
  private whole() {
    const bb = this.boxOf(this.cy.elements());
    if (!this.absent.size) return bb;
    this.cy.nodes(".ausente").forEach((n) => {
      const { x, y } = (n as NodeSingular).position();
      bb.x1 = Math.min(bb.x1, x - 30);
      bb.x2 = Math.max(bb.x2, x + 30);
      bb.y1 = Math.min(bb.y1, y - 30);
      bb.y2 = Math.max(bb.y2, y + 30);
    });
    return bb;
  }

  /** Enquadra tudo; no celular, sem deixar ilegível (vai à região mais conectada). Devolve se foi para a região. */
  fitAll(legible = false, animate = true): boolean {
    const cy = this.cy;
    if (!cy.nodes().length) return false;
    this.following = true;
    cy.stop(true, false);
    let frame = this.frame(this.whole(), this.opts.mobile ? 24 : 40);
    const partial = this.opts.mobile && legible && frame.zoom < MOBILE_LEGIBLE_ZOOM;
    if (partial) {
      const hub = cy.nodes(":childless").max((n) => n.degree(false)).ele;
      frame = this.frame(this.boxOf(hub.closedNeighborhood("node:childless")), null, MOBILE_LEGIBLE_ZOOM);
    }
    if (animate) this.animateTo(frame, 300);
    else cy.viewport(frame);
    return partial;
  }

  zoomBy(factor: number) {
    const { width, height } = this.uncovered();
    this.zoomAt({ x: width / 2, y: height / 2 }, factor);
  }

  private zoomAt(p: Pos, factor: number) {
    const cy = this.cy;
    this.following = false;
    cy.stop();
    const level = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor));
    if (this.opts.reducedMotion) cy.zoom({ level, renderedPosition: p });
    else cy.animate({ zoom: { level, renderedPosition: p } } as unknown as cytoscape.AnimateOptions, { duration: 180 } as cytoscape.AnimationOptions);
  }

  /** Leva a câmera até os elementos (zoom mínimo 1,1 para um nó; `fit` enquadra o conjunto). */
  goTo(ids: string[], opts: { fit?: boolean; zoomMin?: number; padding?: number } = {}) {
    const cy = this.cy;
    this.following = false;
    let eles = cy.collection();
    for (const id of ids) eles = eles.union(cy.getElementById(id));
    if (!eles.length) return;
    const zoom = Math.max(cy.zoom(), opts.zoomMin ?? 1.1);
    this.animateTo(this.frame(this.boxOf(eles), opts.fit ? opts.padding ?? (this.opts.mobile ? 24 : 70) : null, zoom));
  }

  /** Centraliza a seleção (ou tudo) sem forçar zoom. */
  centerOn(id: string) {
    const cy = this.cy;
    this.following = false;
    const el = id ? cy.getElementById(id) : cy.collection();
    const eles = el.length ? el : cy.elements();
    if (!eles.length) return;
    this.animateTo(this.frame(this.boxOf(eles), null));
  }

  /** Centraliza num ponto do modelo sem mudar o zoom (minimapa). */
  centerAt(p: Pos) {
    const cy = this.cy;
    this.following = false;
    cy.stop(true, false);
    const z = cy.zoom();
    cy.pan({ x: cy.width() / 2 - p.x * z, y: cy.height() / 2 - p.y * z });
  }

  panBy(dx: number, dy: number) {
    this.following = false;
    this.cy.panBy({ x: dx, y: dy });
  }

  /** Caixa do elemento na tela (relativa ao contêiner), para a barra flutuante. */
  renderedBox(id: string): { x1: number; y1: number; x2: number; y2: number } | null {
    const el = this.cy.getElementById(id);
    if (!el.length) return null;
    return el.renderedBoundingBox({ includeLabels: false, includeOverlays: false });
  }

  /** Vizinho visível mais próximo na direção (setor de ±60°, custo distância × (1 + desvio/45°)). */
  neighborInDirection(id: string, dx: number, dy: number): string | null {
    const cy = this.cy;
    const n = cy.getElementById(id);
    if (!n.length || !n.isNode()) return null;
    const p = (n as NodeSingular).position();
    let best: NodeSingular | null = null;
    let cost = Infinity;
    (n as NodeSingular).neighborhood("node").forEach((v) => {
      const node = v as NodeSingular;
      if (node.isParent()) return;
      const q = node.position();
      const vx = q.x - p.x;
      const vy = q.y - p.y;
      const d = Math.hypot(vx, vy);
      if (d < 0.01) return;
      const dev = (Math.acos(Math.max(-1, Math.min(1, (vx * dx + vy * dy) / d))) * 180) / Math.PI;
      if (dev > 60) return;
      const k = d * (1 + dev / 45);
      if (k < cost || (k === cost && best && node.id() < best.id())) {
        cost = k;
        best = node;
      }
    });
    return best ? (best as NodeSingular).id() : null;
  }

  /** O nó de maior grau dentro da visão (setas sem seleção). */
  mostConnectedInView(): string | null {
    const ext = this.cy.extent();
    const list = (this.cy.nodes(":childless").toArray() as NodeSingular[]).filter((n) => {
      const p = n.position();
      return p.x >= ext.x1 && p.x <= ext.x2 && p.y >= ext.y1 && p.y <= ext.y2;
    });
    list.sort((a, b) => b.degree(false) - a.degree(false) || (a.id() < b.id() ? -1 : 1));
    return list[0]?.id() ?? null;
  }

  has(id: string) {
    return this.cy.getElementById(id).length > 0;
  }

  unpin(id: string) {
    this.pinnedIds.delete(id);
    this.scheduleSave();
  }

  /** Mapa numa data: some o que ainda não existia, sem mover o resto; `recent` marca o que acabou de surgir. */
  showOnly(absent: Set<string>, recent: Set<string>) {
    this.absent = absent;
    this.recent = recent;
    this.cy.batch(() => {
      this.diffClass("ausente", absent);
      this.diffClass("recem", recent);
    });
    const box = this.cy.container();
    if (box) box.dataset.ausentes = String(this.cy.nodes(".ausente").length);
    this.scheduleLabels();
  }

  camera(){return {pan:this.cy.pan(),zoom:this.cy.zoom()}}
  coordinates():Map<string,Pos>{
    const out=new Map<string,Pos>();
    this.cy.nodes(":childless").forEach(n=>{out.set(n.id(),{...n.position()})});
    return out;
  }
  markInvestigation(ids:string[], changes:{id:string;kind:string}[]){
    if(this.cy.destroyed())return;
    this.cy.batch(()=>{
      this.diffClass("recorte-ia",new Set(ids));
      this.diffClass("rev-adicionado",new Set(changes.filter(c=>c.kind==="+").map(c=>c.id)));
      this.diffClass("rev-editado",new Set(changes.filter(c=>c.kind==="Δ").map(c=>c.id)));
    });
  }
  destroy() {
    if (this.saveTimer) this.saveNow();
    this.worker?.terminate();
    this.settlingNow = null;
    this.pull = null;
    clearTimeout(this.fadeTimer);
    cancelAnimationFrame(this.labelFrame);
    cancelAnimationFrame(this.viewportFrame);
    clearTimeout(this.labelTimer);
    clearTimeout(this.hoverTimer);
    this.viewportListeners.clear();
    this.resizeObserver?.disconnect();
    this.cy.destroy();
  }
}

const STATUS_CLASS: Record<string, string> = { active: "ativo", expired: "vencido", suspect: "suspeito", obsolete: "obsoleto" };

function curveDistance(e: EdgeSingular, smooth: boolean): string {
  const a = e.source().position();
  const b = e.target().position();
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const base = Math.max(smooth ? 12 : 30, Math.min(smooth ? 48 : 120, dist * (smooth ? 0.07 : 0.18)));
  const parallel = (e.parallelEdges().toArray() as EdgeSingular[]).sort((x, y) => x.id().localeCompare(y.id()));
  const i = Math.max(0, parallel.findIndex((x) => x.id() === e.id()));
  const side = i % 2 ? -1 : 1;
  const dir = e.source().id() <= e.target().id() ? 1 : -1;
  return `${dir * side * (base + Math.floor(i / 2) * (smooth ? 24 : 48))}px`;
}

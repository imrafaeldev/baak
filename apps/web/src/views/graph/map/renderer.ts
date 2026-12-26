// Desenho do mapa na placa de vídeo, com o Sigma 4. Recebe os elementos (elements.ts), pergunta a aparência de cada um
// (look.ts) e manda para a GPU só o que mudou. Aqui ficam também as transições de opacidade, o pulso das relações e a
// conversão da câmera. Gestos e o que está sob o ponteiro são do motor: nada é lido de volta da placa.
//
// Cada nó do mapa vira um a cinco elementos do Sigma: o corpo e, só quando existem, o halo com o contorno, os selos e as
// linhas do nome. Uma aresta realçada ganha outra por baixo, mais larga, que é o brilho.
import { MultiDirectedGraph } from "graphology";
import Sigma from "sigma";
import { bend, type Curve, type Elements, type MapEdge, MapNode, type Pos } from "./elements";
import { arrowLength, EDGE_FONT, edgeLook, type EdgeLook, LABEL_FONT, nodeLook, type NodeLook, type Palette } from "./look";
import { drawCanvas } from "./canvas";
import { needsCanvas, preferCanvas } from "./gpu";
import { NAME_LINE } from "./names";
import { COLLAPSED, DEPTH, glyphOf, HAIRLINE, KIND, LABEL_MARGIN, NO_TIP, PRIMITIVES, shapeIndex, shapeName, SHEET_NAME, strip, STROKE, tipName } from "./primitives";

type Attributes = Record<string, string | number>;
/** parte de um nó do mapa: deslocamento em relação ao centro dele e o que o Sigma desenha */
interface Part {
  dx: number;
  dy: number;
  at: Attributes;
}
interface NodeDrawing {
  node: MapNode;
  look: NodeLook;
  /** opacidades na tela agora: corpo, nome, halo e contorno */
  shown: number[];
  parts: Map<string, Part>;
}
interface EdgeDrawing {
  edge: MapEdge;
  look: EdgeLook;
  shown: number[];
  line: Attributes;
  glow: Attributes | null;
  pulse: { from: number; duration: number; peak: number } | null;
}
interface Fade {
  drawing: NodeDrawing | EdgeDrawing;
  from: number[];
  to: number[];
  start: number;
}

/** duração de uma troca de estado (esmaecer, realçar) */
const FADE = 200;
const LINE_HEIGHT = 1.14;
const CLEAR = "#00000000";
const PART = "\u0001";

export const withAlpha = (color: string, a: number) =>
  /^#[0-9a-f]{6}/i.test(color) ? `${color.slice(0, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}` : color;
const smooth = (t: number) => t * t * (3 - 2 * t);
const same = (a: Attributes, b: Attributes) => {
  for (const k in b) if (a[k] !== b[k]) return false;
  return true;
};
const bind = (names: string[]) => Object.fromEntries(names.map((name) => [name, { attribute: name }]));

/** tempo sem mudanças (ms) para preparar o desenho de um mapa coberto: o que está por cima dele aparece antes */
const WARM_UP = 1000;

interface EdgeLabelProgram {
  defaultFontKey: string;
  registerFont(family: string, weight: string): string;
}

/**
 * Nome da fonte para o atlas de letras, que guarda cada letra uma vez só. Enquanto a fonte não chega, o nome é outro
 * (com uma reserva que não existe no fim): quando ela chegar, as letras são desenhadas de novo.
 */
const legible = (font: string) => (document.fonts?.check(`400 10px ${font}`) && document.fonts.check(`600 10px ${font}`) ? font : `${font}, "a-caminho"`);

export interface RendererOptions {
  palette: Palette;
  font: string;
  mobile: boolean;
  curve: Curve;
  /** grafo grande: linhas retas no traçado automático */
  many: boolean;
  /** trocas de estado graduais */
  animate: boolean;
}

export class MapRenderer {
  /** nasce quando o mapa vai aparecer: preparar a placa custa caro para fazer sob uma tela que o cobre */
  private sigma: Sigma | null = null;
  private covered = false;
  private warmUp = 0;
  private graph = new MultiDirectedGraph<Attributes, Attributes>();
  private nodes = new Map<string, NodeDrawing>();
  private edges = new Map<string, EdgeDrawing>();
  /** de quem é cada elemento do Sigma */
  private owner = new Map<string, { node: MapNode; part: Part }>();
  private fades = new Map<object, Fade>();
  private pulsing = new Set<EdgeDrawing>();
  private frame = 0;
  private pencil = document.createElement("canvas").getContext("2d")!;
  private wrapped = new Map<string, string[]>();
  private family: string;
  private zoom = 1;
  private pan: Pos = { x: 0, y: 0 };
  private cpu: HTMLCanvasElement | null = null;
  private cpuFrame = 0;
  private lastMotion = -Infinity;
  private lastFrame = -Infinity;
  private renderStart = 0;
  private slowFrames = 0;
  get slow() {
    return this.cpu !== null;
  }

  private dead = false;

  constructor(
    private box: HTMLElement,
    private els: Elements,
    private opts: RendererOptions,
    private onFallback?: () => void,
  ) {
    this.family = legible(opts.font);
    if (needsCanvas()) this.openCanvas();
    else this.box.addEventListener("webglcontextlost", this.contextLost, true);
  }

  /** Outra tela está por cima do mapa (as comunidades, no celular, ou a lista)? */
  cover(covered: boolean) {
    this.covered = covered;
    // ao descobrir, espera o que esta mesma passada ainda vai mudar no mapa
    queueMicrotask(() => this.cpu ? this.requestCanvas() : this.prepare());
  }
  /** À vista, abre já; coberto, só depois de um tempo sem mudanças, para o primeiro toque não esperar por isso. */
  private prepare() {
    clearTimeout(this.warmUp);
    if (this.sigma || this.cpu) return;
    if (this.covered) this.warmUp = window.setTimeout(() => this.open(), WARM_UP);
    else this.open();
  }

  /** Prepara a placa e entrega o que há para desenhar. Sem nada no mapa, ou depois de destruído, não faz nada. */
  private open() {
    if (this.sigma || this.cpu || this.dead || !this.els.nodes.size) return;
    try {
      this.openSigma();
    } catch {
      this.useCanvas();
    }
  }

  private openSigma() {
    const sigma = new Sigma(this.graph, this.box, {
      primitives: PRIMITIVES,
      styles: {
        nodes: {
          ...bind(["x", "y", "size", "shape", "opacity", "visibility", "depth", "zIndex", "label", "labelColor", "labelSize", "labelFont", "labelVisibility", "labelPosition", "labelBackgroundColor"]),
          ...bind(Object.keys(PRIMITIVES.nodes.variables)),
          labelBackgroundPadding: 2,
          labelDepth: DEPTH.names,
          backdropVisibility: "hidden",
        },
        edges: {
          ...bind(["size", "color", "opacity", "visibility", "depth", "zIndex", "curvature", "head", "label", "labelColor", "labelSize", "labelFont", "labelVisibility", "labelBackgroundColor"]),
          ...bind(Object.keys(PRIMITIVES.edges.variables)),
          tail: NO_TIP,
          labelDepth: DEPTH.lit,
          labelPosition: "over",
          labelBackgroundPadding: 2,
        },
      },
      settings: {
        // uma unidade do grafo é um pixel no zoom 1: a câmera é a mesma conta de zoom e deslocamento do resto da tela
        autoRescale: false,
        itemSizesReference: "positions",
        zoomToSizeRatioFunction: (ratio: number) => ratio,
        stagePadding: 0,
        minNodeSize: 0,
        minEdgeThickness: HAIRLINE,
        allowInvalidContainer: true,
        renderEdgeLabels: true,
        enableEdgeEvents: false,
        labelPixelSnapping: false,
        // o toque é resolvido pelo motor; a leitura da placa fica no menor custo possível
        pickingDownSizingRatio: 32,
      },
    } as unknown as ConstructorParameters<typeof Sigma>[2]);
    this.sigma = sigma;
    sigma.on("afterTexturesUpload", this.writeEdgesInFont);
    sigma.on("beforeRender", () => { this.renderStart = performance.now(); });
    sigma.on("afterRender", this.checkFrame);
    this.box.dataset.renderer = "webgl";
    sigma.getMouseCaptor().enabled = false;
    sigma.getTouchCaptor().enabled = false;
    this.place();
  }

  // -------------------------------------------------------------- opções e câmera

  /** Tema, fonte, tela ou traçado: tudo é redesenhado na próxima passada, a menos que `repaint` diga que não. */
  setOptions(opts: Partial<RendererOptions>, repaint = true) {
    this.opts = { ...this.opts, ...opts };
    this.family = legible(this.opts.font);
    if (opts.font !== undefined) this.wrapped.clear();
    if (repaint) for (const e of this.els.all()) e.dirty = true;
  }

  setView(zoom: number, pan: Pos) {
    this.zoom = zoom;
    this.pan = pan;
    this.lastMotion = performance.now();
    if (this.cpu) this.requestCanvas();
    else this.place();
  }
  /** Entrega a câmera ao Sigma, que desenha no próximo quadro. */
  private place() {
    const { zoom, pan, sigma } = this;
    if (!sigma) return;
    const { width, height } = sigma.getDimensions();
    if (!width || !height) return;
    const side = Math.max(width, height);
    sigma.getCamera().setState({ x: 0.5 + (width / 2 - pan.x) / zoom / side, y: 0.5 - (height / 2 - pan.y) / zoom / side, ratio: 1 / zoom, angle: 0 });
  }
  resize() {
    if (this.cpu) return this.requestCanvas();
    this.sigma?.resize();
    this.place();
    this.sigma?.scheduleRender();
  }

  /** Só avalia quadros consecutivos durante o movimento. Pausas entre gestos e abas ocultas não contam. */
  private checkFrame = () => {
    const now = performance.now();
    const elapsed = now - this.lastFrame;
    this.lastFrame = now;
    const moving = !this.covered && !document.hidden && this.renderStart - this.lastMotion < 250;
    const slow = now - this.renderStart > 42 || (elapsed > 42 && elapsed < 250);
    this.slowFrames = moving && slow ? this.slowFrames + 1 : 0;
    if (this.slowFrames >= 5) queueMicrotask(this.useCanvas);
  };

  private openCanvas() {
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
    this.box.append(canvas);
    this.box.dataset.renderer = "canvas";
    this.cpu = canvas;
    this.requestCanvas();
  }

  private contextLost = () => queueMicrotask(this.useCanvas);

  private useCanvas = () => {
    if (this.dead || this.cpu) return;
    this.box.removeEventListener("webglcontextlost", this.contextLost, true);
    clearTimeout(this.warmUp);
    cancelAnimationFrame(this.frame);
    preferCanvas();
    try {
      this.sigma?.kill();
    } catch {
      // Um contexto perdido pode impedir a liberação de recursos do Sigma.
    } finally {
      this.sigma = null;
      this.graph.clear();
      this.nodes.clear();
      this.edges.clear();
      this.owner.clear();
      this.fades.clear();
      this.pulsing.clear();
      this.box.replaceChildren();
      this.openCanvas();
      this.onFallback?.();
    }
  };

  private requestCanvas = () => {
    const canvas = this.cpu;
    if (!canvas || this.dead || this.covered || this.cpuFrame) return;
    this.cpuFrame = requestAnimationFrame(() => {
      this.cpuFrame = 0;
      if (this.covered) return;
      drawCanvas(canvas, this.els, this.opts, this.zoom, this.pan, this.requestCanvas);
    });
  };

  // -------------------------------------------------------------- nó

  private font(bold: boolean) {
    return `${bold ? 600 : 400} ${this.family}`;
  }

  /** O Sigma 4 escreve nas arestas sempre em "sans-serif": a fonte do tema entra como a padrão do programa delas. */
  private writeEdgesInFont = () => {
    const { edgeLabelProgram: program } = (this.sigma as unknown as { internals: { edgeLabelProgram: EdgeLabelProgram | null } }).internals;
    if (program) program.defaultFontKey = program.registerFont(this.family, "400");
  };

  /** Nome em linhas de até NAME_LINE, quebrado nos espaços. */
  private lines(text: string): string[] {
    let out = this.wrapped.get(text);
    if (!out) {
      this.pencil.font = `400 ${LABEL_FONT}px ${this.opts.font}`;
      out = [];
      for (const word of text.split(" ")) {
        const last = out.at(-1);
        if (last !== undefined && this.pencil.measureText(`${last} ${word}`).width <= NAME_LINE) out[out.length - 1] = `${last} ${word}`;
        else out.push(word);
      }
      this.wrapped.set(text, out);
    }
    return out;
  }

  private nodeParts({ node: n, look, shown }: NodeDrawing): Map<string, Part> {
    const T = this.opts.palette;
    const [opacity, name, halo, ring] = shown;
    const parts = new Map<string, Part>();
    const visibility = look.hidden ? "hidden" : "visible";
    const base: Attributes = { visibility, opacity, zIndex: 0, label: "", labelVisibility: "hidden", labelColor: CLEAR, labelBackgroundColor: CLEAR, labelSize: LABEL_FONT, labelFont: this.font(false), labelPosition: "below", paper: CLEAR, line: CLEAR, ink: CLEAR, mark: CLEAR, stroke: 0, dashes: 0, gap: 0, glow: 0, wide: 0, high: 0, glyph: -1, outline: 0 };
    const written = (text: string, size: number, labelPosition: string): Attributes => ({
      label: text,
      labelVisibility: name > 0.01 && text ? "visible" : "hidden",
      labelColor: withAlpha(look.textColor, name),
      labelBackgroundColor: look.plate ? withAlpha(T.sup0, look.plate * name) : CLEAR,
      labelSize: size,
      labelFont: this.font(look.bold),
      labelPosition,
    });
    const text = (key: string, dx: number, dy: number, line: string, size: number, position = "over") =>
      parts.set(key, { dx, dy, at: { ...base, shape: SHEET_NAME, size: 0, span: 1, reach: 1, kind: KIND.text, depth: DEPTH.names, ...written(line, size, position) } });
    const stroke = { stroke: look.borderWidth, dashes: STROKE[look.borderStyle], paper: withAlpha(look.fill, look.fillOpacity), line: withAlpha(look.border, look.borderOpacity) };

    if (n.group) {
      const b = this.els.groupBox(n);
      const wide = b ? (b.x2 - b.x1) / 2 : 0;
      const high = b ? (b.y2 - b.y1) / 2 : 0;
      const span = Math.max(wide, high) + 2;
      const at = b ? visibility : "hidden";
      parts.set("", { dx: 0, dy: 0, at: { ...base, ...stroke, visibility: at, shape: SHEET_NAME, size: span, span, reach: span, kind: KIND.box, wide, high, depth: DEPTH.groups } });
      text("t0", 0, -high - 10 - look.textSize / 2, look.text, look.textSize);
      parts.get("t0")!.at.visibility = at;
      return parts;
    }

    const collapsed = n.kind === "gc";
    const radius = collapsed ? COLLAPSED.width / 2 : n.size / 2;
    const span = radius + look.borderWidth / 2;
    const shape = shapeName(n.data.shape, collapsed);
    const size = n.name?.size ?? look.textSize;
    const lines = n.name && !collapsed ? this.lines(look.text) : [look.text];
    const side = n.name?.side ?? "bottom";
    const alone = lines.length === 1;
    parts.set("", {
      dx: 0,
      dy: 0,
      at: {
        ...base,
        ...stroke,
        shape,
        size: span,
        span,
        reach: radius,
        kind: KIND.body,
        ink: look.icon || CLEAR,
        glyph: look.icon ? glyphOf(n.data.type) : -1,
        depth: DEPTH.nodes,
        ...(alone ? written(look.text, size, collapsed ? "over" : { bottom: "below", top: "above", right: "right", left: "left" }[side]) : {}),
      },
    });
    if (!alone) {
      const step = size * LINE_HEIGHT;
      const gap = span + LABEL_MARGIN;
      lines.forEach((line, i) => {
        const row = (i - (lines.length - 1) / 2) * step;
        if (side === "bottom") text(`t${i}`, 0, gap + step * (i + 0.5), line, size);
        else if (side === "top") text(`t${i}`, 0, -gap - step * (lines.length - i - 0.5), line, size);
        else text(`t${i}`, side === "right" ? span : -span, row, line, size, side);
      });
    }
    if (halo > 0.004 || ring > 0.004) {
      const h = look.halo;
      const r = look.ring;
      const reach = span;
      const outer = reach + Math.max(h ? h.pad * 1.2 : 0, r ? r.offset + r.width : 0) + 3;
      parts.set("a", {
        dx: 0,
        dy: 0,
        at: {
          ...base,
          shape: SHEET_NAME,
          size: outer,
          span: outer,
          reach,
          kind: KIND.aura,
          outline: shapeIndex(shape),
          depth: DEPTH.auras,
          paper: h ? withAlpha(h.color, halo) : CLEAR,
          glow: h?.pad ?? 0,
          line: r ? withAlpha(r.color, ring) : CLEAR,
          stroke: r?.width ?? 0,
          gap: (r?.offset ?? 0) / 2,
          dashes: r ? STROKE[r.style] : 0,
        },
      });
    }
    const { badge, canvas, risk } = n.data;
    if (look.icon && (badge || canvas || risk))
      parts.set("b", {
        dx: 0,
        dy: 0,
        at: { ...base, shape: SHEET_NAME, size: radius * 1.12, span: radius * 1.12, reach: radius, kind: KIND.badges, depth: DEPTH.nodes, zIndex: 1, ink: T.sup0, paper: badge || CLEAR, line: canvas || CLEAR, mark: risk || CLEAR },
      });
    return parts;
  }

  private center(n: MapNode): Pos {
    if (!n.group) return n;
    const b = this.els.groupBox(n);
    return b ? { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 } : n;
  }

  private writeNode(d: NodeDrawing) {
    const next = this.nodeParts(d);
    const { x, y } = this.center(d.node);
    for (const key of d.parts.keys()) if (!next.has(key)) this.drop(d.node.id + (key && PART + key));
    for (const [key, part] of next) {
      const id = d.node.id + (key && PART + key);
      const before = d.parts.get(key);
      this.owner.set(id, { node: d.node, part });
      if (!before) this.graph.addNode(id, { ...part.at, x: x + part.dx, y: -(y + part.dy) });
      else if (before.dx !== part.dx || before.dy !== part.dy || !same(before.at, part.at)) this.graph.mergeNodeAttributes(id, { ...part.at, x: x + part.dx, y: -(y + part.dy) });
    }
    d.parts = next;
  }
  private drop(id: string) {
    this.owner.delete(id);
    if (this.graph.hasNode(id)) this.graph.dropNode(id);
  }

  // -------------------------------------------------------------- aresta

  private curvature(e: MapEdge) {
    const offset = bend(e, this.opts.curve, this.opts.many);
    return offset ? offset / (Math.hypot(e.target.x - e.source.x, e.target.y - e.source.y) || 1) : 0;
  }

  private edgeLines({ edge: e, look, shown, pulse }: EdgeDrawing): { line: Attributes; glow: Attributes | null } {
    const T = this.opts.palette;
    const [opacity, glowing] = shown;
    const curvature = this.curvature(e);
    const arrow = arrowLength(look.width, look.arrowScale);
    const visibility = look.hidden ? "hidden" : "visible";
    const plain: Attributes = { visibility, curvature, label: "", labelVisibility: "hidden", labelColor: CLEAR, labelBackgroundColor: CLEAR, labelSize: EDGE_FONT, labelFont: this.font(false), dash: 0, rest: 0, tip: 0 };
    const line: Attributes = {
      ...plain,
      size: strip(look.width, arrow),
      color: look.color,
      opacity,
      depth: look.z ? DEPTH.lit : DEPTH.lines,
      zIndex: look.z,
      head: tipName(look.arrow),
      width: look.width,
      tip: arrow,
      ...(look.style === "solid" ? {} : { dash: look.dash[0], rest: look.dash[1] }),
      ...(look.label ? { label: look.label, labelVisibility: "visible", labelColor: withAlpha(T.text2, opacity), labelBackgroundColor: withAlpha(T.sup0, 0.9 * opacity) } : {}),
    };
    // o pulso soma ao brilho que a aresta já tem
    const beat = pulse ? Math.sin(Math.PI * Math.max(0, Math.min(1, (performance.now() - pulse.from) / pulse.duration))) : 0;
    const strength = Math.max(glowing, beat * (pulse?.peak ?? 0));
    if (strength <= 0.004) return { line, glow: null };
    const pad = Math.max(look.glow?.pad ?? 0, 3 + 3 * beat);
    const width = look.width + 2 * pad;
    return { line, glow: { ...plain, size: strip(width), width, color: look.glow?.color ?? T.est.selection, opacity: strength * (look.hidden ? 0 : 1), depth: DEPTH.glows, zIndex: 0, head: NO_TIP } };
  }

  private writeEdge(d: EdgeDrawing, fresh = false) {
    const { line, glow } = this.edgeLines(d);
    const { id, source, target } = d.edge;
    if (fresh) this.graph.addDirectedEdgeWithKey(id, source.id, target.id, line);
    else if (!same(d.line, line)) this.graph.mergeEdgeAttributes(id, line);
    const under = id + PART;
    if (glow && !d.glow) this.graph.addDirectedEdgeWithKey(under, source.id, target.id, glow);
    else if (glow && d.glow && !same(d.glow, glow)) this.graph.mergeEdgeAttributes(under, glow);
    else if (!glow && d.glow) this.graph.dropEdge(under);
    d.line = line;
    d.glow = glow;
  }

  // -------------------------------------------------------------- sincronização

  /** Leva à placa o que mudou desde a última vez. */
  paint() {
    if (this.cpu) return this.requestCanvas();
    const { els, opts } = this;
    for (const [id, d] of this.edges) {
      const now = els.edges.get(id);
      // a ponta pode ter sido refeita com o mesmo nome: a linha antiga saiu junto com ela
      if (now === d.edge && els.nodes.get(now.source.id) === now.source && els.nodes.get(now.target.id) === now.target) continue;
      if (d.glow) this.graph.dropEdge(id + PART);
      this.graph.dropEdge(id);
      this.edges.delete(id);
      this.fades.delete(d);
      this.pulsing.delete(d);
    }
    for (const [id, d] of this.nodes) {
      if (els.nodes.get(id) === d.node) continue;
      for (const key of d.parts.keys()) this.drop(id + (key && PART + key));
      this.nodes.delete(id);
      this.fades.delete(d);
    }
    for (const n of els.nodes.values()) {
      const d = this.nodes.get(n.id);
      if (d && !n.dirty && !n.group) continue;
      n.dirty = false;
      const look = nodeLook(n, opts.palette, opts.mobile);
      const to = [look.opacity, look.text ? look.opacity * look.textOpacity : 0, look.halo?.opacity ?? 0, look.ring?.opacity ?? 0];
      if (!d) {
        const fresh: NodeDrawing = { node: n, look, shown: to, parts: new Map() };
        this.nodes.set(n.id, fresh);
        this.writeNode(fresh);
        continue;
      }
      // o que está saindo guarda a aparência antiga até sumir
      const old = d.look;
      d.look = opts.animate ? { ...look, text: look.text || old.text, halo: look.halo ?? old.halo, ring: look.ring ?? old.ring } : look;
      this.fade(d, to);
      this.writeNode(d);
    }
    for (const e of els.edges.values()) {
      const d = this.edges.get(e.id);
      if (d && !e.dirty) continue;
      e.dirty = false;
      const look = edgeLook(e, opts.palette);
      const to = [look.opacity, look.glow?.opacity ?? 0];
      if (!d) {
        const fresh: EdgeDrawing = { edge: e, look, shown: to, line: {}, glow: null, pulse: null };
        this.edges.set(e.id, fresh);
        this.writeEdge(fresh, true);
        continue;
      }
      d.look = opts.animate ? { ...look, glow: look.glow ?? d.look.glow } : look;
      this.fade(d, to);
      this.writeEdge(d);
    }
    if (this.fades.size) this.run();
    this.prepare();
  }

  private fade(d: NodeDrawing | EdgeDrawing, to: number[]) {
    if (!this.opts.animate || to.every((v, i) => Math.abs(v - d.shown[i]) < 0.004)) {
      this.fades.delete(d);
      d.shown = to;
      return;
    }
    const going = this.fades.get(d);
    if (going && going.to.every((v, i) => v === to[i])) return;
    this.fades.set(d, { drawing: d, from: d.shown, to, start: performance.now() });
  }

  private write(d: NodeDrawing | EdgeDrawing) {
    if ("node" in d) this.writeNode(d);
    else this.writeEdge(d);
  }

  private run() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const now = performance.now();
      for (const [key, f] of this.fades) {
        const t = Math.min(1, (now - f.start) / FADE);
        f.drawing.shown = t < 1 ? f.from.map((v, i) => v + (f.to[i] - v) * smooth(t)) : f.to;
        if (t >= 1) this.fades.delete(key);
        this.write(f.drawing);
      }
      for (const d of this.pulsing) {
        if (now >= d.pulse!.from + d.pulse!.duration) {
          d.pulse = null;
          this.pulsing.delete(d);
        }
        this.writeEdge(d);
      }
      if (this.fades.size || this.pulsing.size) this.run();
    });
  }

  /** Brilho único que sobe e desce ao longo da aresta. */
  pulse(ids: string[], peak: number, duration: number, delay: number) {
    for (const id of ids) {
      const d = this.edges.get(id);
      if (!d) continue;
      d.pulse = { from: performance.now() + delay, duration, peak };
      this.pulsing.add(d);
    }
    if (this.pulsing.size) this.run();
  }

  /** Os nós mudaram de lugar. As curvas são refeitas para as arestas de `around`, ou para todas com `null`. */
  moved(around: Iterable<MapNode> | null) {
    if (this.cpu) return this.requestCanvas();
    this.lastMotion = performance.now();
    for (const d of this.nodes.values()) if (d.node.group) this.writeNode(d);
    const centers = new Map<MapNode, Pos>();
    this.graph.updateEachNodeAttributes(
      (id, at) => {
        const o = this.owner.get(id)!;
        let c: Pos = o.node;
        if (o.node.group) {
          c = centers.get(o.node) ?? this.center(o.node);
          centers.set(o.node, c);
        }
        at.x = c.x + o.part.dx;
        at.y = -(c.y + o.part.dy);
        return at;
      },
      { attributes: ["x", "y"] },
    );
    if (around) for (const n of around) for (const e of n.edges) this.rebend(e);
    else for (const e of this.els.edges.values()) this.rebend(e);
  }
  private rebend(e: MapEdge) {
    const d = this.edges.get(e.id);
    if (!d || (!d.line.curvature && !this.curvature(e))) return;
    this.writeEdge(d);
  }

  /** O que está desenhado de um elemento (testes e diagnóstico). */
  look(id: string): NodeLook | EdgeLook | undefined {
    if (this.cpu) {
      const node = this.els.nodes.get(id);
      if (node) return nodeLook(node, this.opts.palette, this.opts.mobile);
      const edge = this.els.edges.get(id);
      if (edge) return edgeLook(edge, this.opts.palette);
    }
    return (this.nodes.get(id) ?? this.edges.get(id))?.look;
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.cpuFrame);
    this.box.removeEventListener("webglcontextlost", this.contextLost, true);
    delete this.box.dataset.renderer;
    clearTimeout(this.warmUp);
    this.fades.clear();
    this.pulsing.clear();
    this.sigma?.kill();
    this.box.replaceChildren();
  }
}

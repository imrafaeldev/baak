// Aparência de cada elemento do mapa a partir do tipo, dos dados e das classes de estado. É a folha de estilo do mapa:
// a ordem das regras define a precedência, do menos ao mais prioritário. Puro: quem desenha é o renderer.ts.
import type { MapEdge, MapNode } from "./elements";

/** O que o desenho usa do tema (engine.ts lê os tokens). */
export interface Palette {
  sup0: string;
  sup2: string;
  sup3: string;
  text: string;
  text2: string;
  text3: string;
  border: string;
  edge: string;
  violet: string;
  st: Record<string, string>;
  est: Record<string, string>;
  aggregated: string;
}

export type Stroke = "solid" | "dashed" | "dotted" | "double";
export interface Halo {
  color: string;
  opacity: number;
  /** quanto passa da borda do elemento, no plano do grafo */
  pad: number;
}
export interface Ring {
  color: string;
  width: number;
  /** vão entre o nó e o contorno */
  offset: number;
  style: Stroke;
  opacity: number;
}

export interface NodeLook {
  fill: string;
  fillOpacity: number;
  border: string;
  borderWidth: number;
  borderStyle: Stroke;
  borderOpacity: number;
  /** cor do ícone; vazio, sem ícone */
  icon: string;
  opacity: number;
  halo: Halo | null;
  ring: Ring | null;
  text: string;
  textColor: string;
  textOpacity: number;
  textSize: number;
  bold: boolean;
  /** fundo do nome, para ele se ler sobre as linhas */
  plate: number;
  hidden: boolean;
}

export interface EdgeLook {
  color: string;
  width: number;
  style: Stroke;
  /** traço e vão, no plano do grafo */
  dash: [number, number];
  opacity: number;
  arrow: string;
  arrowScale: number;
  glow: Halo | null;
  label: string;
  z: number;
  hidden: boolean;
}

export const LABEL_FONT = 10;
export const GROUP_FONT = 20;
export const EDGE_FONT = 9;

export function nodeLook(n: MapNode, T: Palette, mobile: boolean): NodeLook {
  const d = n.data;
  const is = (name: string) => n.classes.has(name);
  const look: NodeLook = {
    fill: d.fill ?? T.sup2,
    fillOpacity: 1,
    border: d.border ?? T.border,
    borderWidth: d.borderWidth ?? 1.5,
    borderStyle: d.borderStyle ?? "solid",
    borderOpacity: 1,
    icon: mobile ? "" : (d.tint ?? ""),
    opacity: d.opacity ?? 1,
    halo: null,
    ring: null,
    text: is("sem-rotulo") ? "" : d.label,
    textColor: T.text,
    textOpacity: 1,
    textSize: LABEL_FONT * (d.nameScale ?? 1),
    bold: false,
    plate: 0.85,
    hidden: is("ausente"),
  };
  const ring = (color: string, width: number, offset: number, style: Stroke, opacity = 1) => {
    look.ring = { color, width, offset, style, opacity };
  };
  const halo = (color: string, opacity: number, pad: number) => {
    look.halo = { color, opacity, pad };
  };
  if (n.kind === "g") {
    const over = is("hover-grupo");
    Object.assign(look, { fill: T.sup2, fillOpacity: 0.4, border: over ? T.text3 : T.border, borderWidth: 1, borderOpacity: over ? 1 : 0.7, icon: "" });
    Object.assign(look, { text: d.label, textColor: over ? T.text : T.text2, textSize: GROUP_FONT, bold: true, plate: 0 });
  } else if (n.kind === "gc") {
    Object.assign(look, { fill: T.sup3, border: T.border, icon: "", bold: true, plate: 0 });
  }
  const risk = d.risk || T.sup0;
  if (is("alto-grau")) ring(T.border, 1, 3, "solid");
  if (is("risco-lente")) ring(risk, 3.5, 2, "double");
  for (const [name, color, width, style] of [
    ["mud-criado", T.est.canvas, 4, "solid"],
    ["mud-alterado", T.est.impact, 3.5, "dashed"],
    ["mud-revalidado", T.est.out, 3.5, "dotted"],
  ] as const)
    if (is(name)) {
      ring(color, width, 3, style);
      halo(color, 0.22, 6);
    }
  if (is("mud-fora")) {
    look.opacity = 0.3;
    look.textOpacity = 0.35;
  }
  if (is("recorte-ia")) ring(T.est.path, 3, 5, "solid");
  if (is("rev-adicionado")) halo(T.est.out, 0.55, 9);
  if (is("rev-editado")) halo(T.st.expired, 0.55, 9);
  if (is("obsoleto")) look.fillOpacity = 0.5;
  if (is("viz-saida")) halo(T.est.out, 0.3, 7);
  if (is("viz-entrada")) halo(T.est.in, 0.3, 7);
  if (is("busca-hit")) halo(T.est.search, 0.3, 8);
  if (is("impacto-transitivo")) halo(T.est.impact, 0.25, 7);
  if (is("impacto-direto")) halo(T.est.impact, 0.45, 8);
  if (is("caminho")) halo(T.est.path, 0.45, 8);
  if (is("forcado")) ring(T.violet, 1.5, 4, "dotted", 0.9);
  if (is("canvas-no")) ring(T.est.canvas, 2.5, 6, is("forcado") ? "dotted" : "dashed");
  // foco no Trabalho ativo: um halo discreto, para não competir com a seleção nem com o canvas aberto
  if (is("trabalho-no")) halo(T.violet, 0.22, 7);
  if (is("rastro-lido")) ring(T.est.path, 3, 4, "solid");
  if (is("rastro-escrito")) {
    ring(T.est.canvas, 4, 4, "double");
    halo(T.est.canvas, 0.3, 9);
  }
  if (is("ponte-no")) halo(T.violet, 0.4, 10);
  if (is("recem")) halo(T.est.out, 0.5, 10);
  if (is("consulta-no")) {
    look.border = T.est.search;
    look.borderWidth = 3;
    halo(T.est.search, 0.25, 8);
  }
  if (is("risco-lente") && (is("forcado") || is("canvas-no"))) halo(risk, 0.35, 7);
  if (n.selected && !n.group) {
    ring(T.est.selection, 2.5, 3, "solid");
    halo(is("risco-lente") ? risk : T.est.selection, is("risco-lente") ? 0.4 : 0.35, 11);
  }
  // sob o cursor: um véu leve, que some diante de qualquer outro halo
  if (is("hover") && !look.halo) halo(T.est.hover, 0.14, 5);
  // o contorno recua, o nome continua legível: `textOpacity` multiplica `opacity`
  if (is("esmaecido")) Object.assign(look, { opacity: 0.25, textOpacity: 0.62 / 0.25 });
  if (is("hover-fora")) Object.assign(look, { opacity: 0.28, textOpacity: 0.62 / 0.28 });
  return look;
}

export function edgeLook(e: MapEdge, T: Palette): EdgeLook {
  const d = e.data;
  const is = (name: string) => e.classes.has(name);
  const look: EdgeLook = {
    color: T.edge,
    width: d.width,
    style: "solid",
    dash: [6, 3],
    opacity: 0.5,
    arrow: d.arrow,
    arrowScale: 0.6,
    glow: null,
    label: is("rot-tipo") ? d.typeLabel : "",
    z: 0,
    hidden: is("ausente") || e.source.has("ausente") || e.target.has("ausente"),
  };
  const glow = (color: string, opacity: number, pad: number) => {
    look.glow = { color, opacity, pad };
  };
  // grafo-conhecimento/confianca#natureza-da-relacao: a sugestão de tipo é desenhada à parte, tracejada e rotulada
  if (is("sugestao")) return { ...look, color: T.text2, width: 1.5, style: "dashed", dash: [6, 4], opacity: 0.9, arrow: "triangle", label: d.label ?? "", z: 11 };
  // ligação que ainda não existe: só um palpite, para a pessoa conferir (nunca parece relação gravada)
  if (is("ponte")) return { ...look, color: T.violet, width: 2.5, style: "dashed", dash: [4, 6], opacity: 1, arrow: "none", label: "", z: 13 };
  if (is("agregada")) Object.assign(look, { color: T.aggregated, arrow: "triangle", label: d.aggLabel ?? "", opacity: 0.7 });
  if (is("obsoleto")) Object.assign(look, { style: "dotted", dash: [1.5, 2.5], opacity: 0.3 });
  if (is("inter-grupo")) look.opacity = 0.2;
  const lit = is("hover-aresta") || is("destaque") || is("caminho") || e.selected;
  if (lit) Object.assign(look, { color: d.color, width: d.widthHi, arrowScale: 0.9 });
  if (is("hover-aresta")) Object.assign(look, { opacity: 0.95, z: 9 });
  if ((is("vencido") || is("suspeito")) && (is("destaque") || is("hover-aresta") || e.selected)) Object.assign(look, { style: "dashed", dash: [6, 3] });
  if (is("mud-fora")) look.opacity = 0.08;
  if (is("rev-adicionado")) glow(T.est.out, 0.55, 9);
  if (is("rev-editado")) glow(T.st.expired, 0.55, 9);
  if (is("destaque")) Object.assign(look, { opacity: 1, z: 10 });
  if (is("caminho")) {
    Object.assign(look, { width: 4, z: 12, opacity: 1 });
    glow(T.est.path, 0.35, 4);
  }
  if (is("contramao")) {
    Object.assign(look, { style: "dashed", dash: [6, 3] });
    glow(T.st.expired, 0.45, 4);
  }
  if (e.selected) {
    Object.assign(look, { label: d.typeLabel, opacity: 1 });
    glow(T.est.selection, 0.35, 4);
  }
  if (is("esmaecido") || is("hover-fora")) look.opacity = 0.06;
  return look;
}

/** Comprimento da seta no plano do grafo: tamanho fixo nas linhas finas, maior nas grossas. */
export const arrowLength = (width: number, scale: number) => 0.3 * Math.max(Math.pow(width * 13.37, 0.9), 29) * scale;

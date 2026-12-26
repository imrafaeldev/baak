// Quais nomes aparecem no mapa e de que lado do nó: os destacados e os mais ligados primeiro, sem um cobrir o outro.
// Puro: recebe os elementos e a câmera, devolve o lugar de cada nome à vista.
import type { Elements, MapEdge, MapNode, Pos, Side } from "./elements";
import { along } from "./elements";
import { LABEL_FONT } from "./look";

export interface View {
  zoom: number;
  pan: Pos;
  width: number;
  height: number;
}
/** abaixo deste zoom, os nomes de uma tela pequena não se leem */
export const MOBILE_LEGIBLE_ZOOM = 0.6;
/** menor tamanho do nome na tela do celular */
const MOBILE_LABEL = 11;
/** largura de uma linha do nome no celular, na escala de LABEL_FONT */
export const NAME_LINE = 96;
/** daqui para cima o nome orienta mais do que um nó pequeno que ele cubra */
const HUB_SIZE = 40;
const CELL = 64;

/** classes que põem o nome na frente dos outros */
const FIRST = ["recorte-ia", "busca-hit", "caminho", "impacto-direto", "hover", "canvas-no", "trabalho-no", "forcado", "consulta-no", "rastro-escrito", "ponte-no", "recem"];

interface Spot {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  small?: boolean;
}

export function placeNames(els: Elements, view: View, opts: { mobile: boolean; community: boolean; root?: string; anySelected: boolean }): { font: number; shown: Map<MapNode, Side> } {
  const { zoom: z, pan, width } = view;
  const { mobile, community } = opts;
  const at = (n: Pos): Pos => ({ x: n.x * z + pan.x, y: n.y * z + pan.y });
  const inView = (n: Pos) => {
    const p = at(n);
    return p.x >= -60 && p.x <= width + 60 && p.y >= -60 && p.y <= view.height + 60;
  };
  const nodes = [...els.nodes.values()].filter((n) => n.kind === "n" && !n.has("ausente") && inView(n));
  const first = (n: MapNode) =>
    n.selected || FIRST.some((name) => n.has(name)) || ((n.has("viz-saida") || n.has("viz-entrada")) && z >= 0.5) || (n.has("impacto-transitivo") && z >= 0.7);
  const mobileSmall = mobile && z < MOBILE_LEGIBLE_ZOOM;
  const onDemand = z < 0.9;
  // abaixo disso o nome do nó não se lê: quem orienta é o panorama das comunidades
  const unreadable = z < 0.65;
  // no celular o nome tem tamanho de leitura em qualquer zoom; o que não couber fica de fora
  const font = mobile ? Math.max(LABEL_FONT, Math.min(MOBILE_LABEL / z, LABEL_FONT * 4)) : LABEL_FONT;
  const candidates: { n: MapNode; pri: boolean }[] = [];
  for (const n of nodes) {
    const pri = first(n);
    const deg = n.data.degree;
    if (community || (mobileSmall ? deg >= 10 || n.selected : !onDemand || pri || (deg >= 10 && !unreadable))) candidates.push({ n, pri });
  }
  candidates.sort((a, b) => Number(b.pri) - Number(a.pri) || b.n.data.degree - a.n.data.degree || (a.n.id < b.n.id ? -1 : 1));

  const grid = new Map<string, Spot[]>();
  const cells = (box: Spot, visit: (key: string) => boolean | void) => {
    for (let gx = Math.floor(box.x1 / CELL); gx <= Math.floor(box.x2 / CELL); gx++)
      for (let gy = Math.floor(box.y1 / CELL); gy <= Math.floor(box.y2 / CELL); gy++) if (visit(`${gx},${gy}`)) return true;
    return false;
  };
  const reserve = (box: Spot) =>
    cells(box, (key) => {
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key)!.push(box);
    });
  // no celular o nome é grande perto dos nós: ele também não pode cobrir nenhum
  if (mobile)
    for (const n of nodes) {
      const p = at(n);
      const r = n.half.x * z - 1;
      reserve({ x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r, small: n.size < HUB_SIZE });
    }
  const shown = new Map<MapNode, Side>();
  for (const { n, pri } of candidates) {
    const p = at(n);
    const { label } = n.data;
    // a fonte acompanha o zoom sem teto; a caixa de colisão também, senão os nomes se sobrepõem de perto
    const scale = (font / LABEL_FONT) * z * (n.data.nameScale ?? 1);
    // no celular o nome quebra em linhas curtas: cabe entre os vizinhos e na largura da tela
    const lines = mobile ? Math.ceil((label.length * 6 * 1.1) / NAME_LINE) : 1;
    const w = Math.max(20, Math.min(label.length * 6, lines > 1 ? NAME_LINE : Infinity) * scale);
    const h = (lines * 12 + 2) * scale;
    const half = n.half.y * z + 4 * z;
    const spots: Record<Side, Spot> = {
      bottom: { x1: p.x - w / 2, y1: p.y + half, x2: p.x + w / 2, y2: p.y + half + h },
      top: { x1: p.x - w / 2, y1: p.y - half - h, x2: p.x + w / 2, y2: p.y - half },
      right: { x1: p.x + half, y1: p.y - h / 2, x2: p.x + half + w, y2: p.y + h / 2 },
      left: { x1: p.x - half - w, y1: p.y - h / 2, x2: p.x - half, y2: p.y + h / 2 },
    };
    const fits = (box: Spot, over: boolean) => {
      if (mobile && (box.x1 < 0 || box.x2 > width)) return false;
      return !cells(box, (key) => (grid.get(key) ?? []).some((o) => !(over && o.small) && o.x1 < box.x2 && o.x2 > box.x1 && o.y1 < box.y2 && o.y2 > box.y1));
    };
    // no celular o nome vai para o lado livre do nó; só o de um nó grande pode cobrir um pequeno
    const sides: Side[] = mobile ? ["bottom", "top", "right", "left"] : ["bottom"];
    let side = sides.find((s) => fits(spots[s], false)) ?? (mobile && n.size >= HUB_SIZE ? sides.find((s) => fits(spots[s], true)) : undefined);
    // no celular os destacados só têm a vez antes dos outros: sempre com nome, o selecionado ou quem nomeia a parte à vista
    const always = mobile ? n.selected || (community && !opts.anySelected && n.id === opts.root) : pri;
    if (!side && !always) continue;
    side ??= "bottom";
    shown.set(n, side);
    reserve(spots[side]);
  }
  return { font, shown };
}

/** Relações à vista que ganham o nome do tipo, de perto: as mais fortes, até 200. */
export function placeEdgeNames(els: Elements, view: View, bend: (e: MapEdge) => number): Set<MapEdge> {
  const { zoom: z, pan } = view;
  if (z < 1.6) return new Set();
  const list = [...els.edges.values()].filter((e) => {
    if (e.overlay || e.has("agregada") || e.has("ausente") || e.source.has("ausente") || e.target.has("ausente")) return false;
    const m = along(e, bend(e), 0.5);
    const x = m.x * z + pan.x;
    const y = m.y * z + pan.y;
    return x >= -60 && x <= view.width + 60 && y >= -60 && y <= view.height + 60;
  });
  return new Set(list.sort((a, b) => b.data.prox - a.data.prox).slice(0, 200));
}

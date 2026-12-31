// Silhueta de cada tipo de objeto e a folha de ícones: a mesma forma no mapa (map/) e no espaço 3D (space/).
import { iconPaths, typeIcon } from "../../components/Icon";
import { TYPE_SHAPE } from "../../theme";

export type Point = [number, number];
const polygon = (sides: number, turn = 0, r = 1): Point[] =>
  Array.from({ length: sides }, (_, i) => {
    const a = turn + (2 * Math.PI * i) / sides;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });

/** Contorno de cada forma: vértices (y para cima, raio perto de 1) e arredondamento dos cantos. O mapa
 * estica cada uma até encher a caixa do nó. O círculo fica de fora. */
export const OUTLINE: Record<string, [Point[], number]> = {
  "round-hexagon": [polygon(6), 0.2],
  "round-octagon": [polygon(8, Math.PI / 8), 0.14],
  "cut-rectangle": [[[0.5, 0.88], [0.88, 0.5], [0.88, -0.5], [0.5, -0.88], [-0.5, -0.88], [-0.88, -0.5], [-0.88, 0.5], [-0.5, 0.88]], 0.05],
  "round-diamond": [polygon(4, 0, 1.12), 0.24],
  "round-pentagon": [polygon(5, Math.PI / 2, 1.04), 0.2],
  rhomboid: [[[0.33, 0.95], [1, -0.95], [-0.33, -0.95], [-1, 0.95]], 0.08],
  "round-triangle": [polygon(3, Math.PI / 2, 1.2), 0.3],
  barrel: [[[0.8, 0.86], [0.96, 0], [0.8, -0.86], [-0.8, -0.86], [-0.96, 0], [-0.8, 0.86]], 0.26],
  "round-tag": [[[0.52, 0.82], [1.08, 0], [0.52, -0.82], [-0.86, -0.82], [-0.86, 0.82]], 0.18],
  "concave-hexagon": [[[0.94, 0.88], [0.7, 0], [0.94, -0.88], [-0.94, -0.88], [-0.7, 0], [-0.94, 0.88]], 0.14],
  "bottom-round-rectangle": [[[0.9, 0.86], [0.9, -0.38], [0.76, -0.72], [0.42, -0.86], [-0.42, -0.86], [-0.76, -0.72], [-0.9, -0.38], [-0.9, 0.86]], 0.06],
  "inverted-triangle": [polygon(3, -Math.PI / 2, 1.2), 0.3],
};

/** Tipos com ícone próprio, na ordem das células da folha; um tipo desconhecido usa o ícone de conceito. */
export const ICON_TYPES = Object.keys(TYPE_SHAPE);
/** células por lado da folha */
export const SHEET = 4;

/** Desenha os ícones em branco numa grade de SHEET × SHEET. Os desenhos chegam depois, um a um; `ready` avisa cada um. */
export function iconSheet(types: string[], cell: number, margin: number, ready: () => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = cell * SHEET;
  const pen = canvas.getContext("2d")!;
  types.slice(0, SHEET * SHEET).forEach((type, i) => {
    const image = new Image();
    image.onload = () => {
      pen.drawImage(image, (i % SHEET) * cell + margin, Math.floor(i / SHEET) * cell + margin, cell - 2 * margin, cell - 2 * margin);
      ready();
    };
    image.src = `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${iconPaths(typeIcon(type))}</svg>`,
    )}`;
  });
  return canvas;
}

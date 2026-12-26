// Peças do espaço 3D: a silhueta que o mapa 2D dá a cada tipo, com espessura e borda arredondada, e os ícones da
// interface num atlas só, gravados na frente de cada peça.
import * as THREE from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { TYPE_SHAPE } from "../../../theme";
import { iconSheet, OUTLINE, type Point, SHEET } from "../silhouettes";

function outline(shape: string): THREE.Shape {
  const s = new THREE.Shape();
  const known = OUTLINE[shape];
  if (!known) return s.absarc(0, 0, 0.98, 0, Math.PI * 2);
  const [points, round] = known;
  points.forEach((p, i) => {
    const toward = (q: Point): Point => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const t = Math.min(0.48, round / d);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const from = toward(points[(i + points.length - 1) % points.length]);
    const to = toward(points[(i + 1) % points.length]);
    if (i) s.lineTo(...from);
    else s.moveTo(...from);
    s.quadraticCurveTo(...p, ...to);
  });
  s.closePath();
  return s;
}

/** Geometria da peça de um tipo, com raio próximo de 1 e a frente voltada para +z. */
export function tokenGeometry(type: string): THREE.BufferGeometry {
  const raw = new THREE.ExtrudeGeometry(outline(TYPE_SHAPE[type] ?? "ellipse"), {
    depth: 0.16,
    bevelThickness: 0.24,
    bevelSize: 0.2,
    bevelOffset: -0.2,
    bevelSegments: 6,
    curveSegments: TYPE_SHAPE[type] === "ellipse" || !TYPE_SHAPE[type] ? 40 : 6,
  });
  raw.translate(0, 0, -0.08);
  const geometry = toCreasedNormals(raw, 0.7);
  raw.dispose();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  // a face é plana: sem isto, a triangulação dela apareceria no brilho
  for (let i = 0; i < position.count; i += 3) {
    const z = position.getZ(i);
    if (Math.abs(z) > 0.31 && position.getZ(i + 1) === z && position.getZ(i + 2) === z) for (let k = 0; k < 3; k++) normal.setXYZ(i + k, 0, 0, Math.sign(z));
  }
  geometry.deleteAttribute("uv");
  return geometry;
}

export const ATLAS = SHEET;

/** Ícones dos tipos presentes, em branco, numa grade de ATLAS × ATLAS. Os desenhos chegam depois, um a um. */
export function iconAtlas(types: string[], ready: () => void): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(
    iconSheet(types, 128, 14, () => {
      texture.needsUpdate = true;
      ready();
    }),
  );
  texture.anisotropy = 4;
  return texture;
}

/** Ruído suave que se repete nas bordas: a matéria das névoas. */
export function noiseTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const rand = (x: number, y: number, s: number) => {
    const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  const layer = (x: number, y: number, cells: number, s: number) => {
    const fx = (x / size) * cells;
    const fy = (y / size) * cells;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const at = (i: number, j: number) => rand((x0 + i) % cells, (y0 + j) % cells, s);
    const tx = ease(fx - x0);
    const ty = ease(fy - y0);
    return (at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let c = 0; c < 2; c++) {
        let v = 0;
        for (let o = 0; o < 5; o++) v += layer(x, y, 4 << o, c * 17 + o) / 2 ** (o + 1);
        data[(y * size + x) * 4 + c] = Math.min(255, v * 262);
      }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

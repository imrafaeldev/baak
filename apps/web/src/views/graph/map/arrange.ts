// Arranjos de lugar fixo do mapa: concêntrico (os mais ligados no centro) e hierárquico (camadas a partir das raízes).
// Puros e determinísticos: a mesma entrada dá sempre o mesmo desenho, em qualquer tamanho de tela.
import type { Pos } from "./elements";

export interface Placed {
  id: string;
  /** diâmetro ocupado */
  size: number;
  degree: number;
}
const byDegree = (a: Placed, b: Placed) => b.degree - a.degree || (a.id < b.id ? -1 : 1);

/** Anéis por grau: cada um junta graus a menos de `step` do primeiro dele, e só cresce o bastante para caber. */
export function concentric(nodes: Placed[], gap: number, spread: number, step = 2): Map<string, Pos> {
  const at = new Map<string, Pos>();
  const rings: Placed[][] = [];
  for (const n of [...nodes].sort(byDegree)) {
    const ring = rings.at(-1);
    if (ring && ring[0].degree - n.degree < step) ring.push(n);
    else rings.push([n]);
  }
  let r = 0;
  let before = 0;
  for (const ring of rings) {
    const widest = Math.max(...ring.map((n) => n.size)) + gap;
    if (before) r += (before + widest) / 2;
    // a corda entre vizinhos do anel não pode ser menor que um nó com a folga
    if (ring.length > 1) r = Math.max(r, widest / (2 * Math.sin(Math.PI / ring.length)));
    ring.forEach((n, i) => {
      const a = Math.PI * 1.5 + (2 * Math.PI * i) / ring.length;
      at.set(n.id, { x: Math.cos(a) * r * spread, y: Math.sin(a) * r * spread });
    });
    before = widest;
  }
  return at;
}

/** Camadas pela distância às raízes, seguindo o sentido das relações; cada uma ordenada para cruzar menos linhas. */
export function layered(nodes: Placed[], links: { source: string; target: string }[], roots: string[], gap: number, spread: number): Map<string, Pos> {
  const known = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const into = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const { source, target } of links) {
    if (source === target || !known.has(source) || !known.has(target)) continue;
    out.get(source)!.push(target);
    into.get(target)!.push(source);
  }
  const depth = new Map<string, number>();
  const reach = (from: string[]) => {
    let wave = from.filter((id) => known.has(id) && !depth.has(id));
    for (let d = 0; wave.length; d++) {
      wave.forEach((id) => depth.set(id, d));
      wave = [...new Set(wave.flatMap((id) => out.get(id)!))].filter((id) => !depth.has(id)).sort();
    }
  };
  reach(roots);
  // quem as raízes não alcançam começa a própria hierarquia, do mais ligado ao menos
  for (const n of [...nodes].sort(byDegree)) if (!depth.has(n.id)) reach([n.id]);
  const layers: Placed[][] = [];
  for (const n of [...nodes].sort(byDegree)) (layers[depth.get(n.id)!] ??= []).push(n);
  const at = new Map<string, Pos>();
  let y = 0;
  let above = 0;
  for (const layer of layers.filter(Boolean)) {
    const tallest = Math.max(...layer.map((n) => n.size)) + gap;
    if (above) y += (above + tallest) / 2 + gap;
    // perto da média de quem aponta para ele
    const pull = new Map(
      layer.map((n) => {
        const from = into.get(n.id)!.flatMap((id) => (at.has(id) ? [at.get(id)!.x] : []));
        return [n.id, from.length ? from.reduce((s, x) => s + x, 0) / from.length : 0];
      }),
    );
    layer.sort((a, b) => pull.get(a.id)! - pull.get(b.id)! || byDegree(a, b));
    const width = layer.reduce((s, n) => s + n.size + gap, 0) * spread;
    let x = -width / 2;
    for (const n of layer) {
      const w = (n.size + gap) * spread;
      at.set(n.id, { x: x + w / 2, y: y * spread });
      x += w;
    }
    above = tallest;
  }
  return at;
}

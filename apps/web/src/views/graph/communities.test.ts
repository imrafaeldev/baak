import { expect, it } from "vitest";
import type { GraphIndex, GraphView } from "./model";
import { arrange, type Community, farness, panorama } from "./communities";

const link = (from: string, to: string, proximity = 0.9) => ({ id: `${from}|depends-on|${to}`, from, to, type: "depends-on", proximity });
const ids = ["a", "a1", "a2", "a3", "b", "b1", "b2", "b3", "solto"];
const edges = [link("a", "a1"), link("a", "a2"), link("a", "a3"), link("a1", "a2"), link("a2", "a3"), link("b", "b1"), link("b", "b2"), link("b", "b3"), link("b1", "b2"), link("b2", "b3"), link("a3", "b3", 0)];
const idx = {
  nodes: new Map(ids.map((id) => [id, { id, title: `Nó ${id}`, domain: id.startsWith("a") ? "core" : undefined }])),
  status: new Map(ids.map((id) => [id, id === "a1" ? "expired" : id === "b1" ? "suspect" : "active"])),
} as unknown as GraphIndex;

it("nomeia a comunidade pelo nó mais ligado e separa os objetos soltos", () => {
  const p = panorama(idx, { ids, realEdges: edges } as unknown as GraphView);
  expect(p.loose).toEqual(["solto"]);
  expect(p.communities.map((c) => [c.hub, c.members.length, c.review, c.domain])).toEqual([["a", 4, 1, "core"], ["b", 4, 1, undefined]]);
  expect(p.communities[0].near).toEqual([{ key: p.communities[1].key, title: "Nó b", count: 1 }]);
  // a silhueta liga cada membro uma única vez, só por relações reais
  for (const c of p.communities) {
    expect(c.spine).toHaveLength(c.members.length - 1);
    for (const [x, y] of c.spine) expect(edges.some((e) => (e.from === x && e.to === y) || (e.from === y && e.to === x))).toBe(true);
  }
});

it("junta fragmentos ao vizinho mais ligado, sem misturar partes desconexas", () => {
  const chain = ["x1", "x2", "x3", "x4", "x5", "x6", "y1", "y2"];
  const realEdges = [...chain.slice(1, 6).map((id, i) => link(chain[i], id)), link("y1", "y2")];
  const p = panorama({ nodes: new Map(), status: new Map() } as unknown as GraphIndex, { ids: chain, realEdges } as unknown as GraphView);
  expect(p.communities.map((c) => c.members.length)).toEqual([6, 2]);
  expect(p.communities[0].spine).toHaveLength(5);
});

it("não inventa comunidade sem relação", () => {
  expect(panorama(idx, { ids, realEdges: [] } as unknown as GraphView)).toEqual({ communities: [], loose: ids });
  expect(farness(0.4)).toBe(1);
  expect(farness(1)).toBe(0);
});

it("arruma as comunidades numa tela estreita sem sobrepor nenhuma", () => {
  const list = Array.from({ length: 39 }, (_, i): Community => ({
    key: `c${i}`, hub: `c${i}`, title: `Comunidade ${i}`, members: Array(40 - i).fill("x"), review: 0, spine: [],
    near: [{ key: `c${(i + 5) % 39}`, title: "", count: 3 }],
  }));
  for (const [w, h] of [[402, 480], [320, 300], [320, 60]]) {
    const { placed, links } = arrange(list, w, h);
    expect(placed.length).toBeGreaterThan(0);
    // ficam as maiores, dentro do palco
    expect(placed.map((p) => p.community.key)).toEqual(list.slice(0, placed.length).map((c) => c.key));
    for (const [i, a] of placed.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(50);
      expect(a.x).toBeLessThanOrEqual(w - 50);
      if (h > 200) expect(a.y + 48).toBeLessThanOrEqual(h);
      for (const b of placed.slice(i + 1)) expect(Math.abs(a.x - b.x) >= 108 || Math.abs(a.y - b.y) >= 90).toBe(true);
    }
    for (const l of links) expect(placed[l.from].community.near.concat(placed[l.to].community.near).some((n) => [placed[l.from].community.key, placed[l.to].community.key].includes(n.key))).toBe(true);
  }
  expect(arrange(list, 402, 480).placed).toEqual(arrange(list, 402, 480).placed);
  expect(arrange(list.slice(0, 2), 402, 480).placed).toHaveLength(2);
});

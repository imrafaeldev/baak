import { expect, it } from "vitest";
import type { GraphIndex, GraphView } from "./model";
import { farness, panorama } from "./communities";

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

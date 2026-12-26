import { describe, expect, it } from "vitest";
import type { SpaceData, SpaceNode } from "./data";
import { crown, layoutSpace, wheel } from "./layout";

/** `sizes` comunidades em estrela, ligadas em sequência, e alguns objetos soltos. */
function sample(sizes: number[], loose: number): SpaceData {
  const data: SpaceData = { nodes: [], edges: [], communities: [], loose: [], days: [] };
  const node = (community: number) =>
    data.nodes.push({ id: `n${data.nodes.length}`, title: "", type: "concept", token: "", status: "active", links: [], community, birth: 0, flat: null } satisfies SpaceNode) - 1;
  const link = (a: number, b: number) => {
    const edge = data.edges.push({ a, b, type: "related-to", token: "", proximity: 0.5, description: "", birth: 0 }) - 1;
    data.nodes[a].links.push({ other: b, edge, out: true });
    data.nodes[b].links.push({ other: a, edge, out: false });
  };
  sizes.forEach((size, c) => {
    const members = Array.from({ length: size }, () => node(c));
    for (const m of members.slice(1)) link(members[0], m);
    if (c) link(data.communities[c - 1].hub, members[0]);
    data.communities.push({ title: "", hub: members[0], members, token: "", review: 0, near: c ? [{ community: c - 1, count: 1 }] : [], mix: [] });
  });
  for (let i = 0; i < loose; i++) data.loose.push(node(-1));
  return data;
}

describe("espaço 3D", () => {
  for (const tall of [false, true])
    it(`comunidades não se misturam e os soltos ficam por fora (${tall ? "em pé" : "deitado"})`, () => {
      const data = sample([40, 22, 12, 9, 5, 3, 2], 8);
      const { home, clusters, extent } = layoutSpace(data, tall);
      expect([...home].every(Number.isFinite)).toBe(true);
      for (const [i, a] of clusters.entries())
        for (const b of clusters.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan((a.r + b.r) * 0.97);
      for (let i = 0; i < data.nodes.length; i++) expect(Math.hypot(home[i * 3], home[i * 3 + 1], home[i * 3 + 2])).toBeLessThanOrEqual(extent * 1.05);
      expect(layoutSpace(data, tall).home).toEqual(home);
    });

  it("um objeto só, ou nenhum, também tem lugar", () => {
    expect(layoutSpace(sample([], 1), false).extent).toBeGreaterThan(0);
    expect(layoutSpace(sample([], 0), false).home).toHaveLength(0);
  });

  it("a coroa dá um lugar a cada vizinho e a roda põe o escolhido à frente", () => {
    for (const n of [1, 9, 10, 60]) expect(crown(n)).toHaveLength(n);
    const crowd = crown(250);
    for (const [i, a] of crowd.entries()) for (const b of crowd.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(3.6);
    const seats = wheel(6, 4);
    expect(seats.indexOf(seats.reduce((a, b) => (b.z > a.z ? b : a)))).toBe(4);
    expect(wheel(40, 0).filter((s) => s.scale > 0).length).toBeLessThan(14);
  });
});

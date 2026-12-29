import { describe, expect, it } from "vitest";
import { concentric, layered, type Placed } from "./arrange";
import { along, bend, edgeAt, type EdgeData, Elements, groupAt, MapEdge, MapNode, type NodeData, nodeAt } from "./elements";
import { arrowLength, edgeLook, nodeLook, type Palette } from "./look";
import { placeEdgeNames, placeNames, type View } from "./names";

const NODE: NodeData = { label: "Pedido", title: "Pedido", degree: 1, size: 24, fill: "#111111", border: "#222222", borderWidth: 2, tint: "#333333" };
const EDGE: EdgeData = { color: "#abcdef", arrow: "triangle", width: 1, widthHi: 2.5, prox: 0.5, typeLabel: "depende de" };

function sample() {
  const els = new Elements();
  const node = (id: string, x: number, y: number, data: Partial<NodeData> = {}) => Object.assign(els.addNode(new MapNode(id, "n", { ...NODE, ...data })), { x, y });
  const link = (id: string, a: MapNode, b: MapNode, overlay = false) => els.addEdge(new MapEdge(id, a, b, { ...EDGE }, overlay));
  return { els, node, link };
}
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("elementos do mapa", () => {
  it("troca as classes dos dados sem mexer nas de estado", () => {
    const n = sample().node("a", 0, 0);
    n.rebase("ativo alto-grau");
    n.toggle("busca-hit", true);
    n.rebase("vencido");
    expect([...n.classes].sort()).toEqual(["busca-hit", "vencido"]);
    n.dirty = false;
    expect(n.toggle("busca-hit", true)).toBe(false);
    expect(n.dirty).toBe(false);
  });

  it("tirar um nó leva as ligações dele e solta os membros do grupo", () => {
    const { els, node, link } = sample();
    const [a, b, c] = [node("a", 0, 0), node("b", 100, 0), node("c", 200, 0)];
    link("ab", a, b);
    link("bc", b, c);
    const group = els.addNode(new MapNode("g", "g", { ...NODE }));
    els.setParent(a, group);
    expect(els.removeNode(b).map((e) => e.id)).toEqual(["ab", "bc"]);
    expect([els.edges.size, a.degree, c.degree]).toEqual([0, 0, 0]);
    els.removeNode(group);
    expect(a.parent).toBeNull();
  });

  it("a sugestão desenhada por cima não conta como ligação nem recebe o toque", () => {
    const { els, node, link } = sample();
    const [a, b] = [node("a", 0, 0), node("b", 200, 0)];
    link("s", a, b, true);
    expect([a.degree, a.neighbors().size]).toEqual([0, 0]);
    expect(edgeAt(els, { x: 100, y: 0 }, 6, () => 0)).toBeNull();
  });

  it("acha o nó mais perto, com folga, e ignora quem ainda não existe na data", () => {
    const { els, node } = sample();
    const [a, b] = [node("a", 0, 0), node("b", 30, 0)];
    expect(nodeAt(els, { x: 13, y: 0 }, 6)).toBe(a);
    expect(nodeAt(els, { x: 17, y: 0 }, 6)).toBe(b);
    expect(nodeAt(els, { x: 0, y: 40 }, 6)).toBeNull();
    a.toggle("ausente", true);
    expect(nodeAt(els, { x: 0, y: 0 }, 6)).toBeNull();
  });

  it("o toque segue a curva da aresta, não a reta", () => {
    const { els, node, link } = sample();
    const e = link("ab", node("a", 0, 0), node("b", 400, 0));
    const middle = along(e, 80, 0.5);
    expect(Math.abs(middle.y)).toBeCloseTo(40);
    expect(edgeAt(els, middle, 6, () => 80)).toBe(e);
    expect(edgeAt(els, { x: 200, y: 0 }, 6, () => 80)).toBeNull();
  });

  it("a caixa do grupo envolve os membros à vista", () => {
    const { els, node } = sample();
    const group = els.addNode(new MapNode("g", "g", { ...NODE }));
    const [a, b] = [node("a", 0, 0), node("b", 100, 0)];
    els.setParent(a, group);
    els.setParent(b, group);
    expect(groupAt(els, { x: 50, y: 20 })).toBe(group);
    b.toggle("ausente", true);
    expect(groupAt(els, { x: 100, y: 20 })).toBeNull();
  });
});

describe("traçado das arestas", () => {
  it("ida e volta se separam nos três traçados curvos e a reta continua reta", () => {
    const { node, link } = sample();
    const [a, b] = [node("a", 0, 0), node("b", 300, 0)];
    const [go, back] = [link("a|chama|b", a, b), link("b|chama|a", b, a)];
    for (const style of ["automatico", "suaves", "curvas"] as const)
      expect(distance(along(go, bend(go, style, false), 0.5), along(back, bend(back, style, false), 0.5)), style).toBeGreaterThan(9);
    expect(bend(go, "retas", false)).toBe(0);
  });

  it("no automático só o par se curva, e um mapa grande fica todo em retas", () => {
    const { node, link } = sample();
    const [a, b, c] = [node("a", 0, 0), node("b", 300, 0), node("c", 0, 300)];
    const [first, second, lone] = [link("1", a, b), link("2", a, b), link("3", a, c)];
    expect(Math.abs(bend(lone, "automatico", false))).toBe(0);
    expect(bend(first, "automatico", false)).toBe(-bend(second, "automatico", false));
    expect(bend(first, "automatico", true)).toBe(0);
  });
});

describe("arranjos fixos", () => {
  const nodes: Placed[] = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, size: 24, degree: i ? (i * 7) % 11 : 40 }));

  it("concêntrico: o mais ligado no centro e ninguém sobreposto", () => {
    const at = concentric(nodes, 14, 1);
    expect(at.get("n0")).toEqual({ x: expect.closeTo(0), y: expect.closeTo(0) });
    const all = [...at.values()];
    all.forEach((p, i) => all.slice(i + 1).forEach((q) => expect(distance(p, q)).toBeGreaterThanOrEqual(24)));
    expect(concentric([...nodes].reverse(), 14, 1)).toEqual(at);
  });

  it("hierárquico: cada passo desce uma camada, e um ciclo sem raiz também tem lugar", () => {
    const links = [["a", "b"], ["b", "c"], ["a", "c"], ["x", "y"], ["y", "x"]].map(([source, target]) => ({ source, target }));
    const at = layered(["a", "b", "c", "x", "y"].map((id) => ({ id, size: 24, degree: 2 })), links, ["a"], 26, 1);
    expect(at.size).toBe(5);
    expect(at.get("a")!.y).toBeLessThan(at.get("b")!.y);
    expect(at.get("b")!.y).toBe(at.get("c")!.y);
  });
});

describe("aparência", () => {
  const tones = (names: string[]) => Object.fromEntries(names.map((name) => [name, `#${name}`]));
  const T: Palette = {
    ...(tones(["sup0", "sup2", "sup3", "text", "text2", "text3", "border", "edge", "violet", "aggregated"]) as unknown as Palette),
    st: tones(["expired"]),
    est: tones(["selection", "hover", "path", "impact", "canvas", "out", "in", "search"]),
  };

  it("a seleção vence os outros contornos e o esmaecido vence a opacidade", () => {
    const n = sample().node("a", 0, 0);
    n.rebase("alto-grau canvas-no trabalho-no");
    expect(nodeLook(n, T, false).ring).toMatchObject({ color: "#canvas", style: "dashed" });
    n.select(true);
    n.toggle("esmaecido", true);
    const look = nodeLook(n, T, false);
    expect(look.ring?.color).toBe("#selection");
    expect(look.halo?.color).toBe("#selection");
    expect(look.opacity).toBe(0.25);
    expect(look.opacity * look.textOpacity).toBeGreaterThan(0.6);
  });

  it("no celular a cor toma o lugar do ícone", () => {
    const n = sample().node("a", 0, 0);
    expect(nodeLook(n, T, false).icon).toBe("#333333");
    expect(nodeLook(n, T, true).icon).toBe("");
  });

  it("sugestão e ponte são tracejadas e nunca esmaecem; a relação realçada ganha a cor do tipo", () => {
    const { node, link } = sample();
    const [a, b] = [node("a", 0, 0), node("b", 100, 0)];
    for (const name of ["sugestao", "ponte"]) {
      const e = link(name, a, b, true);
      e.rebase(name);
      e.toggle("esmaecido", true);
      const look = edgeLook(e, T);
      expect(look.style).toBe("dashed");
      expect(look.opacity).toBeGreaterThan(0.8);
    }
    const e = link("ab", a, b);
    expect(edgeLook(e, T)).toMatchObject({ color: "#edge", width: 1 });
    e.toggle("destaque", true);
    expect(edgeLook(e, T)).toMatchObject({ color: "#abcdef", width: 2.5, opacity: 1 });
  });

  it("a ligação some junto com qualquer uma das pontas", () => {
    const { node, link } = sample();
    const [a, b] = [node("a", 0, 0), node("b", 100, 0)];
    const e = link("ab", a, b);
    b.toggle("ausente", true);
    expect(edgeLook(e, T).hidden).toBe(true);
  });

  it("a seta tem um tamanho mínimo e cresce com a linha", () => {
    expect(arrowLength(1, 1)).toBe(arrowLength(2, 1));
    expect(arrowLength(6, 1)).toBeGreaterThan(arrowLength(2, 1));
  });
});

describe("nomes", () => {
  const view = (zoom: number): View => ({ zoom, pan: { x: 400, y: 300 }, width: 800, height: 600 });
  const options = { mobile: false, community: false, anySelected: false };

  it("entre dois nomes que se cobrem, fica o do mais ligado", () => {
    const { els, node } = sample();
    const [a, b] = [node("a", 0, 0, { degree: 3 }), node("b", 20, 4, { degree: 9 })];
    const { shown } = placeNames(els, view(1), options);
    expect([shown.has(a), shown.has(b)]).toEqual([false, true]);
    a.select(true);
    expect(placeNames(els, view(1), { ...options, anySelected: true }).shown.has(a)).toBe(true);
  });

  it("de longe só os destacados têm nome; fora da tela, ninguém", () => {
    const { els, node } = sample();
    const [a, b, away] = [node("a", 0, 0, { degree: 30 }), node("b", 300, 0), node("c", 5000, 0)];
    b.toggle("busca-hit", true);
    const { shown } = placeNames(els, view(0.5), options);
    expect([shown.has(a), shown.has(b)]).toEqual([false, true]);
    expect(placeNames(els, view(1), options).shown.has(away)).toBe(false);
  });

  it("no celular o nome tem tamanho de leitura e procura um lado livre", () => {
    const { els, node } = sample();
    const a = node("a", 0, 0, { degree: 12, size: 44 });
    node("b", 0, 60, { degree: 1, size: 44 });
    const { font, shown } = placeNames(els, view(0.7), { ...options, mobile: true });
    expect(font * 0.7).toBeGreaterThanOrEqual(11 - 1e-9);
    expect(shown.get(a)).toBeDefined();
    expect(shown.get(a)).not.toBe("bottom");
  });

  it("o tipo da relação só aparece de perto", () => {
    const { els, node, link } = sample();
    const e = link("ab", node("a", 0, 0), node("b", 100, 0));
    expect(placeEdgeNames(els, view(1), () => 0).size).toBe(0);
    expect(placeEdgeNames(els, view(2), () => 0).has(e)).toBe(true);
  });
});

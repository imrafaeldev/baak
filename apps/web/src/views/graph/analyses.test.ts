import { describe, expect, it } from "vitest";
import type { Edge, Graph, Node, Schema } from "../../api";
import { ask, asksUsage } from "./ask";
import { bridges } from "./bridges";
import { compass, sideOf } from "./compass";
import { digest } from "./digest";
import { settle } from "./forces";
import { bandOf, buildIndex, buildView, computeVisible, DEFAULT_STATUS, type Filters, giants, hiddenReason, neighborhood, withUsage, workSurroundings } from "./model";
import { panorama } from "./communities";
import { parseState, stateParams, viewQuery } from "./state";
import { at, existed, timeline } from "./timeline";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const node = (id: string, title: string, extra: Partial<Omit<Node, "cycle">> & { created?: string; review?: string; status?: string } = {}): Node => {
  const { created = "2026-12-01", review = "2027-06-01", status = "active", ...rest } = extra;
  return {
    id,
    type: id.split(":")[0],
    title,
    summary: "",
    tags: [],
    sources: [{ kind: "conversation" }],
    provenance: { createdBy: "t" },
    cycle: { createdAt: `${created}T10:00:00Z`, validatedAt: `${created}T10:00:00Z`, nextReviewAt: `${review}T10:00:00Z`, level: 1, stableStreak: 0, reviews: 0, status, history: [] },
    ...rest,
  } as unknown as Node;
};
const edge = (from: string, type: string, to: string, extra: Partial<Edge> = {}): Edge =>
  ({ id: `${from}|${type}|${to}`, from, type, to, description: "", proximity: 0.8, sources: [], provenance: { createdBy: "t" }, cycle: node("x:x", "x").cycle, ...extra }) as Edge;
const schema = { nodeTypes: [], relationTypes: [], domains: [{ id: "pagamentos", name: "Pagamentos" }] } as unknown as Schema;
const index = (nodes: Node[], edges: Edge[]) => buildIndex({ revision: 1, nodes, edges, tasks: {} } as Graph, schema, [], (id) => id, NOW);
const filters: Filters = { status: DEFAULT_STATUS, types: [], rel: [], tags: [], repos: [], domains: [], levelMin: 0, levelMax: 5, prox: 0, due: null, limit: 600, lens: "tipo", band: "" };
const show = (idx: ReturnType<typeof index>, opts = {}, forced = new Set<string>()) =>
  buildView(idx, computeVisible(idx, filters, forced, opts), { sel: "", group: "nenhum", collapsedGroups: [], hub: 12, collapsedHubs: [], expandedHubs: [], protect: new Set() });

const small = index(
  [
    node("service:gateway", "Gateway", { domain: "pagamentos" }),
    node("service:cobranca", "Cobrança", { created: "2026-12-18" }),
    node("module:fila", "Fila de eventos"),
    node("decision:idempotencia", "Usar chave de idempotência", { review: "2026-12-10" }),
    node("decision:antiga", "Decisão antiga", { status: "obsolete" }),
    node("table:recibos", "Recibos", { sources: [], summary: "guarda cada pagamento" }),
  ],
  [
    edge("service:cobranca", "depends-on", "service:gateway"),
    edge("service:gateway", "consumes", "module:fila"),
    edge("service:gateway", "decided-by", "decision:idempotencia"),
    edge("decision:antiga", "related-to", "service:gateway"),
  ],
);

describe("perguntar ao mapa", () => {
  const ids = (q: string) => ask(small, q).ids;
  it("junta tipo, situação e ligação", () => {
    const a = ask(small, "Decisões vencidas ligadas ao gateway");
    expect(a.ids).toEqual(["decision:idempotencia"]);
    expect(a.understood).toEqual(["ligado a Gateway", "vencido", "decisão"]);
    expect(a.ignored).toEqual([]);
  });
  it("respeita o sentido da relação", () => {
    expect(ids("o que depende do gateway")).toEqual(["service:cobranca"]);
    expect(ids("de que a cobrança depende?")).toEqual(["service:gateway"]);
    expect(ids("quem consome a fila")).toEqual(["service:gateway"]);
    expect(ids("what depends on gateway")).toEqual(["service:cobranca"]);
  });
  it("lê lacunas, período e domínio", () => {
    expect(ids("tabelas sem fonte")).toEqual(["table:recibos"]);
    expect(ids("sem ligação")).toEqual(["table:recibos"]);
    expect(ids("criados nos últimos 7 dias")).toEqual(["service:cobranca"]);
    expect(ids("do domínio pagamentos")).toEqual(["service:gateway"]);
  });
  it("deixa o obsoleto de fora, a não ser que ele seja pedido", () => {
    expect(ids("decisões")).toEqual(["decision:idempotencia"]);
    expect(ids("decisões obsoletas")).toEqual(["decision:antiga"]);
  });
  it("filtra pelo assunto e avisa o que não reconhece", () => {
    expect(ids("pagamento")).toEqual(["table:recibos"]);
    expect(ask(small, "serviços xpto")).toMatchObject({ ids: ["service:gateway", "service:cobranca"], ignored: ["“xpto”"] });
    expect(ask(small, "ligados ao inexistente").ids).toEqual([]);
    expect(ask(small, "me mostre")).toEqual({ ids: [], understood: [], ignored: [] });
  });
  it("só responde sobre leitura com a telemetria carregada", () => {
    expect(asksUsage("O que ninguém leu?")).toBe(true);
    expect(asksUsage("decisões")).toBe(false);
    expect(ask(small, "serviços que ninguém leu").ignored).toHaveLength(1);
    const used = withUsage(small, { days: 30, items: { "service:gateway": { returned: 3, read: 2 } } });
    expect(ask(used, "serviços que ninguém leu").ids).toEqual(["service:cobranca"]);
    expect([bandOf(used, used.nodes.get("service:gateway")!, "uso").id, bandOf(used, used.nodes.get("service:cobranca")!, "uso").id]).toEqual(["lido", "sem-uso"]);
  });
});

describe("alcance do mapa", () => {
  const leaves = Array.from({ length: 25 }, (_, i) => `file:f${i}`);
  const big = index(
    [node("service:gigante", "Gigante"), node("module:a", "A"), node("module:b", "B"), node("module:c", "C"), ...leaves.map((id) => node(id, id))],
    [...leaves.map((id) => edge(id, "part-of", "service:gigante")), edge("module:a", "depends-on", "service:gigante"), edge("module:a", "calls", "module:b"), edge("module:b", "calls", "module:c")],
  );
  it("tira o gigante e quem só se ligava a ele, e diz por quê", () => {
    expect(giants(big)).toEqual(["service:gigante"]);
    const v = show(big, { out: new Set(["service:gigante"]) });
    expect(v.ids).toEqual(["module:a", "module:b", "module:c"]);
    expect([v.vis.out.size, v.vis.orphans.size]).toEqual([1, 25]);
    expect(hiddenReason(big, v, filters, "file:f3")).toEqual({ kind: "out" });
    // selecionar o que saiu o traz de volta à vista
    expect(show(big, { out: new Set(["service:gigante"]) }, new Set(["service:gigante"])).ids).toContain("service:gigante");
  });
  it("a vizinhança para no gigante, mas não quando ele é o centro", () => {
    const stop = new Set(giants(big));
    expect([...neighborhood(big, "module:b", 1, filters, stop)].sort()).toEqual(["module:a", "module:b", "module:c"]);
    expect([...neighborhood(big, "module:b", 3, filters, stop)].sort()).toEqual(["module:a", "module:b", "module:c", "service:gigante"]);
    expect(neighborhood(big, "service:gigante", 1, filters, stop).size).toBe(27);
    const within = neighborhood(big, "module:c", 1, filters, stop);
    const v = show(big, { within });
    expect(v.ids).toEqual(["module:b", "module:c"]);
    expect(hiddenReason(big, v, filters, "module:a")).toEqual({ kind: "local" });
  });
});

it("a bússola põe cada relação sempre do mesmo lado", () => {
  expect([sideOf("depends-on", true), sideOf("depends-on", false), sideOf("decided-by", true), sideOf("related-to", true)]).toEqual(["norte", "sul", "oeste", "leste"]);
  const c = compass(small, show(small), "service:gateway");
  const p = (id: string) => c.at.get(id)!;
  expect(p("service:gateway")).toEqual({ x: 0, y: 0 });
  expect(p("module:fila").y).toBeLessThan(0);
  expect(p("service:cobranca").y).toBeGreaterThan(0);
  expect(p("decision:idempotencia").x).toBeLessThan(0);
  expect(c.regions.map((r) => [r.side, r.count])).toEqual([["norte", 1], ["sul", 1], ["oeste", 1]]);
  expect(new Set([...c.at.values()].map((q) => `${q.x},${q.y}`)).size).toBe(c.at.size);
});

describe("forças", () => {
  const ids = Array.from({ length: 60 }, (_, i) => `module:n${i}`);
  const links = ids.slice(1).map((id, i) => ({ source: id, target: ids[Math.floor(i / 3)], proximity: 0.7 }));
  const nodes = ids.map((id, i) => ({ id, r: 34, sector: i % 3 }));
  const run = (list: Parameters<typeof settle>[0]["nodes"], alpha = 1) => settle({ nodes: list, links, sectors: 4, repulsion: 1, alpha });
  it("dá o mesmo mapa para o mesmo grafo, em qualquer ordem", () => {
    expect([...run([...nodes].reverse())].sort()).toEqual([...run(nodes)].sort());
  });
  it("não move o que está fixo nem sobrepõe nós", () => {
    const first = run(nodes);
    const placed = nodes.map((n) => ({ ...n, ...first.get(n.id)!, fixed: true }));
    const next = run([...placed, { id: "module:novo", r: 34, sector: 0, x: first.get(ids[0])!.x + 1, y: first.get(ids[0])!.y }], 0.5);
    for (const id of ids) expect(next.get(id)).toEqual(first.get(id));
    const novo = next.get("module:novo")!;
    expect(Math.hypot(novo.x - first.get(ids[0])!.x, novo.y - first.get(ids[0])!.y)).toBeGreaterThan(40);
  });
});

it("sugere ligação só entre grupos parecidos que quase não se ligam", () => {
  const group = (key: string, words: string) => ["a", "b", "c", "d"].map((x) => node(`module:${key}-${x}`, `${words} ${key} ${x}`, { summary: words }));
  const star = (key: string) => ["b", "c", "d"].map((x) => edge(`module:${key}-${x}`, "calls", `module:${key}-a`));
  const idx = index(
    [...group("entrada", "conciliação bancária extrato"), ...group("saida", "conciliação bancária extrato"), ...group("tela", "botão modal cor")],
    [...star("entrada"), ...star("saida"), ...star("tela")],
  );
  const [first, ...rest] = bridges(idx, panorama(idx, show(idx)));
  expect(rest).toEqual([]);
  expect([first.a.hub, first.b.hub].sort()).toEqual(["module:entrada-a", "module:saida-a"]);
  expect(first.links).toBe(0);
  expect(first.terms).toEqual(expect.arrayContaining(["conciliação", "bancária", "extrato"]));
  expect([first.pair.from.split("-")[0], first.pair.to.split("-")[0]].sort()).toEqual(["module:entrada", "module:saida"]);
  // o resumo usa só o que distingue o grupo
  const d = digest(idx, idx.graph.nodes.slice(8).map((n) => n.id), idx.graph.nodes.map((n) => n.id));
  expect(d.types).toEqual([["module", 4]]);
  expect(d.terms).toContain("botão");
  expect(d.terms).not.toContain("extrato");
});

it("o mapa numa data segue a criação e a validade", () => {
  const view = show(small);
  const line = timeline(small, view.ids, NOW)!;
  expect([line.first, line.last, line.days.length]).toEqual(["2026-12-01", "2026-12-20", 2]);
  const then = at(small, view, "2026-12-10");
  expect([...then.absent].sort()).toEqual(["service:cobranca", "service:cobranca|depends-on|service:gateway"]);
  const later = at(small, view, "2026-12-18", "2026-12-10");
  expect([later.absent.size, [...later.recent]]).toEqual([0, ["service:cobranca"]]);
  const bounded = { ...node("module:x", "X"), validade: { desde: "2026-12-05", ate: "2026-12-10" } } as Node;
  expect(["2026-12-04", "2026-12-05", "2026-12-09", "2026-12-10"].map((d) => existed(bounded, d))).toEqual([false, true, true, false]);
});

it("as análises vão e voltam pela URL, sem levar ids que não existem", () => {
  const raw = "local=2&fora=service%3Agateway&cores=decis%C3%B5es%7Efila&analise=ese&simular=alterar%3Aservice%3Agateway&em=2026-12-10&pergunta=sem+fonte&sessao=s1&sel=module%3Afila&layout=bussola";
  const s = parseState(new URLSearchParams(raw));
  expect(s).toMatchObject({ local: 2, out: ["service:gateway"], colors: ["decisões", "fila"], analysis: "ese", sim: { op: "alterar", id: "service:gateway" }, date: "2026-12-10", ask: "sem fonte", session: "s1", layout: "bussola" });
  const p = Object.fromEntries(Object.entries(stateParams(s)).filter(([, v]) => v !== undefined));
  expect(p).toEqual(Object.fromEntries(new URLSearchParams(raw)));
  expect(parseState(new URLSearchParams("local=9&analise=xis&simular=apagar:a&em=2026-13-40"))).toMatchObject({ local: 3, analysis: "", sim: null, date: "" });
  const kept = new URLSearchParams(viewQuery(s, { item: (id) => id === "module:fila", canvas: () => false }));
  expect([kept.get("fora"), kept.get("simular"), kept.get("sel")]).toEqual([null, null, "module:fila"]);
});

it("o Trabalho numa tela pequena: os nós dele e quem mais se liga a eles, sem os gigantes, até o limite", () => {
  const nodes = ["a", "b", "perto", "ponte", "gigante", "longe"].map((k) => node(`concept:${k}`, k));
  const idx = index(nodes, [
    edge("concept:a", "related-to", "concept:ponte"), edge("concept:b", "related-to", "concept:ponte"), edge("concept:a", "related-to", "concept:perto"),
    edge("concept:a", "related-to", "concept:gigante"), edge("concept:perto", "related-to", "concept:longe"),
  ]);
  const work = new Set(["concept:a", "concept:b", "concept:apagado"]);
  const get = (room: number) => [...workSurroundings(idx, work, filters, new Set(["concept:gigante"]), room)];
  expect(get(30)).toEqual(["concept:a", "concept:b", "concept:ponte", "concept:perto"]);
  expect(get(3)).toEqual(["concept:a", "concept:b", "concept:ponte"]);
  // o Trabalho nunca é cortado
  expect(get(1)).toEqual(["concept:a", "concept:b"]);
});

it("um nó grande abre mais espaço em volta do que um pequeno", () => {
  const ids = Array.from({ length: 13 }, (_, i) => `n${i}`);
  const nearest = (r: number) => {
    const at = settle({ nodes: ids.map((id, i) => ({ id, r: i ? 30 : r, sector: -1 })), links: ids.slice(1).map((id) => ({ source: "n0", target: id, proximity: 0.8 })), sectors: 1, repulsion: 1, alpha: 1 });
    const c = at.get("n0")!;
    return Math.min(...ids.slice(1).map((id) => Math.hypot(at.get(id)!.x - c.x, at.get(id)!.y - c.y)));
  };
  expect(nearest(82)).toBeGreaterThan(nearest(33) + 35);
});

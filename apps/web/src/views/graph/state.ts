// Estado do grafo na URL (as mesmas chaves do viewer, para que links antigos `#sel=…&c=…` continuem valendo) e
// preferências do navegador (painéis, traçado, minimapa, movimento, aba do inspector, recentes, progresso de trilhas).
// Leitura: `parseState(route.query, resolver)`; escrita: `updateState((s) => { s.sel = id }, { push })`, que passa por
// `setParams` (router.ts) e tira da URL o que estiver no padrão.
import { useSyncExternalStore } from "react";
import { nodeType, relationType } from "../../canvas/ids";
import { currentRoute, setParams } from "../../router";
import {
  DEFAULT_STATUS,
  GROUP_MODES,
  type GroupMode,
  HUB_DEFAULT,
  type IdResolver,
  LENSES,
  type LensId,
  defaultMapLimit,
  type Direction,
  type Filters,
  type StatusId,
  STATUSES,
} from "./model";

export type Mode = "foco" | "impacto" | "caminho";
export type Layout = "forcas" | "bussola" | "concentrico" | "hierarquico" | "dominio";
export const LAYOUTS: Layout[] = ["forcas", "bussola", "concentrico", "hierarquico", "dominio"];
/** Painel de análise aberto no palco (um por vez). */
export type AnalysisId = "pergunta" | "rastro" | "pontes" | "ese" | "tempo";
export const ANALYSES: AnalysisId[] = ["pergunta", "rastro", "pontes", "ese", "tempo"];
export const LOCAL_MAX = 3;
/** buscas coloridas ao mesmo tempo: mais que isso, as cores deixam de distinguir */
export const COLORS_MAX = 6;
export type ColorBy = "tipo" | "dominio";
export type LayerId = "regioes" | "grade";
export const LAYERS: LayerId[] = ["regioes", "grade"];
const DEFAULT_LAYERS: LayerId[] = ["grade"];

export interface GraphState {
  filters: Filters;
  sel: string;
  group: GroupMode;
  collapsedGroups: string[];
  hub: number;
  collapsedHubs: string[];
  expandedHubs: string[];
  mode: Mode;
  direction: Direction;
  depth: number;
  /** tipos de relação da análise de impacto; null = os que propagam */
  relImpact: string[] | null;
  from: string;
  to: string;
  /** caminho ignorando a direção desde o início */
  undirected: boolean;
  layout: Layout;
  color: ColorBy;
  /** modo Mudanças: 24h, 7d, 30d ou AAAA-MM-DD; vazio = desligado */
  changes: string;
  rep: number;
  repInter: number;
  layers: LayerId[];
  /** canvas encaixado ao lado do grafo */
  canvas: string;
  canvasFocus: boolean;
  section: string;
  trail: string;
  step: number;
  /** termo da busca do cabeçalho */
  q: string;
  /** apresentação em lista (alternativa textual ao mapa, GRA-04) */
  list: boolean;
  /** com Trabalho ativo: `tudo=1` mostra o projeto inteiro em vez de destacar o Trabalho */
  workAll: boolean;
  /** grafo local: saltos em volta da seleção (0 = mapa inteiro) */
  local: number;
  /** comunidade aberta sozinha no mapa: um objeto dela, em geral o mais ligado ("" = todas) */
  community: string;
  /** nós tirados do mapa (e quem só se ligava a eles) */
  out: string[];
  /** buscas que ganham cor, na ordem */
  colors: string[];
  analysis: AnalysisId | "";
  /** pergunta feita ao mapa */
  ask: string;
  /** sessão de agente cujo rastro está à vista */
  session: string;
  /** simulação à vista: o que quebra se o nó sair ou mudar */
  sim: { op: "remover" | "alterar"; id: string } | null;
  /** mapa numa data (AAAA-MM-DD) */
  date: string;
}

const STATUS_ALIAS: Record<string, StatusId> = { ativo: "active", vencido: "expired", suspeito: "suspect", obsoleto: "obsolete" };
const PERIODS = ["24h", "7d", "30d"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validPeriod(v: string | null | undefined): string {
  if (!v) return "";
  if (PERIODS.includes(v)) return v;
  if (DATE.test(v)) {
    const d = new Date(`${v}T00:00:00Z`);
    if (!isNaN(+d) && d.toISOString().slice(0, 10) === v) return v;
  }
  return "";
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Lê o estado do grafo da URL; `resolve` traduz ids legados (`modulo:x` → `module:x`). */
export function parseState(q: URLSearchParams, resolve: IdResolver = (id) => id): GraphState {
  const list = (k: string) => {
    const raw = q.get(k);
    return raw ? raw.split(",").filter((v) => v && v !== "-") : [];
  };
  const num = (k: string, fallback: number) => {
    const raw = q.get(k);
    return raw !== null && raw !== "" && !isNaN(+raw) ? +raw : fallback;
  };
  const statusRaw = q.get("status");
  const status = statusRaw === null ? DEFAULT_STATUS.slice() : list("status").map((s) => STATUS_ALIAS[s] ?? s).filter((s) => STATUSES.includes(s as StatusId));
  const lens = (LENSES as string[]).includes(q.get("lente") ?? "") ? (q.get("lente") as LensId) : "tipo";
  const layersRaw = q.get("camadas");
  const layers =
    layersRaw === null ? DEFAULT_LAYERS.slice() : layersRaw === "-" ? [] : (list("camadas").filter((c) => (LAYERS as string[]).includes(c)) as LayerId[]);
  const due = q.get("vence");
  const [simOp, ...simId] = (q.get("simular") ?? "").split(":");
  const mode = q.get("modo");
  const depth = Math.floor(num("prof", 3));
  return {
    filters: {
      status,
      types: list("tipos").map(nodeType),
      rel: list("rel").map(relationType),
      tags: list("tags"),
      repos: list("repos"),
      domains: list("dominios"),
      levelMin: num("nivelMin", 0),
      levelMax: num("nivelMax", 5),
      prox: clamp(num("prox", 0), 0, 1),
      due: due !== null && due !== "" && !isNaN(+due) ? Math.max(0, +due) : null,
      limit: Math.max(10, Math.floor(num("limite", defaultMapLimit()))),
      lens,
      band: lens !== "tipo" ? (q.get("faixa") ?? "") : "",
    },
    sel: resolve(q.get("sel") ?? q.get("focus") ?? ""),
    group: (GROUP_MODES as string[]).includes(q.get("grupo") ?? "") ? (q.get("grupo") as GroupMode) : "nenhum",
    collapsedGroups: list("gcol"),
    hub: Math.max(2, Math.floor(num("hub", HUB_DEFAULT))),
    collapsedHubs: list("recolhidos").map(resolve),
    expandedHubs: list("expandidos").map(resolve),
    mode: mode === "impacto" || mode === "caminho" ? mode : "foco",
    direction: q.get("sentido") === "dependencias" ? "dependencias" : "impactados",
    depth: depth >= 1 && depth <= 6 ? depth : 3,
    relImpact: q.has("relImpacto") ? list("relImpacto").map(relationType) : null,
    // impacto: a origem é fixa (`de`), para que escolher um vizinho ou uma relação não troque a pergunta (GRA-03);
    // links antigos com só `sel` usam a seleção como origem
    from: resolve(q.get("de") ?? (mode === "impacto" ? (q.get("sel") ?? "") : "")),
    to: resolve(q.get("para") ?? ""),
    undirected: q.get("semDirecao") === "1",
    layout: (LAYOUTS as string[]).includes(q.get("layout") ?? "") ? (q.get("layout") as Layout) : "forcas",
    color: q.get("cor") === "dominio" ? "dominio" : "tipo",
    changes: validPeriod(q.get("mud")),
    rep: clamp(num("rep", 1), 0.5, 3),
    repInter: clamp(num("repInter", 1), 1, 3),
    layers,
    canvas: q.get("c") ?? "",
    canvasFocus: q.get("foco") === "1" || q.get("perfil") === "guiado",
    section: q.get("secao") ?? "",
    trail: q.get("t") ?? "",
    step: Math.max(1, Math.floor(num("passo", 1))),
    q: q.get("q") ?? "",
    list: q.get("vista") === "lista",
    workAll: q.get("tudo") === "1",
    local: clamp(Math.floor(num("local", 0)), 0, LOCAL_MAX),
    community: resolve(q.get("comunidade") ?? ""),
    out: list("fora").map(resolve),
    colors: (q.get("cores") ?? "").split("~").map((c) => c.trim()).filter(Boolean).slice(0, COLORS_MAX),
    analysis: (ANALYSES as string[]).includes(q.get("analise") ?? "") ? (q.get("analise") as AnalysisId) : "",
    ask: q.get("pergunta") ?? "",
    session: q.get("sessao") ?? "",
    sim: (simOp === "remover" || simOp === "alterar") && simId.length ? { op: simOp, id: resolve(simId.join(":")) } : null,
    date: DATE.test(q.get("em") ?? "") ? validPeriod(q.get("em")) : "",
  };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const round1 = (v: number) => String(Math.round(v * 10) / 10);

/** Parâmetros da URL para o estado (o padrão sai da URL; chaves antigas da tela React também). */
export function stateParams(s: GraphState): Record<string, string | undefined> {
  const f = s.filters;
  const p: Record<string, string | undefined> = {
    status: same(f.status, DEFAULT_STATUS) ? undefined : f.status.join(",") || "-",
    tipos: f.types.join(",") || undefined,
    rel: f.rel.join(",") || undefined,
    tags: f.tags.join(",") || undefined,
    repos: f.repos.join(",") || undefined,
    dominios: f.domains.join(",") || undefined,
    nivelMin: f.levelMin > 0 ? String(f.levelMin) : undefined,
    nivelMax: f.levelMax < 5 ? String(f.levelMax) : undefined,
    prox: f.prox > 0 ? String(f.prox) : undefined,
    vence: f.due !== null ? String(f.due) : undefined,
    limite: f.limit !== defaultMapLimit() ? String(f.limit) : undefined,
    lente: f.lens !== "tipo" ? f.lens : undefined,
    faixa: f.lens !== "tipo" && f.band ? f.band : undefined,
    sel: s.sel || undefined,
    grupo: s.group !== "nenhum" ? s.group : undefined,
    gcol: s.group !== "nenhum" && s.collapsedGroups.length ? s.collapsedGroups.join(",") : undefined,
    hub: s.hub !== HUB_DEFAULT ? String(s.hub) : undefined,
    recolhidos: s.collapsedHubs.join(",") || undefined,
    expandidos: s.expandedHubs.join(",") || undefined,
    modo: s.mode !== "foco" ? s.mode : undefined,
    sentido: s.mode === "impacto" && s.direction !== "impactados" ? s.direction : undefined,
    prof: s.mode === "impacto" && s.depth !== 3 ? String(s.depth) : undefined,
    relImpacto: s.mode === "impacto" && s.relImpact ? s.relImpact.join(",") || "-" : undefined,
    de: (s.mode === "caminho" || s.mode === "impacto") && s.from ? s.from : undefined,
    para: s.mode === "caminho" && s.to ? s.to : undefined,
    semDirecao: s.mode === "caminho" && s.undirected ? "1" : undefined,
    layout: s.layout !== "forcas" ? s.layout : undefined,
    cor: s.color !== "tipo" ? s.color : undefined,
    mud: s.changes || undefined,
    rep: s.rep !== 1 ? round1(s.rep) : undefined,
    repInter: s.repInter !== 1 ? round1(s.repInter) : undefined,
    camadas: same(s.layers, DEFAULT_LAYERS) ? undefined : s.layers.join(",") || "-",
    c: s.canvas || undefined,
    foco: s.canvas && s.canvasFocus ? "1" : undefined,
    secao: s.canvas && s.section ? s.section : undefined,
    t: s.trail || undefined,
    passo: s.trail ? String(s.step) : undefined,
    q: s.q || undefined,
    vista: s.list ? "lista" : undefined,
    tudo: s.workAll ? "1" : undefined,
    local: s.local ? String(s.local) : undefined,
    comunidade: s.community || undefined,
    fora: s.out.join(",") || undefined,
    cores: s.colors.map((c) => c.replace(/~/g, " ")).join("~") || undefined,
    analise: s.analysis || undefined,
    pergunta: s.ask || undefined,
    sessao: s.session || undefined,
    simular: s.sim ? `${s.sim.op}:${s.sim.id}` : undefined,
    em: s.date || undefined,
    // chaves antigas (tela anterior e leitor do viewer)
    focus: undefined,
    perfil: undefined,
    "ocultos-tipo": undefined,
    "ocultos-dominio": undefined,
    obsoletos: undefined,
    pendentes: undefined,
  };
  return p;
}

/**
 * Consulta da visão para compartilhar ou guardar (GRA-06): só as chaves do grafo (nada de credenciais, preferências
 * do navegador ou parâmetros estranhos) e só ids que existem no grafo deste projeto.
 */
export function viewQuery(s: GraphState, valid: { item: (id: string) => boolean; canvas: (id: string) => boolean }): string {
  const next = clone(s);
  if (!valid.item(next.sel)) next.sel = "";
  if (!valid.item(next.from)) next.from = "";
  if (!valid.item(next.to)) next.to = "";
  if (next.mode === "impacto" && !next.from) next.mode = "foco";
  if (next.mode === "caminho" && !next.from) next.mode = "foco";
  if (!valid.canvas(next.canvas)) next.canvas = "";
  if (!valid.canvas(next.trail)) next.trail = "";
  next.collapsedHubs = next.collapsedHubs.filter(valid.item);
  next.expandedHubs = next.expandedHubs.filter(valid.item);
  next.out = next.out.filter(valid.item);
  if (!valid.item(next.community)) next.community = "";
  if (next.sim && !valid.item(next.sim.id)) next.sim = null;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(stateParams(next))) if (v !== undefined && v !== "") q.set(k, v);
  return q.toString();
}

/** Visão guardada neste navegador, por projeto (hipótese de favoritos locais, sem sincronização). */
export interface SavedView {
  id: string;
  name: string;
  query: string;
  at: string;
  /** quantas vezes foi reaberta: evidência local para decidir se vale uma coleção compartilhada */
  uses: number;
}
export const savedViewsKey = (project: string) => `visoes:${project}`;
export const SAVED_VIEWS_MAX = 20;

function clone(s: GraphState): GraphState {
  return {
    ...s,
    filters: { ...s.filters, status: [...s.filters.status], types: [...s.filters.types], rel: [...s.filters.rel], tags: [...s.filters.tags], repos: [...s.filters.repos], domains: [...s.filters.domains] },
    collapsedGroups: [...s.collapsedGroups],
    collapsedHubs: [...s.collapsedHubs],
    expandedHubs: [...s.expandedHubs],
    relImpact: s.relImpact ? [...s.relImpact] : null,
    layers: [...s.layers],
    out: [...s.out],
    colors: [...s.colors],
  };
}

/** Desliga as análises (a pergunta, o rastro, a simulação e a data) sem mexer em filtros nem no que saiu do mapa. */
export function clearAnalyses(s: GraphState) {
  Object.assign(s, { analysis: "", ask: "", session: "", sim: null, date: "", local: 0 } satisfies Partial<GraphState>);
}

/** Muda o estado a partir do que está na URL agora (sem closures velhas). `push` cria entrada no histórico. */
export function updateState(change: (s: GraphState) => void, opts: { push?: boolean } = {}): GraphState {
  const next = clone(parseState(currentRoute().query));
  change(next);
  setParams(stateParams(next), opts);
  return next;
}

/** Estado padrão dos filtros (Limpar filtros). */
export function clearFilters(s: GraphState) {
  s.out = [];
  s.local = 0;
  s.filters = { ...s.filters, status: DEFAULT_STATUS.slice(), types: [], rel: [], tags: [], repos: [], domains: [], levelMin: 0, levelMax: 5, prox: 0, due: null, limit: defaultMapLimit(), band: "" };
}

// ------------------------------------------------------------------ preferências do navegador

const PREFIX = "baak.grafo:";
const prefListeners = new Set<() => void>();
const prefCache = new Map<string, unknown>();

export function readPref<T>(key: string, fallback: T): T {
  if (prefCache.has(key)) return prefCache.get(key) as T;
  let value = fallback;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw !== null) value = JSON.parse(raw) as T;
  } catch {
    /* sem armazenamento */
  }
  prefCache.set(key, value);
  return value;
}

export function writePref<T>(key: string, value: T) {
  prefCache.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* sem armazenamento */
  }
  prefListeners.forEach((l) => l());
}

/** Preferência do navegador com re-render quando muda (em qualquer componente). */
export function usePref<T>(key: string, fallback: T): [T, (v: T) => void] {
  const value = useSyncExternalStore(
    (cb) => {
      prefListeners.add(cb);
      return () => prefListeners.delete(cb);
    },
    () => readPref(key, fallback),
    () => fallback,
  );
  return [value, (v: T) => writePref(key, v)];
}

export interface Panels {
  /** largura da barra lateral, do inspector e do inspector com canvas */
  side: number;
  inspector: number;
  canvas: number;
  sideCollapsed: boolean;
  inspectorCollapsed: boolean;
}

export const PANEL_LIMITS = { side: [180, 480], inspector: [280, 640], canvas: [420, 960] } as const;
export const DEFAULT_PANELS: Panels = { side: 264, inspector: 380, canvas: 560, sideCollapsed: false, inspectorCollapsed: false };

export type EdgeStyle = "automatico" | "retas" | "suaves" | "curvas";
export const EDGE_STYLES: EdgeStyle[] = ["automatico", "retas", "suaves", "curvas"];
/** Traçado guardado no navegador; um valor que não é um dos estilos vale Automático (o comportamento padrão). */
export const edgeStyleOf = (v: unknown): EdgeStyle => (EDGE_STYLES.includes(v as EdgeStyle) ? (v as EdgeStyle) : "automatico");

export const prefersReducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

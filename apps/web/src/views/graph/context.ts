// Contexto compartilhado pelos painéis da tela do grafo (barra lateral, inspector, sobreposições, diálogos).
// A tela (GraphView) monta o valor uma vez por render; os painéis só leem e chamam ações.
import { createContext, useContext } from "react";
import type { WorkFocus } from "../../workScope";
import type { QueryRun } from "../../api";
import type { CanvasIndexEntry, JournalRange, UsageSession, UsageTrail, WhatIfResult } from "../../api";
import type { Answer } from "./ask";
import type { Bridge } from "./bridges";
import type { Community } from "./communities";
import type { Command, CommandContext, GraphActions } from "./commands";
import type { GraphEngine } from "./engine";
import type { Facets, Filters, GraphIndex, GraphView, IdResolver, ImpactResult, PathResult } from "./model";
import type { AnalysisId, EdgeStyle, GraphState, Panels } from "./state";

export interface ChangeMark {
  criado: boolean;
  alterado: boolean;
  revalidado: boolean;
}

export interface ChangesInfo {
  period: string;
  loading: boolean;
  error?: string;
  /** eventos com ids atuais (`id`) e o id original do diário (`raw`) */
  events: (JournalRange["eventos"][number] & { raw: string })[];
  marks: Map<string, ChangeMark>;
  removed: Set<string>;
}

export interface SearchInfo {
  term: string;
  loading: boolean;
  error?: string;
  /** ids de nós encontrados, na ordem da busca */
  hits: { id: string; title: string; type: string; snippet?: string }[];
  /** posição do resultado atual (Enter / Shift+Enter) */
  current: number;
}

export interface ScreenActions extends GraphActions {
  selectId: (id: string, opts?: { center?: boolean; keepMode?: boolean }) => void;
  clearSelection: () => void;
  setFilters: (patch: Partial<Filters>) => void;
  setImpact: (patch: { direction?: "impactados" | "dependencias"; depth?: number; relImpact?: string[] | null }) => void;
  setPathTarget: (to: string) => void;
  setUndirected: (v: boolean) => void;
  /** sai do modo e, se houver, restaura a visão de antes dele */
  exitMode: () => void;
  /** volta à visão de antes do modo, da visão por domínio ou da trilha */
  restoreView: () => void;
  /** amplia ou reduz a profundidade da análise de impacto em um nível */
  stepDepth: (delta: 1 | -1) => void;
  /** abre os detalhes da seleção e leva o foco a eles (inspector no desktop, folha no celular) */
  openDetails: (opener?: HTMLElement | null) => void;
  /** guarda a visão atual neste navegador, com um nome */
  saveView: (name: string) => void;
  /** reabre uma visão guardada */
  openView: (id: string) => void;
  removeView: (id: string) => void;
  setChanges: (period: string) => void;
  goToEvent: (nature: string, id: string) => void;
  openCanvas: (id: string, section?: string) => void;
  openTrail: (id: string, step?: number, openTarget?: boolean) => void;
  trailStep: (n: number) => void;
  trailIntro: () => void;
  closeTrail: () => void;
  historyMove: (step: -1 | 1) => void;
  setSearch: (q: string) => void;
  searchStep: (delta: 1 | -1) => void;
  setPanels: (p: Partial<Panels>) => void;
  setEdgeStyle: (s: EdgeStyle) => void;
  setReducedMotion: (v: boolean) => void;
  setMinimap: (v: boolean) => void;
  openNodeMenu: (id: string) => void;
  /** abre (ou fecha, com vazio) o painel de uma análise; o que ela pintou no mapa sai com o painel */
  setAnalysis: (id: AnalysisId | "") => void;
  /** pergunta ao mapa e abre o painel da resposta */
  ask: (question: string) => void;
  showSession: (id: string) => void;
  simulate: (id: string, op: "remover" | "alterar") => void;
  setColors: (terms: string[]) => void;
  setDate: (day: string) => void;
}

/** Resposta de uma rota pedida por uma análise. */
export interface Loaded<T> {
  data?: T;
  loading: boolean;
  error?: Error;
}

/** O que as análises do mapa sabem agora (views/graph/Analyses.tsx). */
export interface AnalysisInfo {
  answer: Answer | null;
  usage: Loaded<UsageTrail>;
  session: Loaded<UsageSession>;
  sim: Loaded<WhatIfResult>;
  bridge: Bridge | null;
  setBridge: (b: Bridge | null) => void;
  /** nós que dominam o desenho deste projeto */
  giants: string[];
  /** grafo local em vigor */
  local: { root: string; hops: number } | null;
  /** buscas coloridas, com quantos nós cada uma pintou */
  colors: { term: string; token: string; count: number }[];
  /** nós da análise que não couberam no mapa */
  beyond: number;
}


export interface GraphCtx {
  /** comunidade aberta sozinha no mapa */
  community: Community | null;
  /** o mapa mostra só o Trabalho ativo e quem se liga a ele (celular) */
  workOnly: boolean;
  /** a visão inteira, quando o mapa mostra só uma parte dela */
  whole: GraphView | null;
  partial: boolean;
  basket: {picked:string[]; setPicked:(ids:string[])=>void; expanded:string[]; setExpanded:(ids:string[])=>void};
  project: string;
  idx: GraphIndex;
  state: GraphState;
  view: GraphView;
  facets: Facets;
  engine: GraphEngine | null;
  /** sem WebGL 2: o mapa não aparece, só a lista */
  undrawable: boolean;
  mobile: boolean;
  canvases: CanvasIndexEntry[];
  /** nós (ids atuais) citados por um canvas */
  canvasNodes: (c: CanvasIndexEntry) => string[];
  resolve: IdResolver;
  idMap: Record<string, string>;
  impact?: ImpactResult;
  path?: PathResult;
  changes: ChangesInfo | null;
  search: SearchInfo;
  commands: Command[];
  cmdCtx: CommandContext;
  actions: ScreenActions;
  panels: Panels;
  layoutFocused: boolean;
  toggleLayoutFocus: () => void;
  edgeStyle: EdgeStyle;
  reducedMotion: boolean;
  minimap: boolean;
  history: { canBack: boolean; canForward: boolean };
  /** nós forçados à visão que não passam nos filtros */
  forcedOutside: Set<string>;
  /** foco no Trabalho ativo: o conjunto do Trabalho e quantos nós da visão pertencem a ele (`kept`) ou não (`left`) */
  work: { focus: WorkFocus; kept: number; left: number } | null;
  /** consulta salva aberta no grafo (`consulta=<id>`): o resultado e os nós destacados */
  savedQuery: { id: string; run?: QueryRun; error?: Error; ids: Set<string> } | null;
  analysis: AnalysisInfo;
  /** visão guardada ao entrar num modo, na visão por domínio ou numa trilha */
  returnPoint: { kind: "modo" | "dominio" | "trilha" } | null;
}

export const GraphContext = createContext<GraphCtx | null>(null);

export function useGraph(): GraphCtx {
  const ctx = useContext(GraphContext);
  if (!ctx) throw new Error("useGraph fora da tela do grafo");
  return ctx;
}

/** Valor observável mínimo: quem assina re-renderiza sozinho (ex.: o cartão de hover), sem passar pela tela. */
export interface Store<T> {
  get: () => T;
  set: (v: T) => void;
  subscribe: (cb: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (v) => {
      if (v === value) return;
      value = v;
      listeners.forEach((l) => l());
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

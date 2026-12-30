// Registro das telas: rota → componente, rótulo, ícone e lugar nos menus. Para criar uma tela nova:
// 1. o componente em `views/<Area>.tsx`, recebendo `ScreenProps` (projeto, `arg` da rota e a rota inteira);
// 2. uma entrada em `SCREENS` (o id é o segmento da URL: `#/p/<projeto>/<id>[/<arg>]`) e o rótulo em `T.nav`;
// 3. se for entrada de menu, o id em `PROJECT_MENU` (link direto ou dentro de um grupo). Cada destino fica em um só
//    grupo primário (IA-03); o celular só muda o caminho até ele (`mobileLink`, `mobileExtra`).
// Estado da tela na URL: `useUrlParam`/`useUrlList` (router.ts). Dados: `useApi`/`useQuery` (data.ts).
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import type { IconName } from "./components/Icon";
import { Failure, Loading } from "./components/ui";
import { T } from "./i18n";
import type { TourId } from "./tourContent";
import { parseHash, type Route } from "./router";
import { ConfigView } from "./views/Config";
import { ChangePage, ChangesIndex, SpecPage, SpecsIndex } from "./views/changes";
import { HomeView } from "./views/home/HomeView";
import { PendingView } from "./views/Lists";
import { JournalView } from "./views/journal/JournalView";
import { RoadmapView } from "./views/roadmap";
import { SearchView } from "./views/search/SearchView";
import { TasksView, TaskView } from "./views/tasks";

/**
 * Tela carregada sob demanda (PERF-01): o motor do Grafo (Sigma) e o leitor de Canvas saem da entrada principal.
 * O service worker pré-carrega os pedaços como qualquer outro arquivo do build, então abrem offline. Sem `Suspense` de
 * propósito: o React 19 segura o conteúdo por pelo menos 300 ms depois de mostrar um fallback; aqui o mesmo
 * `<Loading/>` fica só até o módulo chegar, e uma falha (sem rede nem cópia) oferece tentar de novo. `preload` baixa o
 * pedaço antes da primeira ida (ver `startScreenPreload`); uma falha ali fica calada e a tela tenta de novo ao abrir.
 */
function lazyScreen<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> & { preload: () => void } {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const get = () =>
    (pending ??= load().then(
      (screen) => (loaded = screen),
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    ));
  function LazyScreen(props: P) {
    const [Screen, setScreen] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Screen || failed) return;
      let live = true;
      get().then(
        (screen) => live && setScreen(() => screen),
        () => live && setFailed(true),
      );
      return () => {
        live = false;
      };
    }, [Screen, failed]);
    if (Screen) return <Screen {...props} />;
    return (
      <div className="pagina">
        {failed ? <Failure error={new Error(navigator.onLine ? T.errors.client : T.errors.offline)} retry={() => setFailed(false)} /> : <Loading />}
      </div>
    );
  }
  return Object.assign(LazyScreen, { preload: () => void get().catch(() => {}) });
}

const GraphView = lazyScreen(() => import("./views/GraphView").then((m) => m.GraphView));
const ReviewsView = lazyScreen(() => import("./views/reviews/ReviewsView").then((m) => m.ReviewsView));
const CanvasScreen = lazyScreen(() => import("./views/canvas").then((m) => m.CanvasScreen));
const HEAVY: Record<string, () => void> = { graph: GraphView.preload, canvas: CanvasScreen.preload };

/** Conexão que pediu economia de dados ou é 2G: nada de baixar o que a pessoa não pediu. */
function frugal() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? "");
}

/**
 * Pré-carga do Grafo e do Canvas (PERF-01) sem pesar na entrada: a entrada fria nunca pede os pedaços. Eles vêm
 * 1. por intenção: ponteiro, foco ou toque num link para o Grafo/Canvas ou no grupo Conhecimento (`data-preload`),
 *    mesmo com economia de dados, porque a pessoa está a um clique de abrir;
 * 2. por ociosidade: depois do `load`, sem resposta da API a caminho (a tela atual primeiro) e com o navegador ocioso
 *    (`requestIdleCallback`, ou um intervalo onde não houver). Nunca com economia de dados ou em 2G.
 * Devolve a função que desfaz os dois.
 */
export function startScreenPreload(busy: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  const intent = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest("a[href], [data-preload]") : null;
    if (!target) return;
    const link = target.getAttribute("href");
    const views = target.getAttribute("data-preload")?.split(" ") ?? (link?.startsWith("#") ? [parseHash(link).view] : []);
    for (const view of views) HEAVY[view]?.();
  };
  const events = ["pointerover", "focusin", "touchstart"] as const;
  for (const name of events) document.addEventListener(name, intent, { passive: true });
  const whenIdle = (run: () => void) => {
    if ("requestIdleCallback" in window) idle = requestIdleCallback(run, { timeout: 3000 });
    else timer = setTimeout(run, 1500);
  };
  let waits = 0;
  const attempt = () => {
    // a tela atual ainda espera a API: não disputar a rede com ela (no máximo ~10 s de espera)
    if (busy() && waits++ < 40) {
      timer = setTimeout(() => whenIdle(attempt), 250);
      return;
    }
    for (const preload of Object.values(HEAVY)) preload();
  };
  const begin = () => whenIdle(attempt);
  if (!frugal()) {
    if (document.readyState === "complete") begin();
    else window.addEventListener("load", begin, { once: true });
  }
  return () => {
    for (const name of events) document.removeEventListener(name, intent);
    window.removeEventListener("load", begin);
    if (timer) clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

export interface ScreenProps {
  project: string;
  /** resto do caminho depois do id da tela (id de tarefa, Change, spec ou canvas) */
  arg?: string;
  route: Route;
}

export interface ScreenDef {
  id: string;
  label: string;
  icon: IconName;
  tour?: TourId;
  /** tela de altura cheia, sem rolagem da página (grafo) */
  fullHeight?: boolean;
  render: (p: ScreenProps) => ReactNode;
}

const screen = (s: ScreenDef) => s;

export const SCREENS: Record<string, ScreenDef> = Object.fromEntries(
  [
    screen({ id: "home", tour: "home", label: T.nav.home, icon: "mapa", render: (p) => <HomeView project={p.project} /> }),
    screen({ id: "graph", tour: "graph", label: T.nav.graph, icon: "rede", fullHeight: true, render: (p) => <GraphView project={p.project} /> }),
    screen({ id: "search", tour: "search", label: T.nav.search, icon: "lupa", render: (p) => <SearchView project={p.project} /> }),
    screen({
      id: "tasks",
      tour: "tasks",
      label: T.nav.tasks,
      icon: "confere",
      render: (p) => (p.arg ? <TaskView key={p.arg} project={p.project} id={p.arg} /> : <TasksView project={p.project} />),
    }),
    screen({
      id: "changes",
      tour: "changes",
      label: T.nav.changes,
      icon: "garfo",
      render: (p) => (p.arg ? <ChangePage key={p.arg} project={p.project} id={p.arg} /> : <ChangesIndex project={p.project} />),
    }),
    screen({
      id: "specs",
      tour: "specs",
      label: T.nav.specs,
      icon: "camadas",
      render: (p) => (p.arg ? <SpecPage key={p.arg} project={p.project} capability={p.arg} /> : <SpecsIndex project={p.project} />),
    }),
    screen({ id: "reviews", tour: "reviews", label: T.nav.reviews, icon: "lupa", render: (p) => <ReviewsView key={`${p.project}/${p.arg ?? ""}`} {...p} /> }),
    screen({ id: "roadmap", tour: "roadmap", label: T.nav.roadmap, icon: "rota", render: (p) => <RoadmapView project={p.project} /> }),
    screen({
      id: "canvas",
      tour: "canvas",
      label: T.nav.canvas,
      icon: "documento",
      render: (p) => <CanvasScreen project={p.project} id={p.arg} />,
    }),
    screen({ id: "pending", tour: "pending", label: T.nav.pending, icon: "alerta", render: (p) => <PendingView project={p.project} /> }),
    screen({ id: "journal", tour: "journal", label: T.nav.journal, icon: "relogio", render: (p) => <JournalView project={p.project} /> }),
    // a administração local não é do projeto: `#/admin`; o id fica para o endereço antigo `#/p/<projeto>/config` (NAV-05)
    screen({ id: "config", label: T.nav.config, icon: "engrenagem", render: () => <ConfigView /> }),
  ].map((s) => [s.id, s]),
);

export interface NavGroup {
  id: string;
  label: string;
  icon: IconName;
  screens: string[];
  /** no celular o grupo vira link direto para esta tela (um toque até o Grafo) */
  mobileLink?: string;
  /** telas que, no celular, aparecem também neste grupo porque o grupo de origem virou link direto */
  mobileExtra?: string[];
}

/**
 * Menu do projeto por intenção (visualizador/navegacao#menu-por-intencao), na ordem da barra: o que estou fazendo
 * (Trabalho), o que já sei (Conhecimento), o que vale (Requisitos) e o que aconteceu (Atividade). A ordem segue a
 * jornada medida em `tests/governanca.mjs` (retomar → saber → conferir → acompanhar). Buscar fica de fora dos grupos,
 * global como a barra do Trabalho ativo. Um grupo de uma tela só vira link direto com o nome do grupo. As rotas não
 * mudam: só o caminho até elas.
 */
export const PROJECT_MENU: (string | NavGroup)[] = [
  "home",
  { id: "nav-work", label: T.nav.work, icon: "confere", screens: ["tasks", "changes", "reviews", "roadmap"] },
  { id: "nav-knowledge", label: T.nav.knowledge, icon: "rede", screens: ["graph", "canvas"] },
  { id: "nav-requirements", label: T.nav.requirements, icon: "camadas", screens: ["specs"] },
  { id: "nav-activity", label: T.nav.activity, icon: "relogio", screens: ["pending", "journal"] },
  "search",
];

/** O grupo do menu onde a tela fica (para links antigos: a tela abre e o grupo aparece selecionado). */
export function menuGroupOf(view: string): string | undefined {
  for (const entry of PROJECT_MENU) {
    if (typeof entry === "string") {
      if (entry === view) return entry;
    } else if (entry.screens.includes(view)) return entry.id;
  }
  return undefined;
}

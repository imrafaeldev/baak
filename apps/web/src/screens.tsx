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
import type { Route } from "./router";
import { ConfigView } from "./views/Config";
import { ChangePage, ChangesIndex, SpecPage, SpecsIndex } from "./views/changes";
import { HomeView } from "./views/home/HomeView";
import { JournalView, PendingView } from "./views/Lists";
import { RoadmapView } from "./views/roadmap";
import { SearchView } from "./views/search/SearchView";
import { TasksView, TaskView } from "./views/tasks";

/**
 * Tela carregada sob demanda (PERF-01): o motor do Grafo (cytoscape) e o leitor de Canvas saem da entrada principal.
 * O service worker pré-carrega os pedaços como qualquer outro arquivo do build, então abrem offline. Sem `Suspense` de
 * propósito: o React 19 segura o conteúdo por pelo menos 300 ms depois de mostrar um fallback; aqui o mesmo
 * `<Loading/>` fica só até o módulo chegar, e uma falha (sem rede nem cópia) oferece tentar de novo.
 */
function lazyScreen<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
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
  return function LazyScreen(props: P) {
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
  };
}

const GraphView = lazyScreen(() => import("./views/GraphView").then((m) => m.GraphView));
const CanvasScreen = lazyScreen(() => import("./views/canvas").then((m) => m.CanvasScreen));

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
  /** tela de altura cheia, sem rolagem da página (grafo) */
  fullHeight?: boolean;
  render: (p: ScreenProps) => ReactNode;
}

const screen = (s: ScreenDef) => s;

export const SCREENS: Record<string, ScreenDef> = Object.fromEntries(
  [
    screen({ id: "home", label: T.nav.home, icon: "mapa", render: (p) => <HomeView project={p.project} /> }),
    screen({ id: "graph", label: T.nav.graph, icon: "rede", fullHeight: true, render: (p) => <GraphView project={p.project} /> }),
    screen({ id: "search", label: T.nav.search, icon: "lupa", render: (p) => <SearchView project={p.project} /> }),
    screen({
      id: "tasks",
      label: T.nav.tasks,
      icon: "confere",
      render: (p) => (p.arg ? <TaskView key={p.arg} project={p.project} id={p.arg} /> : <TasksView project={p.project} />),
    }),
    screen({
      id: "changes",
      label: T.nav.changes,
      icon: "garfo",
      render: (p) => (p.arg ? <ChangePage key={p.arg} project={p.project} id={p.arg} /> : <ChangesIndex project={p.project} />),
    }),
    screen({
      id: "specs",
      label: T.nav.specs,
      icon: "camadas",
      render: (p) => (p.arg ? <SpecPage key={p.arg} project={p.project} capability={p.arg} /> : <SpecsIndex project={p.project} />),
    }),
    screen({ id: "roadmap", label: T.nav.roadmap, icon: "rota", render: (p) => <RoadmapView project={p.project} /> }),
    screen({
      id: "canvas",
      label: T.nav.canvas,
      icon: "documento",
      render: (p) => <CanvasScreen project={p.project} id={p.arg} />,
    }),
    screen({ id: "pending", label: T.nav.pending, icon: "alerta", render: (p) => <PendingView project={p.project} /> }),
    screen({ id: "journal", label: T.nav.journal, icon: "relogio", render: (p) => <JournalView project={p.project} /> }),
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

/** Menu do projeto, na ordem da barra: ids de tela (links) e grupos. */
export const PROJECT_MENU: (string | NavGroup)[] = [
  "home",
  { id: "nav-explore", label: T.nav.explore, icon: "rede", screens: ["graph", "canvas"], mobileLink: "graph" },
  "search",
  { id: "nav-work", label: T.nav.work, icon: "confere", screens: ["tasks", "changes", "specs", "roadmap"] },
  { id: "nav-more", label: T.nav.more, icon: "reticencias", screens: ["pending", "journal"], mobileExtra: ["canvas"] },
];

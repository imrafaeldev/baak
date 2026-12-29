// Rotas por hash e estado na URL. Ponto único de navegação do app: nenhuma tela mexe em `location` diretamente.
//
// Formato: `#/` (projetos) e `#/p/<projeto>/<tela>[/<arg>][?<parâmetros>]`. `<tela>` é o id de `screens.tsx`;
// `<arg>` pode ter barras (ex.: capacidade de spec `visualizador/roadmap`).
// - Link para uma tela: `href(projeto, "tasks", id)`; para um nó do grafo: `nodeHref(projeto, id)`.
// - Estado compartilhável da tela (filtros, aba, busca): `useUrlParam`, `useUrlList`, `useUrlNumber` — trocam o
//   parâmetro sem criar entrada no histórico (use `{ push: true }` quando o Voltar deve desfazer a mudança).
// - Links antigos do viewer (`#sel=`, `#c=`, `#t=`, `#mud=`…) viram `#/p/<projeto>/graph?...` (`legacyTarget`).
import { useCallback, useSyncExternalStore } from "react";

export interface Route {
  /** projeto da URL; ausente na lista de projetos */
  project?: string;
  /** id da tela (`screens.tsx`); "projects" sem projeto */
  view: string;
  /** resto do caminho depois da tela (id da tarefa, da Change, da spec, do canvas) */
  arg?: string;
  query: URLSearchParams;
}

/** Telas renomeadas: o endereço antigo continua abrindo a tela certa. */
const VIEW_ALIAS: Record<string, string> = { canvases: "canvas", change: "changes", inicio: "home", grafo: "graph" };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const cut = raw.indexOf("?");
  const path = cut < 0 ? raw : raw.slice(0, cut);
  const query = new URLSearchParams(cut < 0 ? "" : raw.slice(cut + 1));
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  // administração local (NAV-05): da máquina, não de um projeto
  if (parts[0] === "admin") return { view: "admin", query };
  if (parts[0] !== "p" || !parts[1]) return { view: "projects", query };
  const view = parts[2] ?? "home";
  return { project: parts[1], view: VIEW_ALIAS[view] ?? view, arg: parts.slice(3).join("/") || undefined, query };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

type Query = Record<string, string | number | boolean | string[] | undefined | null>;

function queryString(query?: Query | URLSearchParams): string {
  if (!query) return "";
  const q = query instanceof URLSearchParams ? new URLSearchParams(query) : new URLSearchParams();
  if (!(query instanceof URLSearchParams)) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length)) continue;
      q.set(k, Array.isArray(v) ? v.join(",") : String(v));
    }
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/**
 * Endereço de uma tela. `arg` com barras vira segmentos (cada um codificado). O Trabalho ativo do projeto
 * (`w`, ver `activeWork`) acompanha o link, salvo quando `query` já traz a chave `w` (`{ w: undefined }` tira).
 */
export function href(project: string, view = "home", arg?: string, query?: Query | URLSearchParams): string {
  const tail = arg ? `/${arg.split("/").map(encodeURIComponent).join("/")}` : "";
  return `#/p/${encodeURIComponent(project)}/${view}${tail}${queryString(withWork(project, query))}`;
}

function withWork(project: string, query?: Query | URLSearchParams): Query | URLSearchParams | undefined {
  const explicit = query instanceof URLSearchParams ? query.has(WORK_PARAM) : !!query && WORK_PARAM in query;
  if (explicit) return query;
  const work = activeWork(project)?.id;
  if (!work) return query;
  if (query instanceof URLSearchParams) {
    const q = new URLSearchParams(query);
    q.set(WORK_PARAM, work);
    return q;
  }
  return { ...query, [WORK_PARAM]: work };
}

// ------------------------------------------------------------------ Trabalho ativo (visualizador/trabalho-ativo)

/** Parâmetro do Trabalho ativo na URL: o link compartilhado leva o contexto junto. */
export const WORK_PARAM = "w";
const workKey = (project: string) => `baak.work:${project}`;

/** Trabalho guardado neste navegador para o projeto (sem armazenamento: nenhum). */
export function storedWork(project: string): string | undefined {
  try {
    return localStorage.getItem(workKey(project)) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Trabalho ativo do projeto: o `w` da URL quando ela é deste projeto (`shared`: veio do link e não mexe no que o
 * navegador guarda); senão o guardado em `baak.work:<projeto>`.
 */
export function activeWork(project: string): { id: string; shared: boolean } | undefined {
  if (typeof location === "undefined") return undefined;
  const route = currentRoute();
  const fromUrl = route.project === project ? route.query.get(WORK_PARAM) : null;
  const stored = storedWork(project);
  if (fromUrl) return { id: fromUrl, shared: fromUrl !== stored };
  return stored ? { id: stored, shared: false } : undefined;
}

/** Entrada explícita (abrir um Trabalho ou uma Change de um só Trabalho): guarda no navegador e põe `w` na URL. */
export function activateWork(project: string, id: string) {
  const route = currentRoute();
  // o link compartilhado com `w` mostra o Trabalho sem trocar o que este navegador guarda
  if (route.project === project && route.query.get(WORK_PARAM) === id && storedWork(project) !== id) return;
  try {
    localStorage.setItem(workKey(project), id);
  } catch {
    /* sem armazenamento: o contexto fica só na URL */
  }
  if (route.project === project && route.query.get(WORK_PARAM) !== id) setParams({ [WORK_PARAM]: id });
  else emit();
}

/** Saída explícita: o Trabalho sai da URL e do navegador. */
export function leaveWork(project: string) {
  try {
    localStorage.removeItem(workKey(project));
  } catch {
    /* sem armazenamento */
  }
  const route = currentRoute();
  if (route.project === project && route.query.has(WORK_PARAM)) setParams({ [WORK_PARAM]: undefined });
  else emit();
}

/** Trabalho ativo do projeto da rota; re-renderiza ao entrar, sair ou trocar de endereço. */
export function useActiveWork(project?: string): { id: string; shared: boolean } | undefined {
  useRoute();
  return project ? activeWork(project) : undefined;
}

/** A URL aberta sem `w` recebe o Trabalho guardado, para o endereço copiado levar o contexto. */
export function syncWorkParam(route: Route) {
  if (!route.project || route.query.has(WORK_PARAM)) return;
  const stored = storedWork(route.project);
  if (stored) setParams({ [WORK_PARAM]: stored });
}

/** Nó ou relação selecionados no grafo (o parâmetro é `sel`, como no viewer). */
export const nodeHref = (project: string, id: string, extra?: Query) => href(project, "graph", undefined, { sel: id, ...extra });

export const projectsHref = "#/";

/** Administração local → Agentes e MCP. `#/p/<projeto>/config` continua abrindo aqui (ver `adminRedirect`). */
export const adminHref = "#/admin";

/** Endereço antigo da Configuração sob um projeto → a administração local, com os mesmos parâmetros. */
export function adminRedirect(route: Route): string | undefined {
  if (!route.project || route.view !== "config") return undefined;
  const q = route.query.toString();
  return `${adminHref}${q ? `?${q}` : ""}`;
}

// ------------------------------------------------------------------ assinatura e navegação

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
/** Avisa as telas de que o endereço mudou sem evento do navegador (`replaceState`). */
export const notifyRoute = emit;

/** Endereço vigente da tela (muda também por `replaceState`, que não gera evento): o Voltar que fecha uma camada o restaura. */
export let liveHref = typeof location === "undefined" ? "" : location.href;
if (typeof window !== "undefined") window.addEventListener("hashchange", () => (liveHref = location.href));

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("hashchange", cb);
  window.addEventListener("popstate", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("popstate", cb);
  };
}

const snapshot = () => location.hash;
let cached: { hash: string; route: Route } | undefined;

export function currentRoute(): Route {
  const hash = location.hash;
  if (cached?.hash !== hash) cached = { hash, route: parseHash(hash) };
  return cached.route;
}

/** Rota vigente; re-renderiza a cada troca de hash (link, Voltar ou `navigate`). */
export function useRoute(): Route {
  useSyncExternalStore(subscribe, snapshot, () => "");
  return currentRoute();
}

export const routePlace = (r: Route) => `${r.project ?? ""}/${r.view}/${r.arg ?? ""}${r.view === "canvas" && r.query.has("comparar") ? "/comparação" : ""}`;

type Origin = { hash: string; steps: number };
/** `openerIndex`: qual dos links com o mesmo `opener` abriu a navegação (a mesma menção pode aparecer mais de uma vez). */
type Position = { y: number; opener?: string; openerIndex?: number };
type EntryState = { baakOrigin?: Origin; baakPosition?: Position; baakLayer?: number; baakSearchCheckpoint?: string };

const entry = (): EntryState => history.state ?? {};
const newUrl = (hash: string) => `${location.pathname}${location.search}${hash}`;

export function contextualOrigin(project: string): Origin | undefined {
  const origin = entry().baakOrigin;
  if (!origin?.hash.startsWith("#/p/") || !Number.isInteger(origin.steps) || origin.steps < 1) return;
  const route = parseHash(origin.hash);
  if (route.project === project && route.view !== "config") return origin;
}

export function returnToOrigin(project: string, fallback: string) {
  const origin = contextualOrigin(project);
  if (origin) history.go(-origin.steps);
  else navigate(fallback);
}

/** Restaura a posição da entrada ao voltar para uma lista que pode carregar de forma assíncrona. */
export function restoreRoutePosition(main: HTMLElement): (() => void) | undefined {
  const position = entry().baakPosition;
  if (!position) return;
  let observer: ResizeObserver;
  let timeout: number;
  const stop = () => {
    observer.disconnect();
    clearTimeout(timeout);
  };
  const restore = () => {
    const links = position.opener ? main.querySelectorAll<HTMLElement>(`a[href="${CSS.escape(position.opener)}"]`) : [];
    const link = links[position.openerIndex ?? 0] ?? links[0];
    if (position.y > document.documentElement.scrollHeight - innerHeight && !link) return;
    if (position.opener && !link) return;
    window.scrollTo(0, position.y);
    if (link) link.focus({ preventScroll: true });
    stop();
  };
  observer = new ResizeObserver(restore);
  timeout = window.setTimeout(stop, 1500);
  observer.observe(main);
  restore();
  return stop;
}

/** Vai para `url` (um `#/…`). `replace` troca a entrada atual do histórico em vez de criar outra. */
export function navigate(url: string, opts: { replace?: boolean; opener?: string; openerIndex?: number } = {}) {
  const target = url.startsWith("#") ? url : `#${url}`;
  if (target === location.hash) return;
  if (opts.replace) {
    history.replaceState(history.state, "", newUrl(target));
  } else {
    const from = currentRoute();
    const to = parseHash(target);
    const samePlace = routePlace(from) === routePlace(to);
    const previous = entry();
    const origin = to.project ? contextualOrigin(to.project) : undefined;
    const detail = to.arg || (to.view === "canvas" && to.query.has("comparar"))
      || (to.view === "graph" && ["sel", "c", "t"].some((key) => to.query.has(key)));
    const next: EntryState = {};
    if (samePlace && origin) {
      next.baakOrigin = { hash: origin.hash, steps: origin.steps + 1 };
    } else if (detail && from.project && from.project === to.project && from.view !== "config") {
      next.baakOrigin = { hash: location.hash, steps: 1 };
    }
    if (previous.baakLayer && !samePlace) {
      history.replaceState(next, "", newUrl(target));
    } else {
      history.replaceState({ ...previous, baakPosition: { y: scrollY, opener: opts.opener, openerIndex: opts.openerIndex } }, "");
      history.pushState(next, "", newUrl(target));
      if (previous.baakLayer) window.dispatchEvent(new Event("baak-route-push"));
    }
  }
  liveHref = location.href;
  emit();
}

// ------------------------------------------------------------------ estado da tela na URL

function writeParams(mutate: (q: URLSearchParams) => void, push = false) {
  const route = currentRoute();
  const q = new URLSearchParams(route.query);
  mutate(q);
  const base = location.hash.replace(/^#/, "").split("?")[0] || "/";
  const s = q.toString();
  navigate(`#${base}${s ? `?${s}` : ""}`, { replace: !push });
}

/** Troca vários parâmetros de uma vez (valor vazio, `undefined` ou lista vazia remove o parâmetro). */
export function setParams(values: Query, opts: { push?: boolean } = {}) {
  writeParams((q) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length)) q.delete(k);
      else q.set(k, Array.isArray(v) ? v.join(",") : String(v));
    }
  }, opts.push);
}

/** A prévia atualiza a URL sem substituir a consulta confirmada no histórico. */
export function setSearchTerm(term: string, confirmed: boolean) {
  const { view, query } = currentRoute();
  if (view !== "search") return;
  const current = query.get("q") ?? "";
  const { baakSearchCheckpoint, ...state } = history.state ?? {};
  if (term === current && (!confirmed || baakSearchCheckpoint === undefined)) return;

  const base = location.hash.split("?")[0];
  const urlFor = (value: string) => {
    const next = new URLSearchParams(query);
    if (value) next.set("q", value);
    else next.delete("q");
    return `${location.pathname}${location.search}${base}${queryString(next)}`;
  };
  const checkpoint: string = baakSearchCheckpoint ?? current;
  if (confirmed) {
    history.replaceState(state, "", urlFor(checkpoint));
    if (term !== checkpoint) history.pushState(null, "", urlFor(term));
  } else {
    history.replaceState({ ...state, baakSearchCheckpoint: checkpoint }, "", urlFor(term));
  }
  liveHref = location.href;
  emit();
}

type Setter<T> = (value: T, opts?: { push?: boolean }) => void;

/** Parâmetro de texto da URL; `fallback` quando ausente (e o valor igual ao padrão sai da URL). */
export function useUrlParam(name: string, fallback = ""): [string, Setter<string>] {
  const route = useRoute();
  const value = route.query.get(name) ?? fallback;
  const set = useCallback<Setter<string>>((v, opts) => setParams({ [name]: v === fallback ? undefined : v }, opts), [name, fallback]);
  return [value, set];
}

/** Lista separada por vírgulas (`?tipos=a,b`); `-` guarda a lista vazia quando o padrão não é vazio. */
export function useUrlList(name: string, fallback: string[] = []): [string[], Setter<string[]>] {
  const route = useRoute();
  const raw = route.query.get(name);
  const value = raw === null ? fallback : raw.split(",").filter((v) => v && v !== "-");
  const key = fallback.join(",");
  const set = useCallback<Setter<string[]>>(
    (v, opts) => setParams({ [name]: v.join(",") === key ? undefined : v.length ? v : "-" }, opts),
    [name, key],
  );
  return [value, set];
}

/** Número da URL, com limites opcionais. */
export function useUrlNumber(name: string, fallback: number, range?: [number, number]): [number, Setter<number>] {
  const route = useRoute();
  const raw = route.query.get(name);
  let value = raw !== null && raw !== "" && !isNaN(+raw) ? +raw : fallback;
  if (range) value = Math.min(range[1], Math.max(range[0], value));
  const set = useCallback<Setter<number>>((v, opts) => setParams({ [name]: v === fallback ? undefined : v }, opts), [name, fallback]);
  return [value, set];
}

// ------------------------------------------------------------------ links antigos do viewer

const LAST_PROJECT = "baak.projeto";

export function rememberProject(project: string) {
  try {
    localStorage.setItem(LAST_PROJECT, project);
  } catch {
    /* sem armazenamento */
  }
}

export function lastProject(): string | undefined {
  try {
    return localStorage.getItem(LAST_PROJECT) ?? undefined;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ troca de projeto (NAV-02)

const LIST_STATE = "baak.lista";
const listKey = (project: string, view: string) => `${LIST_STATE}:${project}:${view}`;

const trailKey = (project: string) => `baak.trilha:${project}`;

/** Última trilha aberta no Grafo (id e passo), por projeto e por navegador, para o Início oferecer retomada. */
function rememberTrail(route: Route) {
  if (!route.project || route.view !== "graph") return;
  const t = route.query.get("t");
  if (!t) return;
  try {
    localStorage.setItem(trailKey(route.project), JSON.stringify({ t, passo: route.query.get("passo") ?? "1" }));
  } catch {
    /* sem armazenamento */
  }
}

export function lastTrail(project: string): { t: string; passo: string } | null {
  try {
    const raw = localStorage.getItem(trailKey(project));
    const v = raw ? (JSON.parse(raw) as { t?: unknown; passo?: unknown }) : null;
    return v && typeof v.t === "string" ? { t: v.t, passo: typeof v.passo === "string" ? v.passo : "1" } : null;
  } catch {
    return null;
  }
}

/** Um objeto aberto: a tela que o mostra e o id. Relações e seleções múltiplas não entram. */
export interface ObjectRef {
  view: "canvas" | "changes" | "tasks" | "specs" | "graph";
  id: string;
}

const objectKey = (project: string) => `baak.objeto:${project}`;
const OBJECT_VIEWS = ["canvas", "changes", "tasks", "specs"];

export function objectOfRoute(route: Route): ObjectRef | undefined {
  if (route.arg && OBJECT_VIEWS.includes(route.view)) return { view: route.view as ObjectRef["view"], id: route.arg };
  if (route.view !== "graph") return undefined;
  const canvas = route.query.get("c");
  if (canvas) return { view: "canvas", id: canvas };
  const sel = route.query.get("sel") ?? "";
  return sel.includes(":") && !/[|,]/.test(sel) ? { view: "graph", id: sel } : undefined;
}

/** Último objeto aberto no projeto, por navegador: só a tela e o id, para o Início oferecer a retomada. */
function rememberObject(route: Route) {
  const object = route.project ? objectOfRoute(route) : undefined;
  if (!object) return;
  try {
    localStorage.setItem(objectKey(route.project!), JSON.stringify(object));
  } catch {
    /* sem armazenamento */
  }
}

export function lastObject(project: string): ObjectRef | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(objectKey(project)) ?? "null") as ObjectRef | null;
    return v && typeof v.id === "string" && [...OBJECT_VIEWS, "graph"].includes(v.view) ? v : undefined;
  } catch {
    return undefined;
  }
}

export const objectHref = (project: string, o: ObjectRef) => (o.view === "graph" ? nodeHref(project, o.id) : href(project, o.view, o.id));

/**
 * Guarda, por projeto e tela, os parâmetros do índice vigente (busca, facetas, filtros, seleção do Grafo) na sessão.
 * Detalhes (`arg`) e a Configuração, que não é do projeto, não entram.
 */
export function saveListState(route: Route) {
  rememberTrail(route);
  rememberObject(route);
  if (!route.project || route.arg || route.view === "config" || route.view === "projects") return;
  try {
    const params = new URLSearchParams(route.query);
    params.delete(WORK_PARAM);
    const q = params.toString();
    if (q) sessionStorage.setItem(listKey(route.project, route.view), q);
    else sessionStorage.removeItem(listKey(route.project, route.view));
  } catch {
    /* sem armazenamento */
  }
}

/**
 * Endereço ao trocar para `project` a partir de `from`: a mesma tela, mas sempre o índice (um id de outro projeto
 * ficaria órfão), com o estado que essa tela tinha quando se esteve em `project` nesta sessão. Nada de `from` passa.
 */
export function projectSwitchHref(project: string, from: Route): string {
  const view = from.view === "projects" ? "home" : from.view;
  let saved = "";
  try {
    saved = sessionStorage.getItem(listKey(project, view)) ?? "";
  } catch {
    /* sem armazenamento */
  }
  return href(project, view, undefined, new URLSearchParams(saved));
}

/** `#sel=…&c=…` (estado do grafo do viewer, sem `/` no começo) → o endereço do grafo no projeto dado. */
export function legacyTarget(hash: string, project: string): string | undefined {
  const raw = hash.replace(/^#/, "");
  if (!raw || raw.startsWith("/") || !raw.includes("=")) return undefined;
  return href(project, "graph", undefined, new URLSearchParams(raw));
}

/**
 * Links que as rotas do baak devolvem no formato do viewer (`index.html#sel=…`, `canvas.html?id=…`, `tarefa.html?id=…`,
 * `changes.html#…`) convertidos para o endereço da tela equivalente.
 */
export function legacyHref(project: string, link: string): string {
  const [page, hash = ""] = link.split("#");
  const [file, search = ""] = page.split("?");
  const q = new URLSearchParams(search);
  const name = file.replace(/^.*\//, "");
  if (name === "" || name === "index.html") return href(project, "graph", undefined, new URLSearchParams(hash));
  if (name === "inicio.html") return href(project);
  if (name === "canvas.html") {
    const fragment = new URLSearchParams(hash);
    return href(project, "canvas", q.get("id") ?? undefined, {
      rev: q.get("rev"), diff: q.get("diff"), comparar: q.get("comparar"),
      secao: q.get("secao") ?? fragment.get("secao"), foco: q.get("foco") ?? fragment.get("foco"),
    });
  }
  if (name === "tarefa.html") {
    const id = q.get("t") ?? q.get("id");
    return href(project, "tasks", id ?? undefined, { secao: q.get("secao") ?? new URLSearchParams(hash).get("secao") });
  }
  if (name === "roadmap.html") return href(project, "roadmap", undefined, { m: new URLSearchParams(hash).get("m") });
  if (name === "busca.html") return href(project, "search", undefined, { q: q.get("q") ?? undefined });
  if (name === "changes.html") return legacyChangesHref(project, hash);
  return href(project);
}

const LEGACY_PAGE = /^\/([^/]+)\/((?:index|inicio|canvas|tarefa|roadmap|busca|changes)\.html)$/;

/**
 * Endereço de página do viewer aberto no app (`/<projeto>/index.html#c=…`, `/<projeto>/tarefa.html?t=…`: os links do
 * Markdown exportado) vira o endereço da tela, antes de o app ser desenhado.
 */
export function redirectLegacyPage() {
  const match = location.pathname.match(LEGACY_PAGE);
  if (!match) return;
  history.replaceState(null, "", `/${legacyHref(safeDecode(match[1]), `${match[2]}${location.search}${location.hash}`)}`);
  liveHref = location.href;
}

/** `changes.html#m=<id>&rev=&comparar=&secao=`, `#specs`, `#spec=<capacidade>&req=` e `#estado=&q=&previa=` do viewer. */
function legacyChangesHref(project: string, hash: string): string {
  const q = new URLSearchParams(hash);
  if (hash === "specs") return href(project, "specs");
  if (q.get("spec")) return href(project, "specs", q.get("spec")!, { req: q.get("req") });
  const id = q.get("m") ?? q.get("change") ?? undefined;
  return href(project, "changes", id, { rev: q.get("rev"), comparar: q.get("comparar"), secao: q.get("secao"), estado: q.get("estado"), q: q.get("q"), previa: q.get("previa") });
}

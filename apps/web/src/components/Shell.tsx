import { AgentRequestWatch } from "./AgentRequests";
import { useObjectTitle } from "./objectTitle";
import { CanvasAIHost } from "./CanvasAI";
import { SyncCenter } from "./SyncCenter";
// Casca de todas as telas: "ir ao conteúdo", cabeçalho (marca, projeto, menu, tema), aviso de conexão, conteúdo,
// barra inferior do celular e região de anúncios. As telas só desenham o miolo (`children`).
// Celular (< 768 px): os destinos do projeto ficam na barra inferior.
import { type MouseEventHandler, type ReactNode, useEffect, useRef, useState } from "react";
import { invalidate, useApi } from "../data";
import { T, when } from "../i18n";
import { browserLocale } from "../i18n/locale";
import { closeSheet, openSheet, resetLayers, useSheet } from "../layers";
import { connectionNotice, resetConnection, useConnection } from "../offline";
import {
  adminHref, contextualOrigin, objectOfRoute, href, navigate, parseHash, projectSwitchHref, projectsHref, rememberProject, restoreRoutePosition,
  returnToOrigin, routePlace, saveListState, syncWorkParam, type Route,
} from "../router";
import { PROJECT_MENU, SCREENS, type ScreenDef } from "../screens";
import { Icon } from "./Icon";
import { ProjectPalette } from "./ProjectPalette";
import { ThemeButton } from "./ThemePicker";
import { WorkBar } from "./WorkBar";
import { TourButton, ViewerTours, useExampleProject } from "./ViewerTours";
import { tourCopy, tours, type TourId } from "../tourContent";
import { Announcer, announce, MAIN_ID, Sheet, SkipLink } from "./ui";

const tourLabels = Object.fromEntries(Object.keys(tours).map((id) => [id, SCREENS[id].label])) as Record<TourId, string>;

type ShellProps = { route: Route; screen?: ScreenDef; children: ReactNode; onLogout?: () => void };

export function Shell(props: ShellProps) {
  return (
    <ViewerTours route={props.route} screen={props.screen?.tour} labels={tourLabels}>
      <ShellLayout {...props} />
    </ViewerTours>
  );
}

function ShellLayout({ route, screen, children, onLogout }: ShellProps) {
  const project = route.project;
  const example = useExampleProject();
  const projectLabel = project && project === example ? tourCopy().example : project;
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  // paleta do projeto (NAV-06): no Grafo, Ctrl+K abre a paleta do Grafo, que também tem "Ir para"
  const [palette, setPalette] = useState(false);
  const inGraph = route.view === "graph";
  const signOut = browserLocale() === "en-US" ? "Sign out" : "Sair";
  useEffect(() => {
    if (!project || inGraph) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key !== "k" && e.key !== "K")) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      setPalette(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [project, inGraph]);

  // troca de tela: fecha folhas e diálogos, volta ao topo, leva o foco ao conteúdo e anuncia a tela
  const place = routePlace(route);
  // estado de lista por projeto (NAV-02): cada troca de parâmetro do índice fica guardada para a volta pelo seletor
  useEffect(() => saveListState(route), [route]);
  // Trabalho ativo: o endereço aberto sem `w` recebe o guardado no navegador (o link copiado leva o contexto)
  useEffect(() => syncWorkParam(route), [route]);
  useEffect(() => {
    document.title = T.app.title([screen?.label ?? (project ? "" : T.nav.projects), route.arg ?? "", projectLabel ?? ""]);
  }, [screen, project, route.arg, projectLabel]);
  useEffect(() => {
    resetLayers();
    if (project) rememberProject(project);
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
    const restore = main.current && restoreRoutePosition(main.current);
    if (!restore && !route.query.has("secao") && !route.query.has("req")) window.scrollTo(0, 0);
    announce(screen?.label ?? T.nav.projects);
    return restore || undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  return (
    <div className={`app tela-${route.view}${screen?.fullHeight ? " altura-cheia" : ""}`} onClick={(event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href^='#/']");
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      event.preventDefault();
      navigate(link.hash, { opener: link.closest("main") ? link.getAttribute("href") ?? undefined : undefined });
    }}>
      <SkipLink />
      <header className="topo">
        <div className="marca">
          <a className="marca-logo" href={project ? href(project) : projectsHref} aria-label={T.app.brand}>
            <Icon name="logo" className="ico logo" />
          </a>
          {project ? <ProjectPicker route={route} /> : <a className="marca-nome" href={projectsHref}>{T.app.brand}</a>}
        </div>
        {project && <ProjectNav key={place} project={project} section={route.view} />}
        {project && palette && <ProjectPalette key={place} project={project} onClose={() => setPalette(false)} />}
        <div className="topo-acoes">
          {/* no Grafo, a barra do palco já tem o botão da paleta do Grafo (que também tem "Ir para") */}
          {project && !inGraph && (
            <button type="button" className="abrir-paleta" aria-haspopup="dialog" title={T.palette.openLabel} aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setPalette(true)}>
              <Icon name="lupa" />
              <span>{T.palette.open}</span>
              {" "}<kbd>{T.palette.shortcut}</kbd>
            </button>
          )}
          {project && <SyncCenter key={project} project={project} />}
          <TourButton />
          <ThemeButton />
          {onLogout && <button type="button" className="icone fantasma" aria-label={signOut} title={signOut} onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
            onLogout();
          }}><Icon name="sair" /></button>}
        </div>
      </header>
      <ConnectionNotice />
      {project && <CanvasAIHost key={project} project={project} />}
      {project && <AgentRequestWatch key={`pedidos:${project}`} project={project} />}
      {project && <WorkBar project={project} />}
      {project && <RouteContext project={project} route={route} />}
      <main id={MAIN_ID} ref={main} tabIndex={-1}>
        {children}
      </main>
      {project && <ProjectNav project={project} section={route.view} mobile />}
      <Announcer />
    </div>
  );
}

/** O caminho da tela mostra o título do objeto; o código fica ao lado, em segundo plano. */
function RouteContext({ project, route }: { project: string; route: Route }) {
  const example = useExampleProject();
  const current = route.arg ?? (route.view === "graph"
    ? route.query.get("c") ?? route.query.get("sel") ?? route.query.get("t")
    : route.view === "canvas" && route.query.has("comparar") ? T.nav.comparison : null);
  const object = objectOfRoute(route);
  const { title } = useObjectTitle(project, route.view === "graph" && !contextualOrigin(project) ? null : object);
  if (!current) return null;
  const fallback = href(project, route.view);
  const origin = contextualOrigin(project);
  // no Grafo a seleção já aparece no inspetor: a faixa só surge quando há origem para onde voltar, sem
  // encolher o palco a cada nó escolhido
  if (route.view === "graph" && !origin) return null;
  const label = SCREENS[route.view]?.label ?? route.view;
  const originView = origin && parseHash(origin.hash).view;
  return (
    <div className="rota-contexto">
      <nav aria-label={T.nav.breadcrumb}>
        <a href={href(project)}>{project === example ? tourCopy().example : project}</a>
        <span aria-hidden="true">›</span>
        <a href={fallback}>{label}</a>
        <span aria-hidden="true">›</span>
        <span aria-current="page" title={current}>{object ? title : current}</span>
      </nav>
      {originView && (
        <button type="button" className="link" onClick={() => returnToOrigin(project, fallback)}>
          <Icon name="voltar" />{T.nav.backTo(SCREENS[originView]?.label ?? originView)}
        </button>
      )}
    </div>
  );
}

function ProjectPicker({ route }: { route: Route }) {
  const projects = useApi("projectsLight");
  const example = useExampleProject();
  const label = (id: string) => id === example ? tourCopy().example : id;
  const project = route.project!;
  const names = projects.data?.map((p) => p.name) ?? [project];
  return (
    <span className="projeto-seletor">
      <select
        className="projeto"
        value={project}
        aria-label={T.app.project}
        title={label(project)}
        onChange={(e) => navigate(e.target.value ? projectSwitchHref(e.target.value, route) : projectsHref)}
      >
        {(names.includes(project) ? names : [project, ...names]).map((n) => (
          <option key={n} value={n}>
            {label(n)}
          </option>
        ))}
        <hr />
        <option value="">{T.app.allProjectsLabel}</option>
      </select>
      <Icon name="seta" />
    </span>
  );
}

function ProjectNav({ project, section, mobile = false }: { project: string; section: string; mobile?: boolean }) {
  const sheet = useSheet();
  const link = (id: string, onClick?: MouseEventHandler<HTMLAnchorElement>, label = SCREENS[id].label, group?: string) => (
    <a key={id} href={href(project, id)} aria-current={section === id ? "page" : undefined} onClick={onClick} data-grupo={group}>
      <Icon name={SCREENS[id].icon} />
      <span>{label}</span>
    </a>
  );
  return (
    <nav className={mobile ? "nav-movel" : "menu"} aria-label={mobile ? T.app.mobileNav : T.app.sections}>
      {PROJECT_MENU.map((entry) => {
        if (typeof entry === "string") return link(entry);
        if (mobile && entry.mobileLink) return link(entry.mobileLink, undefined, entry.label, entry.id);
        // grupo de uma tela só: link direto com o nome do grupo (sem abrir um menu de um item)
        if (entry.screens.length === 1 && !(mobile && entry.mobileExtra?.length)) return link(entry.screens[0], undefined, entry.label, entry.id);
        const group = { ...entry, screens: mobile ? [...(entry.mobileExtra ?? []), ...entry.screens] : entry.screens };
        const active = group.screens.includes(section) || undefined;
        const label = <><Icon name={group.icon} /><span>{group.label}</span></>;
        const links = (onClick: MouseEventHandler<HTMLAnchorElement>) => (
          <div className="nav-destinos">
            {group.screens.map((id) => link(id, onClick))}
            {group.id === "nav-activity" && (
              // instalação à parte do projeto (NAV-05): lista de projetos e administração local da máquina
              <div className="nav-instalacao" role="group" aria-label={T.nav.installation}>
                <span className="nav-rotulo" aria-hidden="true">{T.nav.installation}</span>
                <a href={projectsHref} onClick={onClick}><Icon name="mapa" />{T.app.allProjectsLabel}</a>
                <a href={adminHref} onClick={onClick}><Icon name="engrenagem" />{T.nav.config}</a>
              </div>
            )}
          </div>
        );
        return (
          mobile ? (
            <div key={group.id} className="nav-grupo" data-grupo={group.id}>
              <button type="button" data-current={active} data-preload={group.screens.join(" ")} aria-haspopup="dialog" aria-expanded={sheet.open === group.id}
                onClick={(e) => openSheet(group.id, e.currentTarget)}>{label}</button>
              <Sheet id={group.id} title={group.label}>{links((event) => {
                if (event.currentTarget.hash === location.hash) closeSheet();
              })}</Sheet>
            </div>
          ) : (
            <details key={group.id} name="projeto-navegacao" className="nav-grupo" data-current={active} data-grupo={group.id}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || !e.currentTarget.open) return;
                e.stopPropagation();
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }}>
              <summary data-preload={group.screens.join(" ")}>{label}<Icon name="seta" className="ico nav-seta" /></summary>
              {links((event) => {
                const group = event.currentTarget.closest("details");
                if (group) group.open = false;
              })}
            </details>
          )
        );
      })}
    </nav>
  );
}

/** "Sem rede" e "dados guardados em <data>": o service worker (sw.ts) marca as respostas servidas do cache. */
function ConnectionNotice() {
  const c = useConnection();
  const notice = connectionNotice(c);
  if (!notice) return null;
  const saved = c.savedAt ? when(c.savedAt) : "";
  const text = notice === "offline" ? (saved ? T.connection.offlineSaved(saved) : T.connection.offline) : saved ? T.connection.stale(saved) : T.connection.staleUnknown;
  return (
    <div className={`conexao conexao-${notice}`} role="status">
      <Icon name={notice === "offline" ? "alerta" : "relogio"} />
      <span>{text}</span>
      {c.online && (
        <button
          type="button"
          onClick={() => {
            resetConnection(true);
            invalidate();
          }}
        >
          {T.connection.refresh}
        </button>
      )}
    </div>
  );
}

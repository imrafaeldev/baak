import {
  createContext, useContext, useEffect, useId, useRef, useState, type ReactNode,
} from "react";
import { useConnection } from "../offline";
import { browserLocale } from "../i18n/locale";
import { href, navigate, type Route } from "../router";
import { tourCopy, tours, type TourId, type TourStep } from "../tourContent";
import { Icon } from "./Icon";
import { announce } from "./ui";
import "../styles/tours.css";

type Metadata = { scope: "account" | "browser"; exampleProject: string | null };
type OpenTour = { place: string; page: number | "complete" | "index"; focus: boolean };

const TourContext = createContext<{ example: string | null; open?: (button: HTMLButtonElement) => void }>({ example: null });

export function useExampleProject() {
  return useContext(TourContext).example;
}

export function TourButton({ graph = false }: { graph?: boolean }) {
  const { open } = useContext(TourContext);
  const label = tourCopy().open;
  return open && (
    <button type="button" className={`icone fantasma${graph ? " tour-graph-mobile" : ""}`}
      aria-label={label} title={label} onClick={(event) => open(event.currentTarget)}>
      <Icon name="rota" />
    </button>
  );
}

function claimInBrowser(screen: TourId): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("baak.viewer-tours", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("shown");
    request.onerror = request.onblocked = () => reject(new Error("Tutorial preferences unavailable"));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("shown", "readwrite");
      const store = tx.objectStore("shown");
      const seen = store.getKey(screen);
      let show = false;
      seen.onsuccess = () => {
        if (seen.result !== undefined) return;
        store.add(true, screen);
        show = true;
      };
      tx.oncomplete = () => { db.close(); resolve(show); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

async function claim(screen: TourId, scope: Metadata["scope"]): Promise<boolean> {
  if (scope === "browser") return claimInBrowser(screen);
  const response = await fetch(`/api/viewer/tours/${screen}/claim`, {
    method: "POST", headers: { "X-Baak-Sync": "1" }, cache: "no-store",
  });
  if (!response.ok) throw new Error("Tutorial preferences unavailable");
  return (await response.json()).show === true;
}

function routeReady() {
  return document.visibilityState !== "hidden"
    && !document.querySelector("dialog[open], .nav-grupo[open]");
}

export function ViewerTours({
  route, screen, labels, children,
}: {
  route: Route; screen?: TourId; labels: Record<TourId, string>; children: ReactNode;
}) {
  const { online } = useConnection();
  const [metadata, setMetadata] = useState<Metadata>();
  const [tour, setTour] = useState<OpenTour>();
  const [retry, setRetry] = useState(0);
  const opener = useRef<HTMLButtonElement | null>(null);
  const seen = useRef(new Set<TourId>());
  const offers = useRef(new Set<TourId>());
  const manual = useRef(new Set<TourId>());
  const requests = useRef(new Map<TourId, Promise<boolean>>());
  const requested = useRef<string | undefined>(undefined);
  const project = route.project;
  const place = project && screen ? `${project}/${screen}` : "";
  const opened = tour?.place === place ? tour : undefined;
  const copy = tourCopy();

  useEffect(() => {
    if (!online || metadata) return;
    const controller = new AbortController();
    void fetch("/api/viewer/tours", { cache: "no-store", signal: controller.signal })
      .then((result) => result.ok ? result.json() : null)
      .then((data) => {
        if (data && (data.scope === "account" || data.scope === "browser")) setMetadata(data);
      }).catch(() => {});
    return () => controller.abort();
  }, [metadata, online, retry, place]);

  useEffect(() => {
    const refresh = () => setRetry((value) => value + 1);
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, []);

  function requestClaim(id: TourId, scope: Metadata["scope"]) {
    const active = requests.current.get(id);
    if (active) return active;
    const request = claim(id, scope).then((show) => {
      seen.current.add(id);
      if (show && !manual.current.has(id)) offers.current.add(id);
      manual.current.delete(id);
      return show;
    }).finally(() => requests.current.delete(id));
    requests.current.set(id, request);
    return request;
  }

  useEffect(() => {
    if (!metadata || !online) return;
    for (const id of manual.current) {
      if (!seen.current.has(id)) void requestClaim(id, metadata.scope).catch(() => {});
    }
  }, [metadata, online, retry]);

  useEffect(() => {
    if (!screen || !place) return;
    if (requested.current === place) {
      requested.current = undefined;
      setTour({ place, page: 0, focus: true });
      return;
    }
    setTour((current) => current?.place === place ? current : undefined);
  }, [screen, place]);

  useEffect(() => {
    if (!screen || !place || !online || !metadata || opened) return;
    if (manual.current.has(screen) || seen.current.has(screen) && !offers.current.has(screen)) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const showIfReady = () => {
      if (!live) return;
      if (!routeReady()) {
        timer = setTimeout(showIfReady, 200);
        return;
      }
      if (offers.current.delete(screen)) {
        setTour({ place, page: 0, focus: false });
        announce(tourCopy().title(labels[screen]));
      } else if (!seen.current.has(screen) && !manual.current.has(screen)) {
        void requestClaim(screen, metadata.scope).then(showIfReady).catch(() => {});
      }
    };
    timer = setTimeout(showIfReady, 275);
    return () => { live = false; clearTimeout(timer); };
  }, [screen, place, online, metadata, opened, labels, retry]);

  const rememberManual = (id: TourId) => {
    offers.current.delete(id);
    if (seen.current.has(id)) return;
    manual.current.add(id);
    if (online && metadata) void requestClaim(id, metadata.scope).catch(() => {});
  };
  const open = screen && place ? (button: HTMLButtonElement) => {
    rememberManual(screen);
    opener.current = button;
    setTour({ place, page: 0, focus: true });
  } : undefined;
  const close = () => {
    setTour(undefined);
    if (opened?.focus || document.activeElement?.closest(".viewer-tour")) {
      const target = opener.current?.isConnected ? opener.current : document.getElementById("conteudo");
      target?.focus({ preventScroll: true });
    }
    opener.current = null;
  };

  return (
    <TourContext.Provider value={{ open, example: metadata?.exampleProject ?? null }}>
      {children}
      {opened && screen && project && (
        <TourPanel key={place} screen={screen} label={labels[screen]} labels={labels}
          route={route} open={opened} close={close}
          setPage={(page) => setTour({ ...opened, page, focus: true })}
          practice={metadata?.exampleProject && metadata.exampleProject !== project
            ? href(metadata.exampleProject, screen) : undefined}
          choose={(id) => {
            rememberManual(id);
            if (id === screen) setTour({ place, page: 0, focus: true });
            else {
              opener.current = null;
              requested.current = `${project}/${id}`;
              navigate(href(project, id));
            }
          }}
          copy={copy} />
      )}
    </TourContext.Provider>
  );
}

function TourPanel({
  screen, label, labels, route, open, close, setPage, choose, practice, copy,
}: {
  screen: TourId; label: string; labels: Record<TourId, string>; route: Route;
  open: OpenTour; close: () => void; setPage: (page: OpenTour["page"]) => void;
  choose: (screen: TourId) => void; practice?: string; copy: ReturnType<typeof tourCopy>;
}) {
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const steps: TourStep[] = tours[screen];
  const page = open.page;
  const step = typeof page === "number" ? steps[page] : undefined;
  const selector = route.arg && step?.detailTarget ? step.detailTarget : step?.target;
  const [placement, setPlacement] = useState({ left: false, top: false });

  useEffect(() => {
    if (open.focus) title.current?.focus({ preventScroll: true });
  }, [page, open.focus]);

  useEffect(() => {
    if (!selector) return;
    const main = document.getElementById("conteudo");
    if (!main) return;
    let marked: HTMLElement | undefined;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = [...main.querySelectorAll<HTMLElement>(selector)]
          .find((element) => element.getClientRects().length && !element.closest("[inert], [hidden], [aria-hidden='true']"));
        if (marked !== target) {
          marked?.classList.remove("tour-target");
          target?.classList.add("tour-target");
          marked = target;
        }
        const bounds = target?.getBoundingClientRect();
        const left = !!bounds && bounds.right > window.innerWidth * .64;
        const top = !!bounds && bounds.top > window.innerHeight * .47
          && bounds.top < window.innerHeight - (window.innerWidth < 768 ? 60 : 0);
        setPlacement((previous) => previous.left === left && previous.top === top ? previous : { left, top });
      });
    };
    const observer = new MutationObserver(update);
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "inert"] });
    const resize = new ResizeObserver(update);
    resize.observe(main);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    update();
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      marked?.classList.remove("tour-target");
    };
  }, [selector]);

  return (
    <aside className="viewer-tour" data-left={!!step && placement.left} data-top={!!step && placement.top}
      aria-labelledby={titleId} onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); }
      }}>
      <div className="viewer-tour-head">
        <div>
          {typeof page === "number" && <p className="viewer-tour-step">{copy.step(page + 1, steps.length)}</p>}
          <h2 ref={title} tabIndex={-1} id={titleId}>
            {page === "index" ? copy.index : page === "complete" ? copy.done : copy.title(label)}
          </h2>
        </div>
        <button type="button" className="icone fantasma" onClick={close} aria-label={copy.close} title={copy.close}>
          <Icon name="fechar" />
        </button>
      </div>
      {step && typeof page === "number" && (
        <>
          <p>{browserLocale() === "en-US" ? step.en : step.pt}</p>
          <div className="viewer-tour-actions">
            {page > 0 && <button type="button" onClick={() => setPage(page - 1)}>{copy.previous}</button>}
            <button type="button" className="primario" onClick={() => setPage(page + 1 < steps.length ? page + 1 : "complete")}>
              {page + 1 === steps.length ? copy.finish : copy.next}
            </button>
          </div>
        </>
      )}
      {page === "complete" && (
        <div className="viewer-tour-actions viewer-tour-links">
          {practice && <a className="botao primario" href={practice}>{copy.practice}</a>}
          <button type="button" onClick={() => setPage("index")}>{copy.all}</button>
        </div>
      )}
      {page === "index" && (
        <>
          <p>{copy.browse}</p>
          <ul className="viewer-tour-index">
            {(Object.keys(tours) as TourId[]).map((id) =>
              <li key={id}><button type="button" className="link" onClick={() => choose(id)}>{labels[id]}</button></li>)}
          </ul>
        </>
      )}
    </aside>
  );
}

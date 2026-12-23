// Painel de um lugar do código (`codigo=` na URL): onde o nome citado está definido, o trecho, os outros lugares com o
// mesmo nome e o que o baak sabe daquele arquivo. Abre pelos links de `CodeText`, em qualquer tela do projeto.
//
// O trecho segue a regra da prévia de fontes: só sai de um servidor em loopback. Fora dele (celular na rede, túnel) o
// painel mostra o lugar, o link do repositório e o conhecimento.
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, type CodeAt, type CodePlaceView } from "../api";
import { type CodePlace, parsePlace, placeKey } from "../canvas/codeNames";
import { tableKey } from "../canvas/marks";
import { CodeContext, CodeStore, useLookup } from "../canvas/codeStore";
import { highlightLine } from "../canvas/highlight";
import { useQuery } from "../data";
import { statusLabel, T } from "../i18n";
import { useLayer, useMobile } from "../layers";
import { href, nodeHref, routePlace, setParams, useRoute } from "../router";
import { placeHref } from "./CodeText";
import { MarkPanel, RefKnowledge } from "./MarkPanel";
import { Icon, typeIcon } from "./Icon";
import { CopyButton, Failure } from "./ui";

const C = T.code;

/** Liga os nomes de código de `children` ao projeto e desenha o painel quando a URL pede um lugar. */
export function CodeHost({ project, children }: { project: string; children: ReactNode }) {
  const route = useRoute();
  // cada página desempata as definições pelos arquivos que ela cita
  const page = routePlace(route);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => new CodeStore(project), [project, page]);
  const opener = useRef<HTMLElement | null>(null);
  const focus = useRef(false);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.<HTMLElement>("a[data-codigo], a[data-marca]");
      if (!link) return;
      e.preventDefault();
      if (!link.closest("[data-painel-codigo]")) opener.current = link;
      focus.current = true;
      const { codigo, marca } = link.dataset;
      setParams({ codigo, marca });
    };
    // na captura: a casca do app trata todo link interno como navegação e criaria uma entrada no histórico por definição
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  const key = route.query.get("codigo") ?? "";
  const mark = route.query.get("marca") ?? "";
  const place = useMemo(() => parsePlace(key), [key]);
  const close = useCallback(() => {
    setParams({ codigo: undefined, marca: undefined });
    // o texto pode ter sido redesenhado enquanto o painel estava aberto
    const back = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>(key ? `main a[data-codigo="${CSS.escape(key)}"]` : `main a[data-marca="${CSS.escape(mark)}"]`);
    back?.focus({ preventScroll: true });
  }, [key, mark]);
  return (
    <CodeContext.Provider value={store}>
      {children}
      {place ? <Panel key={project} project={project} place={place} focus={focus} onClose={close} />
        : mark && <MarkPanel key={project} project={project} mark={mark} focus={focus} onClose={close} />}
    </CodeContext.Provider>
  );
}

function Panel({ project, place, focus, onClose }: { project: string; place: CodePlace; focus: React.MutableRefObject<boolean>; onClose: () => void }) {
  const mobile = useMobile();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  useLayer("painel-codigo", mobile, onClose);
  const key = placeKey(place);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    title.current?.focus({ preventScroll: true });
  }, [key, focus]);
  const view = useQuery(["codePlace", project, key], () => api.codePlace(project, place));
  const table = tableKey(place.name);
  const { get, mark } = useLookup(useMemo(() => ({ names: place.name ? [place.name] : [], keys: table ? [table] : [] }), [place.name, table]));
  const tableRef = table ? mark(table) : undefined;
  const ref = get(place.name);
  const others = ref ? [ref.at, ...ref.others].filter((o) => !(o.repo === place.repo && o.path === place.path && (o.line ?? 0) === (place.line ?? 0))) : [];
  const address = `${place.path}${place.line ? `:${place.line}` : ""}`;
  const at = (o: Pick<CodeAt, "repo" | "path" | "line">, name = place.name) => {
    const k = placeKey({ name, repo: o.repo, path: o.path, line: o.line });
    return { href: placeHref(k), "data-codigo": k };
  };
  const absent = view.error instanceof ApiError && view.error.kind === "not-found";
  return createPortal(
    <>
      {mobile && <div className="veu" onClick={onClose} />}
      <div
        className={`previa-objeto painel-codigo${mobile ? " folha cheia" : ""}`}
        role={mobile ? "dialog" : "complementary"}
        aria-modal={mobile || undefined}
        aria-labelledby={titleId}
        data-painel-codigo=""
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <article className="po-cartao">
          <header className="po-cabeca">
            <span className="po-tipo">
              <Icon name="terminal" />
              <span>{view.data?.kind === "dir" ? C.dir : place.line ? (ref && !ref.at.definition ? C.use : C.definition) : C.file}</span>
              {place.repo && <span className="chip small">{place.repo.split("/").pop()}</span>}
            </span>
            <h3 id={titleId} ref={title} tabIndex={-1} className="mono">{place.line || view.data?.kind === "dir" ? place.name : place.path.split("/").pop()}</h3>
            <button type="button" className="po-fechar" aria-label={C.close} title={C.close} onClick={onClose}>
              <Icon name="fechar" />
            </button>
          </header>
          <p className="pc-endereco"><code>{address}</code></p>
          <div className="po-acoes">
            {view.data?.remote && (
              <a href={view.data.remote} target="_blank" rel="noopener noreferrer">
                <Icon name="sair" />
                {T.graph.openRemote}
              </a>
            )}
            {view.data?.editor && <a href={view.data.editor}><Icon name="lapis" />{T.graph.openEditor}</a>}
            <CopyButton text={address} label={C.copyPath} />
          </div>
          {absent ? <p className="muted" role="status">{C.absent}</p>
            : view.error ? <Failure error={view.error} retry={view.reload} />
            : !view.data ? <p className="muted" role="status">{T.graph.excerptLoading}</p>
            : <Content view={view.data} place={place} at={at} />}
          {tableRef && <RefKnowledge project={project} of={tableRef} />}
          {others.length > 0 && (
            <section className="po-secao">
              <h4>{ref?.at.definition ? C.others : C.uses}</h4>
              <ul className="pc-lugares">
                {others.map((o) => (
                  <li key={`${o.repo}:${o.path}:${o.line}`}>
                    <a {...at(o)}>{o.path}{o.line ? `:${o.line}` : ""}</a>
                    {o.repo && o.repo !== place.repo && <span className="muted"> · {o.repo.split("/").pop()}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!!place.line && !!ref && ref.uses > 1 && <p className="muted">{C.useCount(ref.uses)}</p>}
          {view.data && <Knowledge project={project} view={view.data} />}
        </article>
      </div>
    </>,
    document.body,
  );
}

function Content({ view, place, at }: { view: CodePlaceView; place: CodePlace; at: (o: { repo: string; path: string; line?: number }, name?: string) => object }) {
  if (view.kind === "dir")
    return (
      <ul className="pc-lugares">
        {view.entries?.map((entry) => {
          const path = `${place.path}/${entry.replace(/\/$/, "")}`;
          return <li key={entry}><a {...at({ repo: place.repo, path }, path)}>{entry}</a></li>;
        })}
        {!!view.more && <li className="muted">{C.moreEntries(view.more)}</li>}
      </ul>
    );
  if (!view.excerpt) return <p className="muted">{view.excerptAllowed ? C.noExcerpt : C.excerptLocal}</p>;
  const language = /\.(\w+)$/.exec(place.path)?.[1];
  return (
    <pre className="pc-trecho" tabIndex={0} aria-label={T.graph.excerptOf(place.path)}>
      {view.excerpt.map((l) => (
        <code key={l.n} className={view.lines && l.n >= view.lines[0] && l.n <= view.lines[1] ? "citada" : undefined}>
          <span className="n" aria-hidden="true">{l.n}</span>{" "}
          {highlightLine(l.text, language).map((p, i) => (p.cls ? <span key={i} className={p.cls}>{p.text}</span> : p.text))}
          {"\n"}
        </code>
      ))}
    </pre>
  );
}

function Knowledge({ project, view }: { project: string; view: CodePlaceView }) {
  return (
    <section className="po-secao">
      <h4>{C.knowledge}</h4>
      {view.knowledge.length ? (
        <ul className="pc-lugares">
          {view.knowledge.map((k) => (
            <li key={k.id}>
              <a href={k.nature === "canvas" ? href(project, "canvas", k.id) : nodeHref(project, k.id)}>
                <Icon name={k.nature === "canvas" ? "painel" : typeIcon(k.type ?? "outro")} /> {k.title}
              </a>
              {k.status !== "active" && k.status !== "atual" && <span className={`selo st-${k.status}`}>{statusLabel(k.status)}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">{C.noKnowledge}</p>}
    </section>
  );
}

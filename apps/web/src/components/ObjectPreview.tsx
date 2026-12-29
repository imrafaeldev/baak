import { CanvasAI } from "./CanvasAI";
// Prévia do objeto selecionado (visualizador/selecao): no Canvas, nas Specs e na Change, a menção a um nó abre aqui
// o objeto — tipo, estado, resumo, relações lidas a partir dele (grafo-conhecimento/ontologia), fontes com trecho e
// quem o cita — sem sair da leitura. A seleção vive na URL (`sel`, e `fixo` para o objeto fixado), então Voltar e um
// link compartilhado reabrem a mesma prévia. Só leitura, como o painel contextual.
//
// Desktop: um painel lateral fixo, que não desloca a leitura. Celular: uma folha (diálogo) que o Voltar do aparelho
// fecha. Fechar devolve o foco à menção de origem; "Abrir no Grafo" guarda a menção para o retorno focalizá-la.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, inverseOf, type Neighborhood, type Node } from "../api";
import { type Resource, useApi, useQuery } from "../data";
import { relationReading, statusLabel, T, typeLabel } from "../i18n";
import { useLayer, useMobile } from "../layers";
import { href, navigate, nodeHref, setParams, useRoute } from "../router";
import { effectiveStatus } from "../views/graph/model";
import { AgentHandoff, EvidenceList, PathBetween } from "./AgentHandoff";
import { WhatIfPanel } from "./WhatIf";
import { CodeText } from "./CodeText";
import { ContextPanel } from "./ContextPanel";
import { Icon, typeIcon } from "./Icon";
import { RecordedBadge, ValidityBadge, validityState } from "./Confidence";
import { ReviewHandoff, justReviewed } from "./ReviewHandoff";
import { SourceList } from "./SourceList";

const P = T.preview;
const MAX_RELATIONS = 12;

export interface PreviewApi {
  /** abre a prévia de `id`; `anchor` é a menção clicada (para devolver o foco e voltar a ela) */
  open: (id: string, anchor: HTMLElement | null) => void;
}

const PreviewContext = createContext<PreviewApi | null>(null);

/** A prévia da tela, quando ela oferece uma (Canvas, Specs, Change); fora delas a menção continua sendo um link. */
export const usePreview = () => useContext(PreviewContext);

/** Posição de `anchor` entre os links da área principal com o mesmo href (a mesma menção pode se repetir). */
function anchorIndex(anchor: HTMLElement | null): number | undefined {
  const main = anchor?.closest("main");
  const href = anchor?.getAttribute("href");
  if (!main || !href) return undefined;
  const all = [...main.querySelectorAll<HTMLElement>(`a[href="${CSS.escape(href)}"]`)];
  const i = all.indexOf(anchor!);
  return i >= 0 ? i : undefined;
}

/** Torna a prévia disponível para as menções de `children` e a desenha quando a URL tem `sel` ou `fixo`. */
export function PreviewHost({ project, children }: { project: string; children: React.ReactNode }) {
  const route = useRoute();
  const sel = route.query.get("sel") ?? "";
  const pinned = route.query.get("fixo") ?? "";
  const opener = useRef<HTMLElement | null>(null);
  const focusOnOpen = useRef(false);
  const api = useMemo<PreviewApi>(
    () => ({
      open(id, anchor) {
        opener.current = anchor;
        focusOnOpen.current = true;
        setParams({ sel: id });
      },
    }),
    [],
  );
  const returnFocus = useCallback((id: string) => {
    const back = opener.current?.isConnected
      ? opener.current
      : document.querySelector<HTMLElement>(`main a[data-no="${CSS.escape(id)}"]`);
    back?.focus({ preventScroll: true });
  }, []);
  const close = useCallback(() => {
    const id = sel;
    setParams({ sel: undefined });
    if (id) returnFocus(id);
  }, [sel, returnFocus]);
  const unpin = useCallback(() => setParams({ fixo: undefined }), []);
  const ids = [pinned, sel].filter((id, i, all) => id && all.indexOf(id) === i);
  return (
    <PreviewContext.Provider value={api}>
      {children}
      {ids.length > 0 && (
        <PreviewPanel
          project={project}
          ids={ids}
          pinned={pinned}
          selected={sel}
          focusOnOpen={focusOnOpen}
          opener={opener}
          onClose={close}
          onUnpin={unpin}
          onSelect={(id) => api.open(id, opener.current)}
        />
      )}
    </PreviewContext.Provider>
  );
}

function PreviewPanel({
  project, ids, pinned, selected, focusOnOpen, opener, onClose, onUnpin, onSelect,
}: {
  project: string;
  ids: string[];
  pinned: string;
  selected: string;
  focusOnOpen: React.MutableRefObject<boolean>;
  opener: React.MutableRefObject<HTMLElement | null>;
  onClose: () => void;
  onUnpin: () => void;
  onSelect: (id: string) => void;
}) {
  const mobile = useMobile();
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeAll = useCallback(() => {
    if (selected) onClose();
    else onUnpin();
  }, [selected, onClose, onUnpin]);
  // no celular a prévia é uma camada: o Voltar do aparelho a fecha antes de sair da tela
  useLayer("previa-objeto", mobile, closeAll);
  // aberta por um gesto da pessoa (clique ou Enter na menção): o foco vai para a prévia; aberta pela URL, fica onde está
  useEffect(() => {
    if (!focusOnOpen.current) return;
    focusOnOpen.current = false;
    box.current?.querySelector<HTMLElement>("[data-previa-titulo]")?.focus({ preventScroll: true });
  }, [selected, focusOnOpen]);
  const content = (
    <div
      ref={box}
      className={`previa-objeto${mobile ? " folha cheia" : ""}`}
      role={mobile ? "dialog" : "complementary"}
      aria-modal={mobile || undefined}
      aria-labelledby={titleId}
      data-previa=""
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          closeAll();
        }
      }}
    >
      <h2 id={titleId} className="vh">{P.region}</h2>
      {ids.map((id) => (
        <PreviewCard
          key={id}
          project={project}
          id={id}
          pinned={id === pinned}
          selected={id === selected}
          other={id === selected && pinned && pinned !== id ? pinned : undefined}
          opener={opener}
          onClose={id === selected ? onClose : onUnpin}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
  return createPortal(
    <>
      {mobile && <div className="veu" onClick={closeAll} />}
      {content}
    </>,
    document.body,
  );
}

function PreviewCard({
  project, id, pinned, selected, other, opener, onClose, onSelect,
}: {
  project: string;
  id: string;
  pinned: boolean;
  selected: boolean;
  /** o objeto fixado, quando este é o selecionado: os dois formam a seleção (caminho, Conectar, pacote) */
  other?: string;
  opener: React.MutableRefObject<HTMLElement | null>;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const node = useApi("node", project, id);
  const hood = useQuery(node.data ? ["neighbors", project, id, 1] : null, () => api.neighbors(project, id, 1));
  const schema = useApi("schema", project);
  const graphHref = nodeHref(project, id);
  const [asking, setAsking] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const togglePin = () => setParams({ fixo: pinned ? undefined : id });
  const header = (title: string, type?: string, status?: string) => (
    <header className="po-cabeca">
      <span className="po-tipo">
        <Icon name={typeIcon(type ?? "outro")} />
        {type && <span>{typeLabel(type)}</span>}
        {pinned && <span className="chip small po-fixado">{P.pinned}</span>}
        {status && status !== "active" && <span className={`selo st-${status}`}>{statusLabel(status)}</span>}
      </span>
      <h3 tabIndex={-1} data-previa-titulo={selected ? "" : undefined}>{title}</h3>
      <button type="button" className="po-fechar" aria-label={pinned && !selected ? P.unpin : P.close} title={pinned && !selected ? P.unpin : P.close} onClick={onClose}>
        <Icon name="fechar" />
      </button>
    </header>
  );
  if (node.error) {
    const absent = node.error instanceof ApiError && node.error.kind === "not-found";
    return (
      <article className="po-cartao" data-objeto={id} data-estado={absent ? "ausente" : "falha"} aria-label={P.label(id)}>
        {header(id)}
        <p className="muted" role="status">{absent ? P.absent(id) : P.failed}</p>
        {!absent && <button type="button" onClick={() => void node.reload()}>{T.ui.retry}</button>}
      </article>
    );
  }
  if (!node.data) {
    return (
      <article className="po-cartao" data-objeto={id} aria-busy="true" aria-label={P.label(id)}>
        {header(id)}
        <p className="muted">{P.loading}</p>
      </article>
    );
  }
  const n = node.data;
  const status = effectiveStatus(n, Date.now());
  const confirmed = justReviewed(project, n);
  return (
    <article className="po-cartao" data-objeto={id} aria-label={P.label(n.title)}>
      {header(n.title, n.type, status)}
      {n.summary && <p className="po-resumo"><CodeText text={n.summary} /></p>}
      {/* grafo-conhecimento/confianca#validade: "período não registrado" também é dito, não presumido */}
      <p className="po-periodo">
        <ValidityBadge item={n} />
      </p>
      <div className="po-acoes">
        <a
          href={graphHref}
          onClick={(e) => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            // o retorno focaliza a menção que abriu a prévia, não este link
            const from = opener.current?.isConnected ? opener.current : null;
            navigate(graphHref, { opener: from?.getAttribute("href") ?? graphHref, openerIndex: anchorIndex(from) ?? 0 });
          }}
        >
          <Icon name="rede" />
          {P.openGraph}
        </a>
        <button type="button" aria-pressed={pinned} onClick={togglePin} title={pinned ? undefined : P.pinHint}>
          <Icon name="mira" />
          {pinned ? P.unpin : P.pin}
        </button>
        <CanvasAI project={project} selection={other ? [id, other] : [id]} />
        <button type="button" aria-expanded={asking} onClick={() => setAsking((v) => !v)}>
          <Icon name="terminal" />
          {T.selection.ask}
        </button>
        <a href={href(project, "journal", undefined, { objeto: id })} className="po-seguir">
          <Icon name="relogio" />
          {T.journal.follow}
        </a>
        <button type="button" aria-expanded={simulating} onClick={() => setSimulating((v) => !v)} className="po-simular">
          <Icon name="raio" />
          {T.whatIf.simulate}
        </button>
      </div>
      {asking && <AgentHandoff project={project} selection={other ? [id, other] : [id]} onClose={() => setAsking(false)} />}
      {simulating && <WhatIfPanel project={project} id={id} onClose={() => setSimulating(false)} />}
      {other && (
        <section className="po-secao">
          <h4>{T.selection.path}</h4>
          <PathBetween project={project} from={other} to={id} onSelect={onSelect} />
        </section>
      )}
      <section className="po-secao">
        <h4>{P.relations}</h4>
        <Relations project={project} node={n} hood={hood} inverse={(t) => inverseOf(schema.data, t)} onSelect={onSelect} graphHref={graphHref} />
      </section>
      <section className="po-secao">
        <h4>{P.sources}</h4>
        {n.sources.length ? <SourceList project={project} item={n.id} sources={n.sources} /> : <p className="muted">{P.noSources}</p>}
      </section>
      <EvidenceList project={project} id={n.id} />
      {/* grafo-conhecimento/confianca#alerta-localizado: suspeito ou vencido abre o motivo, a fonte e as decisões aqui */}
      {(confirmed || status === "suspect" || status === "expired") && (
        <div className={confirmed ? undefined : "po-alerta"}>
          <ReviewHandoff project={project} item={n} nature="node" />
        </div>
      )}
      <ContextPanel project={project} id={n.id} kind="node" inGraph />
    </article>
  );
}

function Relations({
  node, hood, inverse, onSelect, graphHref,
}: {
  project: string;
  node: Node;
  hood: Resource<Neighborhood>;
  inverse: (type: string) => string | undefined;
  onSelect: (id: string) => void;
  graphHref: string;
}) {
  if (hood.error) {
    return (
      <p className="muted">
        {P.relationsFailed} <button type="button" className="link" onClick={() => void hood.reload()}>{T.ui.retry}</button>
      </p>
    );
  }
  if (!hood.data) return <p className="muted">{P.loading}</p>;
  const titles = new Map(hood.data.nodes.map((x) => [x.id, x.title]));
  const direct = hood.data.edges.filter((e) => e.from === node.id || e.to === node.id);
  if (!direct.length) return <p className="muted">{P.noRelations}</p>;
  const shown = direct.slice(0, MAX_RELATIONS);
  return (
    <>
      <ul className="po-relacoes">
        {shown.map((e) => {
          const outgoing = e.from === node.id;
          const other = outgoing ? e.to : e.from;
          const reading = relationReading(e.type, outgoing, inverse(e.type));
          const title = titles.get(other) ?? other;
          return (
            <li key={e.id} data-leitura={reading.inverse ? "inversa" : "verbo"}>
              <span className="po-verbo">{outgoing || reading.inverse ? "→" : "←"} {reading.text}</span>{" "}
              <button type="button" className="link" onClick={() => onSelect(other)} aria-label={P.selectOther(title)} data-no={other}>
                {title}
              </button>{" "}
              <RecordedBadge edge={e} />
              {validityState(e.validade) === "ended" && <ValidityBadge item={e} compact />}
            </li>
          );
        })}
      </ul>
      {direct.length > shown.length && <a href={graphHref}>{P.moreRelations(direct.length - shown.length)}</a>}
    </>
  );
}

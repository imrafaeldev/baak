import { rememberCanvas } from "../../canvas/return";
import { CanvasAI } from "../../components/CanvasAI";
// Inspector do grafo (painel à direita no desktop, folhas Detalhes e Canvas no celular): painel de Mudanças, bloco do
// modo (impacto ou caminho), detalhes do nó (abas Visão geral, Relações, Dependências, Impacto, Tempo), da relação, da aresta
// agregada e do grupo, e o canvas encaixado (abas Inspector/Canvas).
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";
import { api, inverseOf, type Edge, type Node } from "../../api";
import { BarsChart, LinesChart, PieChart } from "../../components/Charts";
import { Markdown, StatusChip, SuspicionReasons, TypeChip, suspicionOf } from "../../components/common";
import { CanvasState } from "../../components/CanvasState";
import { Icon } from "../../components/Icon";
import { CodeText } from "../../components/CodeText";
import { ContextPanel } from "../../components/ContextPanel";
import { SourceList } from "../../components/SourceList";
import { ReviewHandoff, justReviewed } from "../../components/ReviewHandoff";
import { RecordedBadge, SuggestionChip, TimelinePanel, useSuggestion, ValidityBadge, validityState } from "../../components/Confidence";
import { Async, Failure, FilterChips, Sheet, TabPanel, Tabs } from "../../components/ui";
import { useApi, useQuery } from "../../data";
import { ago, clock, day, fmt, historyLabel, operationLabel, relationLabel, relationReading, natureLabel, shortDate, T, typeLabel, when, LOCALE } from "../../i18n";
import { closeSheet, setSheetHeight, useSheet, useSheetBack } from "../../layers";
import { requestEdit } from "../../edit";
import { WriteOnly } from "../../role";
import { href } from "../../router";
import { domainColor, typeColor } from "../../theme";
import { CanvasDocument } from "../canvas";
import { useGraph } from "./context";
import {
  bandOf,
  categoryOf,
  CATEGORY_TOKEN,
  chainToRoot,
  defaultImpactTypes,
  health,
  impact as computeImpact,
  lensActive,
  partOfChain,
  PROPAGATION,
  twoHop,
} from "./model";
import { EdgePhrase } from "./Orientation";
import { ResizeHandle } from "./Sidebar";
import { PANEL_LIMITS, usePref } from "./state";

export function InspectorArea() {
  const { mobile, panels, state, actions, canvases, engine } = useGraph();
  const { open, height } = useSheet();
  const halfDetails = mobile && open === "details" && height === "half";
  useEffect(() => {
    if (halfDetails && engine?.has(state.sel)) engine.goTo([state.sel], { zoomMin: 0.8 });
  }, [halfDetails, engine, state.sel]);
  // no celular, fechar a folha fecha o documento: o endereço não continua dizendo que ele está aberto
  const keepCanvas = useRef(false);
  const lastSheet = useRef(open);
  useEffect(() => {
    const was = lastSheet.current;
    lastSheet.current = open;
    if (mobile && was === "canvas" && !open && state.canvas && !keepCanvas.current) actions.closeCanvas();
    if (open) keepCanvas.current = false;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [panelTab, setPanelTab] = useState<"inspector" | "canvas">(state.canvas ? "canvas" : "inspector");
  const panelTabs = useId();
  const lastCanvas = useRef(state.canvas);
  if (lastCanvas.current !== state.canvas) {
    lastCanvas.current = state.canvas;
    if (state.canvas && panelTab !== "canvas") setPanelTab("canvas");
    if (!state.canvas && panelTab !== "inspector") setPanelTab("inspector");
  }
  const showCanvas = !!state.canvas && panelTab === "canvas";
  // Voltar com os detalhes em altura cheia e um nó selecionado: volta à meia altura (grafo à vista) antes de fechar
  useSheetBack("details", (height) => {
    if (height !== "full" || !state.sel || state.canvas) return false;
    setSheetHeight("half");
    return true;
  });
  const desktop =
    mobile || panels.inspectorCollapsed ? null : (
      <aside id="grafo-inspector" className="grafo-inspector" aria-label={T.graph.inspectorLabel} tabIndex={-1}>
        <ResizeHandle
          label={T.graph.resizeInspector}
          value={state.canvas ? panels.canvas : panels.inspector}
          limits={state.canvas ? PANEL_LIMITS.canvas : PANEL_LIMITS.inspector}
          side="left"
          onChange={(v) => actions.setPanels(state.canvas ? { canvas: v } : { inspector: v })}
        />
        {state.canvas && (
          <Tabs
            ids={panelTabs}
            label={T.graph.panelTabs}
            active={panelTab}
            onChange={(id) => setPanelTab(id as "inspector" | "canvas")}
            items={[
              { id: "inspector", label: T.graph.tabInspector },
              { id: "canvas", label: T.graph.tabCanvas },
            ]}
          />
        )}
        {state.canvas ? (
          <TabPanel ids={panelTabs} active={panelTab} className="inspector-corpo">{showCanvas ? <CanvasDock /> : <InspectorBody />}</TabPanel>
        ) : (
          <div className="inspector-corpo">
            <InspectorBody />
          </div>
        )}
      </aside>
    );
  return (
    <>
      <Sheet id="details" title={T.graph.details} halfable desktop={desktop}>
        <InspectorBody />
      </Sheet>
      {canvases.length > 0 && (
        <Sheet
          id="canvas"
          title={T.graph.canvasSheet}
          footer={
            mobile && state.canvas ? (
              <button
                type="button"
                className="primario"
                onClick={() => {
                  keepCanvas.current = true;
                  closeSheet({ keepFocus: true });
                  actions.frameCanvas();
                }}
              >
                {T.graph.canvasOnMap}
              </button>
            ) : undefined
          }
        >
          {state.canvas ? <CanvasDock /> : <CanvasPicker />}
        </Sheet>
      )}
    </>
  );
}

function InspectorBody() {
  const { changes } = useGraph();
  return (
    <div className="inspector">
      {changes && <ChangesPanel />}
      <ModeBlock />
      <Selection />
    </div>
  );
}

// ------------------------------------------------------------------ canvas encaixado

function CanvasDock() {
  const { project, state, actions, idMap, mobile } = useGraph();
  const doc = useApi("canvas", project, state.canvas);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!doc.data || !state.section || !box.current) return;
    const i = (doc.data.secoes ?? []).findIndex((s) => s.id === state.section);
    const el = i >= 0 ? box.current.querySelectorAll("[data-secao]")[i] : null;
    el?.scrollIntoView({ block: "start" });
  }, [doc.data, state.section]);
  return (
    <div className="canvas-encaixado">
      <div className="canvas-acoes" role="toolbar" aria-label={T.graph.tabCanvas}>
        {doc.data && <CanvasAI project={project} doc={doc.data} section={state.section || undefined} />}
        {/* no celular a folha já tem a sua saída (fechar) e o rodapé leva aos nós: aqui não se repetem */}
        {!mobile && (
          <button type="button" className="icone" onClick={() => actions.frameCanvas()} aria-label={T.graph.frameCanvas} title={T.graph.frameCanvasTitle}>
            <Icon name="ajustar" />
          </button>
        )}
        <a className="botao icone" href={href(project, "canvas", state.canvas, { secao: state.section, foco: state.canvasFocus })}
          onClick={()=>rememberCanvas(project,state.canvas,state.section)} aria-label={T.graph.openStandalone} title={T.graph.openStandalone}>
          <Icon name="expandir" />
        </a>
        {!mobile && (
          <button type="button" className="icone" onClick={() => actions.closeCanvas()} aria-label={T.graph.closeCanvas} title={T.graph.closeCanvas}>
            <Icon name="fechar" />
          </button>
        )}
      </div>
      <div ref={box} className="canvas-rolagem">
        <Async of={doc}>{(c) => <CanvasDocument project={project} canvas={c} idMap={idMap} />}</Async>
      </div>
    </div>
  );
}

/** Lista de canvases da folha Canvas (celular), com o filtro "só do nó selecionado". */
function CanvasPicker() {
  const { canvases, canvasNodes, state, actions } = useGraph();
  const [onlySel, setOnlySel] = useState(!!state.sel);
  const list = canvases.filter((c) => !onlySel || !state.sel || canvasNodes(c).includes(state.sel));
  return (
    <>
      <label className="linha-ctl">
        <span>{T.graph.onlySelected}</span>
        <input className="switch" type="checkbox" role="switch" checked={onlySel} onChange={(e) => setOnlySel(e.target.checked)} />
      </label>
      {list.length ? (
        <ul className="canvases-lista" aria-label={T.graph.canvasList}>
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className="canvas-item" onClick={() => actions.openCanvas(c.id)}>
                <Icon name="documento" />
                <span className="tit">{c.titulo}</span>
                <small>{T.graph.canvasNodes(canvasNodes(c).length)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="vazio">{T.graph.canvasEmpty}</p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ painel de mudanças

function ChangesPanel() {
  const { changes, idx, actions } = useGraph();
  if (!changes) return null;
  const period = T.graph.periods[changes.period] ?? T.graph.since(new Date(`${changes.period}T00:00:00`).toLocaleDateString(LOCALE));
  const days = new Map<string, typeof changes.events>();
  for (const e of [...changes.events].sort((a, b) => (a.em < b.em ? 1 : -1))) {
    const d = e.em.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d)!.push(e);
  }
  const title = (e: (typeof changes.events)[number]) => {
    if (e.natureza === "canvas") return e.id;
    if (e.natureza === "aresta" || e.natureza === "edge") {
      const [a, r, b] = e.id.split("|");
      return `${idx.nodes.get(a)?.title ?? a} → ${relationLabel(r ?? "")} → ${idx.nodes.get(b)?.title ?? b}`;
    }
    return idx.nodes.get(e.id)?.title ?? e.id;
  };
  return (
    <section className="painel-mudancas" aria-label={T.graph.changesHeading(period)}>
      <div className="cab-bloco">
        <h2>{T.graph.changesHeading(period)}</h2>
        <button type="button" className="icone fantasma" onClick={() => actions.setChanges("")} aria-label={T.graph.exit} title={T.graph.exit}>
          <Icon name="fechar" />
        </button>
      </div>
      {changes.loading ? (
        <p className="muted">{T.graph.changesLoading}</p>
      ) : changes.error ? (
        <p className="erro">{T.graph.changesError(changes.error)}</p>
      ) : !changes.events.length ? (
        <p className="muted">{T.graph.changesEmpty}</p>
      ) : (
        <>
          <p className="muted">{T.graph.changesSummary(changes.events.length, changes.marks.size)}</p>
          <h3>{T.graph.marksLegend}</h3>
          <ul className="marcas">
            {Object.entries(T.graph.marks).map(([k, [label, contour]]) => (
              <li key={k}>
                <span className={`marca-mud ${k}`} aria-hidden="true" /> {label} <span className="muted">{T.graph.contour(contour)}</span>
              </li>
            ))}
          </ul>
          {[...days].map(([d, list]) => (
            <section key={d} className="dia-mudancas">
              <h3>{day(`${d}T12:00:00`)}</h3>
              <ul aria-label={T.graph.eventsOf(day(`${d}T12:00:00`))}>
                {list.map((e, i) => {
                  const removed = changes.removed.has(`${e.natureza}:${e.id}`);
                  return (
                    <li key={`${e.id}-${e.em}-${i}`}>
                      <button type="button" className="link evento" onClick={() => actions.goToEvent(e.natureza, e.id)} disabled={removed}>
                        <span className="hora">{clock(e.em)}</span> <span className="chip small">{operationLabel(e.operacao)}</span> <span className="muted">{natureLabel(e.natureza)}</span>{" "}
                        <span className={removed ? "riscado" : ""}>{title(e)}</span>
                        {removed && <span className="muted"> ({T.graph.removed})</span>}
                      </button>
                      {e.por && <span className="muted"> {T.ui.by(e.por)}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ bloco do modo (impacto e caminho)

function ModeBlock() {
  const { state, idx } = useGraph();
  if (state.mode === "impacto" && idx.nodes.has(state.from)) return <ImpactBlock />;
  if (state.mode === "caminho" && idx.nodes.has(state.from)) return <PathBlock />;
  return null;
}

function NodeButton({ id, extra }: { id: string; extra?: React.ReactNode }) {
  const { idx, actions } = useGraph();
  const n = idx.nodes.get(id);
  return (
    <button type="button" className="link no-link" onClick={() => actions.selectId(id, { center: true, keepMode: true })}>
      <span className="ponto-tipo" style={{ background: typeColor(n?.type ?? "") }} aria-hidden="true" />
      {n?.title ?? id}
      {extra}
    </button>
  );
}

function ImpactBlock() {
  const { state, idx, impact, actions } = useGraph();
  const root = idx.nodes.get(state.from)!;
  const relTypes = Object.keys(PROPAGATION).filter((t) => idx.graph.edges.some((e) => e.type === t));
  const selected = state.relImpact ?? defaultImpactTypes().filter((t) => relTypes.includes(t));
  const entries = impact ? [...impact.nodes].sort((a, b) => a[1].depth - b[1].depth || (idx.nodes.get(a[0])?.title ?? "").localeCompare(idx.nodes.get(b[0])?.title ?? "")) : [];
  const direct = entries.filter(([, i]) => i.depth === 1);
  const transitive = entries.filter(([, i]) => i.depth > 1);
  return (
    <section className="bloco-modo" aria-label={T.graph.modes.impacto}>
      <div className="cab-bloco">
        <h2>{state.direction === "impactados" ? T.graph.impactOf(root.title) : T.graph.depsOf(root.title)}</h2>
        <button type="button" className="link" onClick={() => actions.exitMode()}>
          {T.graph.exit}
        </button>
      </div>
      <div className="linha-ctl">
        <span id="g-sentido">{T.graph.direction}</span>
        <div className="segmentado" role="radiogroup" aria-labelledby="g-sentido">
          {(["impactados", "dependencias"] as const).map((d) => (
            <label key={d}>
              <input type="radio" name="g-sentido" checked={state.direction === d} onChange={() => actions.setImpact({ direction: d })} />
              {T.graph.directions[d]}
            </label>
          ))}
        </div>
      </div>
      <p className="dica-lente">{T.graph.ctxNamesStay}</p>
      <div className="campo-num bloco-range">
        <label>
          {T.graph.depth} <output>{fmt(state.depth)}</output>
          <input type="range" min={1} max={6} step={1} value={state.depth} onChange={(e) => actions.setImpact({ depth: +e.target.value })} />
        </label>
      </div>
      <details className="sec sub">
        <summary>{T.graph.relTypes}</summary>
        <FilterChips
          label={T.graph.relTypes}
          options={relTypes.map((r) => ({ id: r, label: relationLabel(r), color: `var(${CATEGORY_TOKEN[categoryOf(r)]})` }))}
          selected={selected}
          onChange={(next) => actions.setImpact({ relImpact: next })}
          feminine
        />
      </details>
      <div className="legenda-prof" aria-label={T.graph.depthLegend}>
        <span className="prof p1">{T.graph.depthShort(1)}</span>
        <span className="prof p2">{T.graph.depthShort(2)}+</span>
      </div>
      {impact?.truncated && <p className="muted">{T.graph.truncated(impact.depth)}</p>}
      <h3>{T.graph.direct(direct.length)}</h3>
      {direct.length ? (
        <ul className="lista-impacto">
          {direct.map(([id, info]) => (
            <li key={id}>
              <NodeButton id={id} />
              <EdgePhrase edge={info.edge} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{T.graph.noneM}</p>
      )}
      <h3>{T.graph.transitive(transitive.length)}</h3>
      {transitive.length ? (
        <ul className="lista-impacto">
          {transitive.map(([id, info]) => (
            <li key={id}>
              <NodeButton id={id} extra={<span className="chip small prof-chip">{T.graph.depthShort(info.depth)}</span>} />
              <EdgePhrase edge={info.edge} />
              <span className="cadeia muted">
                {T.graph.ctxChain(
                  chainToRoot(impact!, id)
                    .reverse()
                    .map((x) => idx.nodes.get(x)?.title ?? x)
                    .join(" › "),
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{T.graph.noneM}</p>
      )}
    </section>
  );
}

function PathBlock() {
  const { state, idx, path, actions, project, resolve } = useGraph();
  const [q, setQ] = useState("");
  const term = q.trim();
  const res = useQuery(term.length >= 2 ? ["search", project, term, "destino"] : null, () => api.search(project, term, 12));
  const hits = (res.data ?? []).filter((h) => h.nature !== "canvas" && idx.nodes.has(resolve(h.id)) && resolve(h.id) !== state.from);
  const from = idx.nodes.get(state.from)!;
  return (
    <section className="bloco-modo" aria-label={T.graph.pathTitle}>
      <div className="cab-bloco">
        <h2>{T.graph.pathTitle}</h2>
        <button type="button" className="link" onClick={() => actions.exitMode()}>
          {T.graph.exit}
        </button>
      </div>
      <p>
        {T.graph.pathFrom} <NodeButton id={from.id} /> {T.graph.pathTo} {state.to && idx.nodes.has(state.to) ? <NodeButton id={state.to} /> : <span className="muted">…</span>}
      </p>
      {!state.to && <p className="muted">{T.graph.pathPick}</p>}
      <input className="filtro-texto" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={T.graph.pathSearch} aria-label={T.graph.pathSearchLabel} />
      {term.length >= 2 && (
        <ul className="resultados-destino" aria-label={T.graph.searchResults}>
          {res.loading && <li className="muted">{T.graph.searching}</li>}
          {res.error && (
            <li>
              <Failure error={res.error} />
            </li>
          )}
          {!res.loading && !hits.length && !res.error && <li className="muted">{T.graph.searchNone}</li>}
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className="link"
                onClick={() => {
                  actions.setPathTarget(resolve(h.id));
                  setQ("");
                }}
              >
                {h.title} <span className="muted">{typeLabel(h.type)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="linha-ctl">
        <span>{T.graph.ignoreDirection}</span>
        <input className="switch" type="checkbox" role="switch" checked={state.undirected} onChange={(e) => actions.setUndirected(e.target.checked)} />
      </label>
      {state.to &&
        (state.to === state.from ? (
          <p className="muted">{T.graph.pathSame}</p>
        ) : !path?.kind ? (
          <p className="erro">{T.graph.pathNone}</p>
        ) : (
          <>
            {path.kind === "undirected" && !state.undirected && <p className="muted">{T.graph.pathUndirected}</p>}
            <p className="muted">{T.graph.statusPath(path.steps.length)}</p>
            <CanvasAI project={project} selection={path.nodes} edges={path.steps.map(step => step.edge)} />
            <ol className="passos-caminho">
              {path.steps.map((s) => (
                <li key={s.edge.id}>
                  <NodeButton id={s.from} />
                  <button type="button" className="link rel" onClick={() => actions.selectId(s.edge.id, { keepMode: true })} title={s.reverse ? T.graph.pathReverse : undefined}>
                    {s.reverse ? "←" : "→"} {relationLabel(s.edge.type)}
                  </button>
                  <NodeButton id={s.to} />
                </li>
              ))}
            </ol>
          </>
        ))}
    </section>
  );
}

// ------------------------------------------------------------------ seleção

function Selection() {
  const { state, idx, view } = useGraph();
  const sel = state.sel;
  if (!sel) return <p className="muted vazio-inspector">{T.graph.empty}</p>;
  const node = idx.nodes.get(sel);
  if (node) return <NodeDetails node={node} />;
  const edge = idx.edges.get(sel);
  if (edge) return <EdgeDetails edge={edge} />;
  const agg = view.edges.find((e) => e.id === sel)?.aggregated;
  if (agg) return <AggregatedDetails id={sel} />;
  if (view.groups.has(sel)) return <GroupDetails id={sel} />;
  return <p className="muted">{T.graph.notInGraph(sel)}</p>;
}

function HistoryNav() {
  const { history, actions } = useGraph();
  return (
    <div className="historico-sel">
      <button type="button" className="icone fantasma" disabled={!history.canBack} onClick={() => actions.historyMove(-1)} aria-label={T.graph.historyBack} title={T.graph.historyBack}>
        <Icon name="voltar" />
      </button>
      <button type="button" className="icone fantasma" disabled={!history.canForward} onClick={() => actions.historyMove(1)} aria-label={T.graph.historyForward} title={T.graph.historyForward}>
        <Icon name="avancar" />
      </button>
    </div>
  );
}

const TABS = ["geral", "relacoes", "dependencias", "impacto", "tempo"] as const;
type Tab = (typeof TABS)[number];

function NodeDetails({ node }: { node: Node }) {
  const { idx, actions, view, project, canvases: allCanvases, resolve } = useGraph();
  const [tab, setTab] = usePref<Tab>("aba-inspector", "geral");
  const tabs = useId();
  const st = idx.status.get(node.id) ?? "active";
  const domain = node.domain ? idx.domainName(node.domain) : "";
  const hub = view.hubs.get(node.id);
  const explaining = idx.canvasesOf.get(node.id) ?? [];
  // cada canvas aparece uma vez, com a relação que ele tem com o nó: explica ou só cita
  const citing = allCanvases.filter((c) => !explaining.includes(c) && c.citados?.some((raw) => resolve(raw) === node.id));
  const canvases = [...explaining.map((c) => ({ c, why: T.graph.canvasExplains })), ...citing.map((c) => ({ c, why: T.graph.canvasCites }))];
  const h = health(idx, node);
  const risk = T.graph.risk[st] ?? (h.critical ? T.graph.criticalNote(st, idx.highDegree) : "");
  const [target, aim] = useState("");
  // "Revisar" e "Ver fontes" levam à parte certa da visão geral, mesmo com outra aba aberta
  useEffect(() => {
    if (!target || tab !== "geral") return;
    const el = document.getElementById(target);
    aim("");
    el?.scrollIntoView({ block: "start" });
    (el?.querySelector<HTMLElement>("a, button, input") ?? el)?.focus({ preventScroll: true });
  }, [target, tab]);
  const goTo = (id: string) => {
    setTab("geral");
    aim(id);
  };
  return (
    <article className="detalhe-no">
      <header>
        <HistoryNav />
        <div className="chips">
          <TypeChip type={node.type} />
          <StatusChip status={st} />
          {domain && (
            <span className="chip" style={{ "--c": domainColor(idx.domains, node.domain) } as CSSProperties}>
              {domain}
            </span>
          )}
          {h.critical && <span className="chip small perigo">{T.graph.critical}</span>}
          <ValidityBadge item={node} compact />
        </div>
        <h2>{node.title}</h2>
        {node.summary && <p className="summary"><CodeText text={node.summary} /></p>}
        {risk && (
          <p className="topo-risco">
            <Icon name="alerta" />
            <span>{risk}</span>
            {(st === "suspect" || st === "expired") && (
              <button type="button" className="link" onClick={() => goTo(`revisao-${node.id}`)}>
                {T.graph.riskReview}
              </button>
            )}
          </p>
        )}
        <p className="topo-prova">
          <Icon name={st === "suspect" || st === "expired" ? "relogio" : "confere"} />
          <span>{T.graph.proof(node.sources.length, shortDate(node.cycle.validatedAt))}</span>
          {node.sources.length > 0 && (
            <button type="button" className="link" onClick={() => goTo(`fontes-${node.id}`)}>
              {T.trust.seeSources}
            </button>
          )}
        </p>
        <div className="acoes-edicao">
          <CanvasAI project={project} selection={[node.id]} />
          <WriteOnly>
            <button type="button" onClick={() => requestEdit({ entity: "nodes", id: node.id })}>
              <Icon name="lapis" /> {T.graph.editNode}
            </button>
            <button type="button" title={T.graph.relateTitle(node.id)}
              onClick={() => requestEdit({ entity: "edges", action: "create", fields: { from: node.id } })}>
              <Icon name="elo" /> {T.graph.relate}
            </button>
          </WriteOnly>
        </div>
        {(node.aliases?.length ?? 0) > 0 && (
          <p className="apelidos" title={T.graph.aliasesTitle}>
            {T.graph.also} {node.aliases!.join(", ")}
          </p>
        )}
      </header>
      <h3 id={`${tabs}-mapa`} className="rotulo-grupo">{T.graph.showOnMap}</h3>
      <div className="acoes-no" role="toolbar" aria-labelledby={`${tabs}-mapa`}>
        <button type="button" onClick={() => actions.focus(node.id)}>
          <Icon name="mira" /> {T.graph.actFocus}
        </button>
        <button type="button" onClick={() => actions.impact(node.id, "impactados")}>
          <Icon name="pulso" /> {T.graph.actImpact}
        </button>
        <button type="button" onClick={() => actions.impact(node.id, "dependencias")}>
          <Icon name="garfo" /> {T.graph.actDeps}
        </button>
        <button type="button" onClick={() => actions.path(node.id)}>
          <Icon name="rota" /> {T.graph.actPath}
        </button>
        {hub && (
          <button type="button" onClick={() => actions.toggleHub(node.id)}>
            <Icon name="expandir" /> {T.graph.hubToggle(hub.collapsed, hub.leaves)}
          </button>
        )}
      </div>
      {canvases.length > 0 && (
        <section className="explicado-em" aria-label={T.graph.canvasesOfNode}>
          <h3>{T.graph.canvasesTitle(canvases.length)}</h3>
          <ul>
            {canvases.map(({ c, why }) => (
              <li key={c.id}>
                <button type="button" className="link" onClick={() => actions.openCanvas(c.id)}>
                  <Icon name="documento" /> {c.titulo}
                </button>
                <span className="muted relacao-canvas">{why}</span>
                <CanvasState entry={c} quiet />
              </li>
            ))}
          </ul>
        </section>
      )}
      <h3 className="rotulo-grupo">{T.graph.readInPanel}</h3>
      <Tabs ids={tabs} label={T.graph.sections} active={tab} onChange={(id) => setTab(id as Tab)} items={TABS.map((t) => ({ id: t, label: T.graph.tabs[t] }))} />
      <TabPanel ids={tabs} active={tab} className="aba-conteudo">
        {tab === "geral" && <GeneralTab node={node} />}
        {tab === "relacoes" && <RelationsTab node={node} />}
        {tab === "dependencias" && <AnalysisTab node={node} direction="dependencias" />}
        {tab === "impacto" && <AnalysisTab node={node} direction="impactados" />}
        {tab === "tempo" && <TimelinePanel project={project} id={node.id} />}
      </TabPanel>
      <ContextPanel key={node.id} project={project} id={node.id} kind="node" inGraph listed />
      <details className="sec sub no-tecnico">
        <summary>{T.graph.technical}</summary>
        <code className="id">{node.id}</code>
        <div className="acoes-edicao">
          <button type="button" onClick={() => actions.copyId(node.id)}>
            <Icon name="copiar" /> {T.graph.actCopy}
          </button>
          <a className="botao" href={href(project, "reviews", undefined, { node: node.id })}>{T.reviews.contextLink}</a>
        </div>
      </details>
    </article>
  );
}

function GeneralTab({ node }: { node: Node }) {
  const { idx, state, actions, project } = useGraph();
  const st = idx.status.get(node.id) ?? "active";
  const h = health(idx, node);
  const out = idx.graph.edges.filter((e) => e.from === node.id);
  const inc = idx.graph.edges.filter((e) => e.to === node.id);
  const chain = partOfChain(idx, node.id);
  const lens = state.filters.lens;
  const band = lensActive(lens) ? bandOf(idx, node, lens) : null;
  const main = [...(idx.edgesOf.get(node.id) ?? [])].sort((a, b) => b.proximity - a.proximity).slice(0, 5);
  return (
    <>
      <ReviewFacts item={node} sourcesId={`fontes-${node.id}`} />
      <ReviewBlock item={node} nature="node" status={st} />
      {node.details && (
        <section>
          <h3>{T.panel.details}</h3>
          <Markdown text={node.details} />
        </section>
      )}
      <section>
        <h3>{T.graph.position}</h3>
        <p className="posicao">
          <span className="chip small" style={{ "--c": domainColor(idx.domains, node.domain) } as CSSProperties}>
            {idx.domainName(node.domain)}
          </span>
          {chain.map((id) => (
            <span key={id}>
              {" › "}
              <NodeButton id={id} />
            </span>
          ))}
        </p>
      </section>
      <section>
        <h3>{T.graph.metrics}</h3>
        <dl className="facts">
          <dt>{T.graph.metricIn}</dt>
          <dd>{fmt(inc.length)}</dd>
          <dt>{T.graph.metricOut}</dt>
          <dd>{fmt(out.length)}</dd>
        </dl>
        {band && (
          <p className="valor-lente">
            {T.graph.lensLine(T.graph.lenses[lens][0])} <span className="amostra" style={{ background: `var(${band.token})` }} aria-hidden="true" /> {band.value}
            {band.risk && <span className="chip small perigo">{T.graph.riskBand}</span>}
          </p>
        )}
        {h.critical ? <p className="nota-critica">{T.graph.criticalNote(st, idx.highDegree)}</p> : h.high ? <p className="muted">{T.graph.highNote(idx.highDegree)}</p> : null}
      </section>
      <NodeCharts node={node} out={out} inc={inc} />
      {node.tags.length > 0 && (
        <section>
          <h3>{T.graph.tags}</h3>
          <div className="chips">
            {node.tags.map((t) => (
              <button key={t} type="button" className="chip small tag" onClick={() => actions.setFilters({ tags: [t] })}>
                #{t}
              </button>
            ))}
          </div>
        </section>
      )}
      {main.length > 0 && (
        <section>
          <h3>{T.graph.mainRelations}</h3>
          <ul className="relations">
            {main.map((e) => (
              <RelationLine key={e.id} edge={e} from={node.id} />
            ))}
          </ul>
        </section>
      )}
      {node.sources.length > 0 && (
        <section id={`fontes-${node.id}`} tabIndex={-1}>
          <h3>{T.graph.sources}</h3>
          <SourceList project={project} item={node.id} sources={node.sources} />
        </section>
      )}
      <Lifecycle item={node} />
    </>
  );
}

function NodeCharts({ node, out, inc }: { node: Node; out: Edge[]; inc: Edge[] }) {
  const { idx } = useGraph();
  const data = useMemo(() => {
    const types = [...new Set([...out, ...inc].map((e) => e.type))].sort();
    const top = types.slice(0, 7);
    const rest = types.slice(7);
    const cats = [...top.map(relationLabel), ...(rest.length ? [T.graph.chartOtherF] : [])];
    const count = (list: Edge[], t: string) => list.filter((e) => e.type === t).length;
    const countRest = (list: Edge[]) => list.filter((e) => rest.includes(e.type)).length;
    const rel = {
      categorias: cats,
      series: [
        { id: "in", rotulo: T.graph.chartIn, valores: [...top.map((t) => count(inc, t)), ...(rest.length ? [countRest(inc)] : [])] },
        { id: "out", rotulo: T.graph.chartOut, valores: [...top.map((t) => count(out, t)), ...(rest.length ? [countRest(out)] : [])] },
      ],
      unidade: T.graph.chartRelUnit,
    };
    const neighbors = new Map<string, number>();
    for (const e of [...out, ...inc]) {
      const other = idx.nodes.get(e.from === node.id ? e.to : e.from);
      if (other) neighbors.set(other.type, (neighbors.get(other.type) ?? 0) + 1);
    }
    const nb = [...neighbors].sort((a, b) => b[1] - a[1]);
    const nbTop = nb.slice(0, 6);
    const nbRest = nb.slice(6).reduce((s, x) => s + x[1], 0);
    const pie = {
      categorias: [...nbTop.map(([t]) => typeLabel(t)), ...(nbRest ? [T.graph.chartOtherM] : [])],
      series: [{ rotulo: T.graph.chartNeighborsSeries, valores: [...nbTop.map(([, n]) => n), ...(nbRest ? [nbRest] : [])] }],
      unidade: T.graph.chartNodesUnit,
    };
    const hist = [...node.cycle.history].sort((a, b) => (a.at < b.at ? -1 : 1));
    const last = hist.slice(-8);
    const before = hist.length - last.length;
    const lines =
      hist.length >= 2
        ? {
            categorias: [...(before ? [T.graph.chartBefore] : []), ...last.map((h) => new Date(h.at).toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit" }))],
            series: [{ rotulo: T.graph.chartReviewsSeries, valores: [...(before ? [before] : []), ...last.map((_, i) => before + i + 1)] }],
            unidade: T.graph.chartReviewsUnit,
          }
        : null;
    return { rel: types.length ? rel : null, pie: nb.length ? pie : null, lines };
  }, [node, out, inc, idx]);
  if (!data.rel && !data.pie && !data.lines) return null;
  return (
    <details className="sec sub graficos">
      <summary>{T.graph.charts}</summary>
      {data.rel && <BarsChart data={data.rel} label={T.graph.chartRelations} />}
      {data.pie && <PieChart data={data.pie} label={T.graph.chartNeighbors} />}
      {data.lines && <LinesChart data={data.lines} label={T.graph.chartReviews} />}
    </details>
  );
}

function RelationLine({ edge, from }: { edge: Edge; from: string }) {
  const { idx, actions } = useGraph();
  const outgoing = edge.from === from;
  const other = outgoing ? edge.to : edge.from;
  // grafo-conhecimento/ontologia#leitura-nos-dois-sentidos: a que chega ao nó é lida pela inversa
  const reading = relationReading(edge.type, outgoing, inverseOf(idx.schema, edge.type));
  const cat = categoryOf(edge.type);
  const st = idx.status.get(edge.id) ?? edge.cycle.status;
  return (
    <li>
      <span className="cat-marca" style={{ background: `var(${CATEGORY_TOKEN[cat]})` }} title={T.graph.category(T.graph.categories[cat])} aria-hidden="true" />
      <button type="button" className="link" onClick={() => actions.selectId(edge.id, { keepMode: true })} title={T.graph.seeRelation} data-leitura={reading.inverse ? "inversa" : "verbo"}>
        {outgoing || reading.inverse ? "→" : "←"} {reading.text}
      </button>{" "}
      <NodeButton id={other} /> <span className="muted">{edge.proximity.toLocaleString(LOCALE)}</span>
      {st !== "active" && <StatusChip status={st} />}
      {validityState(edge.validade) === "ended" && <ValidityBadge item={edge} compact />}
    </li>
  );
}

function RelationsTab({ node }: { node: Node }) {
  const { idx } = useGraph();
  const edges = idx.edgesOf.get(node.id) ?? [];
  const groups = new Map<string, Edge[]>();
  for (const e of [...edges].sort((a, b) => b.proximity - a.proximity)) {
    if (!groups.has(e.type)) groups.set(e.type, []);
    groups.get(e.type)!.push(e);
  }
  const ordered = [...groups].sort((a, b) => categoryOf(a[0]).localeCompare(categoryOf(b[0])) || b[1].length - a[1].length);
  const near = twoHop(idx, node.id);
  const out = edges.filter((e) => e.from === node.id).length;
  return (
    <>
      <p className="muted">
        {T.graph.outgoing(out)} · {T.graph.incoming(edges.length - out)}
      </p>
      {!edges.length && <p className="muted">{T.graph.noneF}</p>}
      {ordered.map(([type, list]) => (
        <section key={type} className="grupo-relacoes">
          <h3>
            {relationLabel(type)} <span className="muted">({fmt(list.length)}) · {T.graph.category(T.graph.categories[categoryOf(type)])}</span>
          </h3>
          <ul className="relations">
            {list.map((e) => (
              <RelationLine key={e.id} edge={e} from={node.id} />
            ))}
          </ul>
        </section>
      ))}
      <section>
        <h3>{T.graph.twoHop(near.length)}</h3>
        {near.length ? (
          <ul className="relations">
            {near.map((x) => (
              <li key={x.id}>
                <NodeButton id={x.id} /> <span className="muted">{T.graph.via(idx.nodes.get(x.via)?.title ?? x.via)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{T.graph.noneM}</p>
        )}
      </section>
    </>
  );
}

function AnalysisTab({ node, direction }: { node: Node; direction: "impactados" | "dependencias" }) {
  const { idx, actions, state } = useGraph();
  const res = useMemo(
    () => computeImpact(idx, node.id, { direction, depth: 3, includeObsolete: state.filters.status.includes("obsolete") }),
    [idx, node.id, direction, state.filters.status],
  );
  const one = [...res.nodes].filter(([, i]) => i.depth === 1);
  const two = [...res.nodes].filter(([, i]) => i.depth === 2);
  const beyond = [...res.nodes].some(([, i]) => i.depth > 2);
  return (
    <>
      <p className="muted">{direction === "impactados" ? T.graph.analysisImpact : T.graph.analysisDeps}</p>
      <h3>{T.graph.direct(one.length)}</h3>
      {one.length ? (
        <ul className="relations">
          {one.map(([id, i]) => (
            <li key={id}>
              <NodeButton id={id} /> <EdgePhrase edge={i.edge} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{T.graph.noneM}</p>
      )}
      <h3>{T.graph.atTwo(two.length)}</h3>
      {two.length ? (
        <ul className="relations">
          {two.map(([id, i]) => (
            <li key={id}>
              <NodeButton id={id} /> <span className="muted">{T.graph.via(idx.nodes.get(i.pred)?.title ?? i.pred)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{T.graph.noneM}</p>
      )}
      {beyond && <p className="muted">{T.graph.beyond}</p>}
      <button type="button" onClick={() => actions.impact(node.id, direction)}>
        <Icon name={direction === "impactados" ? "pulso" : "garfo"} /> {T.graph.seeInGraph}
      </button>
    </>
  );
}

// ------------------------------------------------------------------ relação, agregada, grupo

function EdgeDetails({ edge }: { edge: Edge }) {
  const { idx, project, engine } = useGraph();
  const st = idx.status.get(edge.id) ?? edge.cycle.status;
  const cat = categoryOf(edge.type);
  // grafo-conhecimento/confianca#natureza-da-relacao: a sugestão é lida, tracejada no palco e nunca vira relação
  const sug = useSuggestion(project, edge.id);
  const suggestion = sug?.suggestion ?? null;
  useEffect(() => {
    if (!engine) return;
    engine.showSuggestion(suggestion ? { edge: edge.id, label: T.confidence.suggestion(relationLabel(suggestion.type), suggestion.confidence) } : null);
    return () => engine.showSuggestion(null);
  }, [engine, edge.id, suggestion]);
  return (
    <article className="detalhe-no">
      <header>
        <HistoryNav />
        <div className="chips">
          <span className="chip">{T.graph.relationKind}</span>
          <span className="chip" style={{ "--c": `var(${CATEGORY_TOKEN[cat]})` } as CSSProperties}>
            {T.graph.category(T.graph.categories[cat])}
          </span>
          <StatusChip status={st} />
          <RecordedBadge edge={edge} />
          <ValidityBadge item={edge} compact />
        </div>
        <h2>
          <NodeButton id={edge.from} /> → {relationLabel(edge.type)} → <NodeButton id={edge.to} />
        </h2>
        <CanvasAI project={project} selection={[edge.from,edge.to]} edges={[edge]} />
        <code className="id">{edge.id}</code>
        <WriteOnly>
          <div className="acoes-edicao">
            <button type="button" onClick={() => requestEdit({ entity: "edges", id: edge.id })}>
              <Icon name="lapis" /> {T.graph.editEdge}
            </button>
          </div>
        </WriteOnly>
      </header>
      {edge.description && <p className="summary">{edge.description}</p>}
      <p className="muted">{T.graph.proximityValue(edge.proximity)}</p>
      {suggestion && <SuggestionChip suggestion={suggestion} />}
      {sug?.failed && <p className="muted">{T.confidence.suggestionFailed}</p>}
      <ReviewFacts item={edge} sourcesId={`fontes-${edge.id}`} />
      <ReviewBlock item={edge} nature="edge" status={st} />
      {edge.sources.length > 0 && (
        <section id={`fontes-${edge.id}`} tabIndex={-1}>
          <h3>{T.graph.edgeSources}</h3>
          <SourceList project={project} item={edge.id} sources={edge.sources} />
        </section>
      )}
      <Lifecycle item={edge} />
    </article>
  );
}

function AggregatedDetails({ id }: { id: string }) {
  const { view, idx, actions } = useGraph();
  const agg = view.edges.find((e) => e.id === id)!.aggregated!;
  const label = (g: string) => view.groups.get(g)?.label ?? idx.nodes.get(g)?.title ?? g;
  return (
    <article className="detalhe-no">
      <header>
        <div className="chips">
          <span className="chip">{T.graph.aggregatedKind}</span>
        </div>
        <h2>
          {label(agg.from)} → {label(agg.to)}
        </h2>
      </header>
      <p className="summary">{T.graph.aggregatedSummary(agg.real.length)}</p>
      <ul className="relations">
        {agg.real.map((eid) => {
          const e = idx.edges.get(eid);
          if (!e) return null;
          return (
            <li key={eid}>
              <NodeButton id={e.from} />{" "}
              <button type="button" className="link" onClick={() => actions.selectId(eid, { keepMode: true })}>
                → {relationLabel(e.type)} →
              </button>{" "}
              <NodeButton id={e.to} />
            </li>
          );
        })}
      </ul>
    </article>
  );
}

function GroupDetails({ id }: { id: string }) {
  const { view, actions, state } = useGraph();
  const g = view.groups.get(id)!;
  const collapsed = state.collapsedGroups.includes(id);
  return (
    <article className="detalhe-no">
      <header>
        <div className="chips">
          <span className="chip">{T.graph.groupKind}</span>
        </div>
        <h2>{g.label}</h2>
      </header>
      <p className="summary">{T.graph.groupSummary(g.members.length)}</p>
      <button type="button" onClick={() => actions.toggleGroup(id)}>
        <Icon name="camadas" /> {T.graph.groupToggle(collapsed)}
      </button>
      <ul className="relations">
        {g.members.slice(0, 60).map((m) => (
          <li key={m}>
            <NodeButton id={m} />
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * Validade (status e motivo), confiança (consolidação), fonte, última e próxima revisão em linhas separadas, em texto
 * (GRA-05): vencer o prazo, ficar suspeito e ter pouca consolidação são coisas diferentes.
 */
function ReviewFacts({ item, sourcesId }: { item: Node | Edge; sourcesId: string }) {
  const { idx } = useGraph();
  const headingId = useId();
  const c = item.cycle;
  const st = idx.status.get(item.id) ?? c.status;
  const last = [...c.history].sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1);
  const overdue = +new Date(c.nextReviewAt) <= Date.now();
  const seeSources = () => {
    const el = document.getElementById(sourcesId);
    el?.scrollIntoView({ block: "start" });
    (el?.querySelector<HTMLElement>("a, button") ?? el)?.focus();
  };
  return (
    <section className="fatos-revisao" aria-labelledby={headingId}>
      <h3 id={headingId}>{T.trust.heading}</h3>
      <dl className="facts">
        <dt>{T.trust.validity}</dt>
        <dd>
          <span className={`validade st-${st}`}>{T.trust.validityText[st] ?? st}</span>
          {st === "suspect" && <SuspicionReasons suspicion={suspicionOf(c)} neighbor={(id) => <NodeButton id={id} />} />}
        </dd>
        <dt>{T.confidence.period}</dt>
        <dd data-periodo>
          <ValidityBadge item={item} />
        </dd>
        {"from" in item && (
          <>
            <dt>{T.confidence.recorded}</dt>
            <dd>
              <RecordedBadge edge={item} />
            </dd>
          </>
        )}
        <dt>{T.trust.confidence}</dt>
        <dd>
          {T.trust.confidenceText(c.level, c.stableStreak, c.reviews)}
          <span className="muted dica-fato">{T.trust.confidenceHint}</span>
        </dd>
        <dt>{T.trust.source}</dt>
        <dd>
          {T.trust.sourcesCount(item.sources.length)}
          {item.sources.length > 0 && (
            <>
              {" "}
              <button type="button" className="link" onClick={seeSources}>
                {T.trust.seeSources}
              </button>
            </>
          )}
        </dd>
        <dt>{T.trust.lastReview}</dt>
        <dd>{T.trust.lastReviewText(when(c.validatedAt), last?.by ?? undefined)}</dd>
        <dt>{T.trust.nextReview}</dt>
        <dd className={overdue ? "prazo-vencido" : undefined}>{T.trust.nextReviewText(when(c.nextReviewAt), ago(c.nextReviewAt), overdue)}
          {c.renewedAt && <span className="muted dica-fato">{T.trust.renewedText(when(c.renewedAt))}</span>}
        </dd>
      </dl>
    </section>
  );
}

/** GOV-01: decisão de revisão com o comando da CLI e o caminho para a fila, onde a posição é preservada. */
function ReviewBlock({ item, nature, status }: { item: Node | Edge; nature: "node" | "edge"; status: string }) {
  const { project } = useGraph();
  // revisado aqui, o item sai da fila mas a confirmação continua à vista
  const confirmed = justReviewed(project, item);
  if (!confirmed && status !== "expired" && status !== "suspect") return null;
  return (
    <div id={`revisao-${item.id}`} tabIndex={-1} className={confirmed ? "revalidar" : "warn revalidar"}>
      {!confirmed && <p>{T.graph.revalidateWarn}</p>}
      <ReviewHandoff project={project} item={item} nature={nature} showReasons={false} />
      {!confirmed && <a href={href(project, "pending", undefined, { rev: item.id })}>{T.graph.openInQueue}</a>}
    </div>
  );
}

function Lifecycle({ item }: { item: Node | Edge }) {
  const c = item.cycle;
  return (
    <section>
      <h3>{T.panel.lifecycle}</h3>
      <dl className="facts">
        <dt>{T.panel.created}</dt>
        <dd>
          {when(c.createdAt)} {T.ui.by(item.provenance.createdBy)}
        </dd>
        {item.provenance.updatedAt && (
          <>
            <dt>{T.panel.updated}</dt>
            <dd>
              {when(item.provenance.updatedAt)} {T.ui.by(item.provenance.updatedBy)}
            </dd>
          </>
        )}
      </dl>
      {c.history.length > 0 && (
        <ol className="history" aria-label={T.panel.history}>
          {c.history
            .slice()
            .reverse()
            .map((h, i) => (
              <li key={i}>
                <span className="chip small">{historyLabel(h.result)}</span> {when(h.at)} {h.by && <span className="muted">{T.ui.by(h.by)}</span>}
                {h.note && <div className="muted">{h.note}</div>}
              </li>
            ))}
        </ol>
      )}
    </section>
  );
}


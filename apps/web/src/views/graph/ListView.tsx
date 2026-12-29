import { FirstSteps } from "../../components/FirstSteps";
import { BasketCheck } from "./Investigation";
// Alternativa textual ao mapa (GRA-04): os mesmos nós e relações que o palco mostra (o recorte atual, com os itens
// trazidos pela seleção, pelo modo ou pelo canvas), como listas de botões. Escolher um item seleciona o mesmo id do
// mapa, então alternar entre Mapa e Lista mantém a seleção; "Abrir detalhes" leva o foco ao inspector (ou à folha
// Detalhes no celular), onde estão as fontes. Tipo, status, relação e fontes aparecem em texto, não só em cor.
import { useEffect, useRef, useState } from "react";
import type { Edge, Node } from "../../api";
import { plural, relationLabel, statusLabel, T, typeLabel } from "../../i18n";
import { useGraph } from "./context";
import { categoryOf } from "./model";

const PAGE = 50;
const byTitle = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" });

export function GraphList() {
  const { view, idx, state, impact, path, forcedOutside, search, canvases, canvasNodes, actions, work } = useGraph();
  const inWork = (id: string) => !!work && !work.focus.all && work.focus.nodes.has(id);
  const title = (id: string) => idx.nodes.get(id)?.title ?? id;
  const nodes = view.ids.map((id) => idx.nodes.get(id)).filter((n): n is Node => !!n).sort((a, b) => byTitle(a.title, b.title));
  const edges = [...view.realEdges].sort((a, b) => byTitle(title(a.from), title(b.from)) || byTitle(relationLabel(a.type), relationLabel(b.type)) || byTitle(title(a.to), title(b.to)));
  const [limit, setLimit] = useState({ nodes: PAGE, edges: PAGE });
  // a seleção nunca fica escondida pela paginação: a página cresce até ela
  const selNode = nodes.findIndex((n) => n.id === state.sel);
  const selEdge = edges.findIndex((e) => e.id === state.sel);
  const shownNodes = Math.max(limit.nodes, selNode + 1);
  const shownEdges = Math.max(limit.edges, selEdge + 1);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [state.sel]);

  const searchIds = new Set(search.hits.map((h) => h.id));
  const openCanvas = canvases.find((c) => c.id === state.canvas);
  const canvasIds = new Set(openCanvas ? canvasNodes(openCanvas) : []);
  const pathIds = new Set(path?.kind ? path.nodes : []);
  const pathEdges = new Set(path?.kind ? path.steps.map((s) => s.edge.id) : []);
  const marks = (id: string) => {
    const out: string[] = [];
    if (impact?.root === id) out.push(T.graph.listMarks.origin);
    const hit = impact?.nodes.get(id);
    if (hit) out.push(hit.depth === 1 ? T.graph.listMarks.direct : T.graph.listMarks.transitive(hit.depth));
    if (pathIds.has(id)) out.push(T.graph.listMarks.path);
    if (searchIds.has(id)) out.push(T.graph.listMarks.search);
    if (canvasIds.has(id)) out.push(T.graph.listMarks.canvas);
    if (forcedOutside.has(id)) out.push(T.graph.listMarks.forced);
    if (inWork(id)) out.push(T.graph.listMarks.work);
    return out;
  };
  const select = (id: string) => actions.selectId(id, { keepMode: true });

  if (!idx.graph.nodes.length) {
    return (
      <div ref={box} className="grafo-lista">
        <FirstSteps />
      </div>
    );
  }
  return (
    <div ref={box} className="grafo-lista" role="region" aria-labelledby="g-lista-titulo">
      <h2 id="g-lista-titulo" className="vh">{T.graph.listTitle}</h2>
      <p className="lista-resumo" aria-live="polite">
        {T.graph.listSummary(nodes.length, edges.length)}
        {view.hidden.size > 0 && <> {T.graph.listHidden(view.hidden.size)}</>}
      </p>
      <section aria-labelledby="g-lista-nos">
        <h3 id="g-lista-nos">{T.graph.listNodes(nodes.length)}</h3>
        {nodes.length ? (
          <ul className="lista-grafo">
            {nodes.slice(0, shownNodes).map((n) => {
              const current = n.id === state.sel;
              const st = idx.status.get(n.id) ?? "active";
              const extra = marks(n.id);
              return (
                <li key={n.id} className={current ? "atual" : ""} data-trabalho={inWork(n.id) ? "1" : undefined}>
                  <BasketCheck id={n.id} label={n.title} />
                  <button type="button" className="item-grafo" aria-current={current ? "true" : undefined} onClick={() => select(n.id)}>
                    <span className="tit">{n.title}</span>
                    <span className="meta">
                      {[typeLabel(n.type), statusLabel(st), idx.domainName(n.domain), T.graph.hoverRelations(idx.degree.get(n.id) ?? 0), T.graph.listSources(n.sources.length)].join(" · ")}
                    </span>
                    {extra.length > 0 && <span className="marcas-item">{extra.join(" · ")}</span>}
                  </button>
                  {current && <DetailsButton label={n.title} />}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">{T.graph.listNoNodes}</p>
        )}
        <More shown={shownNodes} total={nodes.length} onMore={() => setLimit((l) => ({ ...l, nodes: shownNodes + PAGE }))} />
      </section>
      <section aria-labelledby="g-lista-rel">
        <h3 id="g-lista-rel">{T.graph.listEdges(edges.length)}</h3>
        {edges.length ? (
          <ul className="lista-grafo">
            {edges.slice(0, shownEdges).map((e) => (
              <EdgeItem key={e.id} edge={e} current={e.id === state.sel} onPath={pathEdges.has(e.id)} onSelect={() => select(e.id)} />
            ))}
          </ul>
        ) : (
          <p className="muted">{T.graph.listNoEdges}</p>
        )}
        <More shown={shownEdges} total={edges.length} onMore={() => setLimit((l) => ({ ...l, edges: shownEdges + PAGE }))} />
      </section>
    </div>
  );
}

function EdgeItem({ edge, current, onPath, onSelect }: { edge: Edge; current: boolean; onPath: boolean; onSelect: () => void }) {
  const { idx } = useGraph();
  const title = (id: string) => idx.nodes.get(id)?.title ?? id;
  const st = idx.status.get(edge.id) ?? edge.cycle.status;
  const phrase = `${title(edge.from)} → ${relationLabel(edge.type)} → ${title(edge.to)}`;
  return (
    <li className={current ? "atual" : ""}>
      <button type="button" className="item-grafo" aria-current={current ? "true" : undefined} onClick={onSelect}>
        <span className="tit">{phrase}</span>
        <span className="meta">
          {[T.graph.category(T.graph.categories[categoryOf(edge.type)]), statusLabel(st), plural(edge.sources.length, "fonte", "fontes")].join(" · ")}
        </span>
        {onPath && <span className="marcas-item">{T.graph.listMarks.path}</span>}
      </button>
      {current && <DetailsButton label={phrase} />}
    </li>
  );
}

function DetailsButton({ label }: { label: string }) {
  const { actions } = useGraph();
  return (
    <button type="button" className="link abrir-detalhes" onClick={(e) => actions.openDetails(e.currentTarget)} aria-label={T.graph.listOpenDetails(label)}>
      {T.graph.listOpenDetailsShort}
    </button>
  );
}

function More({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <p className="lista-mais">
      {T.graph.listShowing(shown, total)}{" "}
      <button type="button" onClick={onMore}>
        {T.graph.listMore(Math.min(PAGE, total - shown))}
      </button>
    </p>
  );
}

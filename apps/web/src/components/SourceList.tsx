// Fonte de um nó ou relação com o trecho citado sob demanda (rota /source): usada pelo Inspector do Grafo e pela
// prévia do objeto (visualizador/selecao). A fonte local mostra o estado (confere, movida, alterada…), as linhas
// citadas destacadas e os atalhos para o editor ou o repositório remoto.
import { useState } from "react";
import { api, type Source, type SourcePreview } from "../api";
import { useQuery } from "../data";
import { sourceKindLabel, T } from "../i18n";
import { sourceText } from "./common";
import { Failure } from "./ui";

/** Linhas citadas pela fonte; na movida, onde elas estão agora. */
function isCited(n: number, preview: SourcePreview, source: Source) {
  const lines = preview.state === "movida" ? preview.currentLines : source.lines;
  return !!lines && n >= lines[0] && n <= lines[1];
}

export function SourceItem({ project, item, index, source }: { project: string; item: string; index: number; source: Source }) {
  const [open, setOpen] = useState(false);
  const local = !source.url && !!source.path;
  const res = useQuery(open ? ["source", project, item, index] : null, () => api.source(project, item, index));
  const lines = source.lines ? `:${source.lines[0]}-${source.lines[1]}` : "";
  return (
    <li className="source">
      <span className="chip small">{sourceKindLabel(source.kind)}</span>{" "}
      {source.url ? (
        <a href={source.url} target="_blank" rel="noreferrer noopener">
          {source.url}
        </a>
      ) : (
        <code>
          {sourceText(source)}
          {lines}
        </code>
      )}
      {source.uncommitted && <span className="muted"> {T.panel.uncommitted}</span>}
      {local && (
        <button type="button" className="link ver-trecho" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? T.graph.hideExcerpt : T.graph.showExcerpt}
        </button>
      )}
      {open &&
        (res.loading ? (
          <p className="muted">{T.graph.excerptLoading}</p>
        ) : res.error ? (
          <Failure error={res.error} retry={res.reload} />
        ) : res.data ? (
          <div className="trecho">
            <p>
              <span className={`chip small estado-fonte ${res.data.state}`}>{T.graph.sourceState[res.data.state] ?? res.data.state}</span>
              {res.data.currentLines && <span className="muted"> {T.graph.sourceMoved(res.data.currentLines[0], res.data.currentLines[1])}</span>}
              {res.data.editor && (
                <a className="link" href={res.data.editor}>
                  {" "}
                  {T.graph.openEditor}
                </a>
              )}
              {res.data.remote && (
                <a className="link" href={res.data.remote} target="_blank" rel="noreferrer noopener">
                  {" "}
                  {T.graph.openRemote}
                </a>
              )}
            </p>
            {res.data.excerpt && (
              <pre aria-label={T.graph.excerptOf(sourceText(source))}>
                {res.data.excerpt.map((l) => (
                  <code key={l.n} className={isCited(l.n, res.data!, source) ? "citada" : undefined}>
                    <span className="n">{l.n}</span> {l.text}
                    {"\n"}
                  </code>
                ))}
              </pre>
            )}
          </div>
        ) : null)}
    </li>
  );
}

/** A partir daqui a lista de fontes é agrupada por repositório. */
const GROUPED = 8;

/** As fontes de um item, cada uma com o trecho sob demanda; muitas ficam recolhidas por repositório. */
export function SourceList({ project, item, sources }: { project: string; item: string; sources: Source[] }) {
  if (sources.length >= GROUPED) {
    const groups = new Map<string, number[]>();
    sources.forEach((s, i) => {
      const name = s.repo?.split("/").pop() || (s.url ? T.marks.links : T.marks.otherSources);
      groups.set(name, [...(groups.get(name) ?? []), i]);
    });
    if (groups.size < sources.length)
      return (
        <div className="fontes-grupos">
          {[...groups].map(([name, indexes]) => (
            <details key={name} open={groups.size === 1}>
              <summary>
                {name} <span className="muted">· {T.marks.sourceCount(indexes.length)}</span>
              </summary>
              <ul className="sources">
                {indexes.map((i) => (
                  <SourceItem key={i} project={project} item={item} index={i} source={sources[i]} />
                ))}
              </ul>
            </details>
          ))}
        </div>
      );
  }
  return (
    <ul className="sources">
      {sources.map((s, i) => (
        <SourceItem key={i} project={project} item={item} index={i} source={s} />
      ))}
    </ul>
  );
}

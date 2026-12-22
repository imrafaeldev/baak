// Interseções no Roadmap (changes#intersecao-no-roadmap): Changes abertas com delta no mesmo requisito, pela mesma regra
// estrutural do `baak_change_conflicts`. A faixa liga os cartões pelo requisito e "Comparar" abre os deltas lado a lado, com
// o estado e a revisão de cada Change; a comparação fica na URL (`?comparar=<capacidade#requisito>`).
import type { RoadmapIntersection } from "../../api";
import { changeStateLabel, T } from "../../i18n";
import { href, setParams, useUrlParam } from "../../router";
import { plainTitle, shortId } from "./model";

import { Investigate } from "../../components/Investigate";
export function Intersections({ project, items }: { project: string; items: RoadmapIntersection[] }) {
  const R = T.roadmap;
  const [comparing] = useUrlParam("comparar");
  if (!items.length) return null;
  const open = items.find((x) => x.requirement === comparing);
  return (
    <section className="rm-intersecoes" aria-labelledby="rm-intersecoes-t" data-total={items.length}>
      <h2 id="rm-intersecoes-t">{R.intersections}</h2>
      <p className="muted">{R.intersectionsHint}</p>
      <ul>
        {items.map((x) => (
          <li key={x.requirement} data-requisito={x.requirement} data-changes={x.changes.map((c) => c.id).join(" ")}>
            <code>{x.requirement}</code>{" "}
            <span className="rm-int-changes">
              {x.changes.map((c, i) => (
                <span key={c.id}>
                  {i > 0 && " ⇄ "}
                  <a href={href(project, "roadmap", undefined, { m: c.id })}>{shortId(c.id)}</a>
                </span>
              ))}
            </span>{" "}
            <button
              type="button"
              className="link"
              aria-pressed={comparing === x.requirement}
              onClick={() => setParams({ comparar: comparing === x.requirement ? undefined : x.requirement })}
            >
              {comparing === x.requirement ? R.closeCompare : R.compare}
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <div className="rm-comparacao" data-requisito={open.requirement} role="region" aria-label={R.compareTitle(open.requirement)}>
          <h3>{R.compareTitle(open.requirement)}</h3>
          <Investigate project={project} context={JSON.stringify(open)}/>
          <div className="rm-comparacao-colunas" style={{ gridTemplateColumns: `repeat(${open.changes.length}, minmax(0, 1fr))` }}>
            {open.changes.map((c) => (
              <article key={c.id} data-change={c.id} data-estado={c.state}>
                <h4>
                  <a href={href(project, "changes", c.id)}>{plainTitle(c.title)}</a>
                </h4>
                <p className="rm-det-meta">
                  <span className="rm-estado">{changeStateLabel(c.state)}</span> {R.deltaOf(c.operation, c.revision)}
                </p>
                {c.name && <p><strong>{c.name}</strong></p>}
                {c.statement && <p className="rm-enunciado">{c.statement}</p>}
                {!!c.scenarios?.length && (
                  <>
                    <h5>{R.scenarios}</h5>
                    <ul>
                      {c.scenarios.map((s) => (
                        <li key={s.id} data-cenario={s.id}>
                          <strong>{s.nome ?? s.id}</strong>
                          {s.passos?.length ? <span className="muted"> — {s.passos.join(" · ")}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

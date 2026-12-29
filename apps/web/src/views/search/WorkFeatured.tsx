// Destaque de um ID exato de Trabalho ou Change (busca/transversal): o que pertence a ele, agrupado e contado —
// Changes, requisitos, Canvas, decisões e evidências —, com link para cada item e para a página do Trabalho/Change.
import type { WorkFeatured as Featured, WorkGroup } from "../../api";
import { Icon } from "../../components/Icon";
import { changeStateLabel, T } from "../../i18n";
import { href, legacyHref, nodeHref } from "../../router";
import { governanceHref, NATURE_ICON } from "./Results";

const S = T.search;
const GROUPS: WorkGroup[] = ["changes", "requirements", "canvases", "decisions", "evidence"];

function itemHref(project: string, group: WorkGroup, item: Featured["groups"][WorkGroup][number]): string {
  if (group === "canvases") return href(project, "canvas", item.id);
  if (group === "decisions") return nodeHref(project, item.id);
  if (group === "changes") return href(project, "changes", item.id);
  return item.link ? legacyHref(project, item.link) : href(project, "changes");
}

export function WorkFeatured({ project, featured: f }: { project: string; featured: Featured }) {
  const open = governanceHref(project, { nature: f.nature, id: f.id });
  return (
    <aside className="pb-destaque pb-destaque-trabalho" aria-label={S.workFeatured[f.nature]} data-id={f.id} data-natureza={f.nature}>
      <p className="pb-dest-ordem">{S.first}</p>
      <div className="pb-dest-topo">
        <Icon name={NATURE_ICON[f.nature] ?? "documento"} className="ico pb-dest-ico" />
        <div>
          <h2 className="pb-dest-titulo">
            <a href={open}>{f.title}</a>
          </h2>
          <div className="pb-dest-meta">
            <span>{S.workFeatured[f.nature]}</span> · <code>{f.id}</code>
            {f.state && <> · <span>{f.nature === "change" ? changeStateLabel(f.state) : (T.tasks.state[f.state] ?? f.state)}</span></>}
          </div>
        </div>
      </div>
      <dl className="pb-trabalho-contagens" aria-label={S.workCounts}>
        {GROUPS.map((g) => (
          <div key={g} data-grupo={g}>
            <dt>{S.workGroups[g]}</dt>
            <dd>{f.counts[g] ?? 0}</dd>
          </div>
        ))}
      </dl>
      {GROUPS.filter((g) => f.groups[g]?.length).map((g) => (
        <section key={g} className="pb-trabalho-grupo" data-grupo={g}>
          <h3 className="pb-sub">{S.workGroups[g]} ({f.counts[g]})</h3>
          <ul>
            {f.groups[g].map((item) => (
              <li key={item.id}>
                <a className="pb-link" href={itemHref(project, g, item)}>{item.title || item.id}</a>
                {item.state && <span className="muted"> · {g === "changes" ? changeStateLabel(item.state) : item.state}</span>}
              </li>
            ))}
            {f.counts[g] > f.groups[g].length && <li className="muted">{S.workMore(f.counts[g] - f.groups[g].length)}</li>}
          </ul>
        </section>
      ))}
      <p className="pb-dest-acoes">
        <a className="botao primario" href={open}>{S.workOpen[f.nature]}</a>
      </p>
    </aside>
  );
}

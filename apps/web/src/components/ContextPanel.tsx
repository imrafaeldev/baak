// Painel contextual (visualizador/painel-contextual): o mesmo painel no Grafo, no Canvas, nas Specs e na Change, com
// quem cita o objeto aberto — Trabalhos, Changes, requisitos, Canvas e evidências —, por grupo e com contagem, link e
// via de cada item. Só leitura: uma consulta a `/references` por alvo (cache de `useApi`). Com Trabalho ativo, os itens
// dele vêm primeiro e marcados (o relatório é o mesmo que a barra do Trabalho já leu) e o painel mostra a instrução de
// CLI para vincular o alvo. Falha ou offline: a tela continua e o painel oferece tentar de novo.
import { CanvasState, useCanvasMap } from "./CanvasState";
import { useMemo } from "react";
import { api, type ReferenceGroup, type ReferenceItem, type ReferenceKind, type TaskReport } from "../api";
import { useApi, useQuery } from "../data";
import { changeStateLabel, fmt, T } from "../i18n";
import { useMobile } from "../layers";
import { href, nodeHref, useActiveWork } from "../router";
import { Icon, type IconName } from "./Icon";
import { CopyButton } from "./ui";

const C = T.context;
const GROUPS: ReferenceGroup[] = ["tasks", "changes", "requirements", "canvases", "evidence"];
const GROUP_ICON: Record<ReferenceGroup, IconName> = { tasks: "confere", changes: "garfo", requirements: "balanca", canvases: "documento", evidence: "mira" };

/** O item pertence ao Trabalho ativo: é ele, uma Change dele, um Canvas dele, ou vem de uma Change/spec dele. */
export function belongsToWork(report: TaskReport | undefined, work: string | undefined, item: ReferenceItem): boolean {
  if (!report || !work) return false;
  const changes = new Set(report.changes.map((c) => c.id));
  switch (item.kind) {
    case "task":
      return item.id === work;
    case "change":
      return changes.has(item.id);
    case "canvas":
      return report.canvases.some((c) => c.id === item.id);
    case "requirement":
      return !!item.capability && report.specs.some((s) => s.capability === item.capability);
    case "evidence":
      return !!item.change && changes.has(item.change);
  }
  return false;
}

function itemHref(project: string, item: ReferenceItem): string {
  switch (item.kind) {
    case "canvas":
      return href(project, "canvas", item.id);
    case "change":
      return href(project, "changes", item.id);
    case "task":
      return href(project, "tasks", item.id);
    case "requirement": {
      const [cap, req] = item.id.split("#");
      return href(project, "specs", cap, { req });
    }
    case "evidence":
      return href(project, "changes", item.change ?? "");
  }
  return href(project);
}

/** Instrução de CLI para vincular o alvo ao Trabalho ativo (o painel não escreve). */
function linkCommand(work: string, kind: ReferenceKind, id: string): string | undefined {
  const flag = kind === "node" ? "--node" : kind === "canvas" ? "--canvas" : kind === "change" ? "--change" : kind === "capability" ? "--spec" : kind === "requirement" ? "--spec" : undefined;
  if (!flag) return undefined;
  const target = kind === "requirement" ? id.split("#")[0] : id;
  return `baak task link ${work} ${flag} ${target}`;
}

export function ContextPanel({ project, id, kind, inGraph = false, listed = false }: {
  project: string;
  id: string;
  kind: ReferenceKind;
  inGraph?: boolean;
  /** a tela já lista os canvases deste objeto: aqui eles não se repetem */
  listed?: boolean;
}) {
  const mobile = useMobile();
  const refs = useApi("references", project, id, kind);
  const work = useActiveWork(project)?.id;
  // mesma chave de `useApi("task", …)`: a barra do Trabalho e este painel compartilham a leitura
  const report = useQuery(work ? ["task", project, work] : null, () => api.task(project, work!));
  const groups = useMemo(() => {
    const data = refs.data;
    if (!data) return [];
    return GROUPS.filter((g) => !(listed && g === "canvases")).map((g) => {
      const items = (data[g] ?? []).map((item) => ({ item, mine: belongsToWork(report.data, work, item) }));
      // os do Trabalho ativo primeiro, a ordem do motor no resto
      items.sort((a, b) => Number(b.mine) - Number(a.mine));
      return { group: g, items, count: data.counts?.[g] ?? items.length };
    });
  }, [refs.data, report.data, work, listed]);
  const canvases = useCanvasMap(project, groups.some((g) => g.group === "canvases" && g.items.length > 0));
  const above = listed && !!refs.data && (refs.data.counts?.canvases ?? refs.data.canvases?.length ?? 0) > 0;
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const linked = groups.some((g) => g.items.some((i) => i.mine && i.item.kind === "task"));
  const command = work && !linked ? linkCommand(work, kind, id) : undefined;
  return (
    <details className="painel-contexto" open={!mobile || undefined} data-alvo={id} data-tipo={kind} aria-label={C.label(id)}>
      <summary>
        <Icon name="elo" />
        <span>{above ? C.titleMore : C.title}</span>
        {refs.data && <span className="pc-total">{fmt(total)}</span>}
      </summary>
      {refs.error ? (
        <div className="pc-falha" role="status">
          <p>{C.failed}</p>
          <button type="button" onClick={() => void refs.reload()}>{T.ui.retry}</button>
        </div>
      ) : !refs.data ? (
        <p className="muted pc-carregando">{C.loading}</p>
      ) : (
        <>
          {total === 0 && <p className="muted pc-vazio">{above ? C.emptyMore : C.empty}</p>}
          {groups.filter((g) => g.count > 0).map(({ group, items, count }) => (
            <section key={group} className="pc-grupo" data-grupo={group}>
              <h3>
                <Icon name={GROUP_ICON[group]} />
                {C.groups[group]} <span className="pc-n">{fmt(count)}</span>
              </h3>
              <ul>
                {items.map(({ item, mine }) => (
                  <li key={`${item.kind}:${item.id}:${item.via}`} data-id={item.id} data-trabalho={mine || undefined}>
                    <a href={itemHref(project, item)}>{item.title || item.id}</a>
                    {mine && <span className="chip small pc-meu">{C.inWork}</span>}
                    {item.kind === "canvas" && <> <CanvasState entry={canvases.get(item.id)} quiet /></>}
                    {item.state && item.kind !== "canvas" && <span className="muted"> · {item.kind === "change" ? changeStateLabel(item.state) : (T.tasks.state[item.state] ?? item.state)}</span>}
                    {item.kind === "evidence" && item.revision != null && (
                      <span className="muted" data-atual={item.current === false ? "nao" : "sim"}>
                        {" "}· {T.selection.evidenceLine("", item.revision, item.environment ?? "?").replace(/^ · /, "")}
                        {item.current === false && <> · {T.selection.stale}</>}
                      </span>
                    )}
                    <span className="pc-via">{C.via[item.via] ?? item.via}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {refs.data.gaps.length > 0 && <p className="muted pc-lacunas">{C.gaps(refs.data.gaps.length)}</p>}
        </>
      )}
      <div className="pc-acoes">
        {kind === "node" && !inGraph && <a href={nodeHref(project, id)}><Icon name="rede" />{C.openGraph}</a>}
        {command && (
          <p className="pc-vincular">
            <span>{C.linkHint(work!)}</span>
            <code>{command}</code>
            <CopyButton label={C.copy} text={command} />
          </p>
        )}
      </div>
    </details>
  );
}

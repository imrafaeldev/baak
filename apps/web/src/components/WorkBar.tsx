// Barra do Trabalho ativo (visualizador/trabalho-ativo): em todas as telas do projeto, mostra o Trabalho em que a
// pessoa está, o estado das Changes vinculadas e a saída explícita. O contexto vem de `activeWork` (o `w` da URL
// primeiro, depois o guardado no navegador); o relatório do Trabalho é lido uma vez por troca (cache de `useApi`).
import type { TaskReport } from "../api";
import { useApi } from "../data";
import { changeStateLabel, T } from "../i18n";
import { href, leaveWork, useActiveWork } from "../router";
import { Icon } from "./Icon";
import { announce } from "./ui";
import { setShowAll, type WorkFocus } from "../workScope";

const W = T.work;
const ORDER = ["em-implementacao", "proposta", "concluida", "cancelada"];

export function WorkBar({ project }: { project: string }) {
  const work = useActiveWork(project);
  if (!work) return null;
  return <Bar key={work.id} project={project} id={work.id} shared={work.shared} />;
}

/** Contagem das Changes vinculadas por estado, na ordem do ciclo (as que não existem mais ficam de fora). */
export function changesByState(report: Pick<TaskReport, "changes">): { state: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const c of report.changes) if (c.exists !== false && c.state) counts.set(c.state, (counts.get(c.state) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)).map(([state, n]) => ({ state, n }));
}

function Bar({ project, id, shared }: { project: string; id: string; shared: boolean }) {
  const report = useApi("task", project, id);
  const r = report.data;
  const states = r ? changesByState(r) : [];
  return (
    <section className="trabalho-ativo" aria-label={W.region} data-work={id} data-shared={shared || undefined}>
      <span className="ta-rotulo"><Icon name="confere" />{W.label}</span>
      <a className="ta-id" href={href(project, "tasks", id)} aria-label={W.open(id)}>{id}</a>
      {shared && <span className="ta-link" title={W.sharedTitle}>{W.shared}</span>}
      {r?.record?.state === "closed" && <span className="ta-encerrado">{W.closed}</span>}
      <span className="ta-changes" aria-label={W.changesLabel}>
        {r ? (
          states.length ? states.map((s) => (
            <span key={s.state} className="ta-estado" data-state={s.state}>
              <Icon name="garfo" />{changeStateLabel(s.state)} <b>{s.n}</b>
            </span>
          )) : <span className="muted">{W.noChanges}</span>
        ) : report.error ? <span className="muted">{W.failed}</span> : <span className="muted">{W.loading}</span>}
      </span>
      <button type="button" className="ta-sair" aria-label={W.leaveLabel(id)} onClick={() => {
        leaveWork(project);
        announce(W.left);
      }}>
        {W.leave}
      </button>
    </section>
  );
}

/**
 * Aviso do foco no Trabalho ativo (visualizador/foco-no-trabalho): o que a tela mostra do Trabalho, quanto ficou de
 * fora e o "Ver tudo"; com o projeto inteiro à vista, volta ao foco. `kept` e `left` contam o que a tela filtra ou
 * esmaece; `graph` troca o texto para o destaque do Grafo (o restante esmaece, não some).
 */
export function WorkFocusNotice({ focus, screen, kept, left, graph, near }: {
  focus: WorkFocus;
  screen: string;
  kept: number;
  left: number;
  graph?: boolean;
  /** o resto à vista são os vizinhos do Trabalho, não o projeto */
  near?: boolean;
}) {
  const text = focus.all
    ? W.allShown(focus.work)
    : !focus.scope
      ? W.focusLoading
      : kept === 0
        ? W.focusNone(focus.work)
        : graph
          ? `${W.focusGraph(focus.work, kept)}${near ? (left ? ` · ${W.linked(left)}` : "") : ` · ${W.faded(left)}`}`
          : `${W.focus(focus.work, kept, kept + left)} · ${W.outside(left)}`;
  return (
    <div className="foco-trabalho" role="group" aria-label={W.focusRegion} data-tela={screen} data-work={focus.work} data-tudo={focus.all ? "1" : "0"}>
      <Icon name="confere" />
      <span className="ft-texto" aria-live="polite">{text}</span>
      {focus.all ? (
        <button type="button" className="botao ft-foco" onClick={() => setShowAll(false)}>
          {W.focusAgain}
        </button>
      ) : (
        <button type="button" className="botao ft-tudo" onClick={() => setShowAll(true)} disabled={!focus.scope}>
          {W.showAll}
        </button>
      )}
    </div>
  );
}

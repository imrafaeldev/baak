// Peças da tela Trabalhos: contadores, selo de estado e os cartões de nó, canvas, spec e Change da página do Trabalho.
import { CanvasState, CanvasVersion } from "../../components/CanvasState";
import type { CSSProperties } from "react";
import type { CanvasIndexEntry, TaskChange, TaskCounts, TaskItem, TaskSpec } from "../../api";
import { Icon, type IconName, typeIcon } from "../../components/Icon";
import { changeStateLabel, fmt, statusLabel, T, typeLabel } from "../../i18n";
import { typeColor, STATUS_VAR } from "../../theme";
import { canvasGraphHref, canvasReaderHref, changeHref, itemNodeHref, specHref, stateLabel } from "./model";

const U = T.tasks.unit;

interface CounterProps {
  icon: IconName;
  n: number;
  label: string;
  alert?: boolean;
}

function Counter({ icon, n, label, alert }: CounterProps) {
  return (
    <li className={`pt-cont${alert ? " pt-cont-alerta" : ""}${n ? "" : " pt-cont-zero"}`} title={label}>
      <Icon name={icon} />
      <span className="pt-cont-n">{fmt(n)}</span>
      <span className="pt-cont-rot">{label}</span>
    </li>
  );
}

type Counts = Pick<TaskCounts, "nodes" | "canvases" | "specs" | "pending"> & Partial<Pick<TaskCounts, "edges" | "obsolete" | "changes">>;

/** Nós, canvases e specs (e relações, pendentes e obsoletos quando houver), como os contadores do viewer. */
export function Counters({ counts, label, className = "", linked = false }: {
  counts: Counts;
  label: string;
  className?: string;
  /** no dossiê, a contagem de canvases é só a dos vinculados */
  linked?: boolean;
}) {
  return (
    <ul className={`pt-conts ${className}`} aria-label={label}>
      <Counter icon="atomo" n={counts.nodes} label={U.nodes(counts.nodes)} />
      <Counter icon="camadas" n={counts.canvases} label={(linked ? U.linkedCanvases : U.canvases)(counts.canvases)} />
      <Counter icon="documento" n={counts.specs} label={U.specs(counts.specs)} />
      {!!counts.changes && <Counter icon="garfo" n={counts.changes} label={U.changes(counts.changes)} />}
      {counts.edges !== undefined && <Counter icon="rede" n={counts.edges} label={U.edges(counts.edges)} />}
      {counts.pending > 0 && <Counter icon="alerta" n={counts.pending} label={U.pending(counts.pending)} alert />}
      {!!counts.obsolete && <Counter icon="redefinir" n={counts.obsolete} label={U.obsolete(counts.obsolete)} />}
    </ul>
  );
}

export function StateBadge({ state }: { state?: string | null }) {
  return <span className={`pt-estado pt-estado-${state ?? "none"}`}>{stateLabel(state)}</span>;
}

/** Selo de status do item (vencido, suspeito, obsoleto); o ativo não leva selo. */
function ItemStatus({ status }: { status: string }) {
  if (!status || status === "active") return null;
  return (
    <span className="pt-status" style={{ "--cor-status": STATUS_VAR[status] ?? "var(--st-obsoleto)" } as CSSProperties}>
      {statusLabel(status)}
    </span>
  );
}

function Tag({ icon, color, children }: { icon: IconName; color: string; children: string }) {
  return (
    <span className="pt-tipo" style={{ "--cor-tipo": color } as CSSProperties}>
      <Icon name={icon} />
      <span>{children}</span>
    </span>
  );
}

export function NodeCard({ project, item }: { project: string; item: TaskItem }) {
  const type = item.type ?? "";
  return (
    <li className="pt-no">
      <div className="pt-no-topo">
        <Tag icon={typeIcon(type)} color={typeColor(type)}>
          {type ? typeLabel(type) : T.tasks.nodeKind}
        </Tag>
        <ItemStatus status={item.status} />
        {item.project && item.project !== project && <span className="pt-rev">{item.project}</span>}
      </div>
      <h3>
        <a href={itemNodeHref(project, item)}>{item.title || item.id}</a>
      </h3>
      {item.summary && <p className="pt-no-resumo">{item.summary}</p>}
      <small className="pt-id">{item.id}</small>
    </li>
  );
}

export function CanvasCard({ project, item, entry }: { project: string; item: TaskItem; entry?: CanvasIndexEntry }) {
  return (
    <li className="pt-no pt-no-canvas">
      <div className="pt-no-topo">
        <Tag icon="camadas" color="var(--est-canvas, var(--azul))">
          {T.tasks.canvasKind}
        </Tag>
        {item.revision != null && <span className="pt-rev">{T.tasks.revision(item.revision)}</span>}
        {entry ? <CanvasState entry={entry} /> : item.state && <CanvasVersion state={item.state} />}
        {item.project && item.project !== project && <span className="pt-rev">{item.project}</span>}
      </div>
      <h3>
        <a href={canvasReaderHref(project, item)}>{item.title || item.id}</a>
      </h3>
      <small className="pt-id">{item.id}</small>
      <div className="pt-acoes">
        <a href={canvasReaderHref(project, item)}>{T.tasks.openCanvas}</a>
        <a href={canvasGraphHref(project, item)}>{T.tasks.openInGraph}</a>
      </div>
    </li>
  );
}

export function SpecCard({ project, spec }: { project: string; spec: TaskSpec }) {
  const meta = [spec.requirements ? T.tasks.requirements(spec.requirements) : "", spec.cites?.length ? T.tasks.specCites(spec.cites.length) : ""].filter(Boolean);
  return (
    <li className="pt-no pt-no-spec">
      <div className="pt-no-topo">
        <Tag icon="documento" color="var(--cyan)">
          {spec.linked ? T.tasks.specLinkedKind : T.tasks.specCitedKind}
        </Tag>
        {spec.revision != null && <span className="pt-rev">{T.tasks.revision(spec.revision)}</span>}
        {!spec.exists && (
          <span className="pt-status" style={{ "--cor-status": "var(--st-suspeito)" } as CSSProperties}>
            {T.tasks.specGone}
          </span>
        )}
        {spec.project && spec.project !== project && <span className="pt-rev">{spec.project}</span>}
      </div>
      <h3>{spec.exists ? <a href={specHref(project, spec)}>{spec.capability}</a> : spec.capability}</h3>
      {spec.purpose && <p className="pt-no-resumo">{spec.purpose}</p>}
      {meta.length > 0 && <small className="pt-id">{meta.join(" · ")}</small>}
    </li>
  );
}

/** Change vinculada ao Trabalho: estado, revisão, progresso das tarefas da Change, fase e bloqueios. */
export function ChangeCard({ project, change: c }: { project: string; change: TaskChange }) {
  const K = T.tasks;
  const done = c.tasks?.completed ?? 0;
  const total = c.tasks?.total ?? 0;
  const blocking = c.blockingConflicts ?? 0;
  return (
    <li className="pt-no pt-no-change" data-change={c.id}>
      <div className="pt-no-topo">
        <Tag icon="garfo" color="var(--est-change, var(--roxo, var(--azul)))">
          {c.state ? changeStateLabel(c.state) : K.changeKind}
        </Tag>
        {c.revision != null && <span className="pt-rev">{K.revision(c.revision)}</span>}
        {c.phase?.id && <span className="pt-rev">{K.changePhase(c.phase.id)}</span>}
        {!c.exists && (
          <span className="pt-status" style={{ "--cor-status": "var(--st-suspeito)" } as CSSProperties}>
            {K.changeGone}
          </span>
        )}
        {blocking > 0 && (
          <span className="pt-status" style={{ "--cor-status": "var(--st-vencido, var(--st-suspeito))" } as CSSProperties}>
            {K.changeBlocking(blocking)}
          </span>
        )}
        {c.project && c.project !== project && <span className="pt-rev">{c.project}</span>}
      </div>
      <h3>{c.exists ? <a href={changeHref(project, c)}>{c.title || c.id}</a> : c.id}</h3>
      {c.goal && <p className="pt-no-resumo">{c.goal}</p>}
      {c.exists && total > 0 && (
        <small className="pt-id" title={K.changeTasksLabel(done, total)}>
          {K.changeTasks(done, total)}
        </small>
      )}
      {c.exists && (
        <div className="pt-acoes">
          <a href={changeHref(project, c)}>{K.openChange}</a>
        </div>
      )}
    </li>
  );
}

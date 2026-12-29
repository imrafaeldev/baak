import { Investigate } from "../components/Investigate";
import { browserLocale } from "../i18n/locale";
import { useId, useRef, useState } from "react";
import type { PendingItem } from "../api";
import { sourceDivergence, StatusChip, SuspicionReasons, suspicionOf } from "../components/common";
import { fetchReviewable, ReviewHandoff, type Reviewable } from "../components/ReviewHandoff";
import { Async, Empty, List, ScreenHeader, TabPanel, Tabs } from "../components/ui";
import { useApi, useQuery } from "../data";
import { ago, statusLabel, T } from "../i18n";
import { href, nodeHref, useUrlParam } from "../router";

const PENDING_FILTERS = ["all", "suspect", "expired"] as const;

/** Item revisado nesta visita: continua no mesmo lugar da fila, com o status novo, até a pessoa sair da tela. */
interface Resolved {
  item: PendingItem;
  index: number;
  status: string;
}

export function PendingView({ project }: { project: string }) {
  const pending = useApi("pending", project);
  const [cause,pickCause]=useUrlParam("causa");
  const [filter, setFilter] = useUrlParam("status", "all");
  // GOV-01: `?rev=<id>` abre a revisão do item na própria fila (sobrevive a recarregar e ao Voltar)
  const [reviewing, setReviewing] = useUrlParam("rev");
  const [resolved, setResolved] = useState<Map<string, Resolved>>(new Map());
  const tabs = useId();
  return (
    <div className="pagina">
      <ScreenHeader title={T.pending.title} sub={T.pending.sub} />
      <AutonomousReview project={project} />
      <Async of={pending}>
        {(items) => {
          const group=(p:PendingItem)=>p.divergences?.[0]||p.status;
          const names=new Map(items.map(i=>[i.id,i.title]));
          // a causa em palavras: a fonte que mudou ou o item do qual este depende
          const causeLabel=(c:string)=>c.startsWith("dependency: ")?T.pending.causeNeighbor(names.get(c.slice(12))??c.slice(12)):sourceDivergence(c)!==c?sourceDivergence(c):statusLabel(c);
          const counts=new Map<string,number>();
          for(const item of items)counts.set(group(item),1+(counts.get(group(item))??0));
          const fresh = items.filter((p) => (filter === "all" || p.status === filter)&&(!cause||cause===group(p)));
          // os revisados ficam na posição em que estavam quando a revisão foi aberta
          const shown: (PendingItem & { resolved?: Resolved })[] = fresh.filter((p) => !resolved.has(p.id));
          for (const r of [...resolved.values()].sort((a, b) => a.index - b.index)) shown.splice(Math.min(r.index, shown.length), 0, { ...r.item, resolved: r });
          const nextOf = (index: number) => {
            const n = [...shown.slice(index + 1), ...shown.slice(0, index)].find((p) => !p.resolved);
            return n && { title: n.title, go: () => setReviewing(n.id) };
          };
          return (
            <>
              {items.length>0&&<div className="baak-investigate">
                <select aria-label={browserLocale()==="en-US"?"Cause":"Causa"} value={cause} onChange={e=>pickCause(e.target.value)}>
                  <option value="">{browserLocale()==="en-US"?"All causes":"Todas as causas"}</option>
                  {[...counts].map(([name,n])=><option key={name} value={name}>{causeLabel(name)} ({n})</option>)}
                </select>
                {fresh.length>0&&<Investigate project={project} ids={fresh.filter(p=>p.nature==="node").map(p=>p.id)} context={JSON.stringify(fresh.slice(0,12).map(p=>[p.title,p.status,group(p)]))}/>}
              </div>}
              <Tabs
                ids={tabs}
                label={T.pending.filterLabel}
                active={filter}
                onChange={setFilter}
                items={PENDING_FILTERS.map((f) => ({
                  id: f,
                  label: T.pending.filter[f],
                  count: f === "all" ? items.length : items.filter((p) => p.status === f).length,
                }))}
              />
              <TabPanel ids={tabs} active={filter}>
                {reviewing && !shown.some((p) => p.id === reviewing) && (
                  <p className="fila-revisado" role="status">
                    {T.pending.notInQueue(reviewing)} <a href={nodeHref(project, reviewing)}>{T.review.seeInGraph}</a>
                  </p>
                )}
                {shown.length === 0 ? (
                  <Empty action={items.length > 0 && <button type="button" onClick={() => {setFilter("all");pickCause("")}}>{T.pending.clearFilter}</button>}>
                    {items.length ? T.pending.emptyFiltered : T.pending.empty}
                  </Empty>
                ) : (
                  <List>
                    {shown.map((p, index) => (
                      <PendingRow
                        key={p.id}
                        project={project}
                        item={p}
                        resolved={p.resolved}
                        open={reviewing === p.id}
                        onToggle={() => setReviewing(reviewing === p.id ? "" : p.id)}
                        next={nextOf(index)}
                        neighborTitle={(id) => items.find((x) => x.id === id)?.title ?? id}
                        onReviewed={(record) => {
                          setResolved((m) => new Map(m).set(p.id, { item: p, index, status: record.cycle.status }));
                        }}
                      />
                    ))}
                  </List>
                )}
              </TabPanel>
            </>
          );
        }}
      </Async>
    </div>
  );
}

/** Onde a revisão autônoma está neste projeto. Sem a rota (cópia offline, servidor antigo), a tela segue sem o quadro. */
function AutonomousReview({ project }: { project: string }) {
  const { data } = useApi("reviewSummary", project);
  if (!data?.nodes) return null;
  const { nodes, edges, decisions30d: d, lastRun: run } = data;
  const who = Object.entries(data.byResponsible).map(([name, n]) => `${name} (${n})`).join(", ");
  return (
    <section className="revisao-resumo" aria-label={T.pending.autonomous}>
      <h2>{T.pending.autonomous}</h2>
      <p>{T.pending.backlog("node", nodes.suspect, nodes.expired, nodes.blocked)}</p>
      <p>{T.pending.backlog("edge", edges.suspect, edges.expired, edges.blocked)}</p>
      <p>{T.pending.decisions(d.unchanged, d.changed, d.invalid, d.blocked)}</p>
      <p className="muted">
        {T.pending.withdrawn(data.withdrawnAlerts30d)}
        {who && <> · {T.pending.responsible(who)}</>}
      </p>
      <p className="muted">
        {run ? (
          <>
            {T.pending.lastRun(ago(run.at), run.decided, run.blocked, run.remaining)} · {T.pending.outcome[run.outcome] ?? run.outcome} ·{" "}
            {T.pending.cost(run.costUsd.toFixed(2))}
            {run.nextAttemptAt && <> · {T.pending.nextAttempt(ago(run.nextAttemptAt))}</>}
          </>
        ) : (
          T.pending.noRun.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
        )}
      </p>
    </section>
  );
}

function PendingRow({
  project,
  item: p,
  resolved,
  open,
  onToggle,
  neighborTitle,
  onReviewed,
  next,
}: {
  project: string;
  item: PendingItem;
  resolved?: Resolved;
  open: boolean;
  onToggle: () => void;
  neighborTitle: (id: string) => string;
  onReviewed: (record: Reviewable) => void;
  next?: { title: string; go: () => void };
}) {
  const panel = useId();
  const status = resolved?.status ?? p.status;
  return (
    <li className="fila-item" data-id={p.id} data-revisado={resolved ? "true" : undefined}>
      <a href={nodeHref(project, p.id)}>
        <span className="lista-corpo">
          <span className="lista-meta">
            <span className="chip small">{T.pending.nature[p.nature] ?? p.nature}</span>
            <StatusChip status={status} />
            {!resolved && <span className="muted">{T.pending.review(ago(p.nextReviewAt), +new Date(p.nextReviewAt) <= Date.now())}</span>}
            {!resolved && (p.overdueDays ?? 0) >= 1 && <span className="muted">{T.pending.overdue(Math.floor(p.overdueDays!))}</span>}
            {!resolved && !!p.recurrences && <span className="muted">{T.pending.recurrences(p.recurrences)}</span>}
          </span>
          <strong className="lista-titulo">{p.title}</strong>
          {!resolved && p.status === "suspect" && (
            <span className="lista-txt">
              <SuspicionReasons suspicion={suspicionOf(p)} neighbor={(id) => <span className="motivo-vizinho">{neighborTitle(id)}</span>} />
            </span>
          )}
          {!resolved && p.blocked && (
            <span className="lista-txt">
              {T.pending.blockedBy(p.blocked.by ?? "?", ago(p.blocked.at), p.blocked.justification)} {T.pending.retryWhen(p.blocked.retryWhen)}
            </span>
          )}
        </span>
      </a>
      {resolved && (
        <p className="fila-revisado" role="status">
          {T.pending.reviewed(p.title, statusLabel(resolved.status))} <span className="muted">{T.pending.reviewedHint}</span>
        </p>
      )}
      <div className="fila-acoes">
        <a href={href(project, "journal", undefined, { objeto: p.id })}>{T.pending.history}</a>
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle}>
          {open ? T.pending.reviewClose : T.pending.reviewOpen(p.title)}
        </button>
      </div>
      <div id={panel} hidden={!open}>
        {open && <ReviewPanel project={project} item={p} onReviewed={onReviewed} next={next} />}
      </div>
    </li>
  );
}

function ReviewPanel({ project, item, onReviewed, next }: { project: string; item: PendingItem; onReviewed: (record: Reviewable) => void; next?: { title: string; go: () => void } }) {
  const record = useQuery(["revisao-item", project, item.id], () => fetchReviewable(project, item.id, item.nature));
  // a base da comparação é o registro lido na abertura; as releituras posteriores não a trocam sem a pessoa pedir
  const first = useRef<Reviewable | null>(null);
  return (
    <Async of={record} loading={T.review.loading} empty={(r) => !r} emptyText={T.review.gone}>
      {(r) => {
        first.current ??= r;
        return <ReviewHandoff project={project} item={first.current!} nature={item.nature} onReviewed={onReviewed} next={next} />;
      }}
    </Async>
  );
}

import { Investigate } from "../components/Investigate";
import { browserLocale } from "../i18n/locale";
import { useId, useMemo, useRef, useState } from "react";
import type { JournalEntry, PendingItem } from "../api";
import { StatusChip, SuspicionReasons, suspicionOf } from "../components/common";
import { fetchReviewable, ReviewHandoff, type Reviewable } from "../components/ReviewHandoff";
import { announce, Async, Empty, List, Notice, ScreenHeader, TabPanel, Tabs, writeClipboard } from "../components/ui";
import { invalidate, useApi, useQuery } from "../data";
import { WorkFocusNotice } from "../components/WorkBar";
import { useWorkFocus } from "../workScope";
import { ago, clock, day, localZone, natureLabel, operationLabel, statusLabel, T, when } from "../i18n";
import { href, nodeHref, setParams, useUrlNumber, useUrlParam } from "../router";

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
          const group=(p:PendingItem)=>p.divergences?.[0]||statusLabel(p.status);
          const counts=new Map<string,number>();
          for(const item of items)counts.set(group(item),1+(counts.get(group(item))??0));
          const fresh = items.filter((p) => (filter === "all" || p.status === filter)&&(!cause||cause===group(p)));
          // os revisados ficam na posição em que estavam quando a revisão foi aberta
          const shown: (PendingItem & { resolved?: Resolved })[] = fresh.filter((p) => !resolved.has(p.id));
          for (const r of [...resolved.values()].sort((a, b) => a.index - b.index)) shown.splice(Math.min(r.index, shown.length), 0, { ...r.item, resolved: r });
          return (
            <>
              {items.length>0&&<div className="baak-investigate">
                <select aria-label={browserLocale()==="en-US"?"Cause":"Causa"} value={cause} onChange={e=>pickCause(e.target.value)}>
                  <option value="">{browserLocale()==="en-US"?"All causes":"Todas as causas"}</option>
                  {[...counts].map(([name,n])=><option key={name} value={name}>{name} ({n})</option>)}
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
                        neighborTitle={(id) => items.find((x) => x.id === id)?.title ?? id}
                        onReviewed={(record) => {
                          setResolved((m) => new Map(m).set(p.id, { item: p, index, status: record.cycle.status }));
                          invalidate("revisao-item", project, p.id);
                          void pending.reload();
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
          T.pending.noRun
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
}: {
  project: string;
  item: PendingItem;
  resolved?: Resolved;
  open: boolean;
  onToggle: () => void;
  neighborTitle: (id: string) => string;
  onReviewed: (record: Reviewable) => void;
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
            {!resolved && <span className="muted">{T.pending.review(ago(p.nextReviewAt))}</span>}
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
        {open && <ReviewPanel project={project} item={p} onReviewed={onReviewed} />}
      </div>
    </li>
  );
}

function ReviewPanel({ project, item, onReviewed }: { project: string; item: PendingItem; onReviewed: (record: Reviewable) => void }) {
  const record = useQuery(["revisao-item", project, item.id], () => fetchReviewable(project, item.id, item.nature));
  // a base da comparação é o registro lido na abertura; as releituras posteriores não a trocam sem a pessoa pedir
  const first = useRef<Reviewable | null>(null);
  return (
    <Async of={record} loading={T.review.loading} empty={(r) => !r} emptyText={T.review.gone}>
      {(r) => {
        first.current ??= r;
        return <ReviewHandoff project={project} item={first.current!} nature={item.nature} onReviewed={onReviewed} />;
      }}
    </Async>
  );
}

export function JournalView({ project }: { project: string }) {
  const [period, setPeriod] = useUrlParam("periodo", "7d");
  const [operation, setOperation] = useUrlParam("operacao");
  const [task, setTask] = useUrlParam("tarefa");
  // IA-02: pede um a mais que o limite para saber se o período tem mais do que a lista mostra
  const [limit, setLimit] = useUrlNumber("limite", JOURNAL_PAGE, [JOURNAL_PAGE, JOURNAL_MAX]);
  // visualizador/diario#seguir-objeto: `objeto` na URL (compartilhável) restringe aos eventos de um objeto
  const [object] = useUrlParam("objeto");
  const entries = useApi("journal", project, { since: period || undefined, limit: limit + 1, objeto: object || undefined });
  const loaded = useMemo(() => (entries.data ?? []).slice(0, limit), [entries.data, limit]);
  const truncated = (entries.data?.length ?? 0) > limit;
  const ops = useMemo(() => [...new Set(loaded.map((e) => e.operation))].sort(), [loaded]);
  const tasks = useMemo(() => [...new Set(loaded.map((e) => e.task).filter(Boolean) as string[])].sort(), [loaded]);
  // foco no Trabalho ativo: sem tarefa escolhida no filtro, o Diário mostra só as entradas do Trabalho
  const focus = useWorkFocus(project);
  const focusTask = focus?.scope && !focus.all && !task ? focus.work : "";
  const byTask = task || focusTask;
  const ofWork = focusTask ? loaded.filter((e) => e.task === focusTask).length : loaded.length;
  const filtered = !!(operation || task);
  const shown = loaded.filter((e) => (!operation || e.operation === operation) && (!byTask || e.task === byTask));
  const J = T.journal;
  return (
    <div className="pagina">
      <ScreenHeader
        title={J.title}
        sub={J.sub}
        actions={
          <a className="botao" href={href(project, "pending")}>
            {J.openReview}
          </a>
        }
      />
      <p className="muted">{J.review}</p>
      {object && <FollowNotice object={object} failed={entries.error?.message} />}
      {focus && !task && entries.data && <WorkFocusNotice focus={focus} screen="diario" kept={ofWork} left={loaded.length - ofWork} />}
      <div className="filtros-linha">
        <label>
          {T.journal.period}{" "}
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {T.journal.periods.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          {T.journal.operation}{" "}
          <select value={operation} onChange={(e) => setOperation(e.target.value)}>
            <option value="">{T.journal.all}</option>
            {ops.map((o) => (
              <option key={o} value={o}>
                {operationLabel(o)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {T.journal.task}{" "}
          <select value={task} onChange={(e) => setTask(e.target.value)}>
            <option value="">{T.journal.all}</option>
            {tasks.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
      </div>
      {entries.data && (
        <section className="diario-cobertura" aria-label={J.coverage}>
          <p>{period ? J.range(when(periodStart(period)), localZone) : J.rangeAll(localZone)}</p>
          <p role="status">
            <strong>{J.loaded(loaded.length)}</strong> · {truncated ? J.truncated(loaded.length) : J.complete}
            {truncated && limit < JOURNAL_MAX && (
              <>
                {" "}
                <button type="button" className="link" onClick={() => setLimit(Math.min(JOURNAL_MAX, limit * 2), { push: true })}>
                  {J.loadMore(Math.min(JOURNAL_MAX, limit * 2))}
                </button>
              </>
            )}
          </p>
          {filtered && <p className="muted">{J.shown(shown.length, loaded.length)} · {J.filtersFromLoaded}</p>}
        </section>
      )}
      <Async of={entries} empty={() => loaded.length === 0} emptyText={J.empty}>
        {() =>
          shown.length ? (
            <JournalList project={project} entries={shown} />
          ) : (
            <Empty
              action={
                <button type="button" onClick={() => setParams({ operacao: undefined, tarefa: undefined }, { push: true })}>
                  {J.clearFilters}
                </button>
              }
            >
              {J.emptyFiltered}
            </Empty>
          )
        }
      </Async>
    </div>
  );
}

/** Aviso de objeto seguido no Diário: o que é seguido, o link para compartilhar e como voltar ao Diário inteiro. */
function FollowNotice({ object, failed }: { object: string; failed?: string }) {
  const J = T.journal;
  const kind = object.includes("#") ? "requirement" : object.split("|").length === 3 ? "edge" : object.includes(":") ? "node" : "change";
  return (
    <div className="diario-seguindo" data-objeto={object} data-tipo={kind}>
      <Notice tone={failed ? "atencao" : "info"}>
        <p>
          {failed ? J.followFailed(failed) : J.following(`${J.followingKind[kind]} ${object}`)}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              void writeClipboard(location.href);
              announce(J.followLinkCopied);
            }}
          >
            {J.copyFollowLink}
          </button>{" "}
          <button type="button" className="link" onClick={() => setParams({ objeto: undefined }, { push: true })}>
            {J.stopFollowing}
          </button>
        </p>
      </Notice>
    </div>
  );
}

const JOURNAL_PAGE = 500;
/** teto do servidor (`routes/api.rs`: `limit.min(5000)`) */
const JOURNAL_MAX = 5000;

/** Início do período relativo (`24h`, `7d`, `30d`) no relógio do navegador; o servidor aplica o mesmo recorte. */
function periodStart(period: string): string {
  const m = /^(\d+)([hdw])$/.exec(period);
  if (!m) return period;
  const hours = Number(m[1]) * (m[2] === "h" ? 1 : m[2] === "d" ? 24 : 168);
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function journalHref(project: string, event: JournalEntry) {
  if (!event.id || ["delete", "remove", "remover", "unlink", "desligar"].includes(event.operation)) return undefined;
  switch (event.nature) {
    case "node":
    case "no":
    case "edge":
    case "aresta":
      return nodeHref(project, event.id);
    case "canvas": return href(project, "canvas", event.id);
    case "change": return href(project, "changes", event.id);
    case "task":
    case "tarefa":
      return href(project, "tasks", event.id);
    case "spec": return href(project, "specs", event.id);
  }
}

function JournalList({ project, entries }: { project: string; entries: JournalEntry[] }) {
  const days = useMemo(() => {
    const out = new Map<string, JournalEntry[]>();
    for (const e of entries) {
      const d = day(e.at);
      out.set(d, [...(out.get(d) ?? []), e]);
    }
    return [...out.entries()];
  }, [entries]);
  return (
    <div className="diario">
      {days.map(([d, list]) => (
        <section key={d}>
          <h3>{d}</h3>
          <Investigate project={project} ids={list.filter(e=>e.nature==="node").map(e=>e.id)} context={JSON.stringify(list.slice(0,20).map(e=>[e.at,e.operation,e.id,e.by]))}/>
          <ul>
            {list.map((e, i) => {
              const target = journalHref(project, e);
              return (
                <li key={`${e.at}-${e.id}-${i}`}>
                  <time dateTime={e.at} title={`${when(e.at)} (${localZone})`}>
                    {clock(e.at)}
                  </time>
                  <span className={`op op-${e.operation}`}>{operationLabel(e.operation)}</span>
                  {target
                    ? <a href={target} className="id" title={natureLabel(e.nature)}>{e.id}</a>
                    : <span className="id" title={natureLabel(e.nature)}>{e.id}</span>}
                  <span className="muted">
                    {e.by}
                    {e.task ? ` · ${e.task}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

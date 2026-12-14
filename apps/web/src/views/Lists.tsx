import { useId, useMemo } from "react";
import type { JournalEntry } from "../api";
import { StatusChip, SuspicionReasons, suspicionOf } from "../components/common";
import { Async, Empty, List, ListItem, ScreenHeader, TabPanel, Tabs } from "../components/ui";
import { useApi } from "../data";
import { ago, clock, day, natureLabel, operationLabel, T, when } from "../i18n";
import { href, nodeHref, setParams, useUrlNumber, useUrlParam } from "../router";

const PENDING_FILTERS = ["all", "suspect", "expired"] as const;

export function PendingView({ project }: { project: string }) {
  const pending = useApi("pending", project);
  const [filter, setFilter] = useUrlParam("status", "all");
  const tabs = useId();
  return (
    <div className="pagina">
      <ScreenHeader title={T.pending.title} sub={T.pending.sub} />
      <Async of={pending}>
        {(items) => {
          const shown = items.filter((p) => filter === "all" || p.status === filter);
          return (
            <>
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
                {shown.length === 0 ? (
                  <Empty>{T.pending.empty}</Empty>
                ) : (
                  <List>
                    {shown.map((p) => (
                      <ListItem
                        key={p.id}
                        href={nodeHref(project, p.id)}
                        meta={
                          <>
                            <span className="chip small">{T.pending.nature[p.nature] ?? p.nature}</span>
                            <StatusChip status={p.status} />
                            <span className="muted">{T.pending.review(ago(p.nextReviewAt))}</span>
                          </>
                        }
                        title={p.title}
                      >
                        {p.status === "suspect" && (
                          <SuspicionReasons
                            suspicion={suspicionOf(p)}
                            neighbor={(id) => <span className="motivo-vizinho">{items.find((x) => x.id === id)?.title ?? id}</span>}
                          />
                        )}
                      </ListItem>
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

export function JournalView({ project }: { project: string }) {
  const [period, setPeriod] = useUrlParam("periodo", "7d");
  const [operation, setOperation] = useUrlParam("operacao");
  const [task, setTask] = useUrlParam("tarefa");
  // IA-02: pede um a mais que o limite para saber se o período tem mais do que a lista mostra
  const [limit, setLimit] = useUrlNumber("limite", JOURNAL_PAGE, [JOURNAL_PAGE, JOURNAL_MAX]);
  const entries = useApi("journal", project, { since: period || undefined, limit: limit + 1 });
  const loaded = useMemo(() => (entries.data ?? []).slice(0, limit), [entries.data, limit]);
  const truncated = (entries.data?.length ?? 0) > limit;
  const ops = useMemo(() => [...new Set(loaded.map((e) => e.operation))].sort(), [loaded]);
  const tasks = useMemo(() => [...new Set(loaded.map((e) => e.task).filter(Boolean) as string[])].sort(), [loaded]);
  const filtered = !!(operation || task);
  const shown = loaded.filter((e) => (!operation || e.operation === operation) && (!task || e.task === task));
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
          <p>{period ? J.range(when(periodStart(period)), ZONE) : J.rangeAll(ZONE)}</p>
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

const JOURNAL_PAGE = 500;
/** teto do servidor (`routes/api.rs`: `limit.min(5000)`) */
const JOURNAL_MAX = 5000;
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";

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
          <ul>
            {list.map((e, i) => {
              const target = journalHref(project, e);
              return (
                <li key={`${e.at}-${e.id}-${i}`}>
                  <time dateTime={e.at} title={`${when(e.at)} (${ZONE})`}>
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

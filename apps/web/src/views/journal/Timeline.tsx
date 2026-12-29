import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { Investigate } from "../../components/Investigate";
import { Async, CopyButton, Empty } from "../../components/ui";
import { useQuery } from "../../data";
import { clock, fmt, T, when, utc } from "../../i18n";
import { href } from "../../router";
import { kindLabel, L, locale, opLabel } from "./labels";
import { eventHref, exploreJournal, type Counts, type JournalEvent, type JournalQuery, type JournalResults, nature, operation, zone } from "./model";

const icons: Record<string, IconName> = { create: "mais", update: "lapis", link: "elo", remove: "menos" };

function displayTitle(event: JournalEvent) {
  return event.relation ? event.relation.join(" → ") : event.title || event.data.id || kindLabel(event.data.nature);
}

function Stamp({ at }: { at: string }) {
  return <time dateTime={at} title={`${when(at)} · ${utc(at)}`}>{clock(at)}</time>;
}

function Row({ project, event, active, select }: {
  project: string; event: JournalEvent; active: boolean; select: (key: string) => void;
}) {
  const data = event.data;
  const op = operation(data.operation);
  const target = eventHref(project, event);
  return (
    <li className="journal-event" data-op={op} data-active={active} id={`journal-event-${event.key}`}>
      <span className="journal-marker"><Icon name={icons[op] ?? "pulso"} /></span>
      <div className="journal-event-content">
        <div className="journal-event-line">
          <span className={`journal-operation op-${op}`}>{opLabel(data.operation)}</span>
          <span>{kindLabel(data.nature)}</span>
        </div>
        <button className="journal-event-title" type="button" aria-pressed={active} onClick={() => select(event.key)}>
          {displayTitle(event)}
        </button>
        <div className="journal-event-meta">
          {target ? <a className="id" href={target} aria-label={data.id}>{data.id}</a> : <span className="id">{data.id}</span>}
          {(data.by || data.task) && <span className="muted">{[data.by, data.task].filter(Boolean).join(" · ")}</span>}
        </div>
      </div>
      <Stamp at={data.at} />
    </li>
  );
}

interface Run { key: string; batch: boolean; events: JournalEvent[] }
function partition(events: JournalEvent[]) {
  const days = new Map<string, Map<string, Run>>();
  for (const event of events) {
    let day = days.get(event.day);
    if (!day) days.set(event.day, day = new Map());
    const batch = event.batchSize > 1 && !!event.data.batchId;
    const key = batch ? `batch-${event.data.batchId}` : event.key;
    const run = day.get(key);
    if (run) run.events.push(event);
    else day.set(key, { key, batch, events: [event] });
  }
  return days;
}

const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
function keys(e: KeyboardEvent) {
  if (!(e.target instanceof HTMLButtonElement) || !e.target.matches(".journal-event-title")) return;
  if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".journal-event-title")].filter((b) => b.getClientRects().length);
  const next = buttons[buttons.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

const expandedBatches = new Set<string>();

function BatchDetails({ id, active, children }: { id: string; active: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && active) ref.current.open = true;
  }, [active]);
  return <details ref={ref} open={expandedBatches.has(id) || undefined} onToggle={(e) => {
    if (e.currentTarget.open) {
      expandedBatches.add(id);
      if (expandedBatches.size > 200) expandedBatches.delete(expandedBatches.values().next().value!);
    } else {
      expandedBatches.delete(id);
    }
  }}>{children}</details>;
}

export function Timeline({ project, events, days, selected, select }: {
  project: string; events: JournalEvent[]; days: Counts; selected: string; select: (key: string) => void;
}) {
  return (
    <div className="diario journal-timeline" onKeyDown={keys}>
      {/* the journal arrives newest first; the timeline reads from oldest (top) to newest */}
      {[...partition([...events].reverse())].map(([day, groups]) => (
        <details className="journal-day" key={day} open>
          <summary><h3>{dateLabel.format(new Date(`${day}T12:00:00Z`))}</h3>
            <span>{fmt(days[day] ?? 0)}</span>
          </summary>
          <ul>
            {[...groups.values()].map(({ key, batch, events }) => {
              const [first] = events;
              if (!batch) return <Row key={key} project={project} event={first} active={selected === first.key} select={select} />;
              const kinds = [...new Set(events.map((e) => operation(e.data.operation)))];
              return (
                <li className="journal-batch" key={key}>
                  <BatchDetails id={`${project}/${day}/${key}`} active={events.some((e) => e.key === selected)}>
                    <summary>
                      <span className="journal-marker"><Icon name="camadas" /></span>
                      <span className="journal-batch-label">
                        <strong>{L.batch(first.batchSize)}</strong>
                        <small>{[first.data.by, first.data.task, kinds.map(opLabel).join(" · ")].filter(Boolean).join(" · ")}</small>
                      </span>
                      <Stamp at={first.data.at} />
                    </summary>
                    <ul>{events.map((event) => <Row key={event.key} project={project} event={event} active={selected === event.key} select={select} />)}</ul>
                    {events.length < first.batchSize && <small className="journal-batch-partial">{L.shown(events.length, first.batchSize)}</small>}
                  </BatchDetails>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </div>
  );
}

export function SideSummary({ result, object, author }: {
  result: JournalResults; object: (id: string, type: string) => void; author: (id: string) => void;
}) {
  return (
    <>
      <p className="journal-inspector-intro">{L.noSelection}</p>
      <h3>{L.topObjects}</h3>
      <ul className="journal-ranking">
        {result.objects.map((o) => <li key={JSON.stringify([o.nature, o.id])}>
          <button type="button" onClick={() => object(o.id, o.nature)}>{o.title || o.id}</button>
          <span>{fmt(o.count)}</span>
        </li>)}
      </ul>
      {result.agents.length > 0 && <>
        <h3>{L.topAgents}</h3>
        <ul className="journal-ranking">{result.agents.map((a) => <li key={a.value}>
          <button type="button" onClick={() => author(a.value)}>{a.value}</button><span>{fmt(a.count)}</span>
        </li>)}</ul>
      </>}
    </>
  );
}

export function Preview({ project, event, period, offline, select, follow }: {
  project: string; event: JournalEvent; period: JournalQuery; offline: boolean;
  select: (key: string) => void; follow: (id: string, type: string) => void;
}) {
  const data = event.data;
  const kind = nature(data.nature);
  const ids = kind === "node" ? [data.id] : kind === "edge" ? data.id.split("|").filter((_, i) => i !== 1) : [];
  const target = eventHref(project, event);
  const query = { ...period, item: data.id, item_nature: kind, zone };
  const history = useQuery(["journal-history", project, query], (signal) => exploreJournal(project, query, signal));
  const fields = data.fields;
  return (
    <>
      <div className="journal-inspector-object">
        <div className="journal-event-line"><span className="journal-operation" data-op={operation(data.operation)}>{opLabel(data.operation)}</span><span>{kindLabel(kind)}</span></div>
        <h3>{displayTitle(event)}</h3>
        {data.id !== displayTitle(event) && <code>{data.id}</code>}
        <div className="journal-inspector-actions">
          {target && <a className="botao" href={target}>{L.open}<Icon name="avancar" /></a>}
          <button type="button" onClick={() => follow(data.id, kind)}>{L.follow}</button>
          {!offline && <CopyButton label={L.copy} text={location.href} />}
        </div>
      </div>
      <dl className="journal-metadata">
        <dt>{L.time}</dt><dd><time dateTime={data.at} title={utc(data.at)}>{when(data.at)}</time></dd>
        {data.by && <><dt>{L.author}</dt><dd>{data.by}</dd></>}
        {data.task && <><dt>{L.task}</dt><dd><a href={href(project, "tasks", data.task)}>{data.task}</a></dd></>}
        {data.session && <><dt>{L.session}</dt><dd>{data.session}</dd></>}
      </dl>
      {fields != null && <details className="journal-fields" open>
        <summary>{L.fields}</summary>
        {Array.isArray(fields) ? <ul>{fields.map((field, i) => <li key={i}>{String(field)}</li>)}</ul>
          : <pre>{JSON.stringify(fields, null, 2)}</pre>}
      </details>}
      <div className="journal-history">
        <h3>{L.history}</h3>
        <Async of={history} loading={L.loading} empty={(r) => !r.events.length} emptyText={L.empty}>
          {(r) => (
            <>
              <ul>{r.events.slice(0, 6).map((previous) => (
                <li key={previous.key}><button type="button" aria-current={event.key === previous.key ? "true" : undefined}
                  onClick={() => select(previous.key)}><span>{opLabel(previous.data.operation)}</span><small>{when(previous.data.at)}</small></button></li>
              ))}</ul>
              {r.total > 6 && <button type="button" className="link" onClick={() => follow(data.id, kind)}>{L.moreHistory}</button>}
            </>
          )}
        </Async>
      </div>
      <Investigate project={project} ids={event.available ? ids : []} context={JSON.stringify(data)} />
    </>
  );
}

export function JournalDialog({ open, title, close, children }: {
  open: boolean; title: string; close: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="journal-dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>{title}</h2><button type="button" aria-label={L.close} onClick={close}><Icon name="fechar" /></button></header>
      <div className="journal-dialog-body">{children}</div>
    </dialog>
  );
}

export function previewError(message?: string) {
  return <Empty>{message || L.eventMissing}</Empty>;
}

export function followedKind(object: string) {
  const kind = object.includes("#") ? "requirement" : object.split("|").length === 3 ? "edge" : object.includes(":") ? "node" : "change";
  return T.journal.followingKind[kind];
}

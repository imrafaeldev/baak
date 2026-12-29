import { type FormEvent, useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { Async, CopyButton, Empty, Notice, ScreenHeader } from "../../components/ui";
import { WorkFocusNotice } from "../../components/WorkBar";
import { useQuery } from "../../data";
import { fmt, T, when } from "../../i18n";
import { useMobile } from "../../layers";
import { href, setParams, useRoute } from "../../router";
import { useWorkFocus } from "../../workScope";
import { Activity, bucketLabel } from "./Activity";
import { DailyReport } from "./DailyReport";
import { kindLabel, L, opLabel } from "./labels";
import { type Counts, exploreJournal, type JournalEvent, type JournalQuery, type JournalResults, zone } from "./model";
import { followedKind, JournalDialog, Preview, previewError, SideSummary, Timeline } from "./Timeline";
import "./journal.css";

const J = T.journal;
const periodOptions = [...J.periods.filter(([value]) => value), ["custom", L.custom], ["all", L.allTime]];
const filterKeys = ["q", "operacao", "natureza", "autor", "tarefa", "faixa", "registro", "tipo"] as const;
type FilterKey = typeof filterKeys[number];
const clear = Object.fromEntries(filterKeys.map((key) => [key, undefined]));
const filterChange = (values: Record<string, string | undefined>) =>
  setParams({ evento: undefined, limite: undefined, ...values }, { push: true });

function localBoundary(date: string, nextDay = false) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day + (nextDay ? 1 : 0)).toISOString();
}

function PeriodPicker({ mode, from, to }: { mode: string; from: string; to: string }) {
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    filterChange({ periodo: "custom", desde: String(data.get("from")), ate: String(data.get("to")), faixa: undefined });
  }
  return (
    <div className="journal-period">
      <label><span>{L.period}</span>
        <select aria-label={L.period} value={mode} onChange={(e) => filterChange({ periodo: e.target.value, faixa: undefined })}>
          {periodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {mode === "custom" && <form key={`${from}/${to}`} onSubmit={apply}>
        <label>{L.start}<input aria-label={L.start} type="date" name="from" defaultValue={from} required /></label>
        <label>{L.end}<input aria-label={L.end} type="date" name="to" defaultValue={to} required
          onChange={(e) => e.currentTarget.setCustomValidity("")} />
        </label>
        <button type="submit" onClick={(e) => {
          const from = e.currentTarget.form?.elements.namedItem("from") as HTMLInputElement | null;
          const to = e.currentTarget.form?.elements.namedItem("to") as HTMLInputElement | null;
          to?.setCustomValidity(from?.value && to.value && to.value < from.value ? L.datesInvalid : "");
        }}>{L.apply}</button>
      </form>}
    </div>
  );
}

const fields = [
  { param: "operacao", facet: "operations", label: L.operation, format: opLabel },
  { param: "natureza", facet: "natures", label: L.kind, format: kindLabel },
  { param: "autor", facet: "agents", label: L.agent, format: String },
  { param: "tarefa", facet: "tasks", label: L.task, format: String },
] as const;

function Filters({ params, result }: { params: URLSearchParams; result?: JournalResults }) {
  return <div className="journal-filter-fields">{fields.map(({ param, facet, label, format }) => {
    const value = params.get(param) ?? "";
    const counts: Counts = result?.facets[facet] ?? {};
    const values = [...new Set([...Object.keys(counts), ...(value ? [value] : [])])]
      .sort((a, b) => format(a).localeCompare(format(b)));
    return <label key={param}>{label}
      <select aria-label={label} value={value} onChange={(e) => filterChange({ [param]: e.target.value, faixa: undefined })}>
        <option value="">{L.any}</option>
        {values.map((key) => <option key={key} value={key}>{format(key)}{counts[key] ? ` · ${fmt(counts[key])}` : ""}</option>)}
      </select>
    </label>;
  })}</div>;
}

function Chips({ params, result }: { params: URLSearchParams; result?: JournalResults }) {
  const labels: [FilterKey, string][] = fields.flatMap(({ param, format }) => {
    const value = params.get(param);
    return value ? [[param, format(value)]] : [];
  });
  const q = params.get("q");
  const bucket = params.get("faixa");
  const object = params.get("registro");
  if (q) labels.unshift(["q", q]);
  if (bucket && result) labels.push(["faixa", bucketLabel(bucket, result.granularity)]);
  if (object) labels.push(["registro", object]);
  if (!labels.length) return null;
  return (
    <div className="journal-chips">
      {labels.map(([key, label]) => <button key={key} type="button" onClick={() => filterChange(key === "registro"
        ? { registro: undefined, tipo: undefined } : { [key]: undefined, ...(key !== "faixa" ? { faixa: undefined } : {}) })}>
        {label}<Icon name="fechar" />
      </button>)}
      <button type="button" className="link" onClick={() => filterChange(clear)}>{L.clear}</button>
    </div>
  );
}

interface Pages { first: string; events: JournalEvent[]; next?: string | null }
const pagesByQuery = new Map<string, Pages>();
const morePages = (key: string, pages: Pages) => {
  pagesByQuery.delete(key);
  pagesByQuery.set(key, pages);
  if (pagesByQuery.size > 12) pagesByQuery.delete(pagesByQuery.keys().next().value!);
};

export function JournalView({ project }: { project: string }) {
  const { query: params } = useRoute();
  const mobile = useMobile();
  const focus = useWorkFocus(project);
  const mode = params.get("periodo") || "7d";
  const from = params.get("desde") || "";
  const to = params.get("ate") || "";
  const validCustom = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)
    && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to)) && from <= to;
  const period: JournalQuery = mode === "custom" && validCustom
    ? { since: localBoundary(from), until: localBoundary(to, true) }
    : { since: mode === "all" ? undefined : mode === "custom" ? "7d" : mode };
  const object = params.get("objeto") ?? "";
  const task = params.get("tarefa") || undefined;
  const selected = params.get("evento") || "";
  const opts: JournalQuery = {
    ...period, zone,
    objeto: object || undefined,
    q: params.get("q") || undefined, operation: params.get("operacao") || undefined,
    nature: params.get("natureza") || undefined, task, agent: params.get("autor") || undefined,
    bucket: params.get("faixa") || undefined,
    item: params.get("registro") || undefined, item_nature: params.get("tipo") || undefined,
    focus: !task && focus?.scope && !focus.all ? focus.work : undefined,
  };
  const queryKey = JSON.stringify([project, opts]);
  const resource = useQuery(["journal-explore", project, opts], (signal) => exploreJournal(project, opts, signal));
  const result = resource.data;
  const [pages, setPages] = useState(() => pagesByQuery.get(queryKey));
  const [pageStatus, setPageStatus] = useState<{ key: string; busy?: boolean; error?: string }>();
  const nextController = useRef<AbortController | undefined>(undefined);
  const currentKey = useRef(queryKey);
  currentKey.current = queryKey;
  useEffect(() => () => nextController.current?.abort(), [queryKey]);

  const first = JSON.stringify([queryKey, result?.events[0]?.key, result?.events.at(-1)?.key, result?.total, result?.offline]);
  const stored = pagesByQuery.get(queryKey);
  const extra = pages?.first === first ? pages : stored?.first === first ? stored : undefined;
  const events = [...(result?.events ?? []), ...(extra?.events ?? [])];
  const next = extra ? extra.next : result?.next;
  const existing = selected && events.find((event) => event.key === selected);
  const lookup = useQuery<JournalResults>(selected && !existing ? ["journal-event", project, period, object, selected] : null,
    (signal) => exploreJournal(project, { ...period, zone, objeto: object || undefined, event: selected }, signal));
  const event = existing || lookup.data?.selected;

  const [filtersOpen, setFiltersOpen] = useState(false);
  const summaryKey = mobile ? "baak.journal.summary.mobile" : "baak.journal.summary";
  const [summaryOpen, setSummaryOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(summaryKey);
      return saved === null ? !mobile : saved === "open";
    } catch { return !mobile; }
  });
  const q = params.get("q") || "";
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const shortcut = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented
        || !(e.target instanceof HTMLElement) || e.target.closest("input,textarea,select,[contenteditable],dialog,[role=dialog]")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  async function loadMore() {
    if (!next || pageStatus?.key === first && pageStatus?.busy) return;
    const controller = new AbortController();
    nextController.current?.abort();
    nextController.current = controller;
    setPageStatus({ key: first, busy: true });
    try {
      const page = await exploreJournal(project, { ...opts, cursor: next }, controller.signal);
      if (controller.signal.aborted || currentKey.current !== queryKey) return;
      if (Boolean(page.offline) !== Boolean(result?.offline)) throw new Error(T.errors.offline);
      const seen = new Set(events.map((e) => e.key));
      const added = { first, events: [...(extra?.events ?? []), ...page.events.filter((e) => !seen.has(e.key))], next: page.next };
      morePages(queryKey, added);
      setPages(added);
      setPageStatus(undefined);
    } catch (error) {
      if (!controller.signal.aborted) setPageStatus({ key: first, error: error instanceof Error ? error.message : L.retry });
    }
  }

  const choose = (key: string) => setParams({ evento: key }, { push: !selected });
  const close = () => setParams({ evento: undefined });
  const follow = (id: string, type: string) => filterChange({ ...clear, objeto: undefined, registro: id, tipo: type });
  const pickOp = (op: string) => filterChange({ operacao: op, faixa: undefined });
  const pickAgent = (agent: string) => filterChange({ autor: agent, faixa: undefined });
  const filtered = filterKeys.some((key) => params.has(key));
  const inspector = selected ? event
    ? <Preview project={project} event={event} period={period} offline={!!result?.offline}
        select={choose} follow={follow} />
    : lookup.loading || !lookup.error && !lookup.data ? <p role="status">{L.loading}</p> : previewError(lookup.error?.message)
    : result && <SideSummary result={result} object={follow} author={pickAgent} />;

  return (
    <div className="pagina leitor journal-page" data-rota="journal">
      <ScreenHeader title={J.title} sub={L.subtitle}
        actions={<a className="botao" href={href(project, "pending")}>{J.openReview}</a>} />
      <DailyReport key={project} project={project} />
      <PeriodPicker mode={mode} from={from} to={to} />
      {object && <div className="diario-seguindo" data-objeto={object}
        data-tipo={object.includes("#") ? "requirement" : object.split("|").length === 3 ? "edge" : object.includes(":") ? "node" : "change"}>
        <Notice tone={resource.error ? "atencao" : "info"}>
          <p>{resource.error ? J.followFailed(resource.error.message) : J.following(`${followedKind(object)} ${object}`)}
            {" "}<CopyButton label={J.copyFollowLink} text={location.href} />
            {" "}<button type="button" className="link" onClick={() => filterChange({ objeto: undefined, faixa: undefined })}>{J.stopFollowing}</button>
          </p>
        </Notice>
      </div>}
      {result?.offline && <Notice tone="info">{L.offline(when(result.offline))}</Notice>}
      {result && focus && !task && <WorkFocusNotice focus={focus} screen="diario" kept={result.total}
        left={Math.max(0, result.scopeTotal - result.total)} />}
      {result && <details className="journal-summary" open={summaryOpen} onToggle={(e) => {
        const open = e.currentTarget.open;
        setSummaryOpen(open);
        try { localStorage.setItem(summaryKey, open ? "open" : "closed"); } catch { /* optional preference */ }
      }}>
        <summary><span><Icon name="pulso" />{L.summary}</span><small>{L.eventCount(result.total)}</small></summary>
        <Activity result={result} bucket={opts.bucket} activeOp={opts.operation}
          selectBucket={(value) => filterChange({ faixa: value })} selectOperation={pickOp} />
      </details>}
      <div className="journal-toolbar">
        <form role="search" className="journal-search" onSubmit={(e) => {
          e.preventDefault();
          filterChange({ q: search.trim(), faixa: undefined });
        }}>
          <label><Icon name="lupa" /><input ref={searchRef} type="search" aria-label={L.search}
            placeholder={L.placeholder} value={search} maxLength={240}
            onChange={(e) => setSearch(e.target.value)} /></label>
          <button type="submit" aria-label={L.search}><Icon name="avancar" /></button>
        </form>
        {mobile ? <button className="journal-filter-button" type="button" onClick={() => setFiltersOpen(true)}>
          <Icon name="ajustar" />{L.filters}
        </button> : <Filters params={params} result={result} />}
      </div>
      <Chips params={params} result={result} />
      <Async of={resource} loading={L.loading}>
        {(r) => (
          <div className="journal-columns">
            <section className="journal-main" aria-label={L.timeline}>
              <div className="journal-timeline-heading"><h2>{L.timeline}</h2>
                <span role="status">{L.shown(events.length, r.total)}</span></div>
              {next && <div className="journal-more">
                {pageStatus?.key === first && pageStatus.error && <p role="alert">{pageStatus.error}</p>}
                <button type="button" onClick={() => void loadMore()} disabled={pageStatus?.key === first && pageStatus.busy}>
                  {pageStatus?.key === first && pageStatus.busy ? L.loading : L.load}<Icon name="seta" />
                </button>
              </div>}
              {events.length ? <Timeline project={project} events={events} days={r.days} selected={selected} select={choose} />
                : <Empty action={filtered && <button onClick={() => filterChange(clear)}>{L.clear}</button>}>
                    {filtered || r.scopeTotal ? L.emptyFiltered : L.empty}
                  </Empty>}
            </section>
            {!mobile && <aside className="journal-inspector" aria-label={L.details}>
              <header><Icon name="mira" /><h2>{L.details}</h2>
                {selected && <button type="button" aria-label={L.close} onClick={close}><Icon name="fechar" /></button>}
              </header>
              <div className="journal-inspector-body">{inspector}</div>
            </aside>}
          </div>
        )}
      </Async>
      {mobile && <>
        <JournalDialog open={filtersOpen} title={L.filters} close={() => setFiltersOpen(false)}>
          <Filters params={params} result={result} />
          <button type="button" onClick={() => setFiltersOpen(false)}>{L.apply}</button>
        </JournalDialog>
        <JournalDialog open={!!selected} title={L.details} close={close}>{selected && inspector}</JournalDialog>
      </>}
    </div>
  );
}

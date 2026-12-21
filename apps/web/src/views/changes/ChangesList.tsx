// Lista de Changes (changes.html sem `m=`): indicadores e pipeline por fase do ciclo, busca por título, id, objetivo ou
// capacidade, filtro por estado e por alerta, ordenação, grupos recolhíveis por estado e prévia lateral com navegação.
// Estado na URL: `q=`, `estado=`, `alerta=1`, `ordem=` e `previa=`. Preferências de leitura (resumo aberto, grupos
// recolhidos) ficam no localStorage, porque não mudam o que a lista mostra, só quanto dela aparece.
import { WorkTabs } from "../../components/WorkTabs";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeIndexEntry } from "../../api";
import { Markdown } from "../../components/common";
import { announce, Async, CopyButton, ScreenHeader } from "../../components/ui";
import { useApi } from "../../data";
import { T } from "../../i18n";
import { href, setParams, useUrlParam } from "../../router";
import { AlertBadges, Kpi, Progress, StateBadge, Time } from "./Chrome";
import {
  alertsOf,
  byRecent,
  countOf,
  CYCLE,
  groupChanges,
  matchedElsewhere,
  matchSegments,
  needsAttention,
  percent,
  SORTS,
  sortChanges,
  sortKey,
  stateLabel,
  stateParam,
  stateSense,
  STATES,
  totalsOf,
  when,
} from "./model";
import "../../styles/changes.css";

const K = T.changes;
const TYPING_MS = 150;
const SUMMARY_KEY = "baak.changes.resumo";
const COLLAPSED_KEY = "baak.changes.recolhidos";
/** Links das linhas visíveis (grupos recolhidos ficam de fora da navegação por setas). */
const ROW = ".ch-lista:not([hidden]) .ch-cartao h3 a";

const isMobile = () => window.matchMedia("(max-width: 760px)").matches;

function readStore<V>(key: string, fallback: V): V {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as V);
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // armazenamento indisponível (modo privado, cota): a preferência vale só nesta visita
  }
}

export function ChangesIndex({ project }: { project: string }) {
  const list = useApi("changes", project);
  return (
    <div className="pagina leitor ch-pagina" data-rota="changes">
      <ScreenHeader title={K.title} sub={K.sub}>
        <WorkTabs project={project} active="changes" />
      </ScreenHeader>
      <Async of={list} loading={K.loading} empty={(l) => l.length === 0} emptyText={K.empty}>
        {(all) => <Explorer project={project} all={all} />}
      </Async>
    </div>
  );
}

/** Texto com os trechos que casam com a busca em `<mark>`. */
function Marked({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  return <>{matchSegments(text, query).map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : s.text))}</>;
}

function Explorer({ project, all }: { project: string; all: ChangeIndexEntry[] }) {
  const [q, setQ] = useUrlParam("q");
  // `estado=`: um dos três estados; links antigos (`estado=rascunho`, `estado=arquivada`) valem pelo estado de hoje
  const [rawState, setState] = useUrlParam("estado");
  const state = stateParam(rawState);
  const [alert, setAlert] = useUrlParam("alerta");
  const [order, setOrder] = useUrlParam("ordem");
  const [selected, setSelected] = useUrlParam("previa");
  const sort = sortKey(order);
  const alertOnly = alert === "1";
  const sorted = useMemo(() => sortChanges(all, sort), [all, sort]);
  const groups = useMemo(() => groupChanges(sorted, state, q, alertOnly), [sorted, state, q, alertOnly]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const filtered = Boolean(q || state || alertOnly);
  const change = all.find((c) => c.id === selected);
  const totals = useMemo(() => totalsOf(all), [all]);
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const picked = useRef(false);

  // resumo: lembra se a pessoa o deixou aberto; sem preferência, aberto no desktop e recolhido no celular
  const [summaryOpen, setSummaryOpen] = useState(() => readStore(SUMMARY_KEY, !isMobile()));
  // grupos recolhidos por estado (ex.: 23 rascunhos não empurram o resto para baixo)
  const [collapsed, setCollapsed] = useState<string[]>(() => readStore(COLLAPSED_KEY, [] as string[]));
  const saveCollapsed = (next: string[]) => {
    setCollapsed(next);
    writeStore(COLLAPSED_KEY, next);
  };
  // Anterior/Próxima percorrem só o que a lista mostra (grupos recolhidos ficam de fora)
  const visible = useMemo(() => groups.filter((g) => !collapsed.includes(g.state)).flatMap((g) => g.items), [groups, collapsed]);
  const toggleGroup = (s: string) => saveCollapsed(collapsed.includes(s) ? collapsed.filter((x) => x !== s) : [...collapsed, s]);
  /** Filtrar por um estado sempre mostra o grupo dele, mesmo que estivesse recolhido. */
  const pickState = (s: string) => {
    setState(s);
    if (s && collapsed.includes(s)) saveCollapsed(collapsed.filter((x) => x !== s));
  };

  // campo de busca: digitar troca a URL sem empilhar histórico
  const [text, setText] = useState(q);
  const written = useRef(q);
  useEffect(() => {
    if (q !== written.current) {
      written.current = q;
      setText(q);
    }
  }, [q]);
  useEffect(() => {
    if (text === written.current) return;
    const id = setTimeout(() => {
      written.current = text;
      setQ(text.trim());
    }, TYPING_MS);
    return () => clearTimeout(id);
  }, [text, setQ]);

  // `/` foca a busca de qualquer ponto da tela (fora de campos de texto)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key !== "/" || typing || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (change && picked.current) {
      picked.current = false;
      title.current?.focus({ preventScroll: true });
      if (isMobile()) title.current?.scrollIntoView({ block: "nearest" });
      else announce(K.previewAnnounce(change.title));
    }
  }, [change]);

  const choose = (id: string | undefined) => {
    picked.current = Boolean(id);
    setSelected(id ?? "", { push: Boolean(id) });
  };
  const close = () => {
    const link = selected ? document.querySelector<HTMLElement>(`[data-change="${CSS.escape(selected)}"] a`) : null;
    setSelected("");
    link?.focus();
  };
  /** Troca a Change da prévia sem mover o foco (setas na lista, Anterior/Próxima na prévia). */
  const follow = (c: ChangeIndexEntry) => {
    setSelected(c.id);
    announce(K.previewAnnounce(c.title));
    requestAnimationFrame(() => document.querySelector(`[data-change="${CSS.escape(c.id)}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const clearFilters = () => {
    setText("");
    setParams({ q: undefined, estado: undefined, alerta: undefined }, { push: true });
    search.current?.focus();
  };

  // setas percorrem as linhas; com a prévia aberta (desktop), ela acompanha a linha focada
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape" && change && !/^(INPUT|SELECT)$/.test(t.tagName)) return close();
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(root.current?.querySelectorAll<HTMLAnchorElement>(ROW) ?? [])];
    if (!rows.length) return;
    if (t === search.current) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        rows[0].focus();
      }
      return;
    }
    const i = rows.indexOf(t as HTMLAnchorElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)));
    rows[j].focus();
    rows[j].scrollIntoView({ block: "nearest" });
    const id = rows[j].closest<HTMLElement>("[data-change]")?.dataset.change;
    const next = id && change && !isMobile() ? all.find((c) => c.id === id) : undefined;
    if (next && next.id !== selected) follow(next);
  };

  return (
    <div ref={root} className={`ch-explorador${change ? " ch-com-previa" : ""}`} onKeyDown={onKeyDown}>
      <details
        className="ch-contexto-lista"
        open={summaryOpen}
        onToggle={(e) => {
          const open = e.currentTarget.open;
          if (open === summaryOpen) return;
          setSummaryOpen(open);
          writeStore(SUMMARY_KEY, open);
        }}
      >
        <summary>
          <span>{K.summary}</span>
          <span className="ch-resumo-digest">{K.summaryDigest(totals.open, percent(totals.done, totals.tasks), totals.alerts)}</span>
        </summary>
        <Kpis totals={totals} alertOnly={alertOnly} onToggleAlert={() => setAlert(alertOnly ? "" : "1", { push: true })} />
        <Pipeline all={all} state={state} onPick={(s) => pickState(state === s ? "" : s)} />
      </details>
      <div className="ch-resultados">
        <div className="ch-controles">
          <div className="ch-campo ch-campo-busca">
            <label htmlFor="ch-busca">
              {K.search}
              <kbd className="ch-atalho" title={K.searchHint} aria-hidden="true">
                /
              </kbd>
            </label>
            <input
              ref={search}
              id="ch-busca"
              type="search"
              value={text}
              placeholder={K.searchPlaceholder}
              aria-keyshortcuts="/"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="ch-campo">
            <label htmlFor="ch-filtro">{K.stateFilter}</label>
            <select id="ch-filtro" value={state} onChange={(e) => pickState(e.target.value)}>
              <option value="">{K.allStates}</option>
              {STATES.filter((s) => countOf(all, s)).map((s) => (
                <option key={s} value={s}>
                  {K.stateOption(stateLabel(s), countOf(all, s))}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="ch-situacao">
          <p className="ch-contagem" role="status">
            {filtered ? K.countFiltered(total, all.length) : K.count(total)}
          </p>
          {alertOnly && (
            <button type="button" className="ch-filtro-ativo" aria-pressed="true" onClick={() => setAlert("", { push: true })}>
              {K.alertFilter}
              <span aria-hidden="true">×</span>
            </button>
          )}
          {filtered && (
            <button type="button" className="link ch-limpar" onClick={clearFilters}>
              {K.clearFilters}
            </button>
          )}
          <span className="ch-ordem">
            <label htmlFor="ch-ordem">{K.sortLabel}</label>
            <select id="ch-ordem" value={sort} onChange={(e) => setOrder(e.target.value === SORTS[0] ? "" : e.target.value)}>
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {K.sorts[s]}
                </option>
              ))}
            </select>
          </span>
        </div>
        <div className="ch-grupos ch-grupos-changes">
          {groups.length === 0 && (
            <div className="vazio ch-vazio">
              <p>{K.noMatch}</p>
              <p className="ch-vazio-dica">{K.noMatchHint}</p>
              <button type="button" onClick={clearFilters}>
                {K.clearFilters}
              </button>
            </div>
          )}
          {groups.map((g) => {
            const open = !collapsed.includes(g.state);
            return (
              <section key={g.state} className="ch-grupo" data-estado={g.state} aria-labelledby={`g-${g.state}`}>
                <h2 id={`g-${g.state}`}>
                  <button
                    type="button"
                    className="ch-grupo-alternar"
                    aria-expanded={open}
                    aria-controls={`l-${g.state}`}
                    title={K.groupToggle(stateLabel(g.state), g.items.length, open)}
                    onClick={() => toggleGroup(g.state)}
                  >
                    <span className="ch-grupo-seta" aria-hidden="true" />
                    <StateBadge state={g.state} />
                    <span className="ch-grupo-sentido">{stateSense(g.state)}</span>
                    <span className="ch-grupo-n">{g.items.length}</span>
                  </button>
                </h2>
                <ul id={`l-${g.state}`} className="ch-lista" hidden={!open}>
                  {g.items.map((c) => (
                    <Row key={c.id} project={project} change={c} query={q} selected={c.id === selected} onChoose={choose} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
      <aside id="ch-previa" className="ch-previa" aria-label={K.previewTitle}>
        {change ? (
          <Preview project={project} change={change} list={visible} onClose={close} onStep={follow} titleRef={title} />
        ) : (
          <EmptyPreview project={project} all={all} onChoose={choose} />
        )}
      </aside>
    </div>
  );
}

function Row({ project, change: c, query, selected, onChoose }: { project: string; change: ChangeIndexEntry; query: string; selected: boolean; onChoose: (id: string) => void }) {
  const hit = matchedElsewhere(c, query);
  return (
    <li className="ch-cartao" data-change={c.id} data-estado={c.state}>
      <h3>
        <a
          href={href(project, "changes", c.id)}
          aria-controls="ch-previa"
          aria-expanded={selected}
          onClick={(e) => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onChoose(c.id);
          }}
        >
          <Marked text={c.title} query={query} />
        </a>
      </h3>
      {hit && (
        <p className="ch-cartao-casou">
          <span className="ch-cartao-campo">{K.matchedIn[hit.field]}</span>
          <span className="ch-cartao-trecho">{hit.field === "goal" ? <Marked text={hit.text} query={query} /> : <code><Marked text={hit.text} query={query} /></code>}</span>
        </p>
      )}
      <div className="ch-cartao-pe meta">
        <span className="vh">{stateLabel(c.state)}</span>
        <Progress done={c.tasks.done} total={c.tasks.total} />
        {c.phase && <span className="ch-cartao-fase">{K.phase(c.phase.name || c.phase.id)}</span>}
        <AlertBadges alerts={alertsOf(c)} />
        <span className="ch-cartao-quando">
          <Time iso={c.updatedAt} />
        </span>
      </div>
    </li>
  );
}

/** Sem Change escolhida: em vez de um painel vazio, o que pede retomada, o que mudou por último e os atalhos. */
function EmptyPreview({ project, all, onChoose }: { project: string; all: ChangeIndexEntry[]; onChoose: (id: string) => void }) {
  const attention = useMemo(() => needsAttention(all), [all]);
  const recent = useMemo(() => {
    const seen = new Set(attention.map((c) => c.id));
    return [...all].sort(byRecent).filter((c) => !seen.has(c.id)).slice(0, 3);
  }, [all, attention]);
  const item = (c: ChangeIndexEntry) => (
    <li key={c.id}>
      <a
        href={href(project, "changes", c.id)}
        onClick={(e) => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onChoose(c.id);
        }}
      >
        {c.title}
      </a>
      <span className="ch-atalho-meta meta">
        <StateBadge state={c.state} />
        <Progress done={c.tasks.done} total={c.tasks.total} />
      </span>
    </li>
  );
  return (
    <div className="ch-previa-vazia">
      <h2>{K.previewNone}</h2>
      <p>{K.previewNoneHint}</p>
      {attention.length > 0 && (
        <section className="ch-previa-sugestoes" aria-labelledby="ch-retomar">
          <h3 id="ch-retomar">{K.attentionTitle}</h3>
          <p className="ch-previa-dica">{K.attentionHint}</p>
          <ul>{attention.map(item)}</ul>
        </section>
      )}
      {recent.length > 0 && (
        <section className="ch-previa-sugestoes" aria-labelledby="ch-recentes">
          <h3 id="ch-recentes">{K.recentTitle}</h3>
          <ul>{recent.map(item)}</ul>
        </section>
      )}
      <section className="ch-previa-teclas" aria-labelledby="ch-teclas">
        <h3 id="ch-teclas">{K.shortcutsTitle}</h3>
        <dl>
          {K.shortcuts.map(([keys, what]) => (
            <div key={keys}>
              <dt>
                <kbd>{keys}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function Kpis({ totals: t, alertOnly, onToggleAlert }: { totals: ReturnType<typeof totalsOf>; alertOnly: boolean; onToggleAlert: () => void }) {
  return (
    <div className="ch-kpis">
      <Kpi label={K.kpiChanges} value={t.changes} detail={K.kpiOpen(t.open)} />
      <Kpi label={K.kpiTasks} value={`${t.done}/${t.tasks}`} detail={t.tasks ? K.kpiPercent(percent(t.done, t.tasks)) : undefined} />
      <Kpi label={K.kpiCapabilities} value={t.capabilities} />
      {/* só pinta de atenção quando há alerta; com alerta, o indicador filtra a lista */}
      {t.alerts > 0 ? (
        <Kpi
          label={K.kpiAlerts}
          value={t.alerts}
          detail={K.kpiAlertsHint}
          tone="atencao"
          pressed={alertOnly}
          title={alertOnly ? K.alertFilterOn : K.alertFilterOff}
          onClick={onToggleAlert}
        />
      ) : (
        <Kpi label={K.kpiAlerts} value={t.alerts} detail={K.kpiAlertsHint} />
      )}
    </div>
  );
}

/** Os três estados do ciclo, com quantas Changes há em cada um (clicar filtra a lista). */
function Pipeline({ all, state, onPick }: { all: ChangeIndexEntry[]; state: string; onPick: (state: string) => void }) {
  const cancelled = countOf(all, "cancelada");
  return (
    <nav className="ch-pipeline ch-pipeline-etapas" aria-label={K.pipeline}>
      <ol>
        {CYCLE.map((s) => {
          const n = countOf(all, s);
          return (
            <li key={s}>
              <button type="button" data-estado={s} aria-pressed={state === s} disabled={!n} aria-label={K.phaseLabel(stateLabel(s), n)} onClick={() => onPick(s)}>
                <span className="ch-fase-num">{n}</span>
                <span className="ch-fase-rot">{stateLabel(s)}</span>
                <span className="ch-fase-sentido">{stateSense(s)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {cancelled > 0 && (
        <button type="button" className="ch-fase-cancelada" data-estado="cancelada" aria-pressed={state === "cancelada"} onClick={() => onPick("cancelada")}>
          {K.cancelledCount(cancelled)}
        </button>
      )}
    </nav>
  );
}

function Preview({
  project,
  change: c,
  list,
  onClose,
  onStep,
  titleRef,
}: {
  project: string;
  change: ChangeIndexEntry;
  list: ChangeIndexEntry[];
  onClose: () => void;
  onStep: (c: ChangeIndexEntry) => void;
  titleRef: React.Ref<HTMLHeadingElement>;
}) {
  const i = list.findIndex((x) => x.id === c.id);
  const prev = i > 0 ? list[i - 1] : undefined;
  const next = i >= 0 && i < list.length - 1 ? list[i + 1] : undefined;
  const left = c.tasks.total - c.tasks.done;
  return (
    <div>
      <div className="ch-previa-barra">
        <span>
          {K.previewTitle}
          {i >= 0 && <span className="ch-previa-pos"> · {K.position(i + 1, list.length)}</span>}
        </span>
        <span className="ch-previa-acoes">
          <button type="button" disabled={!prev} onClick={() => prev && onStep(prev)} title={prev?.title}>
            <span aria-hidden="true">‹ </span>
            {K.previous}
          </button>
          <button type="button" disabled={!next} onClick={() => next && onStep(next)} title={next?.title}>
            {K.next}
            <span aria-hidden="true"> ›</span>
          </button>
          <button type="button" onClick={onClose}>
            {K.previewClose}
          </button>
        </span>
      </div>
      <h2 ref={titleRef} tabIndex={-1}>
        {c.title}
      </h2>
      <p className="meta">
        <StateBadge state={c.state} />
        <code>{c.id}</code>
        <CopyButton text={c.id} label={K.copyId} className="ch-copiar" />
        <AlertBadges alerts={alertsOf(c)} />
      </p>
      <a className="ch-abrir" href={href(project, "changes", c.id)}>
        {K.openFull}
        <span aria-hidden="true"> →</span>
      </a>
      <div className="ch-previa-bloco">
        <h3>{K.goal}</h3>
        <Markdown text={c.goal || K.noGoal} />
      </div>
      <dl className="ch-previa-dados">
        <div>
          <dt>{K.progress}</dt>
          <dd>
            <Progress done={c.tasks.done} total={c.tasks.total} />
            {c.tasks.total > 0 && <span className="ch-previa-falta">{left ? K.remaining(left) : K.allDone}</span>}
          </dd>
        </div>
        <div>
          <dt>{K.revision}</dt>
          <dd>
            {K.revisionShort(c.revision)}
            {c.imported ? ` · ${K.imported}` : ""}
          </dd>
        </div>
        <div>
          <dt>{K.updatedAt}</dt>
          <dd>
            <Time iso={c.updatedAt} />
            {c.updatedAt && <span className="ch-previa-exato">{when(c.updatedAt)}</span>}
          </dd>
        </div>
        {c.phase && (
          <div>
            <dt>{K.roadmapPhase}</dt>
            <dd>{c.phase.name || c.phase.id}</dd>
          </div>
        )}
        {c.capabilities.length > 0 && (
          <div className="ch-previa-caps">
            <dt>{K.capabilities}</dt>
            <dd>
              <ul className="ch-caps">
                {c.capabilities.map((cap) => (
                  <li key={cap}>{cap}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

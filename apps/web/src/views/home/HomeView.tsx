import { lastCanvas, graphOfCanvas } from "../../canvas/return";
import { browserLocale } from "../../i18n/locale";
// Tela Início (inicio.html do viewer): retomada do trabalho pela Change em destaque (`GET /changes` e, só para ela,
// `GET /changes/{id}/next`) e atividade recente do projeto (`GET /api/projects/{p}/home`). As duas carregam e falham
// de forma independente; o Início só orienta, nunca executa transições.
import type { ReactNode } from "react";
import { api, type ChangeIndexEntry, type ChangeReview, type ChangeReviewItem, type HomeData, type Project } from "../../api";
import { BarsChart } from "../../components/Charts";
import { Icon } from "../../components/Icon";
import { Async, Notice, ScreenHeader } from "../../components/ui";
import { useApi, useQuery } from "../../data";
import { clock, fmt, localDay, localZone, natureLabel, T, when } from "../../i18n";
import { adminHref, href, lastTrail, legacyHref, useActiveWork } from "../../router";
import { DaysChart } from "./DaysChart";
import { useConnection } from "../../offline";
import { dayName, groupByDay, guidance, lastChange, percent, pickResume, variation, verbs, type Recent } from "./model";
import "../../styles/home.css";

const H = T.home;

export function HomeView({ project }: { project: string }) {
  const home = useApi("home", project);
  const resume = lastCanvas(project);
  const summaries = useApi("projects");
  const summary = summaries.data?.find((p) => p.name === project);
  const data = home.data;
  return (
    <div className="pagina inicio">
      <ScreenHeader
        title={H.title}
        sub={data ? T.projects.totals(data.totals.nodes, data.totals.edges, data.totals.canvases) : project}
        actions={
          <>
            <a className="botao" href={href(project, "pending")}>
              <Icon name="alerta" />
              {H.review}
            </a>
            <a className="botao primario" href={href(project, "graph")}>
              <Icon name="rede" />
              {H.openGraph}
            </a>
          </>
        }
      />
      {resume && <ResumeCanvas project={project} point={resume} />}
      <ResumeWork key={project} project={project} />
      <ReviewAfterChanges project={project} />
      <Async of={home} loading={H.loading}>
        {(d) => <Dashboard project={project} data={d} summary={summary} />}
      </Async>
    </div>
  );
}

function ResumeCanvas({ project, point }: {project: string; point: NonNullable<ReturnType<typeof lastCanvas>>}) {
  const doc = useApi("canvasIndex", project).data?.find(c=>c.id === point.id);
  if (!doc) return null;
  return (
    <section className="retomar-canvas">
      <div>
        <span className="muted">{browserLocale()==="en-US" ? "Resume investigation" : "Retomar investigação"}</span>
        <h2>{doc.titulo}</h2>
      </div>
      <a className="botao" href={graphOfCanvas(project, doc.id, point.section)}><Icon name="rede" />{T.nav.graph}</a>
      <a className="botao primario" href={href(project, "canvas", doc.id, { secao: point.section })}>{browserLocale()==="en-US" ? "Open Canvas" : "Abrir Canvas"}</a>
    </section>
  );
}

function Dashboard({ project, data, summary }: { project: string; data: HomeData; summary?: Project }) {
  const today = data.generatedAt.slice(0, 10);
  const total = data.byDay.reduce((t, x) => t + x.events, 0);
  const items = data.totals.nodes + data.totals.edges + data.totals.canvases;
  return (
    <div className="in-conteudo">
      <Start project={project} summary={summary} empty={items === 0} />
      {total === 0 && items === 0 && (
        <Notice live>
          {H.emptyProject} <a href={adminHref}>{H.emptyProjectHow}</a>
        </Notice>
      )}
      {total === 0 && items > 0 && <Notice live>{H.quietProject(data.totals.nodes)}</Notice>}
      <Kpis week={data.week} />
      <Card title={H.byDay(data.days)}>
        <DaysChart days={data.byDay} today={today} />
      </Card>
      <div className="in-duas">
        <Card title={H.byDomain}>
          {data.byDomain.length === 0 ? (
            <p className="in-vazio">{H.noDomainWrites}</p>
          ) : (
            <div className="compacto">
              <BarsChart
                label={H.byDomainLabel}
                compact
                data={{
                  categorias: data.byDomain.map((x) => (x.name === "sem-dominio" || x.name === "no-domain" ? H.noDomain : x.name)),
                  series: [{ rotulo: H.writesSeries, valores: data.byDomain.map((x) => x.events) }],
                }}
              />
            </div>
          )}
        </Card>
        <Card title={H.byAgent}>
          <Ranking items={data.byAgent} empty={H.noAgents} />
          <h3 className="in-sub-h">{H.byTask}</h3>
          <Ranking items={data.byTask} empty={H.noTasks} link={(name) => href(project, "tasks", name)} linkLabel={H.openTask} />
        </Card>
      </div>
      <Card title={H.recent}>
        <Recents project={project} items={data.recent} today={localDay(data.generatedAt)} />
        <a className="in-ver-todas" href={href(project, "graph", undefined, { mud: "7d" })}>
          {H.weekOnGraph}
        </a>
        <a className="in-ver-todas" href={href(project, "journal")}>
          {H.allActivity}
        </a>
      </Card>
    </div>
  );
}

function Start({ project, summary, empty }: { project: string; summary?: Project; empty: boolean }) {
  const remembered = lastTrail(project);
  const trails = summary?.trails ?? [];
  const trail = trails.find((t) => t.id === remembered?.t) ?? (empty ? undefined : trails[0]);
  const step = trail && remembered?.t === trail.id ? remembered.passo : undefined;
  const health = [
    summary?.overdue ? H.healthOverdue(summary.overdue) : "",
    summary?.suspect ? H.healthSuspect(summary.suspect) : "",
    summary?.openChanges ? H.healthChanges(summary.openChanges) : "",
  ].filter(Boolean);
  const shortcuts = [
    [href(project, "search"), H.startSearch, H.startSearchHint, "lupa"],
    [href(project, "graph"), H.startExplore, H.startExploreHint, "rede"],
    [href(project, "pending"), H.startReview, H.startReviewHint, "alerta"],
  ] as const;
  return (
    <section className="in-cartao in-comecar" aria-labelledby="in-comecar-t">
      <h2 id="in-comecar-t">{H.start}</h2>
      <ul className="in-atalhos">
        {shortcuts.map(([to, label, hint, icon]) => (
          <li key={to}>
            <a className="in-atalho" href={to}>
              <strong>
                <Icon name={icon} />
                {label}
              </strong>
              <small className="muted">{hint}</small>
            </a>
          </li>
        ))}
        {trail && (
          <li>
            <a className="in-atalho" href={href(project, "graph", undefined, { t: trail.id, passo: step ?? "1" })}>
              <strong>{step ? H.resumeTrail(trail.title, step) : H.startTrail(trail.title)}</strong>
              <small className="muted">{H.trailsHint}</small>
            </a>
          </li>
        )}
      </ul>
      <p className="in-saude" role="status" aria-label={H.health}>
        <span className="muted">{H.health}: </span>
        {health.length === 0 ? H.healthOk : health.join(" · ")}
      </p>
    </section>
  );
}

// ------------------------------------------------------------------ revisão depois das Changes (changes#revisao-apos-conclusao)

const REVIEW_SHOWN = 5;

function reviewHref(project: string, i: ChangeReviewItem): string {
  if (i.tipo === "no") return href(project, "graph", undefined, { sel: i.id });
  if (i.tipo === "canvas") return href(project, "canvas", i.id);
  if (i.tipo === "requisito") {
    const [cap, req] = i.id.split("#");
    return href(project, "specs", cap, { req });
  }
  return href(project, "changes", i.change ?? "");
}

function reviewReason(i: ChangeReviewItem): string {
  if (i.tipo === "evidencia") return H.reviewEvidence(i.change ?? "", i.arquivo ?? "");
  if (i.motivo === "fonte") return H.reviewSource(i.arquivo ?? "");
  return H.reviewCites((i.nos ?? []).join(", "));
}

/** O que as Changes concluídas deixaram para revisar; carrega e falha à parte, e some quando não há nada. */
function ReviewAfterChanges({ project }: { project: string }) {
  const reviews = useApi("pendingChanges", project);
  if (reviews.error) {
    return (
      <p className="in-revisar-falha muted" role="status">
        {H.reviewFailed}
      </p>
    );
  }
  if (!reviews.data?.length) return null;
  return (
    <section className="in-cartao in-revisar" aria-labelledby="in-revisar-t" data-changes={reviews.data.length}>
      <h2 id="in-revisar-t">
        <Icon name="alerta" />
        {H.reviewAfter}
      </h2>
      <p className="muted">{H.reviewAfterHint}</p>
      {reviews.data.map((r) => (
        <ReviewGroup key={r.change} project={project} review={r} />
      ))}
      <a className="in-ver-todas" href={href(project, "pending")}>
        {H.reviewOpenAll}
      </a>
    </section>
  );
}

function ReviewGroup({ project, review: r }: { project: string; review: ChangeReview }) {
  // um aviso por arquivo de origem (changes#avisos-agrupados); a lista de consumidores abre ao expandir
  const byId = new Map(r.items.map((i) => [`${i.tipo}:${i.id}`, i]));
  const groups = r.groups ?? [{ arquivo: null, consumidores: r.items.length, itens: r.items }];
  return (
    <div className="in-revisar-change" data-change={r.change}>
      <h3>
        <a href={href(project, "changes", r.change)}>{H.reviewOf(r.title ?? r.change)}</a>
        {r.closed > 0 && <small className="muted"> · {H.reviewClosed(r.closed)}</small>}
      </h3>
      {groups.map((g) => (
        <details key={g.arquivo ?? "-"} className="in-revisar-arquivo" data-arquivo={g.arquivo ?? ""} data-consumidores={g.consumidores}>
          <summary>{g.arquivo ? H.reviewFile(g.arquivo, g.consumidores) : H.reviewNoFile(g.consumidores)}</summary>
          <ul>
            {g.itens.slice(0, REVIEW_SHOWN * 4).map((ref) => {
              const i = byId.get(`${ref.tipo}:${ref.id}`) ?? (ref as ChangeReviewItem);
              return (
                <li key={`${i.tipo}:${i.id}`} data-tipo={i.tipo} data-id={i.id}>
                  <span className="selo">{H.reviewKind[i.tipo] ?? i.tipo}</span> <a href={reviewHref(project, i)}>{i.titulo || i.id}</a>
                  <small className="muted"> — {reviewReason(i)}</small>
                </li>
              );
            })}
          </ul>
          {g.itens.length > REVIEW_SHOWN * 4 && <p className="muted">{H.reviewMore(g.itens.length - REVIEW_SHOWN * 4)}</p>}
        </details>
      ))}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="in-cartao">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Kpis({ week }: { week: HomeData["week"] }) {
  const v = variation(week.events, week.previous);
  const kpi = (label: string, value: number, extra?: ReactNode) => (
    <li>
      <span className="in-kpi-rot">{label}</span>
      <strong className="in-kpi-num">{fmt(value)}</strong>
      {extra}
    </li>
  );
  return (
    <ul className="in-kpis" aria-label={H.kpis}>
      {kpi(H.writes, week.events, v.text && <span className={`in-delta${v.tone ? ` in-${v.tone}` : ""}`}>{v.text}</span>)}
      {kpi(H.items, week.items)}
      {kpi(H.created, week.created)}
      {kpi(H.agents, week.agents)}
    </ul>
  );
}

function Ranking({
  items,
  empty,
  link,
  linkLabel,
}: {
  items: { name: string; events: number }[];
  empty: string;
  link?: (name: string) => string;
  linkLabel?: (name: string) => string;
}) {
  if (items.length === 0) return <p className="in-vazio">{empty}</p>;
  const max = Math.max(...items.map((x) => x.events));
  return (
    <ol className="in-ranking">
      {items.map((x) => (
        <li key={x.name}>
          {link ? (
            <a href={link(x.name)} title={linkLabel?.(x.name)}>
              {x.name}
            </a>
          ) : (
            <span>{x.name}</span>
          )}
          <span className="in-trilho" aria-hidden>
            <i style={{ width: `${Math.max(4, Math.round((x.events / max) * 100))}%` }} />
          </span>
          <span className="in-n">{fmt(x.events)}</span>
        </li>
      ))}
    </ol>
  );
}

function Recents({ project, items, today }: { project: string; items: Recent[]; today: string }) {
  if (items.length === 0) return <p className="in-vazio">{H.noRecent}</p>;
  return (
    <div className="in-recentes">
      <p className="in-fuso">{H.zone(localZone)}</p>
      {groupByDay(items).map(({ day, items: list }) => (
        <div className="in-dia" key={day}>
          <h3>{dayName(day, today)}</h3>
          <ul>
            {list.map((it) => {
              const nature = natureLabel(it.nature) + (it.type && it.nature !== "canvas" ? ` · ${it.type}` : "");
              const meta = [verbs(it.operations), nature, it.by].filter(Boolean).join(" · ");
              return (
                <li key={`${it.nature}-${it.id}`} className={`in-item in-${it.nature}`}>
                  {it.link && !it.removed ? (
                    <a href={legacyHref(project, it.link)}>{it.title}</a>
                  ) : (
                    <span className="in-removido">{`${it.title} (${H.removed})`}</span>
                  )}
                  <small>
                    {meta} ·{" "}
                    <time dateTime={it.last} title={`${when(it.last)} (${localZone})`}>
                      {clock(it.last)}
                    </time>
                  </small>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ retomada do trabalho

/** A Change em destaque, sua situação e até duas outras abertas. Sem Changes abertas, não ocupa espaço. */
function ResumeWork({ project }: { project: string }) {
  const work = useActiveWork(project);
  return work ? <ResumeInWork key={work.id} project={project} work={work.id} /> : <ResumeCard project={project} />;
}

/** Com Trabalho ativo: as Changes dele vêm do relatório que a barra já leu (mesmo cache, nenhuma leitura a mais). */
function ResumeInWork({ project, work }: { project: string; work: string }) {
  const report = useApi("task", project, work);
  if (!report.data && !report.error) return null;
  return <ResumeCard project={project} work={work} workChanges={report.data?.changes.map((c) => c.id) ?? []} />;
}

function ResumeCard({ project, work, workChanges }: { project: string; work?: string; workChanges?: string[] }) {
  const list = useApi("changes", project);
  if (!list.data) {
    if (!list.error) return null;
    return (
      <div className="in-retomar-falha" role="status">
        <p>{H.resumeLoadFailed}</p>
        <button type="button" onClick={() => void list.reload()}>
          {T.ui.retry}
        </button>
      </div>
    );
  }
  const resume = pickResume(list.data, lastChange(project), workChanges);
  if (!resume) return null;
  const { featured: c, origin, others } = resume;
  const open = href(project, "changes", c.id);
  return (
    <section className="in-cartao in-retomar" aria-labelledby="in-retomar-t" data-origem={origin}>
      <h2 id="in-retomar-t">
        <span className="in-retomar-rot">{H.resume}</span>
        {H.resumeOrigin[origin]}
      </h2>
      <p className="in-retomar-dica muted">{origin === "work" && work ? H.resumeWorkHint(work) : origin === "visit" ? H.resumeVisitHint : H.resumeActivityHint}</p>
      <div className="in-destaque" data-id={c.id}>
        <p className="in-destaque-titulo">
          <a href={open}>{c.title}</a>
        </p>
        {c.goal && <p className="in-destaque-objetivo">{c.goal}</p>}
        <p className="in-destaque-meta">
          <StateTag state={c.state} />
          <span>{H.resumeRevision(c.revision)}</span>
          {c.tasks.total > 0 && <TaskProgress done={c.tasks.done} total={c.tasks.total} />}
        </p>
        <Situation project={project} entry={c} reloadList={list.reload} />
        <p className="in-destaque-acoes">
          <a className="botao primario" href={open} aria-label={H.resumeOpenLabel(c.title)}>
            {H.resumeOpen}
          </a>
        </p>
      </div>
      {others.length > 0 && (
        <>
          <h3 className="in-sub-h">{H.resumeOthers}</h3>
          <ul className="in-outras">
            {others.map((o) => (
              <li key={o.id} data-id={o.id}>
                <a href={href(project, "changes", o.id)}>{o.title}</a>
                <StateTag state={o.state} />
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="in-retomar-links">
        <a href={href(project, "changes")}>{H.resumeSeeAll(resume.open)}</a>
        <a href={href(project, "roadmap")}>{H.resumeRoadmap}</a>
      </p>
    </section>
  );
}

function StateTag({ state }: { state: string }) {
  return (
    <span className="selo in-estado" data-estado={state}>
      <span className="in-ponto" aria-hidden="true" />
      {H.resumeStates[state] ?? state}
    </span>
  );
}

function TaskProgress({ done, total }: { done: number; total: number }) {
  return (
    <span className="in-progresso" data-completo={done === total ? "1" : undefined}>
      <progress max={total} value={done} aria-label={H.resumeTasksLabel(done, total)} />
      <span>{H.resumeTasks(done, total)}</span>
      <span className="in-pct">{percent(done, total)}%</span>
    </span>
  );
}

/**
 * Situação da Change em destaque com os critérios do detalhe (`next`): bloqueio, depois pendências, por fim a ação
 * disponível. Uma resposta de outra revisão ou estado, ou vinda do armazenamento local, não afirma prontidão.
 */
function Situation({ project, entry, reloadList }: { project: string; entry: ChangeIndexEntry; reloadList: () => Promise<void> }) {
  const next = useQuery(["changeNext", project, entry.id], () => api.changeNext(project, entry.id));
  const connection = useConnection();
  const open = href(project, "changes", entry.id);
  const retry = (
    <button type="button" onClick={() => void next.reload()}>
      {T.ui.retry}
    </button>
  );
  let body: ReactNode;
  if (!next.data) {
    body = next.error ? (
      <>
        <p>{H.resumeUnavailable}</p>
        {retry}
      </>
    ) : (
      <p className="muted">{H.resumeChecking}</p>
    );
  } else if (connection.fromCache) {
    body = (
      <>
        <p>{H.resumeSaved}</p>
        {retry}
      </>
    );
  } else {
    const g = guidance(entry, next.data);
    if (g.kind === "closed") return null;
    body =
      g.kind === "blocked" ? (
        <>
          <p>
            <strong>{H.resumeBlocked(H.resumeCodes[g.code] ?? g.message)}</strong>
            {g.items.length > 0 && <span className="in-itens">: {g.items.join(", ")}</span>}
          </p>
          <a href={open}>{H.resumeSeeBlock}</a>
        </>
      ) : g.kind === "pending" ? (
        <>
          <p>{H.resumePending}</p>
          <ul>
            {g.codes.map((code) => (
              <li key={code}>{H.resumeCodes[code] ?? code}</li>
            ))}
          </ul>
          <a href={open}>{H.resumeReviewPending}</a>
        </>
      ) : g.kind === "available" ? (
        <>
          <p>{H.resumeAvailable(H.resumeActions[g.action] ?? g.action)}</p>
          <a href={open}>{H.resumeEvaluate}</a>
        </>
      ) : (
        <>
          <p>{H.resumeDiverged}</p>
          <button type="button" onClick={() => void Promise.all([reloadList(), next.reload()])}>
            {T.ui.retry}
          </button>
        </>
      );
    return (
      <div className="in-situacao" data-situacao={g.kind} role="status" aria-label={H.resumeSituation}>
        {body}
      </div>
    );
  }
  return (
    <div className="in-situacao" data-situacao={next.data ? "salva" : next.error ? "falha" : "carregando"} role="status" aria-label={H.resumeSituation}>
      {body}
    </div>
  );
}

import { useId, useState } from "react";
import { api } from "../../api";
import { Icon } from "../../components/Icon";
import { Empty, Failure, Loading, TabPanel, Tabs } from "../../components/ui";
import { WorkTabs } from "../../components/WorkTabs";
import { invalidate, useQuery } from "../../data";
import { fmt, T, when, utc } from "../../i18n";
import { href, setParams } from "../../router";
import type { ScreenProps } from "../../screens";
import { ActionPlan, ContextReading, DiffReading, Overview, ReviewState, kindLabel, type ReadingProps } from "./ReviewPerspectives";
import { findingInFile, type FileRef, type Finding, type Review, type ReviewFilters, type ReviewRun } from "./model";
import "./reviews.css";

const R = T.reviews;
const views = ["overview", "diff", "context", "plan"] as const;

export function ReviewsView({ project, arg, route }: ScreenProps) {
  const filters: ReviewFilters = {
    change: route.query.get("change") || undefined,
    spec: route.query.get("spec") || undefined,
    node: route.query.get("node") || undefined,
  };
  const status = route.query.get("status") || "";
  return (
    <div className={`pagina leitor ch-pagina reviews${arg ? " reviews-detail" : ""}`} data-rota="reviews">
      {arg ? (
        <>
          <WorkTabs project={project} active="reviews" />
          <a className="reviews-back" href={href(project, "reviews", undefined, { ...filters, status })}>
            <Icon name="voltar" /> {R.history}
          </a>
          <ReviewDetail project={project} id={arg} query={route.query} />
        </>
      ) : (
        <>
          <header className="doc-topo">
            <h1>{T.nav.reviews}</h1>
            <p className="descricao">{R.intro}</p>
          </header>
          <WorkTabs project={project} active="reviews" />
          <ReviewIndex key={JSON.stringify(filters)} project={project} filters={filters} status={status} />
        </>
      )}
    </div>
  );
}

function ReviewIndex({ project, filters, status }: { project: string; filters: ReviewFilters; status: string }) {
  const filterLabel = useId();
  const [offsets, setOffsets] = useState<number[]>([]);
  const first = useQuery(["engineeringReviews", project, filters, 0], () => api.engineeringReviews(project, filters, 0));
  const scoped = !!(filters.change || filters.spec || filters.node);
  return (
    <section className="reviews-history" aria-label={R.history}>
      <header className="reviews-row">
        <h2>{R.history} {first.data && <span className="reviews-total">{fmt(first.data.total)}</span>}</h2>
        <label className="reviews-filter">
          <span id={filterLabel}>{R.filter}</span>
          <select aria-labelledby={filterLabel} value={status} onChange={(event) => setParams({ status: event.target.value })}>
            <option value="">{R.all}</option>
            <option value="open">{R.status.open}</option>
            <option value="finished">{R.status.finished}</option>
          </select>
        </label>
      </header>
      {scoped && (
        <p className="reviews-scope">
          <strong>{R.contextLink}</strong>
          {[filters.change, filters.spec, filters.node].filter(Boolean).map((value, index) => <code key={index}>{value}</code>)}
          <a href={href(project, "reviews")}>{R.clear}</a>
        </p>
      )}
      {!first.data && (first.error ? <Failure error={first.error} retry={first.reload} /> : <Loading />)}
      {first.data && (() => {
        const visible = first.data.reviews.filter((item) => !status || item.status === status);
        return visible.length > 0
          ? <ReviewRows project={project} reviews={visible} filters={filters} status={status} />
          : <Empty>{scoped || status ? R.empty : R.indexIntro}</Empty>;
      })()}
      {offsets.map((offset, index) => (
        <ReviewIndexPage key={offset} project={project} filters={filters} status={status} offset={offset}
          loadMore={index === offsets.length - 1 ? (next) => setOffsets([...offsets, next]) : undefined} />
      ))}
      {first.data?.nextOffset != null && offsets.length === 0 && (
        <button type="button" onClick={() => setOffsets([first.data!.nextOffset!])}>{R.loadReviews}</button>
      )}
    </section>
  );
}

function ReviewIndexPage({ project, filters, status, offset, loadMore }: {
  project: string; filters: ReviewFilters; status: string; offset: number; loadMore?: (next: number) => void;
}) {
  const page = useQuery(["engineeringReviews", project, filters, offset], () => api.engineeringReviews(project, filters, offset));
  if (!page.data) return page.error ? <Failure error={page.error} retry={page.reload} /> : <Loading />;
  const next = page.data.nextOffset;
  return (
    <>
      <ReviewRows project={project} reviews={page.data.reviews.filter((item) => !status || item.status === status)} filters={filters} status={status} />
      {next != null && loadMore && <button type="button" onClick={() => loadMore(next)}>{R.loadReviews}</button>}
    </>
  );
}

function ReviewRows({ project, reviews, filters, status }: { project: string; reviews: Review[]; filters: ReviewFilters; status: string }) {
  if (!reviews.length) return null;
  return (
    <ul className="reviews-index">
      {reviews.map((review) => (
        <li key={review.id}>
          <a href={href(project, "reviews", review.id, { ...filters, status })}>
            <div className="reviews-item-title">
              <strong>{review.title}</strong>
              <span>{kindLabel(review.target.kind)} · {review.modes.map(kindLabel).join(" · ")}{review.changeId && <> · {review.changeId}</>}</span>
            </div>
            <div className="reviews-index-summary">
              <ReviewState value={review.status} />
              <ReviewState value={review.latestRunStatus} />
            </div>
            <dl className="reviews-index-counts">
              <div><dt>{R.findings}</dt><dd>{fmt(review.findingCount)}</dd></div>
              <div><dt>{R.confirmed}</dt><dd>{fmt(review.confirmedCount)}</dd></div>
            </dl>
            <time dateTime={review.updatedAt} title={utc(review.updatedAt)}>{when(review.updatedAt)}</time>
            <Icon name="avancar" />
          </a>
        </li>
      ))}
    </ul>
  );
}

function ReviewDetail({ project, id, query }: { project: string; id: string; query: URLSearchParams }) {
  const runLabel = useId();
  const request = useQuery(["engineeringReview", project, id], () => api.engineeringReview(project, id));
  if (!request.data) return request.error ? <Failure error={request.error} retry={request.reload} /> : <Loading />;
  const review = request.data;
  const runId = query.get("run");
  const run = review.runs.find((item) => item.id === runId) ?? review.runs.find((item) => item.id === review.latestRunId);
  return (
    <>
      <header className="reviews-detail-heading">
        <div>
          <div className="reviews-state-row">
            <ReviewState value={review.status} />
            {run && <ReviewState value={run.status} />}
          </div>
          <h1>{review.title}</h1>
          <p>{kindLabel(review.target.kind)} · {kindLabel(review.profile)} · {review.modes.map(kindLabel).join(" · ")}</p>
          {review.changeId && <a href={href(project, "changes", review.changeId)}>{review.changeId}</a>}
          {review.summary && <p>{review.summary}</p>}
        </div>
        <label className="reviews-filter">
          <span id={runLabel}>{R.run}</span>
          <select aria-labelledby={runLabel} value={run?.id ?? ""} onChange={(event) => setParams({ run: event.target.value, finding: null, repo: null, file: null, focusNode: null }, { push: true })}>
            {[...review.runs].reverse().map((item) => (
              <option key={item.id} value={item.id}>{when(item.createdAt)} · {item.id === review.latestRunId ? R.latest : `#${fmt(review.runs.indexOf(item) + 1)}`}</option>
            ))}
          </select>
        </label>
      </header>
      {request.error && <Failure error={request.error} retry={request.reload} retained />}
      {review.stale !== false && <p role="status" className="reviews-notice">{review.stale ? R.stale : R.freshnessUnknown}</p>}
      {run?.failure && <p role="status" className="reviews-notice">{run.failure}</p>}
      {run && <RunReading key={run.id} project={project} review={review} run={run} query={query} />}
    </>
  );
}

function RunReading({ project, review, run, query }: { project: string; review: Review; run: ReviewRun; query: URLSearchParams }) {
  const tabId = useId();
  const [more, setMore] = useState<number | null>(null);
  const [corrections, setCorrections] = useState<string[]>([]);
  const [createdChange, setCreatedChange] = useState<string>();
  const selected = query.get("view");
  const view = views.find((item) => item === selected) ?? "overview";
  const resource = useQuery(["engineeringReviewContext", project, review.id, run.id, more], async () => {
    const files = [];
    let offset: number | null = 0;
    let data;
    do {
      const page = await api.engineeringReviewContext(project, review.id, { runId: run.id, offset, limit: 12 });
      files.push(...page.files);
      data = page;
      offset = page.nextOffset;
    } while (offset != null && more != null && offset <= more);
    return { ...data, files };
  });
  const finding = run.findings.find((item) => item.id === query.get("finding"));
  const files = resource.data?.files ?? [];
  const repo = query.get("repo");
  const path = query.get("file");
  // Old-side anchors of a renamed file should point at the same captured file in both perspectives.
  const knownFile = files.find((file) => file.repo === repo && (file.path === path || file.oldPath === path))
    ?? (!path && finding ? files.find((file) => findingInFile(finding, file)) : undefined);
  const firstFinding = run.findings[0];
  const initialFile = firstFinding && (files.find((item) => findingInFile(firstFinding, item)) ?? firstFinding);
  const file: FileRef | undefined = knownFile
    ?? (repo && path ? { repo, path } : undefined)
    ?? finding
    ?? (view === "diff" ? initialFile ?? files[0] : undefined);
  const chooseFinding = (next: Finding, target: string = view) => {
    const captured = files.find((item) => findingInFile(next, item)) ?? next;
    setParams({ view: target, finding: next.id, repo: captured.repo, file: captured.path, focusNode: null }, { push: true });
  };
  const props: ReadingProps = {
    project, review, run, files, finding, file, query, corrections, setCorrections, createdChange, setCreatedChange,
    chooseFinding,
    chooseFile: (next) => setParams({ repo: next.repo, file: next.path, finding: null, focusNode: null }, { push: true }),
    previousRun: (id) => setParams({ run: id, repo: null, file: null, finding: null, focusNode: null }, { push: true }),
    refresh: () => {
      invalidate("engineeringReview", project, review.id);
      invalidate("engineeringReviewContext", project, review.id);
      invalidate("engineeringReviews", project);
    },
  };
  return (
    <>
      <div className="reviews-perspectives">
        <Tabs ids={tabId} label={R.perspectives} active={view}
          items={views.map((id) => ({ id, label: R[id] }))}
          onChange={(id) => setParams({ view: id }, { push: true })} />
      </div>
      <TabPanel className="reviews-reading" ids={tabId} active={view}>
        {!resource.data && (resource.error ? <Failure error={resource.error} retry={resource.reload} /> : <Loading />)}
        {resource.data && (
          <>
            {resource.error && <Failure error={resource.error} retry={resource.reload} retained />}
            {view === "overview" && <Overview {...props} />}
            {view === "diff" && <DiffReading {...props} />}
            {view === "context" && <ContextReading {...props} />}
            {view === "plan" && <ActionPlan {...props} />}
            {resource.data.nextOffset !== null && (
              <footer className="reviews-more">
                <span>{R.shownFiles} {fmt(files.length)} / {fmt(resource.data.totalFiles)}</span>
                <button type="button" onClick={() => setMore(resource.data!.nextOffset)}>{R.loadFiles}</button>
              </footer>
            )}
          </>
        )}
      </TabPanel>
    </>
  );
}

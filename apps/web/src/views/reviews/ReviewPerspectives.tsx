import { canWrite } from "../../role";
import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Icon, typeIcon } from "../../components/Icon";
import { Empty, Failure, Loading } from "../../components/ui";
import { useQuery } from "../../data";
import { fmt, relationLabel, T, typeLabel, when, utc } from "../../i18n";
import { href, nodeHref, setParams } from "../../router";
import { ResizeHandle } from "../graph/Sidebar";
import {
  fileKey, findingInFile, uniqueById, type Evidence, type FileMeta, type FileRef, type Finding, type Hunk,
  type ImpactNode, type ImpactRelation, type Review, type ReviewFile, type ReviewLine, type ReviewRun, type Validation,
} from "./model";

const R = T.reviews;
export const kindLabel = (kind: string) => (R.kinds as Record<string, string>)[kind] ?? kind;
const omittedLabel = (reason: string) => (R.omitted as Record<string, string>)[reason] ?? reason;

export interface ReadingProps {
  project: string;
  review: Review;
  run: ReviewRun;
  files: ReviewFile[];
  file?: FileRef;
  finding?: Finding;
  query: URLSearchParams;
  chooseFinding: (finding: Finding, view?: string) => void;
  chooseFile: (file: FileRef) => void;
  previousRun: (id: string) => void;
  refresh: () => void;
  corrections: string[];
  setCorrections: (value: string[]) => void;
  createdChange?: string;
  setCreatedChange: (id: string) => void;
}

export function ReviewState({ value }: { value: keyof typeof R.status }) {
  return <span className="reviews-state" data-state={value}>{R.status[value]}</span>;
}

function specHref(project: string, reference: string) {
  const [capability, req] = reference.split("#");
  return href(project, "specs", capability, { req });
}

const scopeFor = ({ files, file }: ReadingProps) => file
  ? files.filter((item) => item.repo === file.repo && (item.path === file.path || item.oldPath === file.path))
  : files;

function Metric({ label, value }: { label: string; value: number }) {
  return <div><dt>{label}</dt><dd>{fmt(value)}</dd></div>;
}

export function Overview(props: ReadingProps) {
  const { files, run, previousRun, chooseFinding, query } = props;
  const nodes = uniqueById(files.flatMap((file) => file.impact.nodes).sort((a, b) => b.distance - a.distance));
  const relations = uniqueById(files.flatMap((file) => file.impact.relations));
  const specs = uniqueById(files.flatMap((file) => file.impact.specs));
  const selected = nodes.find((node) => node.id === (query.get("focusNode") || query.get("node"))) ?? [...nodes].sort((a, b) => a.distance - b.distance)[0];
  const comparison = run.comparison;
  const gaps = files.flatMap((file) => [
    ...(!file.impact.nodes.length ? [[file, R.noFileImpact] as const] : []),
    ...(!file.impact.specs.length ? [[file, R.noSpecImpact] as const] : []),
    ...(file.impact.truncated ? [[file, R.bounded] as const] : []),
    ...(file.redacted && file.omitted !== "sensitive" ? [[file, R.redacted] as const] : []),
    ...(file.omitted ? [[file, omittedLabel(file.omitted)] as const] : []),
  ]);
  return (
    <div className="reviews-overview">
      <dl className="reviews-metrics">
        <Metric label={R.files} value={run.snapshot?.totalFiles ?? files.length} />
        <Metric label={R.findings} value={run.findings.length} />
        <Metric label={R.confirmed} value={run.findings.filter((finding) => finding.status === "confirmed").length} />
        <Metric label={R.nodes} value={nodes.length} />
        <Metric label={R.specs} value={specs.length} />
      </dl>
      <section className="reviews-impact">
        <header>
          <h2><Icon name="rede" /> {R.impactMap}</h2>
          {nodes.length > 0 && <p>{R.mapHint}</p>}
        </header>
        {selected ? (
          <>
            <ImpactMap nodes={nodes} relations={relations} active={selected.id} />
            <div className="reviews-map-detail">
              <div>
                <h3>{selected.title || selected.id}</h3>
                <p>{selected.summary}</p>
                <button type="button" onClick={() => setParams({ view: "context", focusNode: selected.id }, { push: true })}>{R.viewContext}</button>
              </div>
              <ul aria-label={R.relations}>
                {relations.filter((relation) => relation.from === selected.id || relation.to === selected.id).map((relation) => {
                  const outgoing = relation.from === selected.id;
                  const neighborId = outgoing ? relation.to : relation.from;
                  const neighbor = nodes.find((node) => node.id === neighborId);
                  return (
                    <li key={relation.id}>
                      {outgoing && <span>{relationLabel(relation.type)} →</span>}
                      <button type="button" onClick={() => setParams({ focusNode: neighborId }, { push: true })}>{neighbor?.title || neighborId}</button>
                      {!outgoing && <span>{relationLabel(relation.type)} →</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        ) : <Empty>{R.noImpact}</Empty>}
      </section>
      <div className="reviews-overview-bottom">
        <section>
          <h2>{R.gaps}</h2>
          {gaps.length === 0 ? <p>{R.noGaps}</p> : (
            <ul className="reviews-facts">
              {gaps.map(([file, gap]) => <li key={fileKey(file) + gap}><code>{file.repo}/{file.path}</code><span>{gap}</span></li>)}
            </ul>
          )}
          {nodes.some((node) => node.uncertain) && <p className="reviews-notice">{R.uncertain}</p>}
        </section>
        <section>
          <h2>{R.comparison}</h2>
          {comparison?.previousRunId ? (
            <>
              <dl className="reviews-tallies">
                <Metric label={R.addedFiles} value={comparison.added.length} />
                <Metric label={R.changedFiles} value={comparison.changed.length} />
                <Metric label={R.removedFiles} value={comparison.removed.length} />
                <Metric label={R.newFindings} value={comparison.addedFindings.length} />
                <Metric label={R.persistedFindings} value={comparison.persistedFindings.length} />
                <Metric label={R.missingFindings} value={comparison.missingFindings.length} />
                <Metric label={R.pendingResolution} value={comparison.pendingResolution?.length ?? 0} />
                <Metric label={R.reopened} value={comparison.reopenedFindings?.length ?? 0} />
              </dl>
              <button type="button" onClick={() => previousRun(comparison.previousRunId!)}>{R.previousRun}</button>
            </>
          ) : <p>{R.firstRun}</p>}
        </section>
      </div>
      {run.findings.length > 0 && (
        <section>
          <h2>{R.findings}</h2>
          <ul className="reviews-finding-list">
            {run.findings.map((finding) => (
              <li key={finding.id}>
                <button type="button" onClick={() => chooseFinding(finding, "diff")}>{finding.title}</button>
                <code>{finding.path}:{finding.line}</code>
                <ReviewState value={finding.status} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ImpactMap({ nodes, relations, active }: { nodes: ImpactNode[]; relations: ImpactRelation[]; active: string }) {
  const layers = groupBy(nodes, (node) => node.distance);
  const maxLayer = Math.max(...layers.keys());
  const maxRows = Math.max(...Array.from(layers.values(), (layer) => layer.length));
  const width = (maxLayer + 1) * 226;
  const height = Math.max(174, maxRows * 58 + 30);
  const positions = new Map<string, { x: number; y: number }>();
  for (const [depth, layer] of layers) {
    layer.forEach((node, index) => positions.set(node.id, { x: 113 + depth * 226, y: (height / (layer.length + 1)) * (index + 1) }));
  }
  return (
    <>
      <div className="reviews-map-viewport" tabIndex={0} aria-label={R.impactMap}>
        <div className="reviews-map" style={{ width, height }}>
          {relations.map((relation) => {
            const from = positions.get(relation.from);
            const to = positions.get(relation.to);
            if (!from || !to) return null;
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            return <span key={relation.id} aria-hidden="true" className="reviews-map-edge" data-active={relation.from === active || relation.to === active}
              style={{ left: from.x, top: from.y, width: Math.hypot(dx, dy), transform: `rotate(${Math.atan2(dy, dx)}rad)` }} />;
          })}
          {[...nodes].sort((a, b) => a.distance - b.distance).map((node) => {
            const point = positions.get(node.id)!;
            return (
              <button type="button" key={node.id} aria-pressed={node.id === active} className="reviews-map-node"
                data-direct={node.distance === 0} title={node.title || node.id} style={{ left: point.x, top: point.y }}
                onClick={() => setParams({ focusNode: node.id }, { push: true })}>
                <Icon name={typeIcon(node.type)} />
                <span>{node.title || node.id}</span>
                {node.uncertain && <abbr title={R.uncertain}><Icon name="alerta" /></abbr>}
              </button>
            );
          })}
        </div>
      </div>
      <p className="reviews-map-legend"><span>{R.direct}</span><span>{R.neighbor}</span></p>
    </>
  );
}

function FileTree({ files, selected, onSelect }: { files: FileMeta[]; selected?: FileRef; onSelect: (file: FileRef) => void }) {
  const repositories = groupBy(files, (file) => file.repo);
  return (
    <nav aria-label={R.fileList} className="reviews-file-tree">
      {Array.from(repositories, ([repo, entries]) => (
        <details key={repo} open>
          <summary><Icon name="pacote" /> {repo}</summary>
          <FileFolders files={entries} prefix="" selected={selected} onSelect={onSelect} />
        </details>
      ))}
    </nav>
  );
}

function FileFolders({ files, prefix, selected, onSelect }: {
  files: FileMeta[]; prefix: string; selected?: FileRef; onSelect: (file: FileRef) => void;
}) {
  const level = groupBy(files, (file) => file.path.slice(prefix.length).split("/")[0]);
  return (
    <ul>
      {Array.from(level, ([name, entries]) => (
        <li key={name}>
          {entries.length > 1 || entries[0].path !== prefix + name ? (
            <details open><summary>{name}</summary><FileFolders files={entries} prefix={`${prefix}${name}/`} selected={selected} onSelect={onSelect} /></details>
          ) : (
            <button type="button" title={entries[0].path} aria-current={selected?.repo === entries[0].repo && selected.path === entries[0].path ? "true" : undefined}
              onClick={() => onSelect(entries[0])}>
              <Icon name="documento" /> <span>{name}</span><b title={(R.fileStatus as Record<string, string>)[entries[0].status] ?? entries[0].status}>{entries[0].status[0]?.toUpperCase()}</b>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function DiffReading(props: ReadingProps) {
  const { project, review, run, file, files, query, finding, chooseFile, chooseFinding } = props;
  const [width, setWidth] = useState(230);
  const split = query.get("layout") === "split";
  const found = file && files.findIndex((item) => fileKey(item) === fileKey(file));
  const fileIndex = typeof found === "number" ? found : -1;
  const findingIndex = finding ? run.findings.indexOf(finding) : -1;
  return (
    <div className="reviews-diff" style={{ "--review-file-width": `${width}px` } as CSSProperties}>
      <aside className="reviews-files">
        <h2>{R.fileList} <span>{fmt(run.snapshot?.totalFiles ?? files.length)}</span></h2>
        <FileTree files={files} selected={file} onSelect={chooseFile} />
        <label className="reviews-mobile-files">
          {R.files}
          <select value={file ? fileKey(file) : ""} onChange={(event) => {
            const next = files.find((item) => fileKey(item) === event.target.value);
            if (next) chooseFile(next);
          }}>
            <option value="" disabled>{R.chooseFile}</option>
            {file && fileIndex < 0 && <option value={fileKey(file)}>{file.repo}/{file.path}</option>}
            {files.map((item) => <option key={fileKey(item)} value={fileKey(item)}>{item.repo}/{item.path}</option>)}
          </select>
        </label>
        <ResizeHandle label={R.resize} side="right" value={width} limits={[160, 380]} onChange={setWidth} />
      </aside>
      <div className="reviews-diff-content">
        <div className="reviews-diff-toolbar">
          <div className="reviews-diff-nav">
            <NavButton previous label={R.previousFile} disabled={fileIndex < 1} action={() => chooseFile(files[fileIndex - 1])} />
            <span>{R.files}</span>
            <NavButton label={R.nextFile} disabled={fileIndex >= files.length - 1} action={() => chooseFile(files[fileIndex + 1])} />
          </div>
          <div className="reviews-diff-nav">
            <NavButton previous label={R.previousFinding} disabled={findingIndex < 1} action={() => chooseFinding(run.findings[findingIndex - 1], "diff")} />
            <span>{R.findings}</span>
            <NavButton label={R.nextFinding} disabled={findingIndex >= run.findings.length - 1} action={() => chooseFinding(run.findings[findingIndex + 1], "diff")} />
          </div>
          <div className="reviews-layout-switch" role="group" aria-label={R.diffLabel}>
            <button type="button" aria-pressed={!split} onClick={() => setParams({ layout: null })}>{R.unified}</button>
            <button type="button" aria-pressed={split} onClick={() => setParams({ layout: "split" })}>{R.split}</button>
          </div>
        </div>
        {file ? <FileDiff key={fileKey(file)} {...props} project={project} id={review.id} file={file} split={split} /> : <Empty>{files.length ? R.chooseFile : R.noFiles}</Empty>}
      </div>
    </div>
  );
}

function NavButton({ previous, label, action, disabled }: { previous?: boolean; label: string; action: () => void; disabled: boolean }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={action}><Icon name={previous ? "voltar" : "avancar"} /></button>;
}

function FileDiff({ project, id, run, file, finding, chooseFinding, split, ...reading }: ReadingProps & { id: string; file: FileRef; split: boolean }) {
  const [limitThrough, setLimitThrough] = useState(0);
  const [loadedThrough, setLoadedThrough] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const seen = useRef<string | undefined>(undefined);
  const key = fileKey(file);
  const resource = useQuery(["engineeringReviewContext", project, id, run.id, key, limitThrough, finding?.id], async () => {
    const hunks: Hunk[] = [];
    const stagedHunks: Hunk[] = [];
    let offset: number | null = 0;
    let result: ReviewFile | undefined;
    let covered = 0;
    do {
      const page = await api.engineeringReviewContext(project, id, { runId: run.id, ...file, offset, limit: 12 });
      const captured = page.files.find((item) => item.repo === file.repo && (item.path === file.path || item.oldPath === file.path));
      if (!captured) break;
      hunks.push(...captured.hunks);
      stagedHunks.push(...(captured.stagedHunks ?? []));
      covered = offset;
      const next = captured.nextHunkOffset;
      offset = next != null && next > offset ? next : null;
      result = { ...captured, hunks, stagedHunks, nextHunkOffset: offset };
      const anchorSeen = finding && (finding.layer === "staged" ? stagedHunks : hunks)
        .some((hunk) => hunk.lines.some((line) => (finding.side === "old" ? line.oldLine : line.newLine) === finding.line));
      if ((!finding || anchorSeen || !findingInFile(finding, captured)) && (offset === null || offset > limitThrough)) break;
    } while (offset !== null);
    return { result, covered };
  });
  const captured = resource.data?.result;
  useEffect(() => {
    setLoadedThrough((value) => Math.max(value, resource.data?.covered ?? 0));
  }, [resource.data]);
  useEffect(() => {
    if (!finding || !captured || seen.current === finding.id) return;
    const anchor = content.current?.querySelector<HTMLElement>('[data-current-finding="true"]');
    if (!anchor) return;
    seen.current = finding.id;
    const bounds = anchor.getBoundingClientRect();
    if (bounds.top < 88 || bounds.bottom > window.innerHeight) anchor.scrollIntoView({ block: "center", inline: "nearest" });
  }, [finding, captured, split]);
  const selected = captured && finding && findingInFile(finding, captured) ? finding : undefined;
  if (!resource.data) return resource.error ? <Failure error={resource.error} retry={resource.reload} /> : <Loading />;
  if (!captured) return (
    <>
      {finding && <FindingDetails key={finding.status} finding={finding} project={project} review={reading.review} run={run} chooseFinding={chooseFinding} refresh={reading.refresh} />}
      <Empty>{R.noFiles}</Empty>
    </>
  );
  const staged = captured.stagedHunks ?? [];
  const sameLayers = !captured.nextHunkOffset && staged.length > 0 && JSON.stringify(captured.hunks) === JSON.stringify(staged);
  const sections = [[R.target, captured.hunks, "target"], [R.staged, sameLayers ? [] : staged, "staged"]] as const;
  return (
    <div className="reviews-captured" ref={content}>
      <header className="reviews-file-title">
        <h2><Icon name="documento" /> <code>{captured.repo}/{captured.path}</code></h2>
        {captured.oldPath && <code>{R.oldSide} {captured.oldPath}</code>}
      </header>
      {captured.omitted && <p className="reviews-notice">{omittedLabel(captured.omitted)}</p>}
      {captured.redacted && captured.omitted !== "sensitive" && <p className="reviews-notice">{R.redacted}</p>}
      {selected && (
        <FindingDetails key={selected.id} finding={selected} project={project} review={reading.review} run={run}
          chooseFinding={chooseFinding} refresh={reading.refresh} />
      )}
      {!captured.hunks.length && !captured.stagedHunks?.length && <Empty>{R.noHunks}</Empty>}
      {sections.map(([label, hunks, layer]) => hunks.length > 0 && (
        <section key={layer} className="reviews-code-section">
          <h3>{label}</h3>
          <DiffHunks hunks={hunks} split={split} findings={run.findings.filter((item) => findingInFile(item, captured) && (sameLayers || (item.layer ?? "target") === layer))}
            selected={selected} select={(item) => chooseFinding(item, "diff")} />
        </section>
      ))}
      {captured.nextHunkOffset != null && <button type="button" onClick={() => setLimitThrough(Math.max(captured.nextHunkOffset!, loadedThrough))}>{R.loadHunks}</button>}
    </div>
  );
}

function splitLines(lines: ReviewLine[]): [ReviewLine | undefined, ReviewLine | undefined][] {
  const rows: [ReviewLine | undefined, ReviewLine | undefined][] = [];
  let removals: ReviewLine[] = [];
  let additions: ReviewLine[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removals.length, additions.length); index++) rows.push([removals[index], additions[index]]);
    removals = [];
    additions = [];
  };
  for (const line of lines) {
    if (line.kind === "remove") {
      if (additions.length) flush();
      removals.push(line);
    } else if (line.kind === "add") {
      additions.push(line);
    } else {
      flush();
      rows.push([line, line]);
    }
  }
  flush();
  return rows;
}

function DiffHunks({ hunks, split, findings, selected, select }: {
  hunks: Hunk[]; split: boolean; findings: Finding[]; selected?: Finding; select: (finding: Finding) => void;
}) {
  const lineMarkers = (oldLine?: number | null, newLine?: number | null) => findings.filter((finding) => (finding.side === "old" ? oldLine : newLine) === finding.line);
  const markers = (entries: Finding[]) => entries.map((finding) => (
    <button type="button" key={finding.id} className="reviews-line-finding" aria-pressed={selected?.id === finding.id}
      data-current-finding={selected?.id === finding.id || undefined} onClick={() => select(finding)}>
      <Icon name="alerta" /> {finding.title} <ReviewState value={finding.status} />
    </button>
  ));
  const mark = (line?: ReviewLine) => line?.kind === "add" ? "+" : line?.kind === "remove" ? "−" : " ";
  return (
    <div className={`reviews-code ${split ? "reviews-code-split" : ""}`}>
      <table aria-label={R.diff}>
        <colgroup>
          <col className="reviews-gutter" />
          <col className={split ? undefined : "reviews-gutter"} />
          <col className={split ? "reviews-gutter" : undefined} />
          {split && <col />}
        </colgroup>
        <thead><tr>{split ? <><th colSpan={2}>{R.oldSide}</th><th colSpan={2}>{R.newSide}</th></> : <><th>{R.oldSide}</th><th>{R.newSide}</th><th>{R.diff}</th></>}</tr></thead>
        {hunks.map((hunk, index) => (
          <tbody key={index}>
            <tr className="reviews-hunk"><td colSpan={split ? 4 : 3}><code>{hunk.header}</code></td></tr>
            {split ? splitLines(hunk.lines).map(([left, right], row) => {
              const entries = lineMarkers(left?.oldLine, right?.newLine);
              return (
                <tr key={row}>
                  <td className="reviews-line-no" data-kind={left?.kind}>{left?.oldLine}</td>
                  <td className="reviews-line-code" data-kind={left?.kind}><code>{mark(left)} {left?.text}</code>{markers(entries.filter((f) => f.side === "old"))}</td>
                  <td className="reviews-line-no" data-kind={right?.kind}>{right?.newLine}</td>
                  <td className="reviews-line-code" data-kind={right?.kind}><code>{mark(right)} {right?.text}</code>{markers(entries.filter((f) => f.side === "new"))}</td>
                </tr>
              );
            }) : hunk.lines.map((line, row) => (
              <tr key={row} data-kind={line.kind}>
                <td className="reviews-line-no">{line.oldLine}</td><td className="reviews-line-no">{line.newLine}</td>
                <td className="reviews-line-code"><code>{mark(line)} {line.text}</code>{markers(lineMarkers(line.oldLine, line.newLine))}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function FindingDetails({ finding, project, review, run, chooseFinding, refresh }: {
  finding: Finding; project: string; review: Review; run: ReviewRun;
  chooseFinding: ReadingProps["chooseFinding"]; refresh: () => void;
}) {
  const canValidate = run.status === "submitted" && run.id === review.latestRunId && review.stale === false && finding.status !== "resolved";
  return (
    <article className="reviews-finding">
      <div className="reviews-state-row">
        <ReviewState value={finding.status} />
        {finding.severity && <span>{kindLabel(finding.severity)}</span>}
        {finding.category && <span>{kindLabel(finding.category)}</span>}
        <code>{finding.path}:{finding.line}{finding.endLine && finding.endLine !== finding.line ? `–${finding.endLine}` : ""}</code>
      </div>
      <h3>{finding.title}</h3>
      <p>{finding.description}</p>
      <dl className="reviews-finding-facts">
        {([
          [R.expected, finding.expected],
          [R.observed, finding.observed],
          [R.impact, finding.impact],
          [R.confidence, finding.confidence == null ? finding.confidenceRationale : `${fmt(Math.round(finding.confidence * 100))}% ${finding.confidenceRationale ?? ""}`],
        ] as const).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="reviews-inline">
        <button type="button" onClick={() => chooseFinding(finding, "context")}>{R.viewContext}</button>
        <button type="button" onClick={() => chooseFinding(finding, "plan")}>{R.viewPlan}</button>
      </div>
      <EvidenceList label={R.evidence} entries={finding.evidence} />
      <EvidenceList label={R.counterEvidence} entries={finding.counterEvidence} />
      {finding.validations.length > 0 && (
        <details className="reviews-evidence">
          <summary>{R.validationHistory} <span>{fmt(finding.validations.length)}</span></summary>
          <ol>
            {finding.validations.map((validation, index) => (
              <li key={index}>
                <ReviewState value={validation.decision} /> <strong>{validation.actor}</strong> · <time dateTime={validation.at} title={utc(validation.at)}>{when(validation.at)}</time>
                <p>{validation.refutation}</p>
                <EvidenceList label={R.evidence} entries={validation.evidence} />
              </li>
            ))}
          </ol>
        </details>
      )}
      {canValidate && <ValidationForm project={project} id={review.id} run={run} finding={finding} refresh={refresh} />}
      {!canValidate && run.id !== review.latestRunId && <p className="reviews-note">{R.readOnly}</p>}
    </article>
  );
}

function EvidenceList({ label, entries }: { label: string; entries: Evidence[] }) {
  if (!entries?.length) return null;
  return (
    <details className="reviews-evidence">
      <summary>{label} <span>{fmt(entries.length)}</span></summary>
      <ul>
        {entries.map((item, index) => (
          <li key={index}>
            <strong>{kindLabel(item.kind)}</strong>{item.actor && <> · {item.actor}</>}
            {item.path && <p><code>{item.repo}/{item.path}{item.line != null && `:${item.line}`}</code></p>}
            <p>{item.description}</p>
            {item.excerpt?.length ? <pre>{item.excerpt.join("\n")}</pre> : null}
            {item.command && <p><code>{item.command}</code></p>}
            {item.outcome && <p>{kindLabel(item.outcome)}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ValidationForm({ project, id, run, finding, refresh }: { project: string; id: string; run: ReviewRun; finding: Finding; refresh: () => void }) {
  const pending = finding.status === "pending_resolution";
  const [choice, setDecision] = useState<Validation["decision"]>();
  const decision = choice === "resolved" && !pending ? "confirmed" : choice ?? (pending ? "resolved" : "confirmed");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<Error>();
  const resolves = decision === "resolved";
  const choices: Validation["decision"][] = pending ? ["resolved", "needs_review", "dismissed"] : ["confirmed", "refuted", "needs_review", "dismissed"];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form);
    const get = (key: string) => String(input.get(key) ?? "").trim();
    const actor = get("actor");
    const refutation = get("rationale");
    const description = get("assessment");
    const command = get("command");
    const outcome = get("outcome");
    if (!actor || !refutation || !description || (resolves && (!command || !outcome))) return;
    const evidence: Evidence[] = [{ kind: "human", description }];
    if (decision === "confirmed" || decision === "refuted") {
      const { repo, path, line, endLine, side, layer } = finding;
      evidence.push({ kind: "snapshot", description: R.captureCitation, repo, path, line, endLine, side, layer });
    }
    if (resolves) evidence.push({ kind: "test", description, command, outcome });
    setBusy(true);
    setError(undefined);
    setSaved(false);
    void api.validateEngineeringFinding(project, id, {
      findingId: finding.id, runId: run.id, actor, decision, evidence, refutation, solution: get("solution") || undefined,
    }).then(() => {
      setSaved(true);
      form.reset();
      refresh();
    }, (failure: Error) => setError(failure)).finally(() => setBusy(false));
  }
  return (
    <details className="reviews-validation">
      <summary>{R.validate}</summary>
      <form className="reviews-form" onSubmit={submit}>
        <div>
          <label>{R.actor}<input name="actor" required maxLength={160} /></label>
          <label>{R.decision}<select name="decision" value={decision} onChange={(event) => setDecision(event.target.value as Validation["decision"])}>
            {choices.map((value) => <option key={value} value={value}>{R.status[value]}</option>)}
          </select></label>
        </div>
        <label>{R.rationale}<textarea name="rationale" required maxLength={4000} rows={2} /></label>
        <label>{R.humanEvidence}<textarea name="assessment" required maxLength={4000} rows={2} /></label>
        {resolves && (
          <div>
            <label>{R.testCommand}<input name="command" required maxLength={1000} /></label>
            <label>{R.testOutcome}
              <select name="outcome" required defaultValue="">
                <option value="" disabled>{R.testOutcomePrompt}</option>
                <option value="passed">{R.testPassed}</option>
              </select>
            </label>
          </div>
        )}
        <label>{R.optionalSolution}<textarea name="solution" rows={2} maxLength={4000} /></label>
        <button type="submit" disabled={busy}>{R.validate}</button>
        {saved && <p role="status">{R.validationSaved}</p>}
        {error && <Failure error={error} />}
      </form>
    </details>
  );
}

export function ContextReading(props: ReadingProps) {
  const { project, run, review, finding, file, query, chooseFinding } = props;
  const scoped = scopeFor(props);
  const fromFile = useQuery(file && !scoped.length ? ["engineeringReviewContext", project, review.id, run.id, fileKey(file), "impact"] : null,
    () => api.engineeringReviewContext(project, review.id, { runId: run.id, ...file, limit: 1 }));
  const files = scoped.length ? scoped : (fromFile.data?.files ?? []);
  const allNodes = uniqueById([...props.files, ...files].flatMap((item) => item.impact.nodes));
  const focusNode = query.get("focusNode");
  const selected = focusNode ? allNodes.find((node) => node.id === focusNode) : undefined;
  const contextFiles = selected
    ? [...new Map([...props.files, ...files].filter((item) => item.impact.nodes.some((node) => node.id === selected.id)).map((item) => [fileKey(item), item])).values()]
    : files;
  const related = uniqueById(contextFiles.flatMap((item) => item.impact.nodes));
  const nodes = selected ? [selected, ...related.filter((node) => node.id !== selected.id)] : related;
  const specs = uniqueById(contextFiles.flatMap((item) => item.impact.specs));
  const changes = uniqueById(contextFiles.flatMap((item) => item.impact.changes));
  const links = new Map(uniqueById(contextFiles.flatMap((item) => item.impact.relations)).map((relation) => [relation.id, relation]));
  return (
    <div className="reviews-context">
      {finding && (
        <header className="reviews-context-title">
          <div><span>{R.selectedFinding}</span><h2>{finding.title}</h2><ReviewState value={finding.status} /></div>
          <button type="button" onClick={() => chooseFinding(finding, "diff")}>{R.findLocation}</button>
        </header>
      )}
      {file && <p className="reviews-context-scope"><code>{file.repo}/{file.path}</code></p>}
      {file && !scoped.length && !fromFile.data && (fromFile.error ? <Failure error={fromFile.error} retry={fromFile.reload} /> : <Loading />)}
      {(finding?.specs.length || finding?.nodes.length) ? (
        <section className="reviews-context-links">
          <h2>{R.findingLinks}</h2>
          <ul>
            {finding.nodes.map((id) => <li key={id}><a href={nodeHref(project, id)}>{allNodes.find((node) => node.id === id)?.title ?? id}</a></li>)}
            {finding.specs.map((reference) => <li key={reference}><a href={specHref(project, reference)}>{reference}</a></li>)}
          </ul>
        </section>
      ) : null}
      {nodes.length > 0 && (
        <section>
          <h2>{R.impactMap}</h2>
          <ul className="reviews-node-list">
            {nodes.map((node, index) => {
              const matches = contextFiles.flatMap((item) => item.impact.nodes.filter((entry) => entry.id === node.id));
              const sourceEntries = [...new Map(matches.flatMap((entry) => entry.sources).map((source) => [JSON.stringify(source), source])).values()];
              return (
                <li key={node.id}>
                  <details open={selected ? node.id === selected.id : index === 0}>
                    <summary>
                      <Icon name={typeIcon(node.type)} /> <strong>{node.title || node.id}</strong>
                      <span>{typeLabel(node.type)}</span>
                      {matches.some((entry) => entry.uncertain) && <span className="reviews-warning">{R.uncertain}</span>}
                    </summary>
                    <p>{node.summary}</p>
                    <a href={nodeHref(project, node.id)}>{R.openNode}</a>
                    <h3>{R.path}</h3>
                    <ol className="reviews-graph-path">
                      {node.path.map((id, linkIndex) => {
                        const relation = linkIndex > 0 ? links.get(node.relations[linkIndex - 1]) : undefined;
                        return <li key={id}>{relation && <span title={relation.description}>{relationLabel(relation.type)}</span>} <a href={nodeHref(project, id)}>{allNodes.find((item) => item.id === id)?.title ?? id}</a></li>;
                      })}
                    </ol>
                    <h3>{R.sources}</h3>
                    {sourceEntries.length === 0
                      ? <p>{R.unknownSource}</p>
                      : <ul className="reviews-facts">{sourceEntries.map((source, sourceIndex) => (
                        <li key={sourceIndex}>
                          <code>{source.repo && `${source.repo}/`}{source.path ?? kindLabel(source.kind)}{source.lines && `:${source.lines}`}</code>
                          <span>{source.state === "not_local" ? R.sourceNotLocal : kindLabel(source.state)}{source.currentLines && ` · ${source.currentLines}`}{source.commit && <> · <code>{source.commit.slice(0, 12)}</code></>}</span>
                        </li>
                      ))}</ul>}
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {specs.length > 0 && (
        <section>
          <h2>{R.specs}</h2>
          <ul className="reviews-facts">{specs.map((spec) => (
            <li key={spec.id}>
              <a href={specHref(project, spec.id)}>{spec.title ?? spec.id}</a>
              <span>{spec.statement}</span>
              {spec.scenarios.length > 0 && <ul>{spec.scenarios.map((scenario) => (
                <li key={scenario.id}><strong>{scenario.title ?? scenario.id}</strong><p>{scenario.steps.join(" · ")}</p></li>
              ))}</ul>}
            </li>
          ))}</ul>
        </section>
      )}
      {changes.length > 0 && (
        <section>
          <h2>{R.changes}</h2>
          <ul className="reviews-facts">{changes.map((change) => (
            <li key={change.id}><a href={href(project, "changes", change.id)}>{change.title ?? change.id}</a>{change.tasks.length > 0 && <span>{change.tasks.map((task) => task.title ?? task.id).join(" · ")}</span>}</li>
          ))}</ul>
        </section>
      )}
      {!nodes.length && !specs.length && !changes.length && <Empty>{R.noContext}</Empty>}
    </div>
  );
}

export function ActionPlan(props: ReadingProps) {
  const { project, review, run, finding, files, chooseFinding, corrections, setCorrections, createdChange, setCreatedChange, refresh } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const latest = run.id === review.latestRunId;
  const needsRerun = latest && review.stale !== false;
  const groups = groupBy(run.findings, (item) => item.status);
  const proposals = review.proposals?.filter((item) => item.runId === run.id) ?? [];
  const eligible = (item: Finding) => latest && canWrite() && item.status === "confirmed" && !!item.solution?.trim();
  const selected = run.findings.filter((item) => eligible(item) && corrections.includes(item.id)).map((item) => item.id);
  function propose() {
    setError(undefined);
    setBusy(true);
    void api.proposeEngineeringChange(project, review.id, run.id, selected).then((change) => {
      setCreatedChange(change.id);
      setCorrections([]);
      refresh();
    }, (failure: Error) => {
      setError(failure);
      refresh();
    }).finally(() => setBusy(false));
  }
  if (!run.findings.length) return <Empty>{R.noFindings}</Empty>;
  return (
    <div className="reviews-plan">
      <header className="reviews-plan-bar">
        <strong>{R.selectionCount(selected.length)}</strong>
        {latest && canWrite() && <button type="button" className="primario" disabled={busy || !selected.length || needsRerun} onClick={propose}>{R.createChange}</button>}
      </header>
      {needsRerun && <p className="reviews-note">{R.proposalNeedsRerun}</p>}
      {error && <Failure error={error} />}
      {createdChange && <p className="reviews-notice" role="status">{R.createSuccess} <a href={href(project, "changes", createdChange)}>{R.openChange}</a></p>}
      {proposals.length > 0 && (
        <section>
          <h2>{R.changes}</h2>
          <ul className="reviews-facts">{proposals.map(({ changeId }) => (
            <li key={changeId}><a href={href(project, "changes", changeId)}>{changeId}</a></li>
          ))}</ul>
        </section>
      )}
      {([...groups.keys()].sort((a, b) => (a === "confirmed" ? -1 : b === "confirmed" ? 1 : 0))).map((state) => (
        <section className="reviews-plan-group" key={state}>
          <h2><ReviewState value={state} /> <span>{fmt(groups.get(state)!.length)}</span></h2>
          {groups.get(state)!.map((item) => {
            const refs = new Set(item.specs.map((reference) => reference.split("#").slice(0, 2).join("#")));
            const cases = uniqueById(files.filter((entry) => findingInFile(item, entry)).flatMap((entry) => entry.impact.specs))
              .filter((spec) => refs.has(spec.id));
            const tested = item.evidence.filter((entry) => entry.kind === "test");
            return (
              <article key={item.id} className="reviews-plan-entry" data-selected={item.id === finding?.id}>
                <div className="reviews-plan-heading">
                  <div>
                    <h3>{item.title}</h3>
                    <code>{item.repo}/{item.path}:{item.line}</code>
                  </div>
                  {eligible(item) && (
                    <label className="reviews-checkbox">
                      <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || (!selected.includes(item.id) && selected.length >= 100)}
                        onChange={(event) => setCorrections(event.target.checked ? [...corrections, item.id] : corrections.filter((id) => id !== item.id))} />
                      {R.pickCorrection}
                    </label>
                  )}
                </div>
                <dl className="reviews-finding-facts">
                  <div><dt>{R.suggestion}</dt><dd>{item.solution || R.noSolution}</dd></div>
                </dl>
                <details className="reviews-evidence" open={finding?.id === item.id || undefined}>
                  <summary>{R.tests}</summary>
                  <div className="reviews-test-list">
                    <EvidenceList label={R.evidence} entries={tested} />
                    {cases.map((spec) => (
                      <div key={spec.id}>
                        <a href={specHref(project, spec.id)}>{spec.title ?? spec.id}</a>
                        <ul>{spec.scenarios.map((scenario) => <li key={scenario.id}><strong>{scenario.title ?? scenario.id}</strong><p>{scenario.steps.join(" · ")}</p></li>)}</ul>
                      </div>
                    ))}
                    {!tested.length && !cases.length && <p>{R.noTests}</p>}
                  </div>
                </details>
                <div className="reviews-inline">
                  <button type="button" onClick={() => chooseFinding(item, "diff")}>{R.findLocation}</button>
                  <button type="button" onClick={() => chooseFinding(item, "context")}>{R.viewContext}</button>
                </div>
                {item.status === "pending_resolution" && latest && review.status === "open" && canWrite() && (
                  <ValidationForm key={item.status} project={project} id={review.id} run={run} finding={item} refresh={props.refresh} />
                )}
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function groupBy<T, K>(entries: T[], keyFor: (entry: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const entry of entries) {
    const key = keyFor(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return groups;
}

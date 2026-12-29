export type FindingStatus = "hypothesis" | "pending_resolution" | "confirmed" | "refuted" | "needs_review" | "dismissed" | "resolved";
export type ReviewStatus = "open" | "finished";
export type RunStatus = "pending" | "submitted" | "failed";

export interface Location {
  repo: string;
  path: string;
  line: number;
  endLine?: number;
  side: "old" | "new";
  layer?: "target" | "staged";
}

export interface Evidence extends Partial<Location> {
  kind: string;
  description: string;
  actor?: string;
  command?: string;
  outcome?: string;
  excerpt?: string[];
}

export interface Finding extends Location {
  id: string;
  title: string;
  description: string;
  status: FindingStatus;
  severity?: string;
  category?: string;
  confidence?: number;
  confidenceRationale?: string;
  impact?: string;
  expected?: string;
  observed?: string;
  evidence: Evidence[];
  counterEvidence: Evidence[];
  solution?: string;
  specs: string[];
  nodes: string[];
  validations: { actor: string; decision: FindingStatus; refutation: string; at: string; evidence: Evidence[] }[];
}

export interface Validation {
  runId: string;
  findingId: string;
  actor: string;
  decision: Exclude<FindingStatus, "hypothesis" | "pending_resolution">;
  refutation: string;
  evidence: Evidence[];
  solution?: string;
}

export interface FileRef {
  repo: string;
  path: string;
}

export interface FileMeta extends FileRef {
  oldPath?: string;
  status: string;
  omitted?: string;
  redacted: boolean;
  hunkCount: number;
  stagedHunkCount?: number;
}

export interface ReviewLine {
  kind: "context" | "add" | "remove" | "no_newline";
  oldLine?: number | null;
  newLine?: number | null;
  text: string;
  redacted: boolean;
}

export interface Hunk {
  header: string;
  lines: ReviewLine[];
}

export interface Source {
  kind: string;
  repo?: string;
  path?: string;
  lines?: string;
  currentLines?: string;
  hash?: string;
  commit?: string;
  state: string;
}

export interface ImpactNode {
  id: string;
  type: string;
  title: string;
  summary: string;
  status: string;
  sources: Source[];
  distance: number;
  path: string[];
  relations: string[];
  uncertain: boolean;
}

export interface ImpactRelation {
  id: string;
  from: string;
  to: string;
  type: string;
  description: string;
  status: string;
}

export interface ImpactSpec {
  id: string;
  capability: string;
  requirement: string;
  title?: string;
  statement?: string;
  revision?: number;
  scenarios: { id: string; title?: string; steps: string[] }[];
}

export interface ImpactChange {
  id: string;
  title?: string;
  tasks: { id: string; title?: string }[];
}

export interface ReviewFile extends FileMeta {
  hunks: Hunk[];
  stagedHunks?: Hunk[];
  nextHunkOffset?: number | null;
  impact: {
    nodes: ImpactNode[];
    relations: ImpactRelation[];
    specs: ImpactSpec[];
    changes: ImpactChange[];
    truncated: boolean;
  };
}

export interface Comparison {
  previousRunId?: string;
  previousFindingsRunId?: string;
  added: FileRef[];
  changed: FileRef[];
  removed: FileRef[];
  addedFindings: string[];
  persistedFindings: string[];
  missingFindings: string[];
  pendingResolution?: string[];
  reopenedFindings?: string[];
}

export interface ReviewRun {
  id: string;
  status: RunStatus;
  author?: string;
  createdAt: string;
  failure?: string;
  snapshot?: { repositories: { repo: string; base: string; head?: string }[]; totalFiles: number };
  context?: { graphRevision: number };
  comparison: Comparison;
  findings: Finding[];
}

export interface Review {
  id: string;
  title: string;
  target: { kind: string; base?: string; head?: string; repos?: string[] };
  modes: string[];
  profile: string;
  changeId?: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  latestRunId: string;
  latestRunStatus: RunStatus;
  runCount: number;
  findingCount: number;
  confirmedCount: number;
  stale: boolean | null;
  summary?: string;
  runs: ReviewRun[];
  proposals?: { runId: string; findings: string[]; changeId: string }[];
}

export interface ReviewPage {
  reviews: Review[];
  total: number;
  nextOffset: number | null;
}

export interface ReviewContext {
  review: Review;
  run: ReviewRun;
  stale: boolean | null;
  files: ReviewFile[];
  totalFiles: number;
  nextOffset: number | null;
}

export interface ReviewFilters {
  change?: string;
  spec?: string;
  node?: string;
}

export interface ReviewContextParams {
  runId?: string;
  repo?: string;
  path?: string;
  offset?: number;
  limit?: number;
}

export const fileKey = ({ repo, path }: FileRef) => JSON.stringify([repo, path]);

export function findingInFile(finding: Location, file: FileMeta) {
  return file.repo === finding.repo && (file.path === finding.path || (finding.side === "old" && file.oldPath === finding.path));
}

export function uniqueById<T extends { id: string }>(entries: T[]): T[] {
  return Array.from(new Map(entries.map((entry) => [entry.id, entry])).values());
}

import { ApiError, api, type JournalEntry } from "../../api";
import { localDay, localZone } from "../../i18n";
import { href, nodeHref } from "../../router";
import { read } from "../../snapshots";

export interface JournalEvent {
  key: string;
  data: JournalEntry & { batchId?: string };
  title?: string | null;
  relation?: [string, string, string] | null;
  available: boolean;
  day: string;
  batchSize: number;
}

export type Counts = Record<string, number>;
export type Granularity = "hour" | "day" | "month" | "year";
export interface JournalBucket { key: string; count: number; operations: Counts }
export interface JournalQuery {
  since?: string;
  until?: string;
  zone?: string;
  objeto?: string;
  q?: string;
  operation?: string;
  nature?: string;
  agent?: string;
  task?: string;
  focus?: string;
  bucket?: string;
  item?: string;
  item_nature?: string;
  event?: string;
  cursor?: string;
}
export interface JournalResults {
  events: JournalEvent[];
  selected?: JournalEvent | null;
  next?: string | null;
  start?: string | null;
  end: string;
  total: number;
  scopeTotal: number;
  buckets: JournalBucket[];
  days: Counts;
  operations: Counts;
  granularity: Granularity;
  distinctObjects: number;
  distinctAgents: number;
  distinctTasks: number;
  objects: { id: string; nature: string; title?: string | null; count: number }[];
  agents: { value: string; count: number }[];
  facets: { operations: Counts; natures: Counts; agents: Counts; tasks: Counts };
  offline?: string;
}

export const operation = (op: string) => ({
  criar: "create", atualizar: "update", ligar: "link", revalidar: "revalidate", obsoletar: "obsolete",
  manutencao: "maintenance", delete: "remove", remover: "remove", unlink: "remove", desligar: "remove",
}[op] ?? op);

export const nature = (kind: string) => ({ no: "node", aresta: "edge", tarefa: "task" }[kind] ?? kind);
export const operations = ["create", "update", "link", "remove"] as const;

export function eventHref(project: string, event: JournalEvent) {
  const { id, nature: kind } = event.data;
  if (!event.available || !id) return undefined;
  switch (nature(kind)) {
    case "node":
    case "edge": return nodeHref(project, id);
    case "canvas": return href(project, "canvas", id);
    case "change": return href(project, "changes", id);
    case "task": return href(project, "tasks", id);
    case "spec": return href(project, "specs", id);
  }
}

export function periodBound(value?: string): number | undefined {
  if (!value) return undefined;
  const match = /^(\d+)([hdw])$/.exec(value);
  const time = match ? Date.now() - Number(match[1]) * ({ h: 1, d: 24, w: 168 }[match[2]] ?? 0) * 3_600_000 : Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

function add(map: Map<string, number>, value?: string) {
  if (value) map.set(value, (map.get(value) ?? 0) + 1);
}

const ranked = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

function bucketKey(at: string, day: string, granularity: Granularity) {
  if (granularity === "hour") {
    const date = new Date(at);
    const offset = -date.getTimezoneOffset();
    const local = new Date(+date + offset * 60_000).toISOString();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${local.slice(0, 13)}:00:00${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  }
  return day.slice(0, granularity === "month" ? 7 : granularity === "year" ? 4 : 10);
}

export async function exploreJournal(project: string, opts: JournalQuery, signal?: AbortSignal): Promise<JournalResults> {
  if (!opts.cursor?.startsWith("offline/") && !opts.event?.startsWith("local-")) {
    try {
      return await api.journalExplore(project, opts, signal);
    } catch (error) {
      if (!(error instanceof ApiError) || error.kind !== "offline" || opts.objeto || signal?.aborted) throw error;
    }
  }
  const snapshot = await read(project);
  if (!snapshot || opts.objeto) throw new ApiError("", 0);
  const [, offset = "0", timestamp] = opts.cursor?.split("/") ?? [];
  const end = timestamp ? Number(timestamp) : periodBound(opts.until) ?? Date.now() + 1000;
  const since = periodBound(opts.since);
  const nodes = new Map(snapshot.graph.nodes.map((n) => [n.id, n.title]));
  const edges = new Set(snapshot.graph.edges.map((e) => e.id));
  const canvases = new Map(snapshot.canvasIndex.map((c) => [c.id, c.titulo]));
  const changes = new Map<string, string>(snapshot.contracts.map((c) => [c.contrato?.id, c.contrato?.titulo]));
  const titles: Record<string, Map<string, string>> = { node: nodes, canvas: canvases, change: changes };
  const rows = (snapshot.journal as JournalEvent["data"][]).map((data, i) => ({ data, key: `local-${i}` }))
    .filter(({ data }) => Date.parse(data.at) >= (since ?? -Infinity) && Date.parse(data.at) < end)
    .sort((a, b) => b.data.at.localeCompare(a.data.at) || Number(a.key.slice(6)) - Number(b.key.slice(6)));
  const hours = (end - (since ?? Date.parse(rows.at(-1)?.data.at ?? new Date(end).toISOString()))) / 3_600_000;
  const granularity = hours <= 25 ? "hour" : hours <= 45 * 24 ? "day" : hours <= 730 * 24 ? "month" : "year";
  const facets = { operations: new Map<string, number>(), natures: new Map<string, number>(), agents: new Map<string, number>(), tasks: new Map<string, number>() };
  const objects = new Map<string, number>();
  const agents = new Map<string, number>();
  const tasks = new Set<string>();
  const counts = new Map<string, number>();
  const days = new Map<string, number>();
  const batches = new Map<string, number>();
  const buckets = new Map<string, { count: number; ops: Map<string, number> }>();
  const terms = opts.q?.trim().toLowerCase().split(/\s+/) ?? [];
  let scopeTotal = 0;
  let selected: JournalEvent | undefined;
  const events: JournalEvent[] = [];
  for (const { data, key } of rows) {
    const kind = nature(data.nature);
    const op = operation(data.operation);
    if ((opts.item && data.id !== opts.item) || (opts.item_nature && kind !== opts.item_nature)) continue;
    const [from, verb, to] = data.id.split("|");
    const relation: JournalEvent["relation"] = kind === "edge" && to ? [nodes.get(from) ?? from, verb, nodes.get(to) ?? to] : undefined;
    const title = relation?.join(" → ") ?? titles[kind]?.get(data.id);
    const day = localDay(data.at);
    const known = kind === "edge" ? edges.has(data.id) : titles[kind]?.has(data.id) ?? ["task", "spec"].includes(kind);
    const event = { data, key, title, relation, day, available: op !== "remove" && known, batchSize: 1 };
    if (key === opts.event) selected = event;
    const searchable = [data.id, title, data.by, data.session, data.task].join(" ").toLowerCase();
    if (!terms.every((term) => searchable.includes(term))) continue;
    add(facets.operations, op);
    add(facets.natures, kind);
    add(facets.agents, data.by);
    add(facets.tasks, data.task);
    if ((opts.operation && op !== operation(opts.operation)) || (opts.nature && kind !== nature(opts.nature))
        || (opts.agent && data.by !== opts.agent) || (opts.task && data.task !== opts.task)) continue;
    const bucket = bucketKey(data.at, day, granularity);
    const inBucket = !opts.bucket || opts.bucket === bucket;
    if (inBucket) scopeTotal++;
    if (opts.focus && data.task !== opts.focus) continue;
    const summary = buckets.get(bucket) ?? { count: 0, ops: new Map() };
    summary.count++;
    add(summary.ops, op);
    buckets.set(bucket, summary);
    if (!inBucket) continue;
    events.push(event);
    add(days, day);
    add(objects, JSON.stringify([kind, data.id, title]));
    add(counts, op);
    add(agents, data.by);
    if (data.task) tasks.add(data.task);
    if (data.batchId) add(batches, `${day}/${data.batchId}`);
  }
  const first = Number(offset);
  return {
    events: events.slice(first, first + 100).map((e) => ({ ...e, batchSize: batches.get(`${e.day}/${e.data.batchId}`) ?? 1 })),
    selected,
    next: events.length > first + 100 ? `offline/${first + 100}/${end}` : null,
    start: since === undefined ? undefined : new Date(since).toISOString(),
    end: new Date(end).toISOString(),
    total: events.length,
    scopeTotal,
    granularity,
    buckets: [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([key, { count, ops }]) => ({ key, count, operations: Object.fromEntries(ops) })),
    days: Object.fromEntries(days),
    distinctObjects: objects.size,
    distinctAgents: agents.size,
    distinctTasks: tasks.size,
    operations: Object.fromEntries(counts),
    objects: ranked(objects).slice(0, 5).map(([key, count]) => {
      const [nature, id, title] = JSON.parse(key);
      return { id, nature, title, count };
    }),
    agents: ranked(agents).slice(0, 5).map(([value, count]) => ({ value, count })),
    facets: {
      operations: Object.fromEntries(facets.operations), natures: Object.fromEntries(facets.natures),
      agents: Object.fromEntries(facets.agents), tasks: Object.fromEntries(facets.tasks),
    },
    offline: snapshot.saved,
  };
}

export const zone = localZone === "local" ? "UTC" : localZone;

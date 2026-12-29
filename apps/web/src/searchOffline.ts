import type { Node, SearchHit, SearchNature, SearchReport, SearchFilters } from "./api";
import type { Snapshot } from "./snapshots";
import { effectiveStatus } from "./views/graph/model";
import { FACETS, facetValues } from "./views/search/model";

/** O campo que casou com a busca, com o mesmo nome que o servidor dá (`snippetField`). */
function excerptOf(n: Node, words: string[], normalize: (t: string) => string): { snippet: string; snippetField?: string } {
  const has = (t?: string) => !!t && words.length > 0 && words.some((w) => normalize(t).includes(w));
  if (!words.length || has(n.summary) || has(n.title)) return { snippet: n.summary, snippetField: "summary" };
  const aliases = (n.aliases ?? []).filter((a) => has(a));
  if (aliases.length) return { snippet: aliases.join(", "), snippetField: "aliases" };
  if (has(n.details)) {
    const at = Math.max(0, normalize(n.details!).indexOf(words.find((w) => normalize(n.details!).includes(w))!) - 40);
    return { snippet: (at ? "…" : "") + n.details!.slice(at, at + 160), snippetField: "details" };
  }
  return { snippet: n.summary, snippetField: "summary" };
}

// The worker keeps a single immutable snapshot until the next local write.
const normalized = new WeakMap<object, { title: string; text: string }>();
export function localSearch(data: Snapshot, term: string, filters: SearchFilters, limit: number): SearchReport {
  const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = normalize(term).split(/\s+/).filter(Boolean);
  const now = Date.now();
  const nodes = new Map(data.graph.nodes.map((n) => [n.id, n]));
  const hits: SearchHit[] = [];
  function add(source: object, hit: SearchHit, body: () => string) {
    let cached = normalized.get(source);
    if (!cached) {
      const title = normalize(hit.title);
      const text = normalize([title, hit.id, hit.summary, body(), ...(hit.tags ?? [])].join(" "));
      cached = { title, text };
      normalized.set(source, cached);
    }
    const { title, text } = cached;
    if (!words.every((w) => text.includes(w))) return;
    hit.score = 1 + words.filter((w) => title.includes(w)).length;
    hits.push(hit);
  }
  for (const n of nodes.values()) {
    const status = effectiveStatus(n, now);
    if (status === "obsolete" && !filters.statuses?.includes(status)) continue;
    add(
      n,
      {
        id: n.id,
        nature: "node",
        type: n.type,
        title: n.title,
        status,
        domain: n.domain,
        tags: n.tags,
        summary: n.summary,
        ...excerptOf(n, words, normalize),
        score: 0,
      },
      () => [n.details, ...(n.aliases ?? [])].join(" "),
    );
  }
  for (const c of data.canvasTexts) {
    add(
      c,
      {
        id: c.id,
        nature: "canvas",
        type: "canvas",
        title: c.titulo,
        tags: c.tags,
        summary: c.descricao ?? "",
        snippet: c.texto.slice(0, 160),
        score: 0,
      },
      () => c.texto,
    );
  }
  // governança: Changes e Trabalhos têm cópia local (as listas da réplica); requisitos e evidências não
  const lists = (data as { lists?: { changes?: Record<string, unknown>[]; tasks?: Record<string, unknown>[] } }).lists ?? {};
  const asked = (n: SearchNature) => !!filters.natures?.includes(n);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  if (words.length && asked("change")) {
    for (const c of lists.changes ?? []) {
      const id = text(c.id);
      if (!id) continue;
      const title = text(c.title) || text(c.titulo) || id;
      const goal = text(c.goal) || text(c.objetivo);
      add(c, { id, nature: "change", type: "change", title, summary: goal, snippet: goal, state: text(c.state) || text(c.estado) || undefined, score: 0 }, () => "");
    }
  }
  if (words.length && asked("task")) {
    for (const t of lists.tasks ?? []) {
      const id = text(t.task) || text(t.id);
      if (!id) continue;
      add(t, { id, nature: "task", type: "task", title: id, summary: text(t.highlight), snippet: text(t.highlight), work: [id], score: 0 }, () => "");
    }
  }
  const unavailableNatures = (["requirement", "evidence"] as SearchNature[]).filter(asked);
  const selected = {
    natureza: filters.natures,
    tipos: filters.types,
    dominios: filters.domains,
    status: filters.statuses,
    tarefa: filters.tags?.map((t) => t.replace(/^(task|tarefa)-/, "")),
  };
  const facets: Record<string, Record<string, number>> = {};
  for (const k of FACETS) facets[k] = Object.create(null);
  const results = hits
    .filter((hit) => {
      const values = facetValues(hit, nodes);
      const failed = FACETS.filter((k) => selected[k]?.length && !selected[k]?.some((v) => values[k].includes(v)));
      for (const k of FACETS) {
        if (failed.some((f) => f !== k)) continue;
        for (const value of new Set(values[k])) facets[k][value] = (facets[k][value] ?? 0) + 1;
      }
      return !failed.length;
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return {
    results: results.slice(0, limit),
    total: results.length,
    missingTerms: [],
    partial: false,
    warnings: [],
    facets,
    domains: data.schema.domains,
    ...(unavailableNatures.length ? { unavailableNatures } : {}),
  };
}

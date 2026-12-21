// Modelo da tela de Changes e specs: ciclo de vida, filtros, indicadores e textos derivados. Sem React.
import { type ChangeIndexEntry, type ChangeState, changeState, type SpecIndexEntry } from "../../api";
import { normalizeText, normalizeWithMap } from "../../canvas/semantics";
import { T } from "../../i18n";

/** Os três estados do ciclo, na ordem; `cancelada` sai do trilho. Aprovação e verificação são registros, não estados. */
export const CYCLE: ChangeState[] = ["proposta", "em-implementacao", "concluida"];
export const STATES: ChangeState[] = [...CYCLE, "cancelada"];

export const stateLabel = (s: string) => T.changes.states[s] ?? s.replace(/-/g, " ");
export const stateSense = (s: string) => T.changes.senses[s] ?? "";
/** Estado de uma URL antiga (`estado=rascunho`, `estado=arquivada`) no ciclo de três estados. */
export const stateParam = (v: string): ChangeState | "" => {
  if (!v) return "";
  const s = changeState(v);
  return (STATES as string[]).includes(s) ? s : "";
};
export const presentationLabel = (p: string) => T.changes.presentations[p] ?? p;

/** Instante exato como o viewer escreve: "2026-12-01 15:02 UTC". */
export const when = (iso?: string | null) => (iso ? iso.replace("T", " ").replace(/:\d\dZ$/, " UTC") : "—");

export const percent = (done: number, total: number) => (total ? Math.round((100 * done) / total) : 0);

/** "grafo-conhecimento/ciclo-de-vida" → "Ciclo de vida"; o id técnico continua visível ao lado. */
export function pretty(slug: string): string {
  const t = (slug.split("/").pop() ?? "").replace(/[-_]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Domínio de uma capacidade: o que vem antes da barra, ou "geral". */
export const domainOf = (capability: string) => (capability.includes("/") ? capability.split("/")[0] : "");

export interface Alert {
  id: "presentation" | "conflicts" | "verification";
  label: string;
}

/** Alertas de uma Change: canvas desatualizado, conflito bloqueante e verificação desatualizada. */
export function alertsOf(c: Pick<ChangeIndexEntry, "presentation" | "blockingConflicts" | "verificationOutdated">): Alert[] {
  const out: Alert[] = [];
  if (c.presentation !== "atual") out.push({ id: "presentation", label: T.changes.presentations[c.presentation] ?? c.presentation });
  if (c.blockingConflicts) out.push({ id: "conflicts", label: T.changes.conflicts(c.blockingConflicts) });
  if (c.verificationOutdated) out.push({ id: "verification", label: T.changes.verificationOutdated });
  return out;
}

export const hasAlert = (c: ChangeIndexEntry) => alertsOf(c).length > 0;

/** Mais recente primeiro. */
export const byRecent = (a: ChangeIndexEntry, b: ChangeIndexEntry) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));

export function countOf(all: ChangeIndexEntry[], state: string): number {
  return all.filter((c) => c.state === state).length;
}

export interface Totals {
  changes: number;
  open: number;
  done: number;
  tasks: number;
  capabilities: number;
  alerts: number;
}

export function totalsOf(all: ChangeIndexEntry[]): Totals {
  return {
    changes: all.length,
    open: all.filter((c) => c.state === "proposta" || c.state === "em-implementacao").length,
    done: all.reduce((s, c) => s + c.tasks.done, 0),
    tasks: all.reduce((s, c) => s + c.tasks.total, 0),
    capabilities: new Set(all.flatMap((c) => c.capabilities)).size,
    alerts: all.filter(hasAlert).length,
  };
}

const norm = (s: string) => normalizeText(s);

/** Texto pesquisável de uma Change: título, id, objetivo e capacidades. */
export const changeHaystack = (c: ChangeIndexEntry) => norm([c.title, c.id, c.goal, ...c.capabilities].join(" "));

export interface ChangeGroup {
  state: ChangeState;
  items: ChangeIndexEntry[];
}

/** Changes agrupadas por estado (na ordem do ciclo), já filtradas por estado, alerta e busca; grupos vazios saem. */
export function groupChanges(all: ChangeIndexEntry[], state: string, query: string, alertOnly = false): ChangeGroup[] {
  const q = norm(query.trim());
  const visible = all.filter((c) => (!state || c.state === state) && (!alertOnly || hasAlert(c)));
  return STATES.map((s) => ({
    state: s,
    items: visible.filter((c) => c.state === s && (!q || changeHaystack(c).includes(q))),
  })).filter((g) => g.items.length);
}

/** Ordens da lista (valor de `ordem=` na URL); a primeira é o padrão. */
export const SORTS = ["recentes", "progresso", "titulo"] as const;
export type SortKey = (typeof SORTS)[number];
export const sortKey = (v: string): SortKey => ((SORTS as readonly string[]).includes(v) ? (v as SortKey) : "recentes");

const byTitle = (a: ChangeIndexEntry, b: ChangeIndexEntry) => a.title.localeCompare(b.title, "pt-BR", { sensitivity: "base" });
const ratio = (c: ChangeIndexEntry) => (c.tasks.total ? c.tasks.done / c.tasks.total : 0);

/** Copia ordenada: recentes primeiro, mais perto de concluir primeiro (empate pelo mais recente) ou por título. */
export function sortChanges(all: ChangeIndexEntry[], key: SortKey): ChangeIndexEntry[] {
  const out = [...all];
  if (key === "titulo") return out.sort(byTitle);
  if (key === "progresso") return out.sort((a, b) => ratio(b) - ratio(a) || byRecent(a, b));
  return out.sort(byRecent);
}

/** Trechos de `text` que casam com a busca (sem acento e sem caixa), para marcar em `<mark>`. */
export function matchSegments(text: string, query: string): { text: string; match: boolean }[] {
  const q = norm(query.trim());
  if (!q) return [{ text, match: false }];
  const { norm: n, map } = normalizeWithMap(text);
  const out: { text: string; match: boolean }[] = [];
  let last = 0;
  for (let at = n.indexOf(q); at >= 0; at = n.indexOf(q, at + q.length)) {
    const start = map[at];
    const end = map[at + q.length];
    if (start > last) out.push({ text: text.slice(last, start), match: false });
    if (end > start) out.push({ text: text.slice(start, end), match: true });
    last = end;
  }
  if (last < text.length) out.push({ text: text.slice(last), match: false });
  return out;
}

export interface Hit {
  field: "id" | "capability" | "goal";
  text: string;
}

const EXCERPT = 90;

/** Onde a busca casou quando não foi no título: id, capacidade ou um trecho do objetivo em volta do termo. */
export function matchedElsewhere(c: ChangeIndexEntry, query: string): Hit | undefined {
  const q = norm(query.trim());
  if (!q || norm(c.title).includes(q)) return undefined;
  if (norm(c.id).includes(q)) return { field: "id", text: c.id };
  const cap = c.capabilities.find((x) => norm(x).includes(q));
  if (cap) return { field: "capability", text: cap };
  const goal = c.goal.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim();
  const { norm: n, map } = normalizeWithMap(goal);
  const at = n.indexOf(q);
  if (at < 0) return undefined;
  // começa num limite de palavra, uns 30 caracteres antes do termo
  const back = Math.max(0, map[at] - EXCERPT / 3);
  const space = goal.lastIndexOf(" ", back);
  const start = back === 0 ? 0 : space >= 0 && map[at] - space < EXCERPT / 2 ? space + 1 : back;
  const cut = goal.slice(start, start + EXCERPT);
  return { field: "goal", text: `${start > 0 ? "…" : ""}${cut.trim()}${start + EXCERPT < goal.length ? "…" : ""}` };
}

const urgency = (c: ChangeIndexEntry) => (hasAlert(c) ? 0 : 1);

/** Changes para retomar: em implementação ou abertas com alerta; com alerta primeiro, depois a mais recente. */
export function needsAttention(all: ChangeIndexEntry[], limit = 4): ChangeIndexEntry[] {
  const open = (c: ChangeIndexEntry) => c.state === "proposta" || c.state === "em-implementacao";
  return [...all]
    .filter((c) => c.state === "em-implementacao" || (hasAlert(c) && open(c)))
    .sort((a, b) => urgency(a) - urgency(b) || byRecent(a, b))
    .slice(0, limit);
}

/** Texto pesquisável de uma spec: capacidade, propósito e nomes dos requisitos. */
export const specHaystack = (s: SpecIndexEntry) => norm([s.id, s.purpose, ...s.requirements.map((r) => r.name)].join(" "));

export interface SpecDomain {
  domain: string;
  items: SpecIndexEntry[];
}

/** Specs por domínio (ordem do índice), filtradas pela busca. */
export function groupSpecs(all: SpecIndexEntry[], query: string): SpecDomain[] {
  const q = norm(query.trim());
  const map = new Map<string, SpecIndexEntry[]>();
  for (const s of all) {
    if (q && !specHaystack(s).includes(q)) continue;
    const d = domainOf(s.id) || T.specs.generalDomain;
    map.set(d, [...(map.get(d) ?? []), s]);
  }
  return [...map].map(([domain, items]) => ({ domain, items }));
}

/** Revisões ordenadas e o par "menor-maior" que a URL guarda em `comparar`. */
export function parseCompare(value: string): [number, number] | undefined {
  const m = /^(\d+)-(\d+)$/.exec(value);
  if (!m) return undefined;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a && b ? [a, b] : undefined;
}

export const compareParam = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;

// Partes puras da tela Início (inicio.js do viewer): variação semanal, nome do dia, agrupamento e verbos.
import { changeState, type ChangeIndexEntry, type ChangeNext, type HomeData } from "../../api";
import { localDay, operationLabel, T } from "../../i18n";

export type Recent = HomeData["recent"][number];

export interface Variation {
  text: string;
  /** sentido da seta: sobe, desce, igual ou "" (sem base de comparação) */
  tone: "up" | "down" | "same" | "";
}

/** Variação da semana contra a anterior. */
export function variation(current: number, previous: number): Variation {
  if (!previous) return { text: current ? T.home.noBase : "", tone: "" };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { text: T.home.same, tone: "same" };
  return { text: T.home.delta(pct), tone: pct > 0 ? "up" : "down" };
}

/** "AAAA-MM-DD" → "dd/mm". */
export const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

const DAY_MS = 86_400_000;

/** Nome do dia relativo a `today` (ambos AAAA-MM-DD no mesmo fuso): "Hoje", "Ontem" ou "seg, 24/11". */
export function dayName(day: string, today: string): string {
  if (day === today) return T.home.today;
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  if (day === yesterday) return T.home.yesterday;
  return `${T.home.weekdays[new Date(`${day}T00:00:00Z`).getUTCDay()]}, ${shortDay(day)}`;
}

/** Itens recentes agrupados pelo dia local, na ordem recebida (mais recentes primeiro). */
export function groupByDay(items: Recent[]): { day: string; items: Recent[] }[] {
  const days = new Map<string, Recent[]>();
  for (const item of items) {
    const day = localDay(item.last);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days].map(([day, list]) => ({ day, items: list }));
}

/** Frase do que aconteceu com o item: "criou e atualizou" (a manutenção só aparece sozinha). */
export function verbs(operations: string[]): string {
  const ops = operations.length > 1 ? operations.filter((o) => o !== "manutencao" && o !== "maintenance") : operations;
  const v = ops.map(operationLabel);
  return v.length <= 1 ? v.join("") : `${v.slice(0, -1).join(", ")} e ${v[v.length - 1]}`;
}

// ------------------------------------------------------------------ retomada do trabalho (Change em destaque)


const resumeKey = (project: string) => `baak.change:${project}`;

/** Guarda só o ID da última Change vigente aberta neste navegador, por projeto. Sem armazenamento, não faz nada. */
export function rememberChange(project: string, id: string) {
  try {
    localStorage.setItem(resumeKey(project), id);
  } catch {
    /* sem armazenamento: vale a sugestão */
  }
}

export function lastChange(project: string): string | undefined {
  try {
    return localStorage.getItem(resumeKey(project)) || undefined;
  } catch {
    return undefined;
  }
}

export const percent = (done: number, total: number) => (total ? Math.round((100 * done) / total) : 0);

export const isOpen = (c: Pick<ChangeIndexEntry, "state">) => c.state === "proposta" || c.state === "em-implementacao";

/** Mais recente primeiro; sem data vai para o fim; empate pelo ID (determinístico). */
export function byUpdate(a: ChangeIndexEntry, b: ChangeIndexEntry): number {
  const ta = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
  const tb = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
  return tb - ta || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** De onde veio o destaque: a última visita neste navegador ou a atividade do projeto. */
export type ResumeOrigin = "work" | "visit" | "progress" | "proposal";

export interface Resume {
  featured: ChangeIndexEntry;
  origin: ResumeOrigin;
  /** até duas outras Changes abertas, por atualização, sem repetir o destaque */
  others: ChangeIndexEntry[];
  /** total de Changes abertas do projeto */
  open: number;
}

/**
 * Escolhe a Change do Início com o índice do projeto. Com Trabalho ativo (`workChanges`: as Changes do relatório
 * do Trabalho, a mesma leitura da barra), primeiro as Changes abertas dele (a
 * última visita entre elas, a implementação mais recente, a última proposta). Senão, ou se o Trabalho não tem
 * Change aberta: a última visita, se ainda está aberta no índice; a implementação atualizada mais recentemente; a
 * última proposta. Sem Changes abertas, nada.
 */
export function pickResume(entries: ChangeIndexEntry[], visited?: string, workChanges: string[] = []): Resume | null {
  const open = entries.filter(isOpen).sort(byUpdate);
  if (open.length === 0) return null;
  const linked = open.filter((c) => workChanges.includes(c.id));
  if (linked.length) {
    const featured = linked.find((c) => c.id === visited) ?? linked.find((c) => c.state === "em-implementacao") ?? linked[0];
    return { featured, origin: "work", others: open.filter((c) => c.id !== featured.id).slice(0, 2), open: open.length };
  }
  const seen = visited ? open.find((c) => c.id === visited) : undefined;
  const progress = open.find((c) => c.state === "em-implementacao");
  const featured = seen ?? progress ?? open.find((c) => c.state === "proposta")!;
  const origin: ResumeOrigin = seen ? "visit" : featured.state === "em-implementacao" ? "progress" : "proposal";
  return { featured, origin, others: open.filter((c) => c.id !== featured.id).slice(0, 2), open: open.length };
}

/** Situação da Change em destaque, com os critérios do detalhe (`GET /changes/{id}/next`), só para leitura. */
export type Guidance =
  | { kind: "blocked"; code: string; message: string; items: string[] }
  | { kind: "pending"; codes: string[] }
  | { kind: "available"; action: "start" | "archive" }
  | { kind: "closed" }
  /** a resposta não é da mesma revisão e estado do índice: não se afirma nada */
  | { kind: "diverged" };

const PENDING = ["TAREFA_PENDENTE", "CENARIO_SEM_EVIDENCIA", "DECISAO_ABERTA", "EFEITO_FORA_DO_CONTRATO"];

export function guidance(entry: Pick<ChangeIndexEntry, "id" | "revision" | "state">, next: ChangeNext): Guidance {
  if (next.id !== entry.id || next.revision !== entry.revision || changeState(next.state) !== entry.state) return { kind: "diverged" };
  if (next.action === "none") return { kind: "closed" };
  if (!next.allowed) {
    const b = next.blockers[0];
    return b ? { kind: "blocked", code: b.code, message: b.message, items: b.items.filter(Boolean) } : { kind: "diverged" };
  }
  const codes = (next.notes ?? []).map((n) => n.code).filter((c) => PENDING.includes(c));
  if (codes.length) return { kind: "pending", codes: [...new Set(codes)] };
  return { kind: "available", action: next.action };
}

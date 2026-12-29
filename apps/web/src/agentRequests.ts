// Pedidos copiados para um agente (AI-02): o pedido leva um código, o agente o devolve na nota da revisão que gravar e o
// navegador procura esse código no histórico do canvas. Sem o código, nada é dado como concluído. Fica guardado só o
// alvo (título e endereço) neste navegador; o texto do pedido, não.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api, type CanvasDoc } from "./api";
import { invalidate } from "./data";
import { key, uuid } from "./snapshots";

export interface AgentRequest {
  code: string;
  at: string;
  /** título legível do alvo: o canvas, a seção ou o nó */
  title: string;
  /** canvas a atualizar; ausente quando o pedido cria um canvas novo */
  canvas?: string;
  section?: string;
  /** revisão do canvas na hora do pedido */
  revision?: number;
  receipt?: { canvas: string; title: string; revision: number; by: string; at: string };
  /** o canvas ganhou outra revisão, mas sem o código deste pedido */
  moved?: number;
}

const LIMIT = 10;
const DAY = 86_400_000;
/** folga entre o relógio do aparelho e o do servidor */
const SKEW = 10 * 60_000;
const store = (project: string) => "baak:agent-requests:" + key(project);
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string; list: AgentRequest[] }>();
const NONE: AgentRequest[] = [];

function read(project: string): AgentRequest[] {
  let raw = "";
  try {
    raw = localStorage.getItem(store(project)) ?? "";
  } catch {
    return cache.get(project)?.list ?? NONE;
  }
  const known = cache.get(project);
  if (known?.raw === raw) return known.list;
  let list: AgentRequest[] = NONE;
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    if (Array.isArray(v)) list = v.filter((r) => r && typeof r.code === "string" && typeof r.title === "string");
  } catch {
    /* lista ilegível: começa de novo */
  }
  cache.set(project, { raw, list });
  return list;
}

function write(project: string, list: AgentRequest[]) {
  const raw = JSON.stringify(list.slice(0, LIMIT));
  try {
    localStorage.setItem(store(project), raw);
  } catch {
    /* sem armazenamento: vale só nesta página */
  }
  cache.set(project, { raw, list: list.slice(0, LIMIT) });
  listeners.forEach((l) => l());
}

/** Código curto que identifica o pedido na nota da revisão. */
export const requestCode = () => "pedido-" + uuid().replace(/-/g, "").slice(0, 8);

export function track(project: string, request: AgentRequest) {
  write(project, [request, ...read(project).filter((r) => r.code !== request.code)]);
}

export const dismiss = (project: string, code: string) => write(project, read(project).filter((r) => r.code !== code));

export function useAgentRequests(project: string): AgentRequest[] {
  const subscribe = useCallback((l: () => void) => {
    listeners.add(l);
    window.addEventListener("storage", l);
    return () => {
      listeners.delete(l);
      window.removeEventListener("storage", l);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => read(project));
}

/** A revisão do histórico que traz o código do pedido. */
export function receiptIn(doc: CanvasDoc, code: string): AgentRequest["receipt"] {
  const entry = (doc.historico ?? []).find((h) => h.nota?.includes(code));
  return entry && { canvas: doc.id ?? "", title: doc.titulo ?? doc.id ?? "", revision: entry.revisao, by: entry.por, at: entry.em };
}

async function look(project: string, r: AgentRequest): Promise<AgentRequest> {
  if (r.canvas) {
    const doc = await api.canvas(project, r.canvas);
    const receipt = receiptIn(doc, r.code);
    const moved = !receipt && (doc.revisao ?? 0) > (r.revision ?? 0) ? doc.revisao : undefined;
    return { ...r, receipt, moved };
  }
  const fresh = (await api.canvasIndex(project)).filter((c) => Date.parse(c.atualizadoEm ?? "") >= Date.parse(r.at) - SKEW).slice(0, 8);
  for (const c of fresh) {
    const receipt = receiptIn(await api.canvas(project, c.id), r.code);
    if (receipt) return { ...r, receipt };
  }
  return r;
}

/** Confere os pedidos abertos no servidor; devolve se algum foi concluído agora. */
export async function checkRequests(project: string): Promise<AgentRequest[]> {
  const done: AgentRequest[] = [];
  for (const r of read(project)) {
    if (r.receipt || Date.now() - Date.parse(r.at) > 7 * DAY) continue;
    const next = await look(project, r).catch(() => r);
    if (next.receipt) done.push(next);
    if (next.receipt || next.moved !== r.moved) write(project, read(project).map((x) => (x.code === r.code ? next : x)));
  }
  if (done.length) invalidate();
  return done;
}

const EVERY = 10_000;

/** Enquanto houver pedido aberto e a aba estiver à vista, confere de tempos em tempos. */
export function useRequestWatch(project: string, onDone: (done: AgentRequest[]) => void) {
  const open = useAgentRequests(project).some((r) => !r.receipt);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const run = () => {
      if (document.hidden || !navigator.onLine) return;
      void checkRequests(project).then((done) => live && done.length && onDone(done));
    };
    run();
    const timer = window.setInterval(run, EVERY);
    document.addEventListener("visibilitychange", run);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, open]);
}

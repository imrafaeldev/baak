// Título humano de um objeto a partir do endereço: o caminho da tela e a retomada do Início mostram o nome, e o código
// fica em segundo plano. Lê os índices que as telas já usam (mesmo cache); sem título conhecido, devolve o próprio código.
import { api } from "../api";
import { useQuery } from "../data";
import { T } from "../i18n";
import type { ObjectRef } from "../router";

export const objectKind = (view: string): string => T.nav.objectKinds[view] ?? "";

export function useObjectTitle(project: string, ref?: ObjectRef | null): { title: string; known: boolean } {
  const view = ref?.view;
  const id = ref?.id ?? "";
  const canvas = useQuery(view === "canvas" ? ["canvasIndex", project] : null, () => api.canvasIndex(project));
  const change = useQuery(view === "changes" ? ["changes", project] : null, () => api.changes(project));
  const node = useQuery(view === "graph" && !id.includes("|") ? ["node", project, id] : null, () => api.node(project, id));
  const title =
    view === "canvas"
      ? canvas.data?.find((c) => c.id === id)?.titulo
      : view === "changes"
        ? change.data?.find((c) => c.id === id)?.title
        : view === "graph"
          ? node.data?.title
          : view === "tasks" || view === "specs"
            ? id
            : undefined;
  return { title: title || id, known: !!title };
}

// Um canvas tem dois estados que não se misturam: a versão do texto (última, desatualizada ou guardada) e a condição dos
// nós em que ele se apoia. A mesma peça aparece na busca, na Biblioteca, no Grafo, no dossiê e no leitor, sempre com a
// mesma contagem: a do índice de canvases (`apoioSuspeito`), que segue a regra da fila de revisão.
import { useMemo } from "react";
import { api, type CanvasIndexEntry } from "../api";
import { useQuery } from "../data";
import { T } from "../i18n";

const NONE: CanvasIndexEntry[] = [];

/** Índice de canvases por id, para telas que só têm o id; `on` falso não lê nada. Mesma chave de `useApi("canvasIndex")`. */
export function useCanvasMap(project: string, on = true): Map<string, CanvasIndexEntry> {
  const list = useQuery(on ? ["canvasIndex", project] : null, () => api.canvasIndex(project)).data ?? NONE;
  return useMemo(() => new Map(list.map((c) => [c.id, c])), [list]);
}

/** Selo da versão do texto. `stored`: a pessoa abriu uma revisão guardada, não a atual. */
export function CanvasVersion({ state, stored = false }: { state?: string | null; stored?: boolean }) {
  const outdated = state === "desatualizado";
  return (
    <span className={`selo versao${outdated ? " desatualizado" : ""}`} title={T.canvas.versionHint}>
      {stored ? T.canvas.version.guardada : outdated ? T.canvas.version.desatualizado : T.canvas.version.atual}
    </span>
  );
}

/** Selo dos nós de apoio; sem nada a conferir não ocupa espaço. */
export function CanvasSupport({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="selo suspeito apoio" title={T.canvas.supportHint}>
      {T.canvas.support(count)}
    </span>
  );
}

/** Os dois eixos de um canvas do índice. `quiet` só mostra a versão quando ela pede atenção (listas densas). */
export function CanvasState({ entry, quiet = false }: { entry?: Pick<CanvasIndexEntry, "estado" | "apoioSuspeito">; quiet?: boolean }) {
  if (!entry) return null;
  return (
    <>
      {(!quiet || entry.estado === "desatualizado") && <CanvasVersion state={entry.estado} />}
      <CanvasSupport count={entry.apoioSuspeito?.length ?? 0} />
    </>
  );
}

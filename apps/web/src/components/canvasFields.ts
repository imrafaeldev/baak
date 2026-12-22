import { T } from "../i18n";
export type CanvasField = "titulo" | "descricao" | "nos" | "bloco.titulo" | "bloco.texto";
export const CANVAS_FIELD_LABEL = T.sync.canvasForm.fields as Record<CanvasField, string>;
/** Campo do Canvas apontado por um caminho de erro do validador (ex.: `blocos[0].texto`). */
export function fieldOfPath(path: string | undefined): CanvasField | undefined {
  if (!path) return;
  const block = /^blocos\W*0\W*(titulo|texto)/.exec(path);
  if (block) return `bloco.${block[1]}` as CanvasField;
  if (/^blocos/.test(path)) return "bloco.texto";
  if (/^nos/.test(path)) return "nos";
  if (path === "titulo" || path === "descricao") return path;
}

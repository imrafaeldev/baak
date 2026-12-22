// Criação guiada de Canvas (EDT-03): título, descrição, nós vinculados e um bloco Markdown ou Destaque, sem JSON.
// O formulário guiado é só outra vista dos mesmos campos do editor offline (titulo, descricao, nos, blocos em texto
// JSON): alternar para o modo avançado não perde nada, e documentos com blocos avançados abrem sempre no avançado.
import { useEffect, useId, useRef, useState } from "react";
import type { Row } from "../merge";
import { T } from "../i18n";

export type CanvasField = "titulo" | "descricao" | "nos" | "bloco.titulo" | "bloco.texto";
export interface FieldError {
  field: CanvasField;
  message: string;
}
export const CANVAS_FIELD_LABEL = T.sync.canvasForm.fields as Record<CanvasField, string>;
const BLOCK_KEYS = ["id", "tipo", "titulo", "texto"];

const parse = (text: string | undefined, fallback: unknown) => {
  try {
    return text === undefined ? fallback : JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** O bloco simples do documento: `null` sem blocos, `undefined` quando há algo que o formulário guiado perderia. */
export function simpleBlock(fields: Record<string, string>, base: Row | null): Row | null | undefined {
  if (base?.secoes) return;
  const blocks = parse(fields.blocos, []);
  const nodes = parse(fields.nos, []);
  if (!Array.isArray(blocks) || !Array.isArray(nodes) || nodes.some((n) => typeof n !== "string")) return;
  if (!blocks.length) return null;
  const [b] = blocks;
  if (blocks.length > 1 || !b || typeof b !== "object") return;
  if (!["markdown", "destaque"].includes(b.tipo) || Object.keys(b).some((k) => !BLOCK_KEYS.includes(k))) return;
  return b;
}

/** Campo do formulário guiado apontado por um caminho de erro do validador (ex.: `blocos[0].texto`). */
export function fieldOfPath(path: string | undefined): CanvasField | undefined {
  if (!path) return;
  const block = /^blocos\W*0\W*(titulo|texto)/.exec(path);
  if (block) return `bloco.${block[1]}` as CanvasField;
  if (/^blocos/.test(path)) return "bloco.texto";
  if (/^nos/.test(path)) return "nos";
  if (path === "titulo" || path === "descricao") return path;
}

/** Validação local do formulário guiado, antes da fila; o servidor ainda valida a DSL completa. */
export function checkCanvas(fields: Record<string, string>, nodeIds: Set<string>): FieldError | undefined {
  if (!fields.titulo?.trim()) return { field: "titulo", message: T.sync.canvasForm.titleRequired };
  if (fields.titulo.length > 200) return { field: "titulo", message: T.sync.canvasForm.titleLong };
  if ((fields.descricao ?? "").length > 600) return { field: "descricao", message: T.sync.canvasForm.descriptionLong };
  const missing = (parse(fields.nos, []) as string[]).find((n) => !nodeIds.has(n));
  if (missing) return { field: "nos", message: T.sync.canvasForm.nodeMissing(missing) };
  const b = simpleBlock(fields, null);
  if (b?.tipo === "markdown" && !String(b.texto ?? "").trim())
    return { field: "bloco.texto", message: T.sync.canvasForm.textRequired };
  if (b?.tipo === "destaque" && !String(b.titulo ?? "").trim())
    return { field: "bloco.titulo", message: T.sync.canvasForm.highlightRequired };
}

export function CanvasForm({
  fields,
  onChange,
  nodes,
  error,
}: {
  fields: Record<string, string>;
  onChange: (fields: Record<string, string>) => void;
  nodes: Row[];
  error?: FieldError;
}) {
  const id = useId();
  const block = simpleBlock(fields, null) ?? { id: "introducao", tipo: "markdown", texto: "" };
  const linked: string[] = parse(fields.nos, []) ?? [];
  const [pick, setPick] = useState("");
  const refs = useRef<Partial<Record<CanvasField, HTMLElement | null>>>({});
  // o erro leva o foco ao campo que precisa de correção
  useEffect(() => {
    if (error) refs.current[error.field]?.focus();
  }, [error]);
  const setBlock = (next: Row) => {
    const clean = Object.fromEntries(Object.entries(next).filter(([k, v]) => BLOCK_KEYS.includes(k) && v !== ""));
    onChange({ ...fields, blocos: JSON.stringify([{ id: "introducao", ...clean }], null, 2) });
  };
  const setNodes = (list: string[]) => onChange({ ...fields, nos: JSON.stringify(list) });
  const invalid = (field: CanvasField) =>
    error?.field === field ? { "aria-invalid": true, "aria-describedby": id + "-erro" } : {};
  const message = (field: CanvasField) =>
    error?.field === field && (
      <span id={id + "-erro"} className="erro-campo">
        {error.message}
      </span>
    );
  const titles = new Map(nodes.map((n) => [n.id, n.title]));
  return (
    <fieldset className="canvas-guiado">
      <legend>{T.sync.canvasForm.legend}</legend>
      <label>
        {CANVAS_FIELD_LABEL.titulo}
        <input
          ref={(el) => {
            refs.current.titulo = el;
          }}
          aria-label={CANVAS_FIELD_LABEL["titulo"]}
          value={fields.titulo ?? ""}
          maxLength={200}
          {...invalid("titulo")}
          onChange={(e) => onChange({ ...fields, titulo: e.target.value })}
        />
      </label>
      {message("titulo")}
      <label>
        {CANVAS_FIELD_LABEL.descricao}
        <textarea
          ref={(el) => {
            refs.current.descricao = el;
          }}
          rows={2}
          aria-label={CANVAS_FIELD_LABEL["descricao"]}
          value={fields.descricao ?? ""}
          {...invalid("descricao")}
          onChange={(e) => onChange({ ...fields, descricao: e.target.value })}
        />
      </label>
      {message("descricao")}
      <div className="vinculos" role="group" aria-labelledby={id + "-nos"}>
        <span id={id + "-nos"}>{CANVAS_FIELD_LABEL.nos}</span>
        {linked.length ? (
          <ul>
            {linked.map((n) => (
              <li key={n}>
                <code>{n}</code> {titles.get(n)}
                <button type="button" aria-label={T.sync.canvasForm.unlinkLabel(n)} onClick={() => setNodes(linked.filter((x) => x !== n))}>
                  {T.sync.canvasForm.unlink}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dica">{T.sync.canvasForm.noNodes}</p>
        )}
        <div className="sync-bar">
          <input
            ref={(el) => {
              refs.current.nos = el;
            }}
            aria-label={T.sync.canvasForm.nodeToLink}
            list={id + "-lista"}
            placeholder="concept:…"
            value={pick}
            {...invalid("nos")}
            onChange={(e) => setPick(e.target.value)}
          />
          <button
            type="button"
            disabled={!pick.trim() || linked.includes(pick.trim())}
            onClick={() => {
              setNodes([...linked, pick.trim()]);
              setPick("");
            }}
          >
            {T.sync.canvasForm.linkNode}
          </button>
        </div>
        {message("nos")}
        <datalist id={id + "-lista"}>
          {nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </datalist>
      </div>
      <label>
        {T.sync.canvasForm.blockType}
        <select value={block.tipo} onChange={(e) => setBlock({ ...block, tipo: e.target.value })}>
          <option value="markdown">{T.sync.canvasForm.markdown}</option>
          <option value="destaque">{T.sync.canvasForm.highlight}</option>
        </select>
      </label>
      {block.tipo === "destaque" && (
        <label>
          {CANVAS_FIELD_LABEL["bloco.titulo"]}
          <input
            ref={(el) => {
              refs.current["bloco.titulo"] = el;
            }}
            aria-label={CANVAS_FIELD_LABEL["bloco.titulo"]}
          value={block.titulo ?? ""}
            {...invalid("bloco.titulo")}
            onChange={(e) => setBlock({ ...block, titulo: e.target.value })}
          />
        </label>
      )}
      {block.tipo === "destaque" && message("bloco.titulo")}
      <label>
        {CANVAS_FIELD_LABEL["bloco.texto"]}
        <textarea
          ref={(el) => {
            refs.current["bloco.texto"] = el;
          }}
          rows={5}
          aria-label={CANVAS_FIELD_LABEL["bloco.texto"]}
          value={block.texto ?? ""}
          {...invalid("bloco.texto")}
          onChange={(e) => setBlock({ ...block, texto: e.target.value })}
        />
      </label>
      {message("bloco.texto")}
    </fieldset>
  );
}

import type { CanvasDoc } from "../api";
import type { Row } from "../merge";
import { blocksAt } from "./assistant";

export function documentParts(doc: CanvasDoc, section?: string) {
  const sections = section ? [section] : [undefined, ...(doc.secoes ?? []).map((s) => s.id).filter(Boolean)];
  return sections.flatMap((area) => blocksAt(doc, area).map((block) => ({ area, block })));
}

export type Suggestion = { index: number; texto: string };

export function revisions(raw: unknown, sources: Row[]): Suggestion[] {
  const rows = (raw as Row)?.alteracoes;
  if (!Array.isArray(rows) || !rows.length || rows.length > sources.length) throw Error("AI_RESPONSE");
  const seen = new Set<number>();
  return rows.map(({ index, texto }: Row) => {
    if (
      !Number.isInteger(index) ||
      !sources[index] ||
      seen.has(index) ||
      typeof texto !== "string" ||
      !texto.trim() ||
      texto.length > 12000 ||
      /!\[|<img|[:：]$/i.test(texto.trim())
    )
      throw Error("AI_RESPONSE");
    seen.add(index);
    return { index, texto: texto.trim() };
  });
}

// Apply only reviewed text to the exact block in the captured revision.
// All other fields, including extensions unknown to this reader, stay intact.
export function textPatch(doc: CanvasDoc, sources: Row[], changes: Suggestion[]) {
  const updates = new Map(changes.map((c) => [sources[c.index], c.texto]));
  const update = (blocks: unknown[]) =>
    blocks.map((b) => (updates.has(b as Row) ? { ...(b as Row), texto: updates.get(b as Row) } : b));
  const patch: Row = {};
  if (doc.blocos?.some((b) => updates.has(b as Row))) patch.blocos = update(doc.blocos);
  if (doc.secoes?.some((s) => s.blocos?.some((b) => updates.has(b as Row))))
    patch.secoes = doc.secoes.map((s) => (s.blocos ? { ...s, blocos: update(s.blocos) } : s));
  if (!Object.keys(patch).length) throw Error("AI_TARGET");
  return patch;
}

export function scriptPatch(diagram: Row, notes: Suggestion[]) {
  if (!diagram.id || !notes.length || notes.length > 40) throw Error("AI_TARGET");
  return {
    roteiro: {
      cenas: [
        {
          id: "visita",
          titulo: diagram.titulo || diagram.id,
          passos: notes.map(({ index, texto }, i) => {
            if (!diagram.nos[index]?.id || texto.length > 1000) throw Error("AI_TARGET");
            const alvo = { bloco: diagram.id, no: diagram.nos[index].id };
            return {
              id: "passo" + (i + 1),
              explicacao: texto,
              operacoes: [
                { op: "enquadrar", alvos: [alvo] },
                { op: "focar", alvo },
              ],
            };
          }),
        },
      ],
    },
  };
}

export function labelPatch(diagram:Row,notes:Suggestion[]){
 const labels=new Map(notes.map(n=>[n.index,n.texto]));
 if(notes.some(n=>!diagram.nos?.[n.index]||n.texto.length>100))throw Error("AI_TARGET");
 return {...diagram,nos:diagram.nos.map((node:Row,i:number)=>labels.has(i)?{...node,rotulo:labels.get(i)}:node)};
}

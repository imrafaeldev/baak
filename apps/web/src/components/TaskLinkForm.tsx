// Vínculos de tarefa guiados (EDT-05): escolher nós, Canvases e Specs da cópia local para ligar à tarefa, sem JSON.
// Só acrescenta: os vínculos que a tarefa já tem continuam (a remoção fica no modo avançado). Escreve nos mesmos
// campos do editor offline (`nodes`, `canvases`, `specs` em texto JSON), então o motor e a fila são os de sempre.
import { useId, useState } from "react";

export type LinkKind = "nodes" | "canvases" | "specs";
export const LINK_KIND: Record<LinkKind, { label: string; one: string }> = {
  nodes: { label: "Conhecimento (nós)", one: "Nó" },
  canvases: { label: "Canvases", one: "Canvas" },
  specs: { label: "Specs", one: "Spec" },
};
export interface Candidate {
  id: string;
  title?: string;
}

const list = (text: string | undefined): string[] => {
  try {
    const v = JSON.parse(text ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
export const additions = (fields: Record<string, string>) =>
  (Object.keys(LINK_KIND) as LinkKind[]).reduce((n, k) => n + list(fields[k]).length, 0);

export function TaskLinkForm({
  task,
  fields,
  onChange,
  candidates,
  linked,
}: {
  task: string;
  fields: Record<string, string>;
  onChange: (fields: Record<string, string>) => void;
  candidates: Record<LinkKind, Candidate[]>;
  /** o que já está ligado à tarefa e continua ligado */
  linked: Record<LinkKind, string[]>;
}) {
  const id = useId();
  const [kind, setKind] = useState<LinkKind>("nodes");
  const [pick, setPick] = useState("");
  const chosen = list(fields[kind]);
  const known = new Map(candidates[kind].map((c) => [c.id, c.title]));
  const value = pick.trim();
  const valid = known.has(value) && !chosen.includes(value) && !linked[kind].includes(value);
  return (
    <fieldset className="tarefa-vinculos">
      <legend>Vincular à tarefa {task}</legend>
      <p className="dica">
        Tarefa de conhecimento (dossiê do grafo). Tarefas de execução de uma Change são atualizadas no Fluxo de Change.
      </p>
      <div className="sync-bar">
        <label>
          Tipo de vínculo
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as LinkKind);
              setPick("");
            }}
          >
            {(Object.keys(LINK_KIND) as LinkKind[]).map((k) => (
              <option key={k} value={k}>
                {LINK_KIND[k].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {LINK_KIND[kind].one} a vincular
          <input
            aria-label={`${LINK_KIND[kind].one} a vincular`}
            list={id + "-" + kind}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={!valid}
          onClick={() => {
            onChange({ ...fields, [kind]: JSON.stringify([...chosen, value]) });
            setPick("");
          }}
        >
          Vincular
        </button>
      </div>
      {value && !valid && (
        <p className="dica">
          {linked[kind].includes(value) || chosen.includes(value)
            ? "Já vinculado a esta tarefa."
            : "Escolha um item da cópia local deste projeto."}
        </p>
      )}
      <datalist id={id + "-" + kind}>
        {candidates[kind].map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </datalist>
      {(Object.keys(LINK_KIND) as LinkKind[]).map((k) => {
        const items = list(fields[k]);
        return (
          <div key={k} className="vinculos">
            <strong>{LINK_KIND[k].label}</strong>
            <span className="dica"> · {linked[k].length} já vinculado(s), mantidos</span>
            {items.length > 0 && (
              <ul>
                {items.map((item) => (
                  <li key={item}>
                    <code>{item}</code> {candidates[k].find((c) => c.id === item)?.title}
                    <button
                      type="button"
                      aria-label={`Retirar ${item}`}
                      onClick={() => onChange({ ...fields, [k]: JSON.stringify(items.filter((x) => x !== item)) })}
                    >
                      Retirar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

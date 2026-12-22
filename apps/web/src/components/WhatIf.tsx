// Simulação descartável (grafo-conhecimento/consultas#simulacao-descartavel): a partir do objeto selecionado, simular
// remover ou alterar (com os campos) mostra os requisitos que o citam, os cenários em conflito, os consumidores
// conhecidos com o grau e as lacunas, pelo mesmo `Baak::what_if` do MCP (`baak_change_simulate` com `whatIf`) e da CLI
// (`baak what-if`). Nada é gravado: Descartar fecha a simulação e devolve a seleção inicial; Converter em proposta só monta
// o rascunho validado por `baak_change_create` simulate e entrega o comando, que a pessoa roda se quiser.
import { useId, useRef, useState } from "react";
import { api, type WhatIfDraft, type WhatIfResult } from "../api";
import { T, typeLabel } from "../i18n";
import { setParams } from "../router";
import { announce, writeClipboard } from "./ui";

const W = T.whatIf;
type Op = "remover" | "alterar";

export function WhatIfPanel({ project, id, onClose }: { project: string; id: string; onClose: () => void }) {
  // a seleção de quando a simulação abriu: Descartar a devolve
  const initial = useRef(new URLSearchParams(location.hash.split("?")[1] ?? "").get("sel") ?? id);
  const [op, setOp] = useState<Op>("remover");
  const [fields, setFields] = useState("");
  const [state, setState] = useState<{ busy?: boolean; result?: WhatIfResult; error?: string }>({});
  const [draft, setDraft] = useState<{ busy?: boolean; value?: WhatIfDraft; error?: string }>({});
  const fieldId = useId();
  const list = () => fields.split(",").map((f) => f.trim()).filter(Boolean);

  const simulate = async () => {
    setState({ busy: true });
    setDraft({});
    try {
      setState({ result: await api.whatIf(project, id, op, op === "alterar" ? list() : []) });
    } catch (e) {
      setState({ error: W.failed((e as Error).message) });
    }
  };
  const convert = async () => {
    setDraft({ busy: true });
    try {
      setDraft({ value: await api.whatIfDraft(project, id, op, op === "alterar" ? list() : []) });
    } catch (e) {
      setDraft({ error: W.failed((e as Error).message) });
    }
  };
  const discard = () => {
    setState({});
    setDraft({});
    setParams({ sel: initial.current });
    onClose();
  };

  const r = state.result;
  return (
    <section className="po-simulacao" aria-label={W.heading} data-estado={state.busy ? "simulando" : r ? "simulada" : "aberta"}>
      <h4>{W.heading}</h4>
      <p className="muted">{W.hint}</p>
      <form
        className="po-simular-form"
        onSubmit={(e) => {
          e.preventDefault();
          void simulate();
        }}
      >
        <fieldset>
          <legend>{W.operation}</legend>
          {(["remover", "alterar"] as Op[]).map((o) => (
            <label key={o}>
              <input type="radio" name="operacao" value={o} checked={op === o} onChange={() => setOp(o)} /> {o === "remover" ? W.remove : W.change}
            </label>
          ))}
        </fieldset>
        {op === "alterar" && (
          <p>
            <label htmlFor={fieldId}>{W.fields}</label>
            <input id={fieldId} name="campos" value={fields} onChange={(e) => setFields(e.target.value)} />
          </p>
        )}
        <button type="submit" className="botao" disabled={state.busy}>
          {state.busy ? W.running : W.run}
        </button>{" "}
        <button type="button" className="link po-descartar" onClick={discard}>
          {W.discard}
        </button>
      </form>
      {state.error && (
        <p className="aviso aviso-atencao" role="alert">
          {state.error}
        </p>
      )}
      {r && (
        <div className="po-simulacao-resultado" aria-live="polite" data-revisao={r.revisao} data-gravado={String(r.gravado)}>
          <p className="muted">{W.revision(r.revisao)}</p>
          <h5>{W.requirements(r.requisitos.length)}</h5>
          {r.requisitos.length ? (
            <ul className="po-sim-requisitos">
              {r.requisitos.map((q) => (
                <li key={q.ref} data-requisito={q.ref}>
                  <code>{q.ref}</code> {q.nome}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{W.none}</p>
          )}
          <h5>{W.scenarios(r.cenarios.length)}</h5>
          {r.cenarios.length ? (
            <ul className="po-sim-cenarios">
              {r.cenarios.map((c) => (
                <li key={c.ref} data-cenario={c.ref} data-conflito={String(c.conflito)}>
                  <span className={`selo ${c.conflito ? "st-suspect" : "st-active"}`}>{c.conflito ? W.conflict : W.noConflict}</span> <code>{c.ref}</code> {c.nome}
                  {c.campos.length > 0 && <span className="muted"> · {c.campos.join(", ")}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{W.none}</p>
          )}
          <h5>{W.consumers(r.consumidores.length)}</h5>
          {r.consumidores.length ? (
            <ul className="po-sim-consumidores">
              {r.consumidores.map((c) => (
                <li key={c.id} data-consumidor={c.id} data-grau={c.grau}>
                  {c.titulo} <span className="muted">· {typeLabel(c.tipo)} · {W.degree[c.grau] ?? c.grau}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{W.none}</p>
          )}
          <h5>{W.gaps(r.lacunas.length)}</h5>
          {r.lacunas.length ? (
            <ul className="po-sim-lacunas">
              {r.lacunas.map((g, i) => (
                <li key={i} data-lacuna={g.item ?? ""}>
                  {g.motivo}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{W.none}</p>
          )}
          <button type="button" className="botao po-converter" onClick={() => void convert()} disabled={draft.busy}>
            {draft.busy ? W.converting : W.convert}
          </button>
          {draft.error && (
            <p className="aviso aviso-atencao" role="alert">
              {draft.error}
            </p>
          )}
          {draft.value && <Draft draft={draft.value} />}
        </div>
      )}
    </section>
  );
}

function Draft({ draft }: { draft: WhatIfDraft }) {
  const ok = draft.validacao.valido;
  const text = JSON.stringify(draft.rascunho, null, 2);
  return (
    <div className="po-rascunho" data-valido={String(ok)} data-gravado={String(draft.gravado)}>
      <p className={`aviso ${ok ? "aviso-sucesso" : "aviso-atencao"}`} role="status">
        {ok ? W.draftValid : W.draftInvalid(draft.validacao.erro?.message ?? "")}
      </p>
      <pre className="po-rascunho-json">{text}</pre>
      <p>
        <code className="po-rascunho-comando">{draft.comando}</code>
      </p>
      <button
        type="button"
        onClick={() => {
          void writeClipboard(text);
          announce(W.draftCopied);
        }}
      >
        {W.copyDraft}
      </button>{" "}
      <button
        type="button"
        onClick={() => {
          void writeClipboard(draft.comando);
          announce(W.commandCopied);
        }}
      >
        {W.copyCommand}
      </button>
    </div>
  );
}

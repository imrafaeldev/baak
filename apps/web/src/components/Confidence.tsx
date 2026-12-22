// grafo-conhecimento/confianca: como uma afirmação foi registrada (declarada, extraída ou sugerida), quando ela vale e o
// que mudou na vizinhança de um nó entre dois momentos. Natureza e validade vêm do próprio item (o grafo já traz
// `extracted` e `validade`); a sugestão de tipo e a comparação no tempo são lidas do motor, nunca gravadas aqui.
import { useEffect, useId, useState } from "react";
import { api, type Edge, type ItemDetails, type Node, type Timeline, type TimelineEdge, type Validity } from "../api";
import { operationLabel, relationLabel, shortDate, T, utcDate, when } from "../i18n";
import { Icon } from "./Icon";

export type ValidityState = "ended" | "bounded" | "unknown";

/** A mesma leitura de `baak_core::validity::reading`: encerrada quando `ate` já passou. */
export function validityState(v?: Validity | null, now = Date.now()): ValidityState {
  if (!v || (!v.desde && !v.ate && !v.condicao)) return "unknown";
  if (v.ate && +new Date(v.ate) <= now) return "ended";
  return "bounded";
}

// a validade costuma ser dada em dias (2026-01-01 vira meia-noite UTC): no fuso local o dia mudaria
const validityDate = utcDate;

export function validityText(v?: Validity | null, now = Date.now()): string {
  const C = T.confidence.validity;
  const state = validityState(v, now);
  if (state === "unknown" || !v) return C.unknown;
  const since = v.desde ? validityDate(v.desde) : "";
  const until = v.ate ? validityDate(v.ate) : "";
  const base = state === "ended" ? C.ended(until) : since && until ? C.between(since, until) : since ? C.from(since) : until ? C.until(until) : "";
  const cond = v.condicao ? C.condition(v.condicao) : "";
  return [base, cond].filter(Boolean).join(" · ");
}

/** Selo de validade: texto e ícone distintos para "valia até", "vale" e "período não registrado". */
export function ValidityBadge({ item, compact = false }: { item: Node | Edge; compact?: boolean }) {
  const state = validityState(item.validade);
  if (compact && state === "unknown") return null;
  const hint = state === "ended" ? T.confidence.endedHint : state === "unknown" ? T.confidence.unknownHint : undefined;
  return (
    <span className={`chip small validade-selo vs-${state}`} data-validade={state} title={hint}>
      <Icon name={state === "unknown" ? "ajuda" : "relogio"} /> {validityText(item.validade)}
    </span>
  );
}

/** Natureza de uma relação gravada: extraída pela estrutura do código ou declarada por alguém. */
export function RecordedBadge({ edge }: { edge: Edge }) {
  const C = T.confidence;
  const kind = edge.extracted ? "extracted" : "declared";
  const title = edge.extracted
    ? C.extractedHint
    : C.declaredBy(edge.provenance.updatedBy ?? edge.provenance.createdBy ?? "?", when(edge.provenance.updatedAt ?? edge.cycle.createdAt));
  return (
    <span className={`chip small natureza-selo nat-${kind}`} data-natureza={kind} title={title}>
      <Icon name={edge.extracted ? "engrenagem" : "lapis"} /> {C.recordedAs[kind]}
    </span>
  );
}

/** Lê a sugestão de tipo de uma relação (calculada na leitura); `undefined` enquanto carrega. */
export function useSuggestion(project: string, edgeId: string) {
  const [state, setState] = useState<{ id: string; suggestion: ItemDetails["suggestion"] | null; failed: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    api
      .item(project, edgeId)
      .then((d) => live && setState({ id: edgeId, suggestion: d.suggestion ?? null, failed: false }))
      .catch(() => live && setState({ id: edgeId, suggestion: null, failed: true }));
    return () => {
      live = false;
    };
  }, [project, edgeId]);
  return state?.id === edgeId ? state : null;
}

/** Sugestão de tipo: tracejada e rotulada, separada da relação registrada. */
export function SuggestionChip({ suggestion }: { suggestion: NonNullable<ItemDetails["suggestion"]> }) {
  const C = T.confidence;
  return (
    <p className="sugestao-tipo" data-sugestao={suggestion.type}>
      <span className="chip small sugestao" data-natureza="suggested">
        {C.recordedAs.suggested}
      </span>{" "}
      {C.suggestion(relationLabel(suggestion.type), suggestion.confidence)}
      {suggestion.inverse && <> ({C.suggestionInverse})</>}
      <span className="muted dica-fato">{C.suggestionHint}</span>
    </p>
  );
}

/** Valor de um `datetime-local` (hora local, sem fuso) para o instante. */
const localInput = (d: Date) => new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const instant = (v: string) => (v ? new Date(v).toISOString() : undefined);

function TimelineList({ title, items, kind }: { title: string; items: TimelineEdge[]; kind: string }) {
  const C = T.confidence.time;
  return (
    <section className={`tempo-grupo tempo-${kind}`} data-grupo={kind}>
      <h4>{title}</h4>
      {items.length ? (
        <ul className="relations">
          {items.map((e) => (
            <li key={e.edge} data-aresta={e.edge}>
              {e.outgoing ? "→" : "←"} {relationLabel(e.type)} <strong>{e.otherTitle ?? e.other}</strong>
              <div className="muted">{C.entry(e.by ?? T.review.someone, when(e.at), e.events.map((x) => operationLabel(x.operation)).join(", "))}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{C.none}</p>
      )}
    </section>
  );
}

/**
 * Aba Tempo (grafo-conhecimento/confianca#mudancas-no-periodo): a mesma `Baak::timeline` do MCP `baak_journal`, pelo
 * diário com `objeto`. Falha, trecho sem registro e "nenhuma mudança" têm texto e ícone próprios.
 */
export function TimelinePanel({ project, id }: { project: string; id: string }) {
  const C = T.confidence.time;
  const ids = useId();
  const [since, setSince] = useState(() => localInput(new Date(Date.now() - 30 * 86400000)));
  // vazio: até agora
  const [until, setUntil] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "loading" } | { kind: "ok"; data: Timeline } | { kind: "error"; text: string }>({ kind: "idle" });
  const invalid = !!since && !!until && +new Date(since) >= +new Date(until);
  const compare = async () => {
    if (invalid) return;
    setState({ kind: "loading" });
    try {
      const r = await api.journalRange(project, { object: id, since: instant(since), until: instant(until) });
      if (!r.linhaDoTempo) throw new Error("linhaDoTempo");
      setState({ kind: "ok", data: r.linhaDoTempo });
    } catch (e) {
      setState({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  };
  useEffect(() => {
    void compare();
  }, [project, id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="tempo" aria-labelledby={`${ids}-h`} data-estado={state.kind}>
      <h3 id={`${ids}-h`}>{C.heading}</h3>
      <p className="muted">{C.intro}</p>
      <form
        className="tempo-periodo"
        onSubmit={(e) => {
          e.preventDefault();
          void compare();
        }}
      >
        <label>
          {C.since} <input type="datetime-local" step={1} name="desde" value={since} onChange={(e) => setSince(e.target.value)} />
        </label>
        <label>
          {C.until} <input type="datetime-local" step={1} name="ate" value={until} placeholder={C.now} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <button type="submit" disabled={invalid || state.kind === "loading"}>
          {C.compare}
        </button>
      </form>
      {invalid && <p className="erro">{C.invalid}</p>}
      <div role="status">
        {state.kind === "loading" && <p>{C.loading}</p>}
        {state.kind === "error" && (
          <p className="erro" data-tempo="falha">
            <Icon name="alerta" /> {C.failed(state.text)}
          </p>
        )}
      </div>
      {state.kind === "ok" && (
        <>
          {state.data.unrecorded ? (
            <p className="aviso-sem-registro" data-tempo="sem-registro">
              <Icon name="ajuda" /> {C.unrecorded(state.data.unrecorded.since ? shortDate(state.data.unrecorded.since) : null, shortDate(state.data.unrecorded.until))}
            </p>
          ) : (
            <p className="muted" data-tempo="coberto">
              <Icon name="confere" /> {C.covered}
            </p>
          )}
          <TimelineList kind="adicionadas" title={C.added(state.data.added.length)} items={state.data.added} />
          <TimelineList kind="alteradas" title={C.changed(state.data.changed.length)} items={state.data.changed} />
          <TimelineList kind="removidas" title={C.removed(state.data.removed.length)} items={state.data.removed} />
          <p className="muted">{C.own(state.data.events.length)}</p>
        </>
      )}
    </section>
  );
}

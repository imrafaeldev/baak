// GOV-01: revisão de um nó ou relação, do motivo à decisão. A web ainda não grava revalidação: `revalidate` no motor não
// recebe a revisão esperada do item, então expor a mutação aqui poderia sobrescrever uma revisão concorrente sem aviso.
// Enquanto esse contrato não existe, a decisão (sem alteração, alterado, inválido) vira o comando `baak revalidate` com o
// item, o projeto e a nota, e a tela confere o item antes de copiar e depois de rodar: se ele mudou desde que foi aberto
// (outra revisão ou conteúdo alterado), mostra o conflito em vez de copiar ou de dar a revisão como feita.
import { useEffect, useId, useState } from "react";
import { api, ApiError, type Edge, type Node } from "../api";
import { ago, historyLabel, sourceKindLabel, statusLabel, T, when } from "../i18n";
import { nodeHref } from "../router";
import { SuspicionReasons, sourceText, suspicionOf } from "./common";
import { announce, writeClipboard } from "./ui";

export type Reviewable = Node | Edge;
export type ReviewResult = "unchanged" | "changed" | "invalid";
/** grafo-conhecimento/confianca#alerta-localizado: além de revisar, delimitar quando a afirmação valeu sem apagá-la. */
export type Decision = ReviewResult | "bounded";
const RESULTS: Decision[] = ["unchanged", "changed", "invalid", "bounded"];
const today = () => new Date().toISOString().slice(0, 10);

/** O que muda quando alguém revisa ou edita o item: a comparação usa só isso (não o objeto inteiro). */
const fingerprint = (i: Reviewable) => JSON.stringify([i.provenance.updatedAt ?? null, i.cycle.validatedAt, i.cycle.status, i.cycle.reviews, i.cycle.history.length]);
const lastEntry = (i: Reviewable) => [...i.cycle.history].sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1);

/** Lê o item como está agora no servidor (nó pela rota própria, relação pelo grafo); `null` se não existe mais. */
export async function fetchReviewable(project: string, id: string, nature: "node" | "edge"): Promise<Reviewable | null> {
  if (nature === "node") {
    try {
      return await api.node(project, id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }
  return (await api.graph(project)).edges.find((e) => e.id === id) ?? null;
}

const quote = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;

/** Comando da CLI com item, decisão, projeto, autor (do shell) e nota; aspas simples em tudo que vem do usuário. */
export function revalidateCommand(project: string, id: string, result: ReviewResult, note: string) {
  const parts = ["baak revalidate", quote(id), "--result", result, "--project", quote(project), '--by "$USER"'];
  if (note.trim()) parts.push("--note", quote(note.trim()));
  return parts.join(" ");
}

/**
 * Delimitar a validade (grafo-conhecimento/confianca#validade): nó por `baak update-node`, relação por `baak link` com a
 * descrição atual (a escrita atualiza a aresta existente). A nota é obrigatória e a CLI recusa sem ela.
 */
export function boundCommand(project: string, item: Reviewable, until: string, note: string) {
  const edge = "from" in item ? item : null;
  const parts = edge
    ? ["baak link", quote(edge.from), quote(edge.type), quote(edge.to), "--description", quote(edge.description)]
    : ["baak update-node", quote(item.id)];
  parts.push("--valid-until", quote(until), "--project", quote(project), '--by "$USER"', "--note", quote(note.trim()));
  return parts.join(" ");
}

type Outcome =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "copied" }
  | { kind: "pending" }
  | { kind: "done"; text: string }
  | { kind: "conflict"; text: string; fresh: Reviewable | null }
  | { kind: "error"; text: string };

/** Descreve o que mudou entre o item aberto e o atual. */
function changeText(base: Reviewable, fresh: Reviewable): string {
  const R = T.review;
  const last = lastEntry(fresh);
  if (fresh.cycle.history.length > base.cycle.history.length && last) return R.conflictReviewed(historyLabel(last.result), last.by ?? R.someone, when(last.at));
  return R.conflictUpdated(fresh.provenance.updatedBy ?? R.someone, when(fresh.provenance.updatedAt));
}

export function ReviewHandoff({
  project,
  item,
  nature,
  onReviewed,
  showReasons = true,
}: {
  project: string;
  /** o item como a pessoa o leu: é a base da comparação (a "revisão esperada") */
  item: Reviewable;
  nature: "node" | "edge";
  /** a revisão nova foi encontrada: o item atualizado */
  onReviewed?: (fresh: Reviewable) => void;
  showReasons?: boolean;
}) {
  const R = T.review;
  const ids = useId();
  const [base, setBase] = useState(item);
  const [result, setResult] = useState<Decision>("unchanged");
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(today);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  // outro item (ou a mesma revisão relida pela tela): recomeça
  useEffect(() => {
    setBase(item);
    setOutcome({ kind: "idle" });
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const bounding = result === "bounded";
  const command = bounding ? boundCommand(project, base, until, note) : revalidateCommand(project, item.id, result, note);
  // delimitar sem nota ou sem data seria recusado pela escrita: o botão espera os dois
  const blocked = bounding && (!note.trim() || !until);
  const status = base.cycle.status;

  const load = async () => {
    setOutcome({ kind: "checking" });
    try {
      return { fresh: await fetchReviewable(project, item.id, nature) };
    } catch (e) {
      setOutcome({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };
  const copy = async () => {
    const got = await load();
    if (!got) return;
    const { fresh } = got;
    if (!fresh || fingerprint(fresh) !== fingerprint(base)) {
      setOutcome({ kind: "conflict", text: fresh ? changeText(base, fresh) : R.gone, fresh });
      announce(R.conflictTitle);
      return;
    }
    try {
      await writeClipboard(command);
    } catch {
      /* sem área de transferência: o comando continua visível para copiar à mão */
    }
    setOutcome({ kind: "copied" });
    announce(R.copied);
  };
  const refresh = async () => {
    const got = await load();
    if (!got) return;
    const { fresh } = got;
    if (!fresh) return setOutcome({ kind: "conflict", text: R.gone, fresh });
    if (fingerprint(fresh) === fingerprint(base)) return setOutcome({ kind: "pending" });
    const last = lastEntry(fresh);
    const reviewed = fresh.cycle.history.length > base.cycle.history.length && last;
    // a revisão nova é a decidida aqui: feita; outra decisão ou conteúdo alterado: conflito visível
    if (reviewed && last.result === result) {
      const text = R.done(historyLabel(last.result), last.by ?? R.someone, when(last.at), statusLabel(fresh.cycle.status));
      setOutcome({ kind: "done", text });
      announce(text);
      onReviewed?.(fresh);
      return;
    }
    setOutcome({ kind: "conflict", text: changeText(base, fresh), fresh });
    announce(R.conflictTitle);
  };

  return (
    <section className="revisao-handoff" aria-labelledby={`${ids}-h`} data-estado={outcome.kind}>
      <h3 id={`${ids}-h`}>{R.heading}</h3>
      {showReasons && (
        <div className="revisao-contexto">
          <h4>{R.why}</h4>
          <p>
            <span className={`validade st-${status}`}>{T.trust.validityText[status] ?? statusLabel(status)}</span>
          </p>
          {status === "suspect" && (
            <SuspicionReasons
              suspicion={suspicionOf(base.cycle)}
              neighbor={(id) => (
                <a className="motivo-vizinho" href={nodeHref(project, id)}>
                  {id}
                </a>
              )}
            />
          )}
          {status === "expired" && <p className="muted">{T.trust.nextReviewText(when(base.cycle.nextReviewAt), ago(base.cycle.nextReviewAt), true)}</p>}
          <h4>{R.sources}</h4>
          {base.sources.length ? (
            <ul className="revisao-fontes">
              {base.sources.map((s, i) => (
                <li key={i}>
                  <span className="chip small">{sourceKindLabel(s.kind)}</span>{" "}
                  <code>
                    {sourceText(s)}
                    {s.lines ? `:${s.lines[0]}-${s.lines[1]}` : ""}
                  </code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{R.noSources}</p>
          )}
          <a href={nodeHref(project, item.id)}>{R.seeInGraph}</a>
        </div>
      )}
      <p className="revisao-cli">{R.cliOnly}</p>
      <fieldset className="revisao-decisao">
        <legend>{R.decision}</legend>
        {RESULTS.map((r) => (
          <label key={r} data-decisao={r}>
            <input type="radio" name={`${ids}-r`} value={r} checked={result === r} onChange={() => setResult(r)} aria-describedby={`${ids}-${r}`} />
            <span>
              <strong>{R.results[r].label}</strong>
              <span id={`${ids}-${r}`} className="revisao-efeito">
                {R.results[r].effect}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {bounding && (
        <label className="revisao-ate">
          {R.boundUntil}
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
      )}
      <label className="revisao-nota">
        {bounding ? R.boundNote : R.note}
        <input type="text" value={note} maxLength={280} required={bounding} onChange={(e) => setNote(e.target.value)} />
      </label>
      {blocked && <p className="muted revisao-falta-nota">{R.boundNeedsNote}</p>}
      <p className="revisao-rotulo" id={`${ids}-cmd`}>
        {R.command}
      </p>
      <pre className="comando" aria-labelledby={`${ids}-cmd`}>
        <code>{command}</code>
      </pre>
      <p className="muted">{R.sourcesCheck}</p>
      <div className="revisao-acoes">
        <button type="button" className="primario" onClick={copy} disabled={outcome.kind === "checking" || blocked}>
          {R.copy}
        </button>
        <button type="button" onClick={refresh} disabled={outcome.kind === "checking"}>
          {R.refresh}
        </button>
      </div>
      <div className="revisao-resultado" role="status">
        {outcome.kind === "checking" && <p>{R.checking}</p>}
        {outcome.kind === "copied" && <p>{R.copied}</p>}
        {outcome.kind === "pending" && <p>{R.pendingStill}</p>}
        {outcome.kind === "done" && <p className="ok">{outcome.text}</p>}
        {outcome.kind === "error" && <p className="erro">{outcome.text}</p>}
      </div>
      {outcome.kind === "conflict" && (
        <div className="revisao-conflito" role="alert">
          <strong>{R.conflictTitle}</strong>
          <p>{outcome.text}</p>
          <p>{R.conflictHint}</p>
          {outcome.fresh && (
            <button
              type="button"
              onClick={() => {
                setBase(outcome.fresh!);
                setOutcome({ kind: "idle" });
              }}
            >
              {R.reread}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

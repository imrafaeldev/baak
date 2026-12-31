// GOV-01: revisão de um nó ou relação, do motivo à decisão. A decisão é gravada com o item como a pessoa o leu
// (`expected`): se outra revisão ou edição chegou antes, o servidor recusa e a tela mostra o que mudou. Nenhuma decisão
// vem marcada. O comando `baak revalidate` continua disponível para quem prefere o terminal ou quando o servidor não
// alcança as fontes locais. A gravação não entra na fila offline: ela depende da versão atual do item.
import { canWrite, readOnlyText } from "../role";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, type Edge, type Node } from "../api";
import { invalidate } from "../data";
import { ago, historyLabel, statusLabel, T, when } from "../i18n";
import { href, nodeHref } from "../router";
import { SuspicionReasons, suspicionOf } from "./common";
import { SourceItem } from "./SourceList";
import { announce, writeClipboard } from "./ui";

export type Reviewable = Node | Edge;
export type ReviewResult = "unchanged" | "changed" | "invalid";
/** grafo-conhecimento/confianca#alerta-localizado: além de revisar, delimitar quando a afirmação valeu sem apagá-la. */
export type Decision = ReviewResult | "bounded";
const RESULTS: Decision[] = ["unchanged", "changed", "invalid", "bounded"];
const today = () => new Date().toISOString().slice(0, 10);

/** O que muda quando alguém revisa ou edita o item: a comparação usa só isso (não o objeto inteiro). */
const fingerprint = (i: Reviewable) => JSON.stringify([i.provenance.updatedAt ?? null, i.cycle.validatedAt, i.cycle.status, i.cycle.reviews, i.cycle.history.length]);
/** O que a pessoa leu, no formato que o servidor compara antes de gravar. */
const asRead = (i: Reviewable) => ({
  ...("from" in i ? { description: i.description } : { title: i.title, summary: i.summary, details: i.details ?? null }),
  sources: i.sources,
  provenance: { updatedAt: i.provenance.updatedAt ?? null },
  cycle: {
    validatedAt: i.cycle.validatedAt,
    reviews: i.cycle.reviews,
    divergences: i.cycle.divergences ?? [],
    suspectBy: i.cycle.suspectBy ?? [],
  },
});

/** A versão do item, sem depender dos campos que uma leitura resumida omite. */
const version = (i: Reviewable) => JSON.stringify([i.provenance.updatedAt ?? null, i.cycle.validatedAt, i.cycle.reviews]);

// Confirmações recentes. A tela é relida depois da gravação (o mapa inteiro é refeito) e só pede revisão de quem precisa:
// a confirmação fica aqui para continuar à vista no próprio objeto, até ele mudar de novo.
interface Confirmation {
  version: string;
  text: string;
  effect: string;
  until: number;
}
const CONFIRMED_MS = 5 * 60_000;
const confirmations = new Map<string, Confirmation>();
function confirmationOf(project: string, item: Reviewable) {
  const c = confirmations.get(`${project}/${item.id}`);
  return c && c.version === version(item) && c.until > Date.now() ? c : undefined;
}
/** O item acabou de ser revisado nesta visita e continua como ficou? */
export const justReviewed = (project: string, item: Reviewable) => !!confirmationOf(project, item);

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
  | { kind: "done"; text: string; effect: string }
  | { kind: "conflict"; text: string; fresh: Reviewable | null }
  | { kind: "error"; text: string; terminal?: boolean };

/** Descreve o que mudou entre o item aberto e o atual. */
function changeText(base: Reviewable, fresh: Reviewable): string {
  const R = T.review;
  const last = lastEntry(fresh);
  if (fresh.cycle.history.length > base.cycle.history.length && last) return R.conflictReviewed(historyLabel(last.result), last.by ?? R.someone, when(last.at));
  if (fresh.provenance.updatedAt === base.provenance.updatedAt) return R.conflictAlert;
  return R.conflictUpdated(fresh.provenance.updatedBy ?? R.someone, when(fresh.provenance.updatedAt));
}

/** O conteúdo que a pessoa leu ao lado do atual, só nos campos que mudaram. */
function Comparison({ base, fresh }: { base: Reviewable; fresh: Reviewable }) {
  const R = T.review;
  const text = (i: Reviewable) => ("from" in i ? { [R.fields.description]: i.description } : { [R.fields.title]: i.title, [R.fields.summary]: i.summary, [R.fields.details]: i.details ?? "" });
  const before = text(base);
  const now = text(fresh);
  const rows = Object.keys(now).filter((k) => (before[k] ?? "") !== (now[k] ?? ""));
  if (base.cycle.status !== fresh.cycle.status) {
    before[R.fields.status] = statusLabel(base.cycle.status);
    now[R.fields.status] = statusLabel(fresh.cycle.status);
    rows.push(R.fields.status);
  }
  if (!rows.length) return null;
  return (
    <dl className="revisao-comparacao">
      {rows.map((k) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>
            <span className="muted">{R.youRead}</span> {before[k] || "—"}
          </dd>
          <dd>
            <span className="muted">{R.nowReads}</span> {now[k] || "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ReviewHandoff({
  project,
  item,
  nature,
  onReviewed,
  showReasons = true,
  next,
}: {
  project: string;
  /** o item como a pessoa o leu: é a base da comparação (a "revisão esperada") */
  item: Reviewable;
  nature: "node" | "edge";
  /** a revisão nova foi registrada: o item atualizado */
  onReviewed?: (fresh: Reviewable) => void;
  showReasons?: boolean;
  /** próximo item da fila, oferecido depois da confirmação */
  next?: { title: string; go: () => void };
}) {
  const R = T.review;
  const ids = useId();
  const [base, setBase] = useState(item);
  const [result, setResult] = useState<Decision | "">("");
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(today);
  const [outcome, setOutcome] = useState<Outcome>(() => {
    const c = confirmationOf(project, item);
    return c ? { kind: "done", text: c.text, effect: c.effect } : { kind: "idle" };
  });
  const [terminal, showTerminal] = useState(false);
  const confirmation = useRef<HTMLParagraphElement>(null);
  const key = `${project}/${item.id}`;
  // outro item: recomeça; a mesma versão relida com mais campos completa a base sem perder a escolha
  const opened = useRef(key);
  useEffect(() => {
    if (opened.current !== key) {
      opened.current = key;
      setBase(item);
      setResult("");
      setNote("");
      setOutcome({ kind: "idle" });
    } else setBase((b) => (version(b) === version(item) ? item : b));
  }, [key, item]);
  // o formulário dá lugar à confirmação: o foco vai para ela (não quando a tela já abre confirmada)
  const was = useRef(outcome.kind);
  useEffect(() => {
    if (outcome.kind === "done" && was.current !== "done") confirmation.current?.focus();
    was.current = outcome.kind;
  }, [outcome.kind]);

  const bounding = result === "bounded";
  const command = !result ? "" : bounding ? boundCommand(project, base, until, note) : revalidateCommand(project, item.id, result, note);
  // delimitar sem nota ou sem data seria recusado pela escrita: os botões esperam os dois
  const incomplete = bounding && (!note.trim() || !until);
  const blocked = !result || incomplete;
  const busy = outcome.kind === "checking";
  const status = base.cycle.status;
  const changedSources = suspicionOf(base.cycle).source;

  const load = async () => {
    setOutcome({ kind: "checking" });
    try {
      return { fresh: await fetchReviewable(project, item.id, nature) };
    } catch (e) {
      setOutcome({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };
  const conflict = (fresh: Reviewable | null) => {
    setOutcome({ kind: "conflict", text: fresh ? changeText(base, fresh) : R.gone, fresh });
    announce(R.conflictTitle);
  };
  /** A decisão está no servidor: a confirmação aparece aqui e tudo que depende do item é relido. */
  const finish = (fresh: Reviewable, effect = "") => {
    const last = lastEntry(fresh);
    const text = R.done(historyLabel(last?.result ?? ""), last?.by ?? R.someone, when(last?.at), statusLabel(fresh.cycle.status));
    confirmations.set(key, { version: version(fresh), text, effect, until: Date.now() + CONFIRMED_MS });
    setBase(fresh);
    setOutcome({ kind: "done", text, effect });
    announce(text);
    onReviewed?.(fresh);
    invalidate();
  };
  const record = async () => {
    if (!result || incomplete) return;
    setOutcome({ kind: "checking" });
    try {
      const done = await api.review(project, {
        id: item.id,
        result,
        expected: asRead(base),
        note: note.trim() || undefined,
        until: bounding ? until : undefined,
      });
      if (!done.item) return conflict(null);
      finish(done.item, [done.propagated.length && R.propagated(done.propagated.length), done.withdrawn.length && R.withdrawn(done.withdrawn.length)].filter(Boolean).join(" "));
    } catch (e) {
      const error = e instanceof ApiError ? e : null;
      if (error?.kind === "conflict" || error?.code === "NOT_FOUND") {
        const got = await load();
        if (got) conflict(got.fresh);
        return;
      }
      const unverifiable = error?.code === "SOURCE_UNVERIFIABLE";
      if (unverifiable) showTerminal(true);
      setOutcome({ kind: "error", text: error?.kind === "offline" ? R.offline : unverifiable ? `${error!.message} ${R.unverifiable}` : e instanceof Error ? e.message : String(e), terminal: unverifiable });
    }
  };
  const copy = async () => {
    const got = await load();
    if (!got) return;
    const { fresh } = got;
    if (!fresh || fingerprint(fresh) !== fingerprint(base)) return conflict(fresh);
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
    if (!fresh) return conflict(null);
    if (fingerprint(fresh) === fingerprint(base)) return setOutcome({ kind: "pending" });
    const last = lastEntry(fresh);
    // a revisão nova é a decidida aqui: feita; outra decisão ou conteúdo alterado: conflito visível
    if (fresh.cycle.history.length > base.cycle.history.length && last && last.result === result) return finish(fresh);
    conflict(fresh);
  };

  if (outcome.kind === "done")
    return (
      <section className="revisao-handoff" aria-labelledby={`${ids}-h`} data-estado="done">
        <h3 id={`${ids}-h`}>{R.recorded}</h3>
        <div className="revisao-resultado">
          <p className="ok" ref={confirmation} tabIndex={-1}>
            {outcome.text}
          </p>
          {outcome.effect && <p>{outcome.effect}</p>}
        </div>
        <div className="revisao-acoes">
          {next && (
            <button type="button" className="primario" onClick={next.go}>
              {R.next(next.title)}
            </button>
          )}
          <a className="botao" href={href(project, "journal", undefined, { objeto: item.id })}>
            {T.pending.history}
          </a>
          <a className="botao" href={nodeHref(project, item.id)}>
            {R.seeInGraph}
          </a>
        </div>
      </section>
    );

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
          {status === "suspect" && <p className="muted">{changedSources.length ? R.consequenceSource : R.consequenceNeighbor}</p>}
          {status === "expired" && <p className="muted">{T.trust.nextReviewText(when(base.cycle.nextReviewAt), ago(base.cycle.nextReviewAt), true)}</p>}
          <h4>{R.sources}</h4>
          {base.sources.length ? (
            <ul className="revisao-fontes sources">
              {base.sources.map((s, i) => (
                <SourceItem key={i} project={project} item={item.id} index={i} source={s} />
              ))}
            </ul>
          ) : (
            <p className="muted">{R.noSources}</p>
          )}
          <a href={nodeHref(project, item.id)}>{R.seeInGraph}</a>
        </div>
      )}
      <p className="revisao-cli">{R.intro}</p>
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
      <p className="muted revisao-falta-nota" id={`${ids}-falta`} hidden={!blocked}>
        {incomplete ? R.boundNeedsNote : R.pick}
      </p>
      <div className="revisao-acoes">
        {canWrite() ? <button type="button" className="primario" onClick={record} disabled={busy || blocked} aria-describedby={blocked ? `${ids}-falta` : undefined}>
          {R.record}
        </button> : <p className="muted">{readOnlyText()}</p>}
      </div>
      <details className="revisao-terminal" open={terminal} onToggle={(e) => showTerminal(e.currentTarget.open)}>
        <summary>{R.terminal}</summary>
        {command ? (
          <>
            <p className="revisao-rotulo" id={`${ids}-cmd`}>
              {R.command}
            </p>
            <pre className="comando" aria-labelledby={`${ids}-cmd`}>
              <code>{command}</code>
            </pre>
          </>
        ) : (
          <p className="muted">{R.pick}</p>
        )}
        <p className="muted">{R.sourcesCheck}</p>
        <div className="revisao-acoes">
          <button type="button" onClick={copy} disabled={busy || blocked}>
            {R.copy}
          </button>
          <button type="button" onClick={refresh} disabled={busy || !result}>
            {R.refresh}
          </button>
        </div>
      </details>
      <div className="revisao-resultado" role="status">
        {outcome.kind === "checking" && <p>{R.checking}</p>}
        {outcome.kind === "copied" && <p>{R.copied}</p>}
        {outcome.kind === "pending" && <p>{R.pendingStill}</p>}
        {outcome.kind === "error" && <p className="erro">{outcome.text}</p>}
      </div>
      {outcome.kind === "conflict" && (
        <div className="revisao-conflito" role="alert">
          <strong>{R.conflictTitle}</strong>
          <p>{outcome.text}</p>
          {outcome.fresh && <Comparison base={base} fresh={outcome.fresh} />}
          <p>{R.conflictHint}</p>
          {outcome.fresh && (
            <button
              type="button"
              onClick={() => {
                setBase(outcome.fresh!);
                // a decisão valia para o que foi lido antes: escolher de novo
                setResult("");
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

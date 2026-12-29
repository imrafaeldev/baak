// Ações a partir da seleção (visualizador/selecao#caminho-entre-dois e agentes/delegacao): com um objeto fixado e
// outro selecionado, os caminhos registrados entre eles (o mesmo `Baak::paths` do MCP e da CLI) e Conectar só com os
// verbos que o catálogo aceita para os dois tipos; e, para qualquer seleção, o pacote de pergunta para um agente (o
// mesmo `Baak::handoff` do `baak_context` com `selection`). A web não grava: Conectar vira o comando `baak link`, conferido
// depois de rodar, e o pacote é copiado.
import { useId, useState } from "react";
import { api, type HandoffPackage, type PathStep, type ReferenceItem } from "../api";
import { useApi, useQuery } from "../data";
import { relationLabel, relationReading, T, when } from "../i18n";
import { href } from "../router";
import { Icon } from "./Icon";
import { announce, writeClipboard } from "./ui";

const S = T.selection;
const quote = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;

/** Comando `baak link` com descrição obrigatória (a escrita recusa sem ela). */
export function linkCommand(project: string, from: string, type: string, to: string, description: string) {
  return ["baak link", quote(from), quote(type), quote(to), "--description", quote(description.trim()), "--project", quote(project), '--by "$USER"'].join(" ");
}

function Step({ step, onSelect }: { step: PathStep; onSelect: (id: string) => void }) {
  // a leitura vem do catálogo no sentido do passo: a favor da aresta, o verbo; contra, a inversa
  const reading = relationReading(step.type, step.along, step.along ? undefined : step.reading ?? undefined);
  return (
    <li data-passo={step.edge} data-sentido={step.along ? "a-favor" : "contra"}>
      <span className="po-verbo">→ {reading.text}</span>{" "}
      <button type="button" className="link" onClick={() => onSelect(step.to)} data-no={step.to}>
        {step.toTitle ?? step.to}
      </button>
    </li>
  );
}

/** Caminhos entre o objeto fixado (`from`) e o selecionado (`to`), e Conectar. */
export function PathBetween({ project, from, to, onSelect }: { project: string; from: string; to: string; onSelect: (id: string) => void }) {
  const res = useQuery(["paths", project, from, to], () => api.paths(project, from, to));
  const [connecting, setConnecting] = useState(false);
  if (res.error) {
    return (
      <p className="muted" role="status">
        {S.pathFailed} <button type="button" className="link" onClick={() => void res.reload()}>{T.ui.retry}</button>
      </p>
    );
  }
  if (!res.data) return <p className="muted">{S.pathLoading}</p>;
  const r = res.data;
  return (
    <div className="po-caminho" data-caminho={r.paths.length ? "sim" : "nenhum"}>
      <p className="muted">{S.pathFrom(r.from.title ?? r.from.id, r.maxHops)}</p>
      {r.paths.map((p, i) => (
        <ol key={i} className="po-passos" aria-label={S.pathLabel(i + 1, p.hops)}>
          <li className="po-origem">{r.from.title ?? r.from.id}</li>
          {p.steps.map((s) => (
            <Step key={s.edge} step={s} onSelect={onSelect} />
          ))}
        </ol>
      ))}
      {r.gaps.length > 0 && (
        <ul className="po-lacunas">
          {r.gaps.map((g) => (
            <li key={g.code} data-lacuna={g.code}>
              <Icon name="ajuda" /> {g.message}
            </li>
          ))}
        </ul>
      )}
      {connecting ? (
        <ConnectForm project={project} from={r.from} to={r.to} verbs={r.connect} onDone={() => void res.reload()} onCancel={() => setConnecting(false)} />
      ) : (
        <button type="button" onClick={() => setConnecting(true)}>
          <Icon name="elo" /> {S.connect}
        </button>
      )}
    </div>
  );
}

type Check = { kind: "idle" } | { kind: "copied" } | { kind: "checking" } | { kind: "missing" } | { kind: "done" } | { kind: "error"; text: string };

function ConnectForm({
  project, from, to, verbs, onDone, onCancel,
}: {
  project: string;
  from: { id: string; title?: string | null };
  to: { id: string; title?: string | null };
  verbs: { type: string; exists: boolean }[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const free = verbs.filter((v) => !v.exists);
  const [verb, setVerb] = useState(free[0]?.type ?? "");
  const [description, setDescription] = useState("");
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  if (!free.length) return <p className="muted">{S.noVerbs}</p>;
  const command = linkCommand(project, from.id, verb, to.id, description);
  const blocked = !description.trim() || !verb;
  const copy = async () => {
    try {
      await writeClipboard(command);
    } catch {
      /* sem área de transferência: o comando continua visível */
    }
    setCheck({ kind: "copied" });
    announce(S.copied);
  };
  const verify = async () => {
    setCheck({ kind: "checking" });
    try {
      await api.item(project, `${from.id}|${verb}|${to.id}`);
      setCheck({ kind: "done" });
      announce(S.exists(relationLabel(verb)));
      onDone();
    } catch (e) {
      const missing = e instanceof Error && "status" in e && (e as { status?: number }).status === 404;
      setCheck(missing ? { kind: "missing" } : { kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <form className="po-conectar" aria-labelledby={`${ids}-h`} onSubmit={(e) => e.preventDefault()} data-estado={check.kind}>
      <h5 id={`${ids}-h`}>{S.connectHeading(from.title ?? from.id, to.title ?? to.id)}</h5>
      <p className="muted">{S.connectHint}</p>
      <label>
        {S.verb}
        <select value={verb} onChange={(e) => setVerb(e.target.value)} name="verbo">
          {free.map((v) => (
            <option key={v.type} value={v.type}>
              {relationLabel(v.type)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {S.description}
        <input type="text" value={description} required maxLength={280} onChange={(e) => setDescription(e.target.value)} name="descricao" />
      </label>
      {blocked && <p className="muted">{S.needsDescription}</p>}
      <pre className="comando">
        <code>{command}</code>
      </pre>
      <div className="revisao-acoes">
        <button type="button" className="primario" disabled={blocked} onClick={copy}>
          {S.copy}
        </button>
        <button type="button" disabled={blocked || check.kind === "checking"} onClick={verify}>
          {S.check}
        </button>
        <button type="button" onClick={onCancel}>
          {T.ui.close}
        </button>
      </div>
      <div role="status">
        {check.kind === "copied" && <p>{S.copied}</p>}
        {check.kind === "checking" && <p>{S.checking}</p>}
        {check.kind === "missing" && <p>{S.missing}</p>}
        {check.kind === "done" && <p className="ok">{S.exists(relationLabel(verb))}</p>}
        {check.kind === "error" && <p className="erro">{check.text}</p>}
      </div>
    </form>
  );
}

/** "Perguntar a um agente": monta o pacote da seleção, mostra o prompt e copia prompt e link. */
export function AgentHandoff({ project, selection, onClose }: { project: string; selection: string[]; onClose: () => void }) {
  const ids = useId();
  const [question, setQuestion] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "loading" } | { kind: "ok"; data: HandoffPackage } | { kind: "error"; text: string }>({ kind: "idle" });
  const [copied, setCopied] = useState("");
  const build = async () => {
    setCopied("");
    setState({ kind: "loading" });
    try {
      setState({ kind: "ok", data: await api.handoff(project, selection, question) });
    } catch (e) {
      setState({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  };
  // o link do pacote é uma rota do visualizador; aqui ele vira o endereço completo desta instalação
  const absolute = (link: string) => `${location.origin}${location.pathname}${link}`;
  const copy = async (text: string, done: string) => {
    try {
      await writeClipboard(text);
    } catch {
      /* o texto continua visível */
    }
    setCopied(done);
    announce(done);
  };
  return (
    <section className="po-agente" aria-labelledby={`${ids}-h`} data-estado={state.kind}>
      <h4 id={`${ids}-h`}>{S.askHeading}</h4>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void build();
        }}
      >
        <label>
          {S.question}
          <textarea rows={3} value={question} maxLength={1000} onChange={(e) => setQuestion(e.target.value)} name="pergunta" />
        </label>
        <div className="revisao-acoes">
          <button type="submit" className="primario" disabled={state.kind === "loading"}>
            {S.build}
          </button>
          <button type="button" onClick={onClose}>
            {T.ui.close}
          </button>
        </div>
      </form>
      <div role="status">
        {state.kind === "loading" && <p>{S.building}</p>}
        {state.kind === "error" && <p className="erro">{S.failed(state.text)}</p>}
      </div>
      {state.kind === "ok" && (
        <div className="po-pacote">
          <p className="muted">{S.revision(state.data.revision, when(state.data.consultedAt))}</p>
          <ul className="po-objetos">
            {state.data.objects.map((o) => (
              <li key={o.id}>
                <a href={absolute(o.link)} data-no={o.id}>{o.title}</a> <code>{o.id}</code>
              </li>
            ))}
          </ul>
          {state.data.gaps.length ? (
            <details open>
              <summary>{S.gaps(state.data.gaps.length)}</summary>
              <ul className="po-lacunas">
                {state.data.gaps.map((g, i) => (
                  <li key={i} data-lacuna={g.code}>{g.message}</li>
                ))}
              </ul>
            </details>
          ) : (
            <p className="muted">{S.noGaps}</p>
          )}
          <p className="revisao-rotulo">{S.prompt}</p>
          <pre className="comando po-prompt">
            <code>{state.data.prompt.replace(state.data.link, absolute(state.data.link))}</code>
          </pre>
          <div className="revisao-acoes">
            <button type="button" className="primario" onClick={() => void copy(state.data.prompt.replace(state.data.link, absolute(state.data.link)), S.promptCopied)}>
              <Icon name="copiar" /> {S.copyPrompt}
            </button>
            <button type="button" onClick={() => void copy(absolute(state.data.link), S.linkCopied)}>
              <Icon name="elo" /> {S.copyLink}
            </button>
          </div>
          {copied && <p className="po-copiado">{copied}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * Evidências dos cenários que citam o nó (agentes/delegacao#resultado-na-origem), com revisão, ambiente e estado:
 * uma prova de revisão anterior aparece desatualizada e não conta para a revisão nova.
 */
export function EvidenceList({ project, id }: { project: string; id: string }) {
  const refs = useApi("references", project, id, "node");
  const items: ReferenceItem[] = refs.data?.evidence ?? [];
  if (!items.length) return null;
  return (
    <section className="po-secao po-evidencias">
      <h4>{S.evidence(items.length)}</h4>
      <ul>
        {items.map((e) => (
          <li key={`${e.change}:${e.id}`} data-evidencia={e.id} data-atual={e.current === false ? "nao" : "sim"}>
            <a href={href(project, "changes", e.change ?? "")}>{e.title ?? e.id}</a>
            <div className="muted">
              {S.evidenceLine(e.state ?? "?", e.revision ?? 0, e.environment ?? "?")}{" "}
              {e.current === false ? (
                <span className="chip small vs-ended" title={S.staleHint(e.revision ?? 0, e.changeRevision ?? 0)}>
                  {S.stale}
                </span>
              ) : (
                <span className="chip small">{S.current}</span>
              )}
            </div>
            {e.current === false && <p className="muted">{S.staleHint(e.revision ?? 0, e.changeRevision ?? 0)}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

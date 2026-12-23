// GOV-02: o próximo passo da Change no próprio detalhe. Mostra contrato, revisão, hash curto e autor, a ação que o
// motor autoriza agora (`GET /changes/{id}/next`, com as pré-condições das transições) e o que a bloqueia. A ação
// liberada abre o editor (Fluxo de Change, que envia com revisão e hash esperados) ou sai como comando da CLI; a
// bloqueada não oferece a transição, só como resolver. Revisão histórica é somente leitura, e uma página que ficou
// para trás (outra revisão chegou) não oferece nada até recarregar: nenhuma confirmação passa de uma revisão a outra.
import { useState } from "react";
import { ApiError, api, changeState, type ChangeNext, type ChangeView } from "../../api";
import { CopyButton } from "../../components/ui";
import { useQuery } from "../../data";
import { requestEdit } from "../../edit";
import { T } from "../../i18n";
import { setParams } from "../../router";

const N = T.changeNext;
const q = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;
const shortHash = (h: string) => (h ? h.replace(/^sha256:/, "").slice(0, 12) : "—");

/** Comando da transição, com a revisão esperada (a CLI recusa revisão obsoleta). */
function transitionCommand(project: string, n: ChangeNext): string | null {
  const tail = `--revision ${n.revision} --project ${q(project)} --by "$USER"`;
  switch (n.action) {
    case "start":
    case "archive":
      return `baak change ${n.action} ${q(n.id)} ${tail}`;
    default:
      return null;
  }
}

/** Comandos que resolvem um bloqueio (nunca a transição bloqueada). */
function resolveCommands(project: string, n: ChangeNext): string[] {
  const tail = `--revision ${n.revision} --project ${q(project)} --by "$USER"`;
  const out: string[] = [];
  for (const b of n.blockers) {
    if (b.code === "CENARIO_SEM_EVIDENCIA")
      for (const ref of b.items) out.push(`baak change evidence ${q(n.id)} ${tail} --scenario ${q(ref)} --run -- '${T.changeNext.testCommand}'`);
    if (b.code === "TAREFA_PENDENTE") for (const t of b.items) out.push(`baak change task ${q(n.id)} ${q(t)} concluida ${tail}`);
    if (b.code === "CHANGE_INCOMPLETA" || b.code === "TAREFA_SEM_CLASSIFICACAO") out.push(`baak change validate ${q(n.id)} --project ${q(project)}`);
    if (b.code === "CONFLITO_BLOQUEANTE") out.push(`baak change conflicts ${q(n.id)} --project ${q(project)}`);
  }
  return [...new Set(out)];
}

/** Como responder a um aviso, quando há um comando correto para ele (o aviso continua sem bloquear). */
function noteHelp(project: string, n: ChangeNext, note: ChangeNext["blockers"][number]): { hint: string; commands: string[] } | null {
  const target = `--project ${q(project)}`;
  const tail = `--revision ${n.revision} ${target} --by "$USER"`;
  if (note.code === "DECISAO_ABERTA")
    return {
      hint: N.openDecisionHint,
      commands: [`baak change show ${q(n.id)} --toon ${target} > change.toon`, `baak change revise ${q(n.id)} ${tail} --from change.toon`],
    };
  // o motor só recebe resoluções em implementação ou na Change concluída
  if (note.code === "EFEITO_FORA_DO_CONTRATO" && ["em-implementacao", "concluida"].includes(changeState(n.state))) {
    const accept = note.items.map((id) => ({ id, situacao: "aceito", aceitoPor: N.effectWho, confirmacao: N.effectAnswer }));
    return { hint: N.effectHint, commands: [`echo ${q(JSON.stringify(accept))} | baak change verify ${q(n.id)} ${tail} --effects -`] };
  }
  return null;
}

function Commands({ commands }: { commands: string[] }) {
  return commands.map((c) => (
    <div key={c} className="ch-proximo-comando">
      <pre>
        <code>{c}</code>
      </pre>
      <CopyButton text={c} label={N.copy} />
    </div>
  ));
}

function Notes({ project, next: n }: { project: string; next: ChangeNext }) {
  const notes = n.notes ?? [];
  if (!notes.length) return null;
  return (
    <div className="ch-proximo-avisos">
      <h3>{N.notes}</h3>
      <ul>
        {notes.map((b, i) => {
          const help = noteHelp(project, n, b);
          return (
            <li key={`${b.code}-${i}`} data-codigo={b.code}>
              {N.blockers[b.code] ?? b.code}
              {b.items.filter(Boolean).length > 0 && <span>: {b.items.join(", ")}</span>}
              {help && (
                <div className="ch-proximo-cli">
                  <p className="meta">{help.hint}</p>
                  <Commands commands={help.commands} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function NextStep({ project, view: v }: { project: string; view: ChangeView }) {
  const historical = v.revision !== v.currentRevision;
  const next = useQuery(historical ? null : ["changeNext", project, v.id], () => api.changeNext(project, v.id));
  return (
    <section className="ch-proximo" aria-labelledby="ch-proximo-titulo" data-historica={historical ? "1" : undefined}>
      <h2 id="ch-proximo-titulo">{N.title}</h2>
      {historical ? (
        <>
          <p role="status">{N.historical(v.revision, v.currentRevision)}</p>
          <button type="button" onClick={() => setParams({ rev: undefined, comparar: undefined }, { push: true })}>
            {N.goCurrent(v.currentRevision)}
          </button>
        </>
      ) : next.error ? (
        <>
          <p role="alert">{N.unavailable}</p>
          <button type="button" onClick={() => void next.reload()}>{T.ui.retry}</button>
        </>
      ) : next.data ? (
        <Body project={project} view={v} next={next.data} reload={next.reload} />
      ) : (
        <p className="meta">{N.loading}</p>
      )}
    </section>
  );
}

function Body({ project, view: v, next: n, reload }: { project: string; view: ChangeView; next: ChangeNext; reload: () => Promise<void> }) {
  const [changed, setChanged] = useState(false);
  // a página foi carregada numa revisão e o motor já está em outra: nada é oferecido até recarregar
  const stale = n.revision !== v.revision;
  const contract = <p className="ch-proximo-contrato">{N.contract(n.id, n.revision, shortHash(n.hash), n.author)}</p>;
  // sem transição não há o que proteger de revisão antiga (a leitura da Change concluída nem repete o número dela);
  // o comando de um aviso leva a revisão esperada e a CLI a confere
  if (n.action === "none")
    return (
      <>
        {contract}
        <p>{N.none}</p>
        <Notes project={project} next={n} />
      </>
    );
  if (stale || changed)
    return (
      <>
        {contract}
        <p role="alert">{stale ? N.stale(n.revision) : N.changed}</p>
        <button type="button" onClick={() => location.reload()}>
          {N.reload}
        </button>
      </>
    );
  const command = n.allowed ? transitionCommand(project, n) : null;
  const fixes = n.allowed ? [] : resolveCommands(project, n);
  // abrir o editor confere de novo: se a revisão ou o hash mudaram, não abre (a confirmação não atravessa revisões)
  const openEditor = async () => {
    try {
      const fresh = await api.changeNext(project, n.id);
      if (!fresh.allowed || fresh.revision !== n.revision || fresh.hash !== n.hash || fresh.action !== n.action) {
        setChanged(true);
        void reload();
        return;
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === "offline")) {
        setChanged(true);
        void reload();
        return;
      }
    }
    requestEdit({
      entity: "workflow", id: n.id, fields: { command: n.action },
      expected: { revision: n.revision, hash: n.hash, state: n.state },
    });
  };
  return (
    <>
      {contract}
      <p className="ch-proximo-aprovacao">{n.approval ? N.approvalOf(n.approval.by, n.approval.revision, n.approval.valid) : N.noApproval}</p>
      <div className="ch-proximo-acao" data-liberada={n.allowed ? "1" : "0"}>
        <h3>{N.actions[n.action]}</h3>
        <p>{N.explain[n.action]}</p>
        {n.human && <p className="selo">{N.human}</p>}
        <p className="ch-proximo-estado" role="status">
          {n.allowed ? N.allowed : N.blocked}
        </p>
      </div>
      {n.blockers.length > 0 && (
        <div className="ch-proximo-bloqueios">
          <h3>{N.preconditions}</h3>
          <ul>
            {n.blockers.map((b, i) => (
              <li key={`${b.code}-${i}`} data-codigo={b.code}>
                <strong>{N.blockers[b.code] ?? b.code}</strong>
                {b.items.filter(Boolean).length > 0 && <span>: {b.items.join(", ")}</span>}
                <small className="meta"> ({b.message})</small>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Notes project={project} next={n} />
      {n.allowed && (
        <div className="ch-proximo-canais">
          <button type="button" className="primario" onClick={openEditor}>
            {N.inEditor}
          </button>
          <p className="meta">{N.inEditorHint}</p>
        </div>
      )}
      {(command || fixes.length > 0) && (
        <div className="ch-proximo-cli">
          <h3>{command ? N.cli : N.resolveCli}</h3>
          <Commands commands={command ? [command] : fixes} />
        </div>
      )}
    </>
  );
}

// Acompanhamento dos pedidos copiados para um agente: o que foi pedido, sobre qual alvo e, quando o agente grava, a
// revisão que comprova. Aparece no pedido à IA, no leitor do canvas e no Início; sem pedidos, não ocupa espaço.
import { dismiss, useAgentRequests, useRequestWatch } from "../agentRequests";
import { ago, T, when } from "../i18n";
import { href } from "../router";
import { Icon } from "./Icon";
import { announce } from "./ui";

const A = T.agentRequests;

/** Um só observador por projeto (na casca); as listas abaixo só mostram o que ele encontra. */
export function AgentRequestWatch({ project }: { project: string }) {
  useRequestWatch(project, (done) => announce(A.doneAnnounce(done[0].receipt!.title)));
  return null;
}

export function AgentRequests({ project, canvas, code, heading = true }: { project: string; canvas?: string; code?: string; heading?: boolean }) {
  const list = useAgentRequests(project).filter((r) => (code ? r.code === code : !canvas || r.canvas === canvas || r.receipt?.canvas === canvas));
  if (!list.length) return null;
  return (
    <section className="pedidos-agente" aria-label={A.title}>
      {heading && <h2>{A.title}</h2>}
      <ul>
        {list.map((r) => (
          <li key={r.code} data-pedido={r.code} data-estado={r.receipt ? "concluido" : r.moved ? "outra-revisao" : "aguardando"}>
            <Icon name={r.receipt ? "confere" : "relogio"} />
            <div>
              <strong>{r.receipt?.title ?? r.title}</strong>
              <p role="status">
                {r.receipt ? A.done(r.receipt.revision, r.receipt.by, when(r.receipt.at)) : r.moved ? A.moved(r.moved) : A.waiting(ago(r.at))}
              </p>
              <details>
                <summary>{A.details}</summary>
                <code>{r.code}</code>
                <p className="muted">{A.codeHint}</p>
              </details>
            </div>
            <div className="pedidos-acoes">
              {(r.receipt || r.canvas) && (
                <a className="botao" href={href(project, "canvas", r.receipt?.canvas ?? r.canvas!, { secao: r.section })}>
                  {A.open}
                </a>
              )}
              <button type="button" onClick={() => dismiss(project, r.code)}>
                {r.receipt ? A.dismiss : A.stop}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Painel de uma referência citada no texto (`marca=` na URL): card, PR, commit, rota, tabela, requisito, sigla ou regra.
// Diz o que ela é, leva ao endereço de fora e mostra o que o baak liga a ela.
import { type MutableRefObject, useEffect, useId, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { TextRef } from "../api";
import { placeKey } from "../canvas/codeNames";
import { useLookup } from "../canvas/codeStore";
import { relationReading, T } from "../i18n";
import { useLayer, useMobile } from "../layers";
import { href, nodeHref } from "../router";
import { Time } from "../views/changes/Chrome";
import { markRef, placeHref } from "./CodeText";
import { Markdown } from "./common";
import { Icon, type IconName, typeIcon } from "./Icon";

const M = T.marks;
const ICON: Record<TextRef["kind"], IconName> = { card: "confere", pull: "garfo", commit: "marco", route: "rota", table: "tabela", requirement: "balanca", term: "ajuda", rule: "balanca" };

export function MarkPanel({ project, mark, focus, onClose }: { project: string; mark: string; focus: MutableRefObject<boolean>; onClose: () => void }) {
  const mobile = useMobile();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  useLayer("painel-codigo", mobile, onClose);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    title.current?.focus({ preventScroll: true });
  }, [mark, focus]);
  const find = useLookup(useMemo(() => ({ names: [], keys: [mark] }), [mark]));
  const ref = markRef(find, mark);
  const kind = ref?.kind === "requirement" && ref.steps ? "scenario" : ref?.kind;
  return createPortal(
    <>
      {mobile && <div className="veu" onClick={onClose} />}
      <div
        className={`previa-objeto painel-codigo${mobile ? " folha cheia" : ""}`}
        role={mobile ? "dialog" : "complementary"}
        aria-modal={mobile || undefined}
        aria-labelledby={titleId}
        data-painel-codigo=""
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <article className="po-cartao">
          <header className="po-cabeca">
            <span className="po-tipo">
              {ref && <Icon name={ICON[ref.kind]} />}
              <span>{kind ? M.kinds[kind] : ""}</span>
              {ref?.repo && <span className="chip small">{ref.repo.split("/").pop()}</span>}
            </span>
            <h3 id={titleId} ref={title} tabIndex={-1}>{ref?.title ?? mark.slice(mark.indexOf(":") + 1)}</h3>
            <button type="button" className="po-fechar" aria-label={M.close} title={M.close} onClick={onClose}>
              <Icon name="fechar" />
            </button>
          </header>
          {ref ? <Body project={project} of={ref} /> : <p className="muted" role="status">{find.answered(mark) ? M.missing : T.graph.excerptLoading}</p>}
        </article>
      </div>
    </>,
    document.body,
  );
}

function Body({ project, of: r }: { project: string; of: TextRef }) {
  const place = r.place && placeKey({ name: r.title, ...r.place });
  const general = r.kind === "term" && !r.node;
  return (
    <>
      {(r.author || r.at) && <p className="muted">{r.author && M.by(r.author)}{r.author && r.at && " · "}{r.at && <Time iso={r.at} />}</p>}
      {r.requirementTitle && <p className="muted">{r.requirementTitle}</p>}
      {r.capability && <p className="pc-endereco"><code>{r.capability}</code></p>}
      <div className="po-acoes">
        {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer"><Icon name="sair" />{M.open[r.kind] ?? T.graph.openRemote}</a>}
        {r.task && <a href={href(project, "tasks", r.task)}><Icon name="confere" />{M.openTask}</a>}
        {r.kind === "requirement" && (r.change
          ? <a href={href(project, "changes", r.change, { secao: "requisitos" })}><Icon name="garfo" />{M.openChange}</a>
          : <a href={href(project, "specs", r.capability, { req: r.requirement })}><Icon name="balanca" />{M.openRequirement}</a>)}
        {place && <a href={placeHref(place)} data-codigo={place}><Icon name="terminal" />{M.openPlace}</a>}
      </div>
      {r.text ? <Markdown text={r.text} /> : r.kind === "rule" && <p className="muted">{M.ruleLocal}</p>}
      {general && <p className="muted">{M.general}</p>}
      {!!r.steps?.length && <ul className="pc-lugares">{r.steps.map((s, i) => <li key={i}><Markdown text={s} inline /></li>)}</ul>}
      <RefKnowledge project={project} of={r} />
    </>
  );
}

/** O nó da referência, as ligações dele (quem escreve, quem lê) e onde mais ela é citada. */
export function RefKnowledge({ project, of: r }: { project: string; of: TextRef }) {
  const link = (n: { id: string; type: string; title: string }) => <a href={nodeHref(project, n.id)}><Icon name={typeIcon(n.type)} /> {n.title}</a>;
  return (
    <>
      {r.node && <section className="po-secao"><h4>{M.openNode}</h4><ul className="pc-lugares"><li>{link(r.node)}</li></ul></section>}
      {!!r.relations?.length && (
        <section className="po-secao">
          <h4>{M.relations}</h4>
          <ul className="pc-lugares">
            {r.relations.map((x, i) => <li key={i}><span className="muted">{relationReading(x.relation, x.outgoing).text}</span> {link(x.node)}</li>)}
          </ul>
        </section>
      )}
      {!!r.related?.length && (
        <section className="po-secao"><h4>{M.related}</h4><ul className="pc-lugares">{r.related.map((n) => <li key={n.id}>{link(n)}</li>)}</ul></section>
      )}
    </>
  );
}

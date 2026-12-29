// Lista de resultados da busca: nó, canvas ou objeto de governança (Trabalho, Change, requisito, evidência), com selo
// de tipo, id, estado, trecho com os termos destacados, o Trabalho a que pertence e, nos canvases, as seções que
// casaram (com link para a seção no leitor).
import { CanvasState } from "../../components/CanvasState";
import type { CanvasIndexEntry, SearchHit, SearchNature } from "../../api";
import { Icon, type IconName, typeIcon } from "../../components/Icon";
import { changeStateLabel, statusLabel, T, typeLabel } from "../../i18n";
import { href, legacyHref, nodeHref } from "../../router";
import { STATUS_VAR, typeColor } from "../../theme";
import { segments } from "./model";

const S = T.search;

/** Trecho com os termos casados em `<mark>`; `field` diz de onde ele veio quando não é o resumo do próprio item. */
export function Snippet({ text, field, className = "pb-trecho" }: { text: string; field?: string; className?: string }) {
  const from = field && S.snippetFrom[field];
  return (
    <p className={className} data-campo={field}>
      {from && <span className="pb-origem">{from} </span>}
      {segments(text).map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : s.text))}
    </p>
  );
}

export const NATURE_ICON: Partial<Record<SearchNature, IconName>> = { task: "confere", change: "garfo", requirement: "balanca", evidence: "mira" };
export const isGovernance = (n: SearchNature) => n !== "node" && n !== "canvas";

/** Endereço de um resultado de governança: o `link` da rota (formato do viewer) vira a tela equivalente. */
export function governanceHref(project: string, hit: Pick<SearchHit, "nature" | "id" | "link">): string {
  if (hit.nature === "task") return href(project, "tasks", hit.id);
  if (hit.nature === "change") return href(project, "changes", hit.id);
  return hit.link ? legacyHref(project, hit.link) : href(project, "changes");
}

function GovernanceItem({ project, hit }: { project: string; hit: SearchHit }) {
  const state = hit.state ? (hit.nature === "evidence" || hit.nature === "requirement" && hit.state === "vigente" ? hit.state : changeStateLabel(hit.state)) : undefined;
  return (
    <li className="pb-res pb-res-gov" data-id={hit.id} data-natureza={hit.nature}>
      <div className="pb-res-topo">
        <span className="pb-natureza gov">
          <Icon name={NATURE_ICON[hit.nature] ?? "documento"} />
          <span className="pb-tipo">{S.natureOne[hit.nature] ?? hit.nature}</span>
        </span>
        <code className="pb-id">{hit.id}</code>
        {state && <span className="chip small tag">{state}</span>}
        {hit.change && hit.nature !== "change" && <span className="muted">{S.ofChange(hit.change)}</span>}
      </div>
      <h3 className="pb-res-titulo">
        <a className="pb-link" href={governanceHref(project, hit)}>
          {hit.title}
        </a>
      </h3>
      {(hit.snippet || hit.summary) && <Snippet text={hit.snippet || hit.summary} />}
      {!!hit.work?.length && hit.nature !== "task" && (
        <p className="pb-trabalho" aria-label={S.inWorkLabel}>
          {hit.work.map((w) => (
            <a key={w} className="chip small" href={href(project, "tasks", w)}>
              <Icon name="confere" />
              {S.inWork(w)}
            </a>
          ))}
        </p>
      )}
    </li>
  );
}

export function ResultItem({ project, hit, canvases }: { project: string; hit: SearchHit; canvases?: Map<string, CanvasIndexEntry> }) {
  if (isGovernance(hit.nature)) return <GovernanceItem project={project} hit={hit} />;
  const canvas = hit.nature === "canvas";
  const url = canvas ? href(project, "canvas", hit.id) : nodeHref(project, hit.id);
  return (
    <li className="pb-res" data-id={hit.id} data-natureza={hit.nature}>
      <div className="pb-res-topo">
        {canvas ? (
          <span className="pb-natureza canvas">
            <Icon name="documento" />
            {S.canvas}
          </span>
        ) : (
          <span className="pb-natureza" style={{ color: typeColor(hit.type) }}>
            <Icon name={typeIcon(hit.type)} />
            <span className="pb-tipo">{typeLabel(hit.type)}</span>
          </span>
        )}
        <code className="pb-id">{hit.id}</code>
        {canvas && <CanvasState entry={canvases?.get(hit.id) ?? { estado: hit.state ?? "atual", apoioSuspeito: [] }} />}
        {!canvas && hit.status && hit.status !== "active" && (
          <span className="chip small status" style={{ "--c": STATUS_VAR[hit.status] } as React.CSSProperties}>
            {statusLabel(hit.status)}
          </span>
        )}
        {hit.reason === "semantic" && <span className="chip small tag">{S.related}</span>}
      </div>
      <h3 className="pb-res-titulo">
        <a className="pb-link" href={url}>
          {hit.title}
        </a>
      </h3>
      <Snippet text={hit.snippet || hit.summary} field={hit.snippet ? hit.snippetField : undefined} />
      {canvas && !!hit.sections?.length && (
        <ul className="pb-secoes" aria-label={S.sections}>
          {hit.sections.map((s) => (
            <li key={s.id}>
              <a className="pb-link pb-secao" href={href(project, "canvas", hit.id, { secao: s.id })}>
                {S.section(s.title)}
              </a>
              <Snippet text={s.snippet} className="pb-trecho pb-trecho-secao" />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

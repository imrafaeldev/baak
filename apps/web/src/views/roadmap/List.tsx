// Vista em lista do Roadmap: as mesmas Changes da linha, na mesma ordem de leitura, sem gesto nem animação. Cada linha
// mostra estado (aprovação) e prontidão das dependências como eixos separados e tem um botão "Detalhes" sempre visível,
// que abre o detalhe (no celular, a folha) com um toque só.
import { changeStateLabel, T } from "../../i18n";
import { depsReadiness, phaseTag, plainTitle, type RmChange, shortId, tasksText } from "./model";

export function List({ items, selected, nowId, onOpen }: { items: RmChange[]; selected: RmChange | null; nowId?: string; onOpen: (id: string, from: HTMLElement) => void }) {
  const R = T.roadmap;
  return (
    <ol className="rm-l" aria-label={R.listLabel}>
      {items.map((c) => {
        const readiness = depsReadiness(c);
        const title = plainTitle(c.title);
        return (
          <li key={c.id} className="rm-l-item" data-estado={c.state} data-id={c.id} aria-current={selected?.id === c.id ? "true" : undefined}>
            <div className="rm-l-txt">
              <span className="rm-l-id">
                {phaseTag(c)} · {shortId(c.id)}
                {c.id === nowId && <span className="rm-selo rm-agora">{R.now}</span>}
              </span>
              <span className="rm-l-titulo">{title}</span>
              <span className="rm-l-meta">
                <span className="rm-estado">{changeStateLabel(c.state)}</span>
                {readiness === "ok" && <span className="rm-selo rm-pronta">{R.ready}</span>}
                {readiness === "waits" && <span className="rm-selo rm-bloq">{R.waits(c.blockedBy.length)}</span>}
                {readiness === "missing" && <span className="rm-selo rm-ausente">{R.missing}</span>}
                {tasksText(c) && <span className="rm-l-tarefas">{tasksText(c)}</span>}
                {c.intersects?.length > 0 && (
                  <span className="rm-selo rm-intersecao" data-intersecao={c.intersects.join(" ")}>
                    ⇄ {R.intersectsBadge(c.intersects.join(", "))}
                  </span>
                )}
              </span>
            </div>
            <button type="button" className="rm-l-abrir" aria-label={R.listDetailsOf(title)} onClick={(ev) => onOpen(c.id, ev.currentTarget)}>
              {R.listDetails}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

// Prévia do nó selecionado no celular (prévia.js do viewer): cartão acima da barra inferior com as ações principais,
// "Canvas" (se o nó for citado) e "Detalhes". Arrastar para cima abre os detalhes em meia altura; para baixo solta a
// seleção.
import { useRef } from "react";
import { StatusChip, TypeChip } from "../../components/common";
import { Icon } from "../../components/Icon";
import { T } from "../../i18n";
import { openSheet, useSheet } from "../../layers";
import { useGraph } from "./context";

export function MobilePreview() {
  const { state, idx, actions, view, canvases: canvasList } = useGraph();
  const sheet = useSheet();
  const card = useRef<HTMLDivElement>(null);
  const node = idx.nodes.get(state.sel);
  const group = view.groups.get(state.sel);
  const reading = canvasList.find((c) => c.id === state.canvas);
  if (sheet.open) return null;
  // os nós de um canvas estão à vista no mapa: a volta ao documento fica à mão
  if (!node && !group) {
    if (!reading) return null;
    return (
      <div ref={card} className="previa-no" role="region" aria-label={T.graph.canvasSheet}>
        <strong>{reading.titulo}</strong>
        <div className="previa-acoes">
          <button type="button" className="primario" onClick={() => openSheet("canvas", null, "full")}>
            <Icon name="documento" />
            <span>{T.graph.backToCanvas}</span>
          </button>
          <button type="button" onClick={() => actions.closeCanvas()}>
            <Icon name="fechar" />
            <span>{T.graph.closeCanvas}</span>
          </button>
        </div>
      </div>
    );
  }
  const canvases = node ? (idx.canvasesOf.get(node.id) ?? []) : [];
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const el = card.current;
    if (!el) return;
    const y0 = e.clientY;
    let dy = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
    const target = e.currentTarget;
    const move = (ev: PointerEvent) => {
      dy = ev.clientY - y0;
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      el.style.transition = "";
      el.style.transform = "";
      if (dy < -40) openSheet("details", null, "half");
      else if (dy > 50) actions.clearSelection();
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };
  return (
    <div ref={card} className="previa-no" role="region" aria-label={T.graph.preview}>
      <div className="previa-alca" onPointerDown={drag}>
        <span className="alca-folha" aria-hidden="true" />
        <div className="previa-linha">
          <div className="previa-cab">
            {node ? (
              <>
                <strong>{node.title}</strong>
                <div className="chips">
                  <TypeChip type={node.type} />
                  <StatusChip status={idx.status.get(node.id) ?? "active"} />
                </div>
              </>
            ) : (
              <>
                <strong>{group!.label}</strong>
                <p className="previa-resumo">{T.graph.groupSummary(group!.members.length)}</p>
              </>
            )}
          </div>
          <button type="button" className="primario previa-detalhes" onClick={(e) => openSheet("details", e.currentTarget, "half")}>
            <Icon name="painel" />
            <span>{T.graph.details}</span>
          </button>
        </div>
      </div>
      <div className="previa-acoes">
        {node ? (
          <>
            <button type="button" onClick={() => actions.focus(node.id)}>
              <Icon name="mira" />
              <span>{T.graph.actFocus}</span>
            </button>
            <button type="button" onClick={() => actions.impact(node.id, "impactados")}>
              <Icon name="pulso" />
              <span>{T.graph.actImpact}</span>
            </button>
            <button type="button" onClick={() => actions.path(node.id)} title={T.graph.actPath}>
              <Icon name="rota" />
              <span>{T.graph.actPathShort}</span>
            </button>
            {(canvases.length > 0 || reading) && (
              <button
                type="button"
                onClick={() => (reading ? openSheet("canvas", null, "full") : canvases.length === 1 ? actions.openCanvas(canvases[0].id) : openSheet("canvas", null, "full"))}
                title={T.graph.explainedIn(canvases.length)}
              >
                <Icon name="documento" />
                <span>{reading ? T.graph.backToCanvas : T.graph.canvasSheet}</span>
              </button>
            )}
          </>
        ) : (
          <button type="button" onClick={() => actions.toggleGroup(state.sel)}>
            <Icon name="camadas" />
            <span>{T.graph.groupToggle(state.collapsedGroups.includes(state.sel))}</span>
          </button>
        )}
      </div>
    </div>
  );
}

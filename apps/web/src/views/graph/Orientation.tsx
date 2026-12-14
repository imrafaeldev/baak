// Orientação da investigação (GRA-03): a barra de contexto no topo do palco diz que pergunta o modo responde, em que
// direção percorre as relações, a partir de que origem, até que profundidade e quanto está à vista, com as saídas
// (inverter, ampliar um nível, sair e voltar à visão anterior). As relações são sempre escritas no sentido real
// (origem → relação → destino), em qualquer direção da análise, para que inverter não troque o nome de nada.
import type { Edge } from "../../api";
import { Icon } from "../../components/Icon";
import { fmt, relationLabel, T } from "../../i18n";
import { useGraph } from "./context";

/** "A → depende de → B", no sentido em que a relação foi registrada; clicar abre a relação sem sair do modo. */
export function EdgePhrase({ edge }: { edge: Edge }) {
  const { idx, actions } = useGraph();
  const title = (id: string) => idx.nodes.get(id)?.title ?? id;
  return (
    <button type="button" className="link frase-relacao" onClick={() => actions.selectId(edge.id, { keepMode: true })} title={T.graph.seeRelation}>
      {title(edge.from)} → {relationLabel(edge.type)} → {title(edge.to)}
    </button>
  );
}

export function ContextBar() {
  const { state, idx, impact, path, actions, view, returnPoint, mobile } = useGraph();
  const title = (id: string) => idx.nodes.get(id)?.title ?? id;
  const visible = T.graph.ctxVisibleNodes(view.ids.length);
  const exit = (
    <button type="button" onClick={() => actions.exitMode()}>
      <Icon name="fechar" /> {returnPoint ? T.graph.ctxExitRestore : T.graph.ctxExit}
    </button>
  );
  let question: string;
  let facts: [string, React.ReactNode][];
  let extra: React.ReactNode = null;
  if (state.mode === "impacto" && impact && idx.nodes.has(state.from)) {
    const direct = [...impact.nodes.values()].filter((i) => i.depth === 1).length;
    const transitive = impact.nodes.size - direct;
    question = T.graph.ctxQuestion[state.direction](title(state.from));
    facts = [
      [T.graph.ctxDirectionLabel, T.graph.ctxDirection[state.direction]],
      [T.graph.ctxOrigin, (
        <button type="button" className="link" onClick={() => actions.selectId(state.from, { center: true, keepMode: true })}>
          {title(state.from)}
        </button>
      )],
      [T.graph.ctxDepth, (
        <span className="ctx-prof">
          {fmt(state.depth)}
          <button type="button" className="icone fantasma" disabled={state.depth <= 1} onClick={() => actions.stepDepth(-1)} aria-label={T.graph.ctxDepthLess} title={T.graph.ctxDepthLess}>
            <Icon name="menos" />
          </button>
          <button type="button" className="icone fantasma" disabled={state.depth >= 6} onClick={() => actions.stepDepth(1)} aria-label={T.graph.ctxDepthMore} title={T.graph.ctxDepthMore}>
            <Icon name="mais" />
          </button>
        </span>
      )],
      [T.graph.ctxVisible, `${T.graph.ctxCounts(direct, transitive)} · ${visible}`],
    ];
    extra = (
      <button type="button" onClick={() => actions.setImpact({ direction: state.direction === "impactados" ? "dependencias" : "impactados" })}>
        <Icon name="garfo" /> {T.graph.ctxInvert}
      </button>
    );
  } else if (state.mode === "caminho" && idx.nodes.has(state.from)) {
    const to = idx.nodes.has(state.to) ? state.to : "";
    question = T.graph.ctxPathQuestion(title(state.from), to ? title(to) : "");
    facts = [
      [T.graph.ctxDirectionLabel, T.graph.ctxPathDirection(state.undirected)],
      [T.graph.ctxOrigin, title(state.from)],
      [T.graph.ctxDestination, to ? title(to) : T.graph.ctxPathPick],
      [T.graph.ctxVisible, `${to ? (path?.kind ? T.graph.statusPath(path.steps.length) : T.graph.statusNoPath) : "—"} · ${visible}`],
    ];
    extra = (
      <button type="button" aria-pressed={state.undirected} onClick={() => actions.setUndirected(!state.undirected)}>
        <Icon name="rota" /> {T.graph.ignoreDirection}
      </button>
    );
  } else if (state.group === "dominio" && returnPoint?.kind === "dominio") {
    question = T.graph.ctxDomainQuestion;
    facts = [[T.graph.ctxVisible, `${T.graph.statusGroups(view.groups.size)} · ${visible}`]];
    extra = null;
  } else {
    return null;
  }
  const exitButton = state.mode === "foco" ? (
    <button type="button" onClick={() => actions.restoreView()}>
      <Icon name="voltar" /> {T.graph.ctxRestore}
    </button>
  ) : exit;
  return (
    <section className={`barra-contexto ${mobile ? "compacta" : ""}`} aria-label={T.graph.ctxLabel}>
      <p className="ctx-pergunta">
        <strong>{question}</strong>
      </p>
      <dl className="ctx-fatos">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="ctx-acoes">
        {extra}
        {exitButton}
      </div>
    </section>
  );
}

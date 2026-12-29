// Recorte do grafo (GRA-02): o que os filtros deixam na visão. Um só cálculo dos filtros ativos alimenta os chips do
// palco e o grupo "Recorte" da barra lateral (folha Explorar no celular); a nota explica por que um item fora do
// recorte continua à vista (seleção, modo ou canvas aberto o trazem).
import { Icon } from "../../components/Icon";
import { fmt, relationLabel, statusLabel, T, typeLabel, LOCALE } from "../../i18n";
import { useGraph } from "./context";
import { DEFAULT_STATUS, lensActive, lensBands, defaultMapLimit, NO_DOMAIN } from "./model";

/** Valor que não casa com nada: "nenhum" numa faceta em que a lista vazia significa "todos". */
export const NONE = "__nenhum__";

export interface ActiveFilter {
  key: string;
  label: string;
  remove: () => void;
}

/** Filtros fora do padrão, cada um com o seu "remover". */
export function useActiveFilters(): ActiveFilter[] {
  const { state, idx, actions } = useGraph();
  const f = state.filters;
  const chips: ActiveFilter[] = [];
  const list = (title: string, values: string[], label: (v: string) => string, patch: (rest: string[]) => void) => {
    if (values.includes(NONE)) chips.push({ key: `${title}:none`, label: T.graph.chip(title, T.ui.none), remove: () => patch([]) });
    else for (const v of values) chips.push({ key: `${title}:${v}`, label: T.graph.chip(title, label(v)), remove: () => patch(values.filter((x) => x !== v)) });
  };
  if (f.status.join(",") !== DEFAULT_STATUS.join(",")) {
    chips.push({ key: "status", label: T.graph.chip(T.graph.status, f.status.map(statusLabel).join(", ") || T.ui.none), remove: () => actions.setFilters({ status: [...DEFAULT_STATUS] }) });
  }
  list(T.graph.domains, f.domains, (d) => idx.domainName(d === NO_DOMAIN ? undefined : d), (domains) => actions.setFilters({ domains }));
  list(T.graph.types, f.types, typeLabel, (types) => actions.setFilters({ types }));
  list(T.graph.relations, f.rel, relationLabel, (rel) => actions.setFilters({ rel }));
  list(T.graph.tags, f.tags, (t) => `#${t}`, (tags) => actions.setFilters({ tags }));
  list(T.graph.repos, f.repos, (r) => r, (repos) => actions.setFilters({ repos }));
  if (f.levelMin > 0 || f.levelMax < 5) chips.push({ key: "nivel", label: T.graph.chip(T.graph.level, `${f.levelMin}–${f.levelMax}`), remove: () => actions.setFilters({ levelMin: 0, levelMax: 5 }) });
  if (f.prox > 0) chips.push({ key: "prox", label: T.graph.chip(T.graph.proximity, `≥ ${f.prox.toLocaleString(LOCALE)}`), remove: () => actions.setFilters({ prox: 0 }) });
  if (f.due !== null) chips.push({ key: "vence", label: T.graph.chip(T.graph.due, `${fmt(f.due)} ${T.graph.dueDays}`), remove: () => actions.setFilters({ due: null }) });
  if (f.limit !== defaultMapLimit()) chips.push({ key: "limite", label: T.graph.chip(T.graph.limit, fmt(f.limit)), remove: () => actions.setFilters({ limit: defaultMapLimit() }) });
  for (const id of state.out) {
    if (idx.nodes.has(id)) chips.push({ key: `fora:${id}`, label: T.graph.chip(T.graph.offMap, idx.nodes.get(id)!.title), remove: () => actions.setOut(state.out.filter((x) => x !== id)) });
  }
  if (lensActive(f.lens) && f.band) {
    const band = lensBands(idx, f.lens).find((b) => b.id === f.band);
    chips.push({ key: "faixa", label: T.graph.chip(T.graph.lenses[f.lens][0], band?.label ?? f.band), remove: () => actions.setFilters({ band: "" }) });
  }
  return chips;
}

/** Chips dos filtros ativos com "Limpar filtros" (que só mexe nos filtros: seleção, modo e layout ficam). */
export function ActiveChips({ chips, className = "chips-filtros" }: { chips: ActiveFilter[]; className?: string }) {
  const { actions } = useGraph();
  if (!chips.length) return null;
  return (
    <div className={className} role="group" aria-label={T.graph.activeFilters}>
      {chips.map((c) => (
        <button key={c.key} type="button" className="chip-ativo" aria-label={T.graph.removeChip(c.label)} title={T.graph.removeChip(c.label)} onClick={c.remove}>
          <span>{c.label}</span>
          <Icon name="fechar" />
        </button>
      ))}
      <button type="button" className="link" onClick={() => actions.clearFilters()}>
        {T.graph.clear}
      </button>
    </div>
  );
}

/** Por que há itens fora do recorte na visão: a seleção (e os vizinhos dela), o resultado do modo ou o canvas aberto. */
export function ForcedNote() {
  const { forcedOutside, state, idx } = useGraph();
  if (!forcedOutside.size) return null;
  const sel = idx.nodes.get(state.sel);
  const edge = idx.edges.get(state.sel);
  let text: string;
  if (sel && forcedOutside.has(sel.id)) text = T.graph.forcedSelection(sel.title, forcedOutside.size - 1);
  else if (edge && (forcedOutside.has(edge.from) || forcedOutside.has(edge.to))) text = T.graph.forcedEdge(forcedOutside.size);
  else text = T.graph.forcedOthers(forcedOutside.size);
  return (
    <p className="nota-forcados" role="note">
      <span className="halo-forcado" aria-hidden="true" />
      {text}
    </p>
  );
}

// Consultas salvas (grafo-conhecimento/consultas): salvar a busca atual com seus filtros, reabri-la no Grafo com os
// resultados destacados sem esmaecer o resto, e o bloco `consulta` do Canvas, vivo (calculado na leitura, com revisão e
// instante) ou congelado (o resultado guardado, comparável com o atual). O bloco distingue quatro situações que não
// podem se confundir: resultado vazio com cobertura completa, cobertura parcial (cópia offline sem alguma natureza),
// falta de dados (sem servidor e sem cópia) e falha. O cálculo é o mesmo `Baak::run_query` do MCP e da CLI; offline,
// `snapshots.localQuery` refaz a busca na cópia local e declara a cobertura.
import { canWrite } from "../role";
import { useEffect, useId, useState } from "react";
import { api, ApiError, type QueryItem, type QueryRun, type SavedQuery, type SearchFilters } from "../api";
import { invalidate, useQuery } from "../data";
import { T, typeLabel, when } from "../i18n";
import { href } from "../router";
import { announce, writeClipboard } from "./ui";

const Q = T.queries;

/** O resultado atual de uma consulta salva (servidor, ou a cópia offline quando não há rede). */
export function useQueryRun(project: string, id: string | null | undefined) {
  return useQuery<QueryRun>(id ? ["queryRun", project, id] : null, () => api.runQuery(project, id!));
}

const itemHref = (project: string, item: QueryItem) =>
  item.natureza === "node" ? href(project, "graph", undefined, { sel: item.id }) : (item.link ?? href(project, "search", undefined, { q: item.id }));

function Items({ project, items, mark }: { project: string; items: QueryItem[]; mark?: string }) {
  return (
    <ul className="consulta-itens">
      {items.map((item) => (
        <li key={`${item.natureza}:${item.id}`} data-item={item.id} data-marca={mark}>
          <a href={itemHref(project, item)}>{item.titulo || item.id}</a>
          <span className="muted"> · {item.natureza === "node" && item.tipo ? typeLabel(item.tipo) : item.tipo || item.natureza}</span>
        </li>
      ))}
    </ul>
  );
}

/** Estado de um resultado: ok, vazio (cobertura completa), parcial (cópia incompleta), sem-dados ou falha. */
export function runState(run: QueryRun | undefined, error: Error | undefined): "carregando" | "ok" | "vazio" | "parcial" | "sem-dados" | "falha" {
  if (!run) {
    if (!error) return "carregando";
    return error instanceof ApiError && error.kind === "offline" ? "sem-dados" : "falha";
  }
  if (!run.cobertura.completa) return "parcial";
  return run.itens.length ? "ok" : "vazio";
}

function RunView({ project, run }: { project: string; run: QueryRun }) {
  const missing = run.cobertura.naturezasIndisponiveis ?? [];
  return (
    <>
      <p className="consulta-meta muted" data-revisao={run.revisao} data-origem={run.cobertura.origem}>
        {Q.computed(run.revisao, when(run.calculadoEm), Q.origin[run.cobertura.origem] ?? run.cobertura.origem)}
      </p>
      {!run.cobertura.completa && (
        <p className="aviso aviso-atencao consulta-cobertura" data-indisponiveis={missing.join(" ")}>
          {Q.partial(missing.map((n) => T.search.nature[n] ?? n).join(", "))}
        </p>
      )}
      {run.itens.length ? (
        <>
          <p className="consulta-total">{Q.count(run.cobertura.total)}</p>
          <Items project={project} items={run.itens} />
          {run.cobertura.truncado && <p className="muted">{Q.truncated(run.itens.length, run.cobertura.total)}</p>}
        </>
      ) : (
        run.cobertura.completa && <p className="vazio consulta-vazia">{Q.empty}</p>
      )}
    </>
  );
}

/** Bloco `consulta` do Canvas. */
export function QueryBlock({ project, block }: { project: string; block: { consulta?: string; modo?: string; resultado?: { revisao: number; calculadoEm: string; itens: QueryItem[] } } }) {
  const id = String(block.consulta ?? "");
  const frozen = block.modo === "congelado" && block.resultado;
  const [compare, setCompare] = useState(false);
  const live = useQueryRun(project, frozen && !compare ? null : id);
  // vivo recalcula na leitura: a resposta guardada em cache (de outra tela) aparece até a nova chegar
  const { reload } = live;
  useEffect(() => {
    if (!frozen && id) void reload();
  }, [frozen, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = runState(live.data, live.error);
  const title = live.data?.consulta.titulo ?? id;
  const links = (
    <p className="consulta-acoes">
      <a href={href(project, "graph", undefined, { consulta: id })}>{Q.openGraph}</a>
      <span className="muted"> · {Q.cli}: </span>
      <code>baak query run {id}</code>
    </p>
  );

  if (frozen) {
    const stored = block.resultado!;
    const before = new Set(stored.itens.map((i) => i.id));
    const now = live.data ? new Set(live.data.itens.map((i) => i.id)) : undefined;
    const entered = live.data?.itens.filter((i) => !before.has(i.id)) ?? [];
    const left = now ? stored.itens.filter((i) => !now.has(i.id)) : [];
    return (
      <div className="consulta-bloco" data-modo="congelado" data-consulta={id} data-estado={stored.itens.length ? "ok" : "vazio"}>
        <p className="consulta-meta muted" data-revisao={stored.revisao}>
          {Q.frozen(stored.revisao, when(stored.calculadoEm))}
        </p>
        {stored.itens.length ? <Items project={project} items={stored.itens} /> : <p className="vazio consulta-vazia">{Q.empty}</p>}
        {!compare ? (
          <button type="button" className="botao" onClick={() => setCompare(true)}>
            {Q.compare}
          </button>
        ) : (
          <div className="consulta-comparacao" data-estado={state} aria-live="polite">
            {state === "carregando" && <p className="muted">{Q.comparing}</p>}
            {(state === "falha" || state === "sem-dados") && (
              <p className="aviso aviso-atencao">{state === "sem-dados" ? Q.noData : Q.compareFailed(live.error?.message ?? "")}</p>
            )}
            {live.data && (
              <>
                {state === "parcial" && <p className="aviso aviso-atencao consulta-cobertura">{Q.partial((live.data.cobertura.naturezasIndisponiveis ?? []).map((n) => T.search.nature[n] ?? n).join(", "))}</p>}
                <p data-entraram={entered.length} data-sairam={left.length}>
                  {entered.length || left.length ? Q.compared(live.data.revisao, entered.length, left.length) : Q.same(live.data.revisao)}
                </p>
                {entered.length > 0 && (
                  <>
                    <p className="consulta-rotulo">{Q.entered}</p>
                    <Items project={project} items={entered} mark="entrou" />
                  </>
                )}
                {left.length > 0 && (
                  <>
                    <p className="consulta-rotulo">{Q.left}</p>
                    <Items project={project} items={left} mark="saiu" />
                  </>
                )}
              </>
            )}
          </div>
        )}
        {links}
      </div>
    );
  }

  return (
    <div className="consulta-bloco" data-modo="vivo" data-consulta={id} data-estado={state} aria-busy={state === "carregando"}>
      <p className="consulta-titulo">
        <strong>{Q.heading(title)}</strong>
      </p>
      {state === "carregando" && <p className="muted">{Q.computing}</p>}
      {state === "sem-dados" && <p className="aviso aviso-atencao consulta-sem-dados">{Q.noData}</p>}
      {state === "falha" && (
        <p className="aviso aviso-perigo consulta-falha" role="alert">
          {Q.failed(live.error?.message ?? "")}{" "}
          <button type="button" className="link" onClick={() => void live.reload()}>
            {T.ui.retry}
          </button>
        </p>
      )}
      {live.data && <RunView project={project} run={live.data} />}
      {links}
    </div>
  );
}

/** "Salvar consulta" da Busca: os termos e os filtros da tela viram uma consulta salva no servidor. */
export function SaveQuery({ project, term, filters }: { project: string; term: string; filters: SearchFilters }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [state, setState] = useState<{ busy?: boolean; saved?: SavedQuery; error?: string }>({});
  const field = useId();
  const save = async () => {
    if (!title.trim()) return setState({ error: Q.needsTitle });
    if (!term.trim()) return setState({ error: Q.needsTerms });
    setState({ busy: true });
    try {
      const { natures, ...rest } = filters;
      const filtros = Object.fromEntries(Object.entries(rest).filter(([, v]) => (Array.isArray(v) ? v.length : v !== undefined && v !== "")));
      const saved = await api.saveQuery(project, { titulo: title.trim(), termos: term.trim(), naturezas: natures ?? [], filtros });
      invalidate("queryRun", project, saved.id);
      invalidate("queries", project);
      setState({ saved });
      announce(Q.saved(saved.titulo, saved.id));
    } catch (e) {
      setState({ error: Q.saveFailed((e as Error).message) });
    }
  };
  if (!canWrite()) return null;
  if (!open)
    return (
      <button type="button" className="link pb-salvar" onClick={() => setOpen(true)} disabled={!term.trim()} title={term.trim() ? undefined : Q.needsTerms}>
        {Q.save}
      </button>
    );
  return (
    <form
      className="pb-salvar-form"
      aria-label={Q.saveHeading}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor={field}>{Q.title}</label>
      <input id={field} name="titulo" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus />
      <button type="submit" className="botao" disabled={state.busy}>
        {state.busy ? Q.saving : Q.saveAction}
      </button>
      <button type="button" className="link" onClick={() => setOpen(false)}>
        {T.ui.close}
      </button>
      {state.error && (
        <p className="aviso aviso-atencao" role="alert">
          {state.error}
        </p>
      )}
      {state.saved && (
        <p className="pb-salva" data-consulta={state.saved.id} role="status">
          {Q.saved(state.saved.titulo, state.saved.id)} <a href={href(project, "graph", undefined, { consulta: state.saved.id })}>{Q.openGraph}</a>
          <span className="muted"> · {Q.cli}: </span>
          <code>baak query run {state.saved.id}</code>{" "}
          <button type="button" className="link" onClick={() => void writeClipboard(`baak query run ${state.saved!.id} --project ${project}`)}>
            {T.ui.copy}
          </button>
        </p>
      )}
    </form>
  );
}

import { requestEdit } from "../../edit";
import { WriteOnly } from "../../role";
import { FirstSteps } from "../../components/FirstSteps";
import { useCanvasMap } from "../../components/CanvasState";
import { browserLocale } from "../../i18n/locale";
import { Investigate } from "../../components/Investigate";
// Tela Busca (busca.html do viewer): busca unificada de nós, canvases, Trabalhos, Changes, requisitos e evidências pela
// rota `/api/projects/{p}/search` (o ID exato de um Trabalho ou Change vira destaque com o que pertence a ele), com trechos
// destacados, seções de canvas, facetas com contagem, aviso de resultado parcial, cartão de destaque, "mais
// resultados" e teclado (`/` foca a busca; setas percorrem os resultados). Consulta e filtros ficam na URL.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type SearchReport } from "../../api";
import { Icon } from "../../components/Icon";
import { Empty, Loading, Notice, ScreenHeader, Sheet, Failure } from "../../components/ui";
import { useQuery } from "../../data";
import { T } from "../../i18n";
import { openSheet, useMobile } from "../../layers";
import { href, setParams, setSearchTerm, useUrlList, useUrlParam } from "../../router";
import { Facets, facetLabel } from "./Facets";
import { Featured } from "./Featured";
import { WorkFeatured } from "./WorkFeatured";
import {
  canonical,
  type Facet,
  FACETS,
  featuredHit,
  filterCount,
  MAX_LIMIT,
  NO_DOMAIN,
  PAGE,
  type Selection,
  toFilters,
} from "./model";
import { ResultItem } from "./Results";
import { SaveQuery } from "../../components/SavedQueries";
import "../../styles/search.css";

const S = T.search;
const TYPING_MS = 150;
const SHEET = "busca-filtros";
const NAVIGABLE = ".pb-dest-titulo a, .pb-link";

export function SearchView({ project }: { project: string }) {
  const mobile = useMobile();
  const [q] = useUrlParam("q");
  const [natureza, setNatureza] = useUrlList("natureza");
  const [tipos, setTipos] = useUrlList("tipos");
  const [dominios, setDominios] = useUrlList("dominios");
  const [status, setStatus] = useUrlList("status");
  const [tarefa, setTarefa] = useUrlList("tarefa");
  const setters: Record<Facet, (v: string[], o?: { push?: boolean }) => void> = { natureza: setNatureza, tipos: setTipos, dominios: setDominios, status: setStatus, tarefa: setTarefa };
  const selection = useMemo<Selection>(
    () => ({
      natureza: canonical("natureza", natureza),
      tipos: canonical("tipos", tipos),
      dominios: canonical("dominios", dominios),
      status: canonical("status", status),
      tarefa: canonical("tarefa", tarefa),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [natureza.join(), tipos.join(), dominios.join(), status.join(), tarefa.join()],
  );
  const term = q.trim();
  const selKey = JSON.stringify(selection);

  // campo de busca: digitar troca a URL sem empilhar; Enter empilha (Voltar desfaz a busca)
  const [text, setText] = useState(q);
  const written = useRef(q);
  const projectOfText = useRef(project);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (q !== written.current || projectOfText.current !== project) {
      projectOfText.current = project;
      written.current = q;
      setText(q);
    }
  }, [project, q]);
  useEffect(() => {
    if (text === written.current) return;
    const id = setTimeout(() => {
      written.current = text;
      setSearchTerm(text, false);
    }, TYPING_MS);
    return () => clearTimeout(id);
  }, [project, text]);
  useEffect(() => {
    if (!q && !mobile) field.current?.focus();
    // só na abertura da tela
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Mais resultados": volta a uma página quando a consulta ou os filtros mudam
  const scope = `${project}|${term}|${selKey}`;
  const [paging, setPaging] = useState({ scope, pages: 1 });
  const pages = paging.scope === scope ? paging.pages : 1;
  const limit = Math.min(MAX_LIMIT, pages * PAGE);

  const filters = toFilters(selection);
  const main = useQuery(["search", project, term, filters, limit], (signal) =>
    api.searchReport(project, term, limit, filters, signal));
  const report = main.data;
  const domains = report?.domains ?? [];
  const counts = useMemo(() => {
    if (!report?.facets) return undefined;
    return Object.fromEntries(FACETS.map((key) =>
      [key, new Map(Object.entries(report.facets?.[key] ?? {}))],
    )) as Record<Facet, Map<string, number>>;
  }, [report]);
  const onlyCanvas = selection.natureza.length === 1 && selection.natureza[0] === "canvas";
  const featuredNode = report?.featuredNode;
  const nodes = featuredNode ? new Map([[featuredNode.id, featuredNode]]) : undefined;
  const featured = featuredHit(report, term, nodes, onlyCanvas);
  const neighbors = report?.neighbors ?? [];
  const featuredCanvases = report?.references ?? [];
  const domainName = (id?: string) => facetLabel("dominios", id || NO_DOMAIN, domains);

  const change = (facet: Facet, next: string[]) => setters[facet](next, { push: true });
  const clearFilters = () => setParams({ natureza: undefined, tipos: undefined, dominios: undefined, status: undefined, tarefa: undefined }, { push: true });

  // teclado: `/` foca a busca; setas percorrem os resultados e o cartão de destaque
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const links = () => [...(root.current?.querySelectorAll<HTMLElement>(NAVIGABLE) ?? [])];
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        field.current?.focus();
        field.current?.select();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (target === field.current) {
        const all = links();
        if (e.key === "ArrowDown" && all.length) {
          e.preventDefault();
          all[0].focus();
        }
        return;
      }
      if (!target?.matches(NAVIGABLE)) return;
      const all = links();
      const i = all.indexOf(target);
      e.preventDefault();
      if (e.key === "ArrowDown" && i < all.length - 1) all[i + 1].focus();
      else if (e.key === "ArrowUp") (i > 0 ? all[i - 1] : field.current)?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // cada filtro ativo com o seu "remover", para a busca sem resultado dizer qual soltar
  const activeChips = FACETS.flatMap((f) =>
    selection[f].map((v) => ({ key: `${f}:${v}`, label: `${S.facet[f]}: ${facetLabel(f, v, domains)}`, remove: () => change(f, selection[f].filter((x) => x !== v)) })),
  );
  const [grouping,groupBy]=useUrlParam("agrupar");
  const active = filterCount(selection);
  const facets = <Facets counts={counts} selection={selection} domains={domains} onChange={change} onClear={clearFilters} />;
  const loaded = report?.results ?? [];
  const workFeatured = report?.workFeatured;
  // a condição dos nós de apoio vem do índice, o mesmo da Biblioteca
  const canvases = useCanvasMap(project, featuredCanvases.length > 0 || loaded.some((h) => h.nature === "canvas"));
  const shown = featured || (workFeatured && loaded[0]?.id === workFeatured.id) ? loaded.slice(1) : loaded;
  const unavailable = report?.unavailableNatures ?? [];
  const total = report?.total ?? 0;

  return (
    <div className="pagina pb" ref={root}>
      <ScreenHeader title={S.title} />
      <form
        className="pb-form"
        role="search"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          written.current = text;
          setSearchTerm(text, true);
        }}
      >
        <Icon name="lupa" />
        <input
          ref={field}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={S.placeholder}
          aria-label={S.label}
          aria-describedby="pb-dica"
          enterKeyHint="search"
        />
        <kbd aria-hidden="true">/</kbd>
        <span id="pb-dica" className="vh">
          {S.hint}
        </span>
      </form>
      <p className="pb-escopo muted">
        {S.scope(project)} · {S.scopeFilters}
        {active > 0
          ? FACETS.filter((f) => selection[f].length)
              .map((f) => `${S.facet[f]}: ${selection[f].map((v) => facetLabel(f, v, domains)).join(", ")}`)
              .join("; ")
          : S.scopeNone}
        {" · "}
        <a href={href(project, "graph")}>{S.scopeLocate}</a>
      </p>
      <div className="pb-salvar-linha">
        {loaded.length>0&&<Investigate project={project} ids={loaded.filter(h=>h.nature==="node").map(h=>h.id)}
          context={JSON.stringify({query:term,filters,partial:report?.partial,total,results:loaded.slice(0,12).map(h=>[h.nature,h.title,h.snippet])})} />}
        <SaveQuery project={project} term={term} filters={filters} />
      </div>
      <div className="pb-corpo">
        <div className="pb-facetas" role="region" aria-label={S.filtersFor}>
          {mobile && (
            <button type="button" className="pb-btn-facetas" onClick={(e) => openSheet(SHEET, e.currentTarget)}>
              <Icon name="filtro" />
              {S.filters}
              {active > 0 && <span className="pb-n">{active}</span>}
            </button>
          )}
          <Sheet id={SHEET} title={S.filters} desktop={facets}>
            {facets}
          </Sheet>
        </div>
        <section className="pb-centro" aria-busy={main.loading || main.refreshing}>
          {report && total > 0 && <p className="pb-total" role={report.partial || main.error ? undefined : "status"}>{S.total(total, term)}</p>}
          {main.error && <Failure error={main.error} retry={main.reload} retained={!!report} />}
          {!report && !main.error && <Loading what={S.loading} />}
          {report && <Warning project={project} report={report} term={term} filters={activeChips} onClear={clearFilters} live={!main.error} />}
          {unavailable.length > 0 && (
            <Notice tone="atencao">
              <p className="pb-indisponivel" data-naturezas={unavailable.join(" ")}>{S.unavailable(unavailable.map((n) => S.nature[n] ?? n).join(", "))}</p>
            </Notice>
          )}
          {workFeatured && <WorkFeatured project={project} featured={workFeatured} />}
          {featured && (
            <Featured
              project={project}
              hit={featured}
              node={featuredNode}
              neighbors={neighbors}
              canvases={featuredCanvases}
              index={canvases}
              domain={domainName(featuredNode?.domain ?? featured.domain)}
            />
          )}
          {shown.length>1 && <button type="button" className="link pb-agrupar" aria-pressed={grouping==="tipo"} onClick={()=>groupBy(grouping?"":"tipo")}>
            {browserLocale()==="en-US"?"Group by type":"Agrupar por tipo"}
          </button>}
          {grouping==="tipo"?[...new Set(shown.map(hit=>hit.nature))].map(nature=>{
             const rows=shown.filter(hit=>hit.nature===nature);
             return <section key={nature}>
               <h2>{S.nature[nature]??nature} · {rows.length}</h2>
               <ol className="pb-lista" aria-label={S.nature[nature]??nature}>
                {rows.map(hit=><ResultItem key={hit.id} project={project} hit={hit} canvases={canvases}/>)}
               </ol>
             </section>
          }):<ol className="pb-lista" aria-label={S.results}>
            {shown.map((hit) => (
              <ResultItem key={`${hit.nature}:${hit.id}`} project={project} hit={hit} canvases={canvases} />
            ))}
          </ol>}
          {report && total > loaded.length && limit < MAX_LIMIT && (
            <button type="button" className="pb-mais" onClick={() => setPaging({ scope, pages: pages + 1 })}>
              {S.more}
            </button>
          )}
          {report && total > loaded.length && limit >= MAX_LIMIT && <p className="muted pb-aprox">{S.capped(MAX_LIMIT)}</p>}
        </section>
      </div>
    </div>
  );
}

/** Aviso sobre o resultado: nada encontrado (com caminhos para continuar) ou só parte dos termos. */
function Warning({ project, report, term, filters, onClear, live }: {
  project: string;
  report: SearchReport;
  term: string;
  filters: { key: string; label: string; remove: () => void }[];
  onClear: () => void;
  live: boolean;
}) {
  if (!report.total) {
    if (!term && !filters.length) return (
      <>
        <Empty live={live}>{S.empty}</Empty>
        <FirstSteps />
      </>
    );
    const words = [...new Set(term.split(/\s+/).filter((w) => w.length > 2))];
    return (
      <Notice tone="atencao" live={live}>
        <p>{term ? S.nothing(term) : S.nothingFiltered}</p>
        {filters.length > 0 && (
          <div className="pb-recuperar">
            <p>{S.activeFilters}</p>
            {filters.map((f) => (
              <button key={f.key} type="button" className="botao" onClick={f.remove}>
                {S.removeFilter(f.label)}
              </button>
            ))}
            {filters.length > 1 && (
              <button type="button" className="botao" onClick={onClear}>
                {S.removeFilters}
              </button>
            )}
          </div>
        )}
        {term && (
          <div className="pb-recuperar">
            <p>{words.length > 1 ? S.tryWords : S.tryOther}</p>
            {words.length > 1 &&
              words.slice(0, 5).map((w) => (
                <button key={w} type="button" className="botao" onClick={() => setSearchTerm(w, true)}>
                  {S.searchOnly(w)}
                </button>
              ))}
            <a className="botao" href={href(project, "graph")}>
              {S.browse}
            </a>
            <WriteOnly>
              <button type="button" className="botao" onClick={() => requestEdit({ entity: "nodes", action: "create", fields: { title: term } })}>
                {S.createFrom(term)}
              </button>
            </WriteOnly>
          </div>
        )}
      </Notice>
    );
  }
  if (report.partial && report.total) {
    return (
      <Notice tone="atencao" live={live}>
        <p>
          {S.partial}
          {report.missingTerms.length ? (
            <>
              {S.missing}
              {report.missingTerms.map((t, i) => (
                <span key={t}>
                  {i > 0 && ", "}
                  <s>{t}</s>
                </span>
              ))}
            </>
          ) : (
            S.partialSome
          )}
        </p>
      </Notice>
    );
  }
  return null;
}

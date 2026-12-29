// Galeria de canvases (galeria.js do viewer): busca sem acento, filtros por nó e por tag na URL, chips removíveis e
// cartões com os selos de estado e da coleção deep.
import { CanvasState } from "../../components/CanvasState";
import { browserLocale } from "../../i18n/locale";
import { api } from "../../api";
import { useQuery } from "../../data";
import { documentParts } from "../../canvas/revisions";
import type { Row } from "../../merge";
import { useMemo,useRef,useState,useEffect } from "react";
import type { CanvasDoc, CanvasIndexEntry } from "../../api";
import { layout } from "../../canvas/layout";
import { normalizeText } from "../../canvas/semantics";
import { Icon } from "../../components/Icon";
import { Async, ScreenHeader } from "../../components/ui";
import { useApi } from "../../data";
import { CanvasAI } from "../../components/CanvasAI";
import { T, utc, when } from "../../i18n";
import { href, useUrlParam } from "../../router";
import { WorkFocusNotice } from "../../components/WorkBar";
import { useWorkFocus } from "../../workScope";

const G = T.reader.gallery;

interface Filter {
  q: string;
  no: string;
  tag: string;
}

/** Termos da busca: normalizados, sem acento, separados por espaço. */
const terms = (q: string) => normalizeText(q).split(" ").filter(Boolean);

export function matches(r: CanvasIndexEntry, f: Filter): boolean {
  if (f.no && !(r.nos ?? []).includes(f.no)) return false;
  if (f.tag && !(r.tags ?? []).includes(f.tag)) return false;
  const ts = terms(f.q);
  if (!ts.length) return true;
  const target = normalizeText([r.titulo, r.descricao, (r.tags ?? []).join(" "), (r.nos ?? []).join(" "), r.id].join(" "));
  return ts.every((t) => target.includes(t));
}

const en=browserLocale()==="en-US";
function Thumbnail({project,id}:{project:string;id:string}){
 const box=useRef<HTMLDivElement>(null);
 const [visible,load]=useState(false);
 useEffect(()=>{
   if(!box.current || !window.IntersectionObserver){load(true);return}
   const observer=new IntersectionObserver(entries=>{if(entries[0]?.isIntersecting){load(true);observer.disconnect()}});
   observer.observe(box.current);return ()=>observer.disconnect();
 },[]);
 const doc=useQuery(visible?["canvas",project,id]:null,()=>api.canvas(project,id)).data;
 const drawing=useMemo(()=>doc?miniature(doc):null,[doc]);
 return (
   <div ref={box} className="canvas-mini" aria-hidden="true">
     {drawing ? (
       <svg viewBox={`0 0 ${drawing.largura} ${drawing.altura}`} preserveAspectRatio="xMidYMid meet">
         {drawing.arestas.map((r,i)=><path key={i} d={r.d}/>)}
         {Object.entries(drawing.posicoes).map(([node,p])=>(
           <rect key={node} x={p.x} y={p.y} width={p.largura} height={p.altura} rx="8"/>
         ))}
       </svg>
     ) : (
       <span>{doc?.secoes?.slice(0,3).map(s=>s.titulo).join(" · ") || (doc&&documentParts(doc).find(p=>p.block.texto)?.block.texto?.slice(0,160)) || doc?.titulo}</span>
     )}
   </div>
 );
}
/** A primeira figura do documento com o mesmo layout do leitor, sem os textos. */
function miniature(doc:CanvasDoc){
 const d=documentParts(doc).find(p=>p.block.tipo==="diagrama")?.block;
 if(!d?.nos?.length)return null;
 return layout({
   nos:d.nos.map((n:Row)=>({id:n.id,largura:Math.min(200,60+String(n.rotulo??"").length*6),altura:44,grupo:n.grupo})),
   arestas:(d.arestas??[]).map((e:Row)=>({de:e.de,para:e.para})),
   direcao:d.direcao==="TB"?"TB":"LR",
   distribuicao:d.distribuicao==="grupos"?"grupos":"camadas",
 });
}

function Card({ project, r }: { project: string; r: CanvasIndexEntry }) {
  return (
    <li>
      <a className="cartao-canvas" href={href(project, "canvas", r.id)} data-canvas={r.id} data-estado={r.estadoDeep || r.estado}>
        <Thumbnail project={project} id={r.id} />
        <h2>{r.titulo}</h2>
        {r.descricao && <p>{r.descricao}</p>}
        <div className="meta">
          <CanvasState entry={r} />
          {r.papelDeep && <span className="selo">{r.papelDeep === "indice" ? G.deepIndex : G.deepPage(r.nivelDeep ?? "")}</span>}
          {r.estadoDeep && <span className={`selo ${r.estadoDeep}`}>{G.deepState[r.estadoDeep] ?? r.estadoDeep}</span>}
          <span>{G.revision(r.revisao)}</span>
          <span title={utc(r.atualizadoEm)}>{G.updated(when(r.atualizadoEm), r.atualizadoPor ?? "")}</span>
          <span>{G.linkedNodes((r.nos ?? []).length)}</span>
          {(r.tags ?? []).map((t) => (
            <span key={t} className="selo">
              #{t}
            </span>
          ))}
        </div>
      </a>
    </li>
  );
}

export function CanvasGallery({ project }: { project: string }) {
  const index = useApi("canvasIndex", project);
  const [q, setQ] = useUrlParam("q");
  const [no, setNo] = useUrlParam("no");
  const [tag, setTag] = useUrlParam("tag");
  const [author,setAuthor]=useUrlParam("autor");
  const [status,setStatus]=useUrlParam("estado");
  const [support,setSupport]=useUrlParam("apoio");
  const [revision,setRevision]=useUrlParam("revisao");
  const [mode,setMode]=useUrlParam("vista");
  const filter = useMemo(() => ({ q, no, tag }), [q, no, tag]);
  // foco no Trabalho ativo: só os Canvas do Trabalho (marcados por ele), com quantos ficaram fora e o "Ver tudo"
  const focus = useWorkFocus(project);
  return (
    <div className="pagina galeria leitor">
      <ScreenHeader
        title={T.canvas.title}
        sub={T.canvas.sub}
        actions={
          <CanvasAI project={project} />
        }
      />
      <Async of={index} loading={T.canvas.loading}>
        {(everything) => {
          const focused = !!focus?.scope && !focus.all;
          const all = focused ? everything.filter((r) => focus.canvases.has(r.id)) : everything;
          const authors=[...new Set(all.flatMap(r=>[r.criadoPor,r.atualizadoPor]).filter(Boolean))].sort();
          const found = all.filter((r) => matches(r, filter)&&(!author||author===r.atualizadoPor||author===r.criadoPor)&&(!status||(r.estado==="desatualizado")===(status==="desatualizado"))&&(!support||!!r.apoioSuspeito?.length===(support==="conferir"))&&(!revision||String(r.revisao)===revision));
          const tags = [...new Set(all.flatMap((r) => r.tags ?? []))].sort();
          const chips = [
            ...(no ? [{ kind: G.kindNode, value: no, label: G.chipNode(no), clear: () => setNo("") }] : []),
            ...(tag ? [{ kind: G.kindTag, value: tag, label: G.chipTag(tag), clear: () => setTag("") }] : []),
          ];
          const sorted = [...found].sort((a, b) => String(b.atualizadoEm ?? "").localeCompare(String(a.atualizadoEm ?? "")));
          return (
            <>
              {focus && <WorkFocusNotice focus={focus} screen="canvas" kept={all.length} left={everything.length - all.length} />}
              <div className="galeria-topo">
                <div className="busca">
                  <label htmlFor="busca-canvas">{G.searchLabel}</label>
                  <input
                    id="busca-canvas"
                    type="search"
                    value={q}
                    placeholder={G.searchPlaceholder}
                    autoComplete="off"
                    aria-describedby="contagem-canvas"
                    onChange={(e) => setQ(e.target.value)}
                  />
                  <span id="contagem-canvas" className="meta" aria-live="polite">
                    {G.count(found.length, all.length)}
                  </span>
                </div>
              </div>
              <div className="canvas-filtros">
                <select aria-label={en?"Author":"Autoria"} value={author} onChange={e=>setAuthor(e.target.value)}>
                 <option value="">{en?"All authors":"Todos os autores"}</option>{authors.map(a=><option key={a}>{a}</option>)}
                </select>
                <select aria-label={T.canvas.versionAxis} value={status} onChange={e=>setStatus(e.target.value)}>
                 {Object.entries(T.canvas.versionFilter).map(([v,label])=><option key={v} value={v}>{label}</option>)}
                </select>
                <select aria-label={T.canvas.supportAxis} value={support} onChange={e=>setSupport(e.target.value)}>
                 {Object.entries(T.canvas.supportFilter).map(([v,label])=><option key={v} value={v}>{label}</option>)}
                </select>
                <input aria-label={en?"Revision":"Revisão"} type="number" min={1} placeholder={en?"Revision":"Revisão"} value={revision} onChange={e=>setRevision(e.target.value)}/>
                <button aria-pressed={mode==="lista"} onClick={()=>setMode(mode==="lista"?"":"lista")}>{mode==="lista"?(en?"Gallery":"Galeria"):(en?"List":"Lista")}</button>
              </div>
              {chips.length > 0 && (
                <div className="chips" role="group" aria-label={G.filters}>
                  {chips.map((c) => (
                    <button key={c.kind} type="button" className="chip" aria-label={G.removeFilter(c.kind, c.value)} onClick={c.clear}>
                      {c.label}
                      <Icon name="fechar" />
                    </button>
                  ))}
                </div>
              )}
              {tags.length > 0 && (
                <div className="galeria-tags" role="group" aria-label={G.tagsLabel}>
                  {tags.map((t) => (
                    <button key={t} type="button" className="selo" aria-pressed={tag === t} onClick={() => setTag(tag === t ? "" : t)}>
                      #{t}
                    </button>
                  ))}
                </div>
              )}
              <ul className={mode==="lista"?"lista-canvas":"lista-canvas miniaturas"} aria-label={G.list}>
                {sorted.map((r) => (
                  <Card key={r.id} project={project} r={r} />
                ))}
                {!everything.length && (
                  <li className="vazio">
                    {G.emptyNone}
                    <span>{en?"Explain with AI":"Explicar com IA"}</span>
                    {G.emptyNoneAfter}
                  </li>
                )}
                {everything.length > 0 && !found.length && <li className="vazio">{G.emptyFiltered}</li>}
              </ul>
            </>
          );
        }}
      </Async>
    </div>
  );
}

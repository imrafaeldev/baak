import { AgentRequests } from "../../components/AgentRequests";
import { CanvasSupport, CanvasVersion } from "../../components/CanvasState";
import { graphOfCanvas } from "../../canvas/return";
// Leitor de canvas (app.js do viewer): documento contínuo com índice e Foco, destaques semânticos, notas de estado,
// diferenças entre revisões, roteiro, documentação deep, exportação e atualização ao vivo. Somente leitura.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type CanvasDoc, idMap as loadIdMap } from "../../api";
import { prefRead, prefWrite } from "../../canvas/storage";
import { ROLES } from "../../canvas/semantics";
import { CanvasCtx, SemanticsContext } from "../../canvas/context";
import { type ExportFormat, type ExportScope, exportCanvas } from "../../canvas/export";
import { type Block, Blocks } from "../../components/CanvasBlocks";
import { CodeText } from "../../components/CodeText";
import { Doubts } from "../../components/Doubts";
import { ExportMenu } from "../../components/ExportMenu";
import { CanvasAI, RecoverCanvas } from "../../components/CanvasAI";
import { PassageAsk } from "../../components/PassageAsk";
import { Hl } from "../../components/Highlight";
import { Icon } from "../../components/Icon";
import { ContextPanel } from "../../components/ContextPanel";
import { lookupNode, NodeRef, nodeStatus } from "../../components/NodeRef";
import { SuspicionReasons, suspicionOf } from "../../components/common";
import { MoreMenu, Async, Notice, CopyButton, announce, Stamp } from "../../components/ui";
import { invalidate, useQuery } from "../../data";
import { ROLE_LABEL, T, utc, when } from "../../i18n";
import { useMobile } from "../../layers";
import { href, navigate, nodeHref, useUrlParam } from "../../router";
import { useTheme } from "../../theme";
import { DeepPanel, SectionEvidence } from "./Deep";
import { DiffPanel } from "./Diff";
import { useCanvasEnv, useTerms } from "./env";
import { FocusNav, ReadingBar, useIndexOpen } from "./ReadingIndex";
import { ScriptPlayer } from "./ScriptPlayer";
import { CanvasSources } from "./Sources";
import { useHidingBars, useReading } from "./useReading";

const D = T.reader.doc;
const X = T.reader.exportar;

// ------------------------------------------------------------------ tela: carrega o documento e acompanha as revisões

export function CanvasReaderView({ project, id }: { project: string; id: string }) {
  const [rev] = useUrlParam("rev");
  const revision = rev && /^\d+$/.test(rev) ? Number(rev) : 0;
  const doc = useQuery<CanvasDoc>(revision ? ["canvas", project, id, "rev", revision] : ["canvas", project, id], () =>
    revision ? api.canvasRevision(project, id, revision) : api.canvas(project, id),
  );
  const ids = useQuery(["idMap", project], () => loadIdMap(project));
  const [live, setLive] = useState<number | null>(null);
  const [newer, setNewer] = useState<number | null>(null);
  const shown = doc.data?.revisao;
  const state = doc.data?.estado;

  // atualização ao vivo: a cada 3 s compara a revisão e o estado do índice com o que está aberto
  useEffect(() => {
    if (shown === undefined) return;
    let busy = false;
    const poll = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const entry = (await api.canvasIndex(project)).find((x) => x.id === id);
        if (!entry) return;
        if (revision) {
          setNewer(entry.revisao > revision ? entry.revisao : null);
        } else if (entry.revisao !== shown || (entry.estado || "atual") !== (state || "atual")) {
          invalidate("canvas", project, id);
          invalidate("canvasIndex", project);
          setLive(entry.revisao);
          announce(D.liveUpdated(entry.revisao));
        }
      } catch {
        /* servidor fora do ar: tenta de novo depois */
      } finally {
        busy = false;
      }
    };
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [project, id, revision, shown, state]);

  if (doc.error && doc.data === undefined && (doc.error as ApiError).status === 404) return <NotFound project={project} id={id} />;
  return (
    <div className="pagina canvas-pagina">
      <Async of={doc} loading={D.loadingDoc}>
        {(d) => (
          <Reader
            key={id}
            project={project}
            doc={d}
            idMap={ids.data ?? {}}
            revision={revision}
            newer={revision ? newer : null}
            live={live}
            dismissLive={() => setLive(null)}
          />
        )}
      </Async>
    </div>
  );
}

function NotFound({ project, id }: { project: string; id: string }) {
  return (
    <div className="pagina canvas-pagina">
      <h1>{D.notFoundTitle}</h1>
      <p>
        {D.notFoundText(id)} <a href={href(project, "canvas")}>{D.toGallery}</a>
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ o documento

function Reader({
  project,
  doc,
  idMap,
  revision,
  newer,
  live,
  dismissLive,
}: {
  project: string;
  doc: CanvasDoc;
  idMap: Record<string, string>;
  revision: number;
  newer: number | null;
  live: number | null;
  dismissLive: () => void;
}) {
  const id = doc.id ?? "";
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const reading = useReading(doc, root);
  const mobile = useMobile();
  const appTheme = useTheme();
  const terms = useTerms(doc);
  const [diffParam, setDiffParam] = useUrlParam("diff");
  const [highlights, setHighlights] = useState(() => prefRead("destaques", true));

  // exportação: lê o estado mais recente por refs (a função entregue aos blocos é estável)
  const live_ = useRef({ doc, project, theme: appTheme.theme, section: reading.section, highlights });
  live_.current = { doc, project, theme: appTheme.theme, section: reading.section, highlights };
  const exporter = useMemo(
    () => ({
      run: async (format: ExportFormat, scope: ExportScope, extra?: { section?: string; block?: string }) => {
        const el = root.current;
        if (!el) return;
        const s = live_.current;
        try {
          const name = await exportCanvas(
            { doc: s.doc, project: s.project, root: el, section: s.section, theme: s.theme, noHighlights: !s.highlights },
            format,
            { scope, ...extra },
          );
          announce(X.done(name));
        } catch (e) {
          announce(X.failed(e instanceof Error ? e.message : String(e)));
        }
      },
    }),
    [],
  );
  const env = useCanvasEnv({ project, idMap, doc, standalone: true, exporter });
  const ctx = useMemo(() => ({...env, historical: revision > 0}), [env, revision]);

  // impressão: abre as sanfonas e as fontes e devolve como estavam
  useEffect(() => {
    const opened: HTMLDetailsElement[] = [];
    const before = () => {
      root.current?.querySelectorAll<HTMLDetailsElement>("details:not([open])").forEach((d) => {
        d.open = true;
        opened.push(d);
      });
    };
    const after = () => opened.splice(0).forEach((d) => (d.open = false));
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  const indexOpen = useIndexOpen(reading);
  useHidingBars(mobile && reading.hasSections, indexOpen, reading.quiet);

  const suspects = useMemo(
    () => (doc.nos ?? []).filter((n) => nodeStatus(ctx, n) === "suspect"),
    [doc.nos, ctx],
  );
  const used = ROLES.filter((r) => terms.some((t) => t.papel === r));
  const diff = useMemo(() => {
    const [a, b] = diffParam.split("-").map(Number);
    return a && b ? { from: a, to: b } : null;
  }, [diffParam]);
  const toggleHighlights = () => {
    const v = !highlights;
    setHighlights(v);
    prefWrite("destaques", v);
  };

  const legend =
    used.length > 0 ? (
      <div className="legenda-sem" role="group" aria-label={D.legendLabel}>
        <span>{D.legend}</span>
        {used.map((p) => (
          <span key={p}>
            <mark className={`sem sem-${p} amostra`} data-sem-ignorar>
              {ROLE_LABEL[p]}
            </mark>
          </span>
        ))}
        <button type="button" id="alternar-destaques" aria-pressed={highlights} onClick={toggleHighlights}>
          {highlights ? D.highlightsOn : D.highlightsOff}
        </button>
      </div>
    ) : null;

  const nodesRow =
    (doc.nos ?? []).length > 0 ? (
      <div className="ligados" aria-label={D.explainsLabel}>
        <span className="meta">{D.explains}</span>
        {(doc.nos ?? []).map((n) => (
          <NodeRef key={n} ctx={ctx} id={n} />
        ))}
      </div>
    ) : null;

  const suspect =
    suspects.length > 0 ? (
      <details className="apoio-suspeito" id="apoio-suspeito">
        <summary>
          <CanvasSupport count={suspects.length} />
          <span className="meta"> {D.seeSupport}</span>
        </summary>
        <p>{T.canvas.supportDecision(suspects.length)}</p>
        <ul>
          {suspects.map((n) => (
            <SuspectNode key={n} ctx={ctx} id={n} />
          ))}
        </ul>
      </details>
    ) : null;

  const print = useCallback(() => window.print(), []);
  const choose = (choice: ExportFormat | "print", scope: ExportScope) => {
    if (choice === "print") print();
    else void exporter.run(choice, scope);
  };

  return (
    <SemanticsContext.Provider value={terms}>
      <div
        ref={root}
        className={`leitor leitor-avulso${highlights ? "" : " sem-destaques"}`}
        data-canvas={id}
        data-revisao={doc.revisao}
        data-pronto="1"
        data-foco={reading.focus ? "1" : "0"}
      >
        {revision > 0 && (
          <Notice tone="atencao">
            {D.storedRevision(revision)} <RecoverCanvas project={project} previous={doc} />{" "}
            <a href={href(project, "canvas", id)}>{D.openCurrent}</a>
            {newer && (
              <>
                {" "}
                {D.newerRevision(newer)}{" "}
                <a href={href(project, "canvas", id, { rev: String(revision), diff: `${revision}-${newer}` })}>{D.compareWithCurrent(newer)}</a>
              </>
            )}
          </Notice>
        )}
        {live !== null && !revision && (
          <div className="aviso-vivo" role="status">
            <span>{D.liveUpdated(live)}</span>
            <button type="button" className="icone fantasma" aria-label={D.liveDismiss} title={D.liveDismiss} onClick={dismissLive}>
              <Icon name="fechar" />
            </button>
          </div>
        )}
        <DocHeader project={project} doc={doc} stored={revision > 0} mobile={mobile} suspects={suspects.length} extras={{ suspect, nodes: nodesRow, legend }}>
          <div className="doc-acoes" role="toolbar" aria-label={D.toolbar}>
            {!revision && <CanvasAI project={project} doc={doc} section={reading.hasSections ? reading.section : undefined} />}
            <a className="acao botao" href={graphOfCanvas(project, id, reading.hasSections ? reading.section : undefined)}>
              <Icon name="rede" /> {T.nav.graph}
            </a>
            <MoreMenu>
            <ExportMenu onChoose={choose} label={X.button} className="acao" />
            {/* link permanente (CAN-01): a revisão aberta e a seção vigente, para quem recebe não cair noutra versão */}
            <CopyButton
              className="acao"
              label={D.copyPermalink}
              load={async () => `${location.origin}${location.pathname}${href(project, "canvas", id, { rev: String(doc.revisao ?? 1), secao: reading.section || undefined })}`}
            />
            <ComparePicker project={project} id={id} />
            </MoreMenu>
          </div>
        </DocHeader>
        {id && !revision && <AgentRequests project={project} canvas={id} />}
        {doc.estado === "desatualizado" && <Outdated doc={doc} />}
        {diff && (
          <>
            <DiffPanel project={project} id={id} from={diff.from} to={diff.to} />
            <button type="button" className="diff-fechar" onClick={() => setDiffParam("")}>
              {D.diffClose}
            </button>
          </>
        )}
        {doc.documentacao != null && <DeepPanel doc={doc} ctx={ctx} />}
        {!mobile && legend}
        {reading.hasSections && <ReadingBar reading={reading} />}
        <Doubts of={body} />
        <div className="leitura" id="conteudo-canvas" ref={body} data-foco={reading.focus ? "1" : "0"}>
          {(doc.blocos ?? []).length > 0 && (
            <div className="abertura" hidden={reading.focus && reading.position.n !== 1}>
              <Blocks blocks={doc.blocos as Block[]} ctx={ctx} />
            </div>
          )}
          {(doc.secoes ?? []).map((s) => {
            const here = s.id === reading.section;
            return (
              <section
                key={s.id}
                className={`secao${here ? " atual" : ""}`}
                id={`secao-${s.id}`}
                data-secao={s.id}
                aria-labelledby={`t-secao-${s.id}`}
                hidden={reading.focus && !here}
              >
                <header>
                  {s.pergunta && (
                    <p className="pergunta">
                      <Hl text={s.pergunta} />
                    </p>
                  )}
                  <h2 id={`t-secao-${s.id}`} tabIndex={-1}>
                    <Hl text={s.titulo} />
                  </h2>
                  {s.lead && (
                    <p className="lead">
                      <CodeText text={s.lead} />
                    </p>
                  )}
                </header>
                {doc.documentacao != null && <SectionEvidence doc={doc} section={s.id ?? ""} ctx={ctx} />}
                <Blocks blocks={(s.blocos ?? []) as Block[]} ctx={ctx} />
                <div className="secao-fim" data-fim={s.id} aria-hidden="true" />
              </section>
            );
          })}
          {reading.hasSections && <FocusNav reading={reading} />}
          {!reading.hasSections && !(doc.blocos ?? []).length && <p className="vazio">{D.empty}</p>}
        </div>
        {!revision && <PassageAsk project={project} doc={doc} root={root} />}
        {doc.roteiro != null && (
          <CanvasCtx.Provider value={ctx}>
            <ScriptPlayer doc={doc} />
          </CanvasCtx.Provider>
        )}
        {id && <ContextPanel project={project} id={id} kind="canvas" />}
        <About project={project} doc={doc} diff={diff} />
      </div>
    </SemanticsContext.Provider>
  );
}

// ------------------------------------------------------------------ cabeçalho

function DocHeader({
  project,
  doc,
  stored,
  mobile,
  suspects,
  extras,
  children,
}: {
  project: string;
  doc: CanvasDoc;
  /** a revisão aberta é uma guardada, não a atual */
  stored: boolean;
  mobile: boolean;
  suspects: number;
  extras: { suspect: React.ReactNode; nodes: React.ReactNode; legend: React.ReactNode };
  children?: React.ReactNode;
}) {
  const [more, setMore] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const desc = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = desc.current;
    if (!el) return;
    const check = () => setOverflow(more || el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [more, mobile, doc.descricao]);
  const tags = doc.tags ?? [];
  const nodeCount = (doc.nos ?? []).length;
  return (
    <header className="doc-topo">
      <h1 id="titulo-doc">
        <Hl text={doc.titulo} />
      </h1>
      {doc.descricao && (
        <p ref={desc} id="descricao-doc" className={`descricao${more ? " aberta" : ""}`}>
          <Hl text={doc.descricao} />
        </p>
      )}
      <div className="meta">
        <CanvasVersion state={doc.estado} stored={stored} />
        <span id="revisao-atual">{D.revision(doc.revisao ?? 1)}</span>
        <span title={utc(doc.atualizadoEm)}>{D.updated(when(doc.atualizadoEm), doc.atualizadoPor ?? "")}</span>
        {tags.map((t) => (
          <a key={t} className="selo" href={href(project, "canvas", undefined, { tag: t })} title={D.tagFilter(t)}>
            #{t}
          </a>
        ))}
      </div>
      {children}
      {!mobile && (
        <>
          {extras.suspect}
          {extras.nodes}
        </>
      )}
      {mobile && (
        <div className="topo-linha">
          {doc.descricao && overflow && (
            <button type="button" className="descricao-mais" aria-expanded={more} aria-controls="descricao-doc" onClick={() => setMore(!more)}>
              {more ? D.readLess : D.readMore}
            </button>
          )}
          <details className="sobre-compacto">
            <summary>
              <span>{D.about}</span>
              {suspects > 0 ? <CanvasSupport count={suspects} /> : nodeCount > 0 && <span className="sobre-qtd">{D.aboutNodes(nodeCount)}</span>}
            </summary>
            <div className="sobre-corpo">
              {extras.suspect}
              {extras.nodes}
              {extras.legend}
            </div>
            <dl>
              <dt>{T.canvas.versionAxis}</dt>
              <dd>
                <CanvasVersion state={doc.estado} stored={stored} />
              </dd>
              <dt>{T.canvas.supportAxis}</dt>
              <dd>{suspects ? T.canvas.support(suspects) : T.canvas.supportOk}</dd>
              <dt>{D.dlRevision}</dt>
              <dd>r{doc.revisao ?? 1}</dd>
              <dt>{D.dlUpdated}</dt>
              <dd title={utc(doc.atualizadoEm)}>{D.updated(when(doc.atualizadoEm), doc.atualizadoPor ?? "")}</dd>
              {tags.length > 0 && (
                <>
                  <dt>{D.dlTags}</dt>
                  <dd>
                    {tags.map((t) => (
                      <a key={t} className="selo" href={href(project, "canvas", undefined, { tag: t })}>
                        #{t}
                      </a>
                    ))}
                  </dd>
                </>
              )}
            </dl>
          </details>
        </div>
      )}
    </header>
  );
}

function Outdated({ doc }: { doc: CanvasDoc }) {
  const cmd = `baak canvas atualizar ${doc.id} --revisao ${doc.revisao} --revisar`;
  return (
    <div className="aviso atencao topo-desatualizado" role="status" id="aviso-desatualizado">
      <span aria-hidden="true">
        <Icon name="alerta" />
      </span>
      <div>
        <strong className="titulo-aviso">{D.outdatedTitle}</strong>
        {(doc.divergencias ?? []).length > 0 && (
          <ul>
            {(doc.divergencias ?? []).map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        )}
        <p>{D.outdatedIntro}</p>
        <div className="comando">
          <code>{cmd}</code>
          <CopyButton text={cmd} label={D.copyCommand} />
        </div>
      </div>
    </div>
  );
}

/** "Comparar com…": escolhe outro canvas e abre as duas colunas alinhadas. */
function ComparePicker({ project, id }: { project: string; id: string }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState("");
  const index = useQuery(open ? ["canvasIndex", project] : null, () => api.canvasIndex(project));
  const others = (index.data ?? []).filter((x) => x.id !== id);
  const pick = other || others[0]?.id || "";
  if (!open)
    return (
      <button type="button" className="acao" onClick={() => setOpen(true)}>
        {D.compare}
      </button>
    );
  if (index.data && !others.length)
    return (
      <span className="acao">
        {D.compareNone}{" "}
        <button type="button" className="link" onClick={() => setOpen(false)}>
          {D.compareClose}
        </button>
      </span>
    );
  return (
    <span className="acao comparar-escolha">
      <select aria-label={D.compareWith} value={pick} onChange={(e) => setOther(e.target.value)}>
        {others.map((x) => (
          <option key={x.id} value={x.id}>
            {x.titulo || x.id}
          </option>
        ))}
      </select>
      <button type="button" disabled={!pick} onClick={() => navigate(href(project, "canvas", undefined, { comparar: `${id},${pick}` }))}>
        {D.compareGo}
      </button>
      <button type="button" className="link" onClick={() => setOpen(false)}>
        {D.compareClose}
      </button>
    </span>
  );
}

// ------------------------------------------------------------------ "Sobre este canvas": histórico, diferenças e fontes

function About({ project, doc, diff }: { project: string; doc: CanvasDoc; diff: { from: number; to: number } | null }) {
  const hist = [...(doc.historico ?? [])].reverse();
  const revs = useQuery(["canvas-revisions", project, doc.id ?? ""], () => api.canvasRevisions(project, doc.id ?? ""));
  const stored = new Set((revs.data?.revisoes ?? []).filter((r) => r.guardada).map((r) => r.revisao));
  const [from, setFrom] = useState(String(diff?.from ?? hist[1]?.revisao ?? ""));
  const [to, setTo] = useState(String(diff?.to ?? hist[0]?.revisao ?? ""));
  const opts = (value: string, set: (v: string) => void, label: string) => (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      {hist.map((h) => (
        <option key={h.revisao} value={String(h.revisao)}>
          r{h.revisao} — {h.por}
        </option>
      ))}
    </select>
  );
  return (
    <div className="sobre">
      <details id="historico">
        <summary>{D.historySummary(hist.length)}</summary>
        <table>
          <thead>
            <tr>
              {D.historyCols.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hist.map((h) => (
              <tr key={h.revisao}>
                <td>
                  {stored.has(h.revisao) && h.revisao !== doc.revisao ? (
                    <a href={href(project, "canvas", doc.id, { rev: String(h.revisao) })} aria-label={D.historyOpen(h.revisao)}>
                      r{h.revisao}
                    </a>
                  ) : (
                    <>r{h.revisao}</>
                  )}
                </td>
                <td><Stamp iso={h.em} /></td>
                <td>{h.por}</td>
                <td>{h.nota ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {hist.length > 1 && (
          <p>
            <span className="diff-seletor" aria-label={D.diffLabel}>
              {D.diffs} {opts(from, setFrom, D.diffFrom)} → {opts(to, setTo, D.diffTo)}{" "}
              <button
                type="button"
                className="diff-ver"
                onClick={() => navigate(href(project, "canvas", doc.id, { diff: `${from}-${to}` }))}
              >
                {D.diffGo}
              </button>
            </span>
          </p>
        )}
      </details>
      <details id="fontes">
        <summary>{D.sources((doc.fontes ?? []).length)}</summary>
        <CanvasSources project={project} id={doc.id ?? ""} sources={doc.fontes ?? []} />
      </details>
    </div>
  );
}

/**
 * Nó explicado sob suspeita (GRA-05): separa "a fonte mudou" de "um vizinho mudou" e leva às fontes do nó no grafo,
 * onde estão o trecho, a última e a próxima revisão.
 */
function SuspectNode({ ctx, id }: { ctx: Parameters<typeof NodeRef>[0]["ctx"]; id: string }) {
  const node = lookupNode(ctx, id);
  const cur = node?.id ?? id;
  return (
    <li data-no={id}>
      <NodeRef ctx={ctx} id={id} />{" "}
      <a className="link-evidencia" href={nodeHref(ctx.project, cur)} aria-label={T.trust.evidenceOf(node?.title ?? id)}>
        {T.trust.evidence}
      </a>
      {node && node.cycle.status === "suspect" && (
        <SuspicionReasons suspicion={suspicionOf(node.cycle)} neighbor={(n) => <NodeRef ctx={ctx} id={n} />} />
      )}
    </li>
  );
}

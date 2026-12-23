// Peças de domínio reaproveitadas pelas telas: Markdown sanitizado (com destaques do canvas), chips de tipo e status,
// link para um nó do grafo e linha de fonte. Componentes genéricos (estados, listas, abas, folhas) ficam em ui.tsx.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { type ReactNode, useContext, useMemo } from "react";
import type { Source, Status, SuspectBy } from "../api";
import { SemanticsContext, type SemanticTerm } from "../canvas/context";
import { NormativeContext, normativeHtml } from "../canvas/normative";
import { prepareTerms, findTerms } from "../canvas/semantics";
import { useLookup } from "../canvas/codeStore";
import { RepeatContext } from "../canvas/repeats";
import { structureHtml } from "../canvas/structureHtml";
import { ROLE_LABEL, sourceKindLabel, statusLabel, T, typeLabel, when } from "../i18n";
import { nodeHref } from "../router";
import { codeHtml, htmlWants } from "./CodeText";
import { STATUS_VAR, typeColor } from "../theme";

marked.setOptions({ gfm: true, breaks: false });

// Links externos abrem fora do app e sem acesso à janela de origem; nada de tratadores, estilos ou formulários.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.getAttribute("href")) {
    node.setAttribute("rel", "noopener noreferrer");
    if (/^https?:/i.test(node.getAttribute("href") ?? "")) node.setAttribute("target", "_blank");
  }
});

const PURIFY = { FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select"], FORBID_ATTR: ["style"] };

/** Markdown → HTML sanitizado. Todo HTML que o app injeta passa por aqui. */
export function renderMarkdown(text: string, inline = false): string {
  const raw = inline ? (marked.parseInline(text) as string) : (marked.parse(text) as string);
  return DOMPurify.sanitize(raw, PURIFY) as unknown as string;
}

/** Marca os termos de leitura do canvas dentro de HTML já sanitizado (só em texto corrido, nunca em código ou links). */
export function highlightTerms(html: string, terms: SemanticTerm[]): string {
  const prepared = prepareTerms(terms);
  if (!prepared.length || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeValue?.trim() && !n.parentElement?.closest("code, pre, a, kbd, mark, svg, button")) targets.push(n as Text);
  }
  for (const node of targets) {
    const found = findTerms(node.data, prepared);
    if (!found.length) continue;
    const frag = doc.createDocumentFragment();
    let i = 0;
    for (const m of found) {
      if (m.start > i) frag.append(node.data.slice(i, m.start));
      const mark = doc.createElement("mark");
      mark.className = `sem sem-${m.role}`;
      mark.dataset.papel = m.role;
      mark.title = ROLE_LABEL[m.role];
      mark.textContent = node.data.slice(m.start, m.end);
      frag.append(mark);
      i = m.end;
    }
    if (i < node.data.length) frag.append(node.data.slice(i));
    node.replaceWith(frag);
  }
  return doc.body.innerHTML;
}

export function Markdown({ text, inline = false }: { text: string; inline?: boolean }) {
  const terms = useContext(SemanticsContext);
  const normative = useContext(NormativeContext);
  const body = useMemo(() => {
    const plain = renderMarkdown(text, inline);
    const raw = inline ? plain : structureHtml(plain, normative);
    return normative ? normativeHtml(raw) : raw;
  }, [text, inline, normative]);
  const repeats = useContext(RepeatContext);
  const find = useLookup(useMemo(() => htmlWants(body, repeats), [body, repeats]));
  const html = useMemo(() => highlightTerms(codeHtml(body, find, repeats, normative && inline), terms), [body, find, repeats, terms, normative, inline]);
  return inline ? <span className="md" dangerouslySetInnerHTML={{ __html: html }} /> : <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function TypeChip({ type }: { type: string }) {
  return (
    <span className="chip" style={{ "--c": typeColor(type) } as React.CSSProperties}>
      {typeLabel(type)}
    </span>
  );
}

export function StatusChip({ status }: { status: Status | string }) {
  if (status === "active") return null;
  return (
    <span className="chip status" style={{ "--c": STATUS_VAR[status] ?? "var(--st-obsoleto)" } as React.CSSProperties}>
      {statusLabel(status)}
    </span>
  );
}

export function NodeLink({ project, id, children }: { project: string; id: string; children?: ReactNode }) {
  return (
    <a className="node-link" href={nodeHref(project, id)}>
      {children ?? id}
    </a>
  );
}

export function sourceText(source: Source): string {
  return source.url ?? ([source.repo, source.path].filter(Boolean).join(":") || source.reference || "");
}

export function SourceLine({ source }: { source: Source }) {
  const lines = source.lines ? `:${source.lines[0]}-${source.lines[1]}` : "";
  return (
    <li className="source">
      <span className="chip small">{sourceKindLabel(source.kind)}</span>{" "}
      {source.url ? (
        <a href={source.url} target="_blank" rel="noreferrer noopener">
          {source.url}
        </a>
      ) : (
        <code>
          {sourceText(source)}
          {lines}
        </code>
      )}
      {source.commit && <span className="muted"> @{source.commit.slice(0, 8)}</span>}
      {source.uncommitted && <span className="muted"> {T.panel.uncommitted}</span>}
      {source.hash && (
        <div className="muted hash" title={source.hash}>
          {source.hash.slice(0, 19)}…
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ motivo da suspeita (GRA-05)

const DEPENDENCY = "dependency: ";

export interface Suspicion {
  /** divergências das fontes do próprio item ("a fonte mudou") */
  source: string[];
  /** vizinhos que mudaram e propagaram a suspeita ("um vizinho mudou") */
  neighbors: { id: string; cause?: string; at?: string }[];
}

/**
 * Separa a suspeita vinda das fontes do próprio item da que um vizinho propagou. Usa `suspectBy` quando a API o traz;
 * na fila (só `divergences`), as entradas `dependency: <id>` dizem qual vizinho mudou.
 */
export function suspicionOf(cycle: { divergences?: string[]; suspectBy?: SuspectBy[] }): Suspicion {
  const divergences = cycle.divergences ?? [];
  const source = divergences.filter((d) => !d.startsWith(DEPENDENCY));
  const neighbors: Suspicion["neighbors"] = (cycle.suspectBy ?? []).map((s) => ({ id: s.id, cause: s.cause, at: s.at }));
  for (const d of divergences) {
    const id = d.slice(DEPENDENCY.length);
    if (d.startsWith(DEPENDENCY) && !neighbors.some((n) => n.id === id)) neighbors.push({ id });
  }
  return { source, neighbors };
}

/** Divergência da fonte em português ("source changed: repo:caminho" → "a fonte repo:caminho mudou"). */
export function sourceDivergence(text: string): string {
  const m = /^source (changed|removed|moved): (.*)$/.exec(text);
  if (!m) return text;
  return T.trust.sourceDivergence[m[1]]?.(m[2]) ?? text;
}

/**
 * Motivos da suspeita em texto, cada um com o rótulo da sua natureza (fonte mudou ou vizinho mudou), para não depender
 * de cor. `neighbor` desenha o vizinho como link ou botão (cada tela decide para onde ele leva).
 */
export function SuspicionReasons({ suspicion, neighbor }: { suspicion: Suspicion; neighbor: (id: string) => ReactNode }) {
  if (!suspicion.source.length && !suspicion.neighbors.length) return <p className="motivo-sem">{T.trust.noReason}</p>;
  return (
    <ul className="motivos" aria-label={T.trust.reasons}>
      {suspicion.source.map((d) => (
        <li key={d}>
          <span className="motivo-tipo">{T.trust.sourceChanged}</span> {sourceDivergence(d)}
        </li>
      ))}
      {suspicion.neighbors.map((n) => (
        <li key={n.id}>
          <span className="motivo-tipo">{T.trust.neighborChanged}</span> {neighbor(n.id)}
          {n.cause && <> {T.trust.cause[n.cause] ?? n.cause}</>}
          {n.at && <span className="muted"> · {when(n.at)}</span>}
        </li>
      ))}
    </ul>
  );
}

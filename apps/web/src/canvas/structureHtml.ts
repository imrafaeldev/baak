// Aplica `structure` e `obligations` aos parágrafos de um HTML já sanitizado: rótulos viram blocos, enumerações viram
// listas, obrigações seguidas viram itens e parágrafos longos são divididos. Os elementos do parágrafo (links, código)
// só mudam de lugar.
import { HOLE, obligations, type Piece, structure } from "./structure";
import { labelAt } from "./marks";

/** Uma alternativa descartada curta não precisa ser recolhida. */
const SHORT = 90;

/** Texto do parágrafo com cada elemento trocado por um caractere reservado, e os elementos. */
function flatten(p: Element): { text: string; holes: Node[] } | undefined {
  const holes: Node[] = [];
  let text = "";
  for (const node of Array.from(p.childNodes)) {
    if (node.nodeType === 3) text += (node as Text).data.replace(/\s+/g, " ");
    else if (node.nodeType === 1) {
      const own = node.textContent ?? "";
      // "**Causa:** …": o negrito do autor já era o rótulo
      if ((node as Element).tagName === "STRONG" && /^[^:]+:$/.test(own.trim()) && labelAt(`${own.trim()} `) && /(?:^|[.!?;] )$/.test(text)) text += own.trim();
      else {
        text += String.fromCharCode(HOLE + holes.length);
        holes.push(node);
      }
    }
  }
  return holes.length < 6000 ? { text: text.trim(), holes } : undefined;
}

export function structureHtml(html: string, normative: boolean): string {
  if (typeof DOMParser === "undefined" || !html.includes("<p")) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  let changed = false;
  for (const p of Array.from(doc.body.querySelectorAll("p"))) {
    if (p.querySelector("br, img") || p.closest("td, th, summary")) continue;
    const flat = flatten(p);
    if (!flat) continue;
    const fill = (box: Element, text: string) => {
      for (const part of text.split(/([\ue000-\uf8ff])/)) if (part) box.append(part.charCodeAt(0) >= HOLE && part.length === 1 ? flat.holes[part.charCodeAt(0) - HOLE] ?? part : part);
      return box;
    };
    const make = (tag: string, text: string, className?: string) => {
      const box = doc.createElement(tag);
      if (className) box.className = className;
      return fill(box, text);
    };
    const list = (tag: string, items: string[], className: string) => {
      const box = doc.createElement(tag);
      box.className = className;
      box.append(...items.map((item) => make("li", item)));
      return box;
    };
    const duties = normative ? obligations(flat.text) : undefined;
    if (duties) {
      p.replaceWith(...(duties.lead ? [make("p", duties.lead)] : []), list("ol", duties.items, "obrigacoes"));
      changed = true;
      continue;
    }
    const pieces = structure(flat.text);
    if (pieces.length === 1 && pieces[0].kind === "text") continue;
    p.replaceWith(...pieces.flatMap((piece) => draw(piece, doc, make, list)));
    changed = true;
  }
  return changed ? doc.body.innerHTML : html;
}

function draw(piece: Piece, doc: Document, make: (tag: string, text: string, className?: string) => Element, list: (tag: string, items: string[], className: string) => Element): Element[] {
  if (piece.kind === "text") return [make("p", piece.text)];
  if (piece.kind === "list") return [...(piece.lead ? [make("p", piece.lead)] : []), list(piece.ordered ? "ol" : "ul", piece.items, "itens-do-texto")];
  const folded = piece.group === "descartado" && piece.text.length > SHORT;
  const box = doc.createElement(folded ? "details" : "div");
  box.className = "rotulado";
  (box as HTMLElement).dataset.grupo = piece.group;
  const label = make(folded ? "summary" : "strong", folded ? piece.label : `${piece.label}:`, "rotulo-frase");
  box.append(label, folded ? "" : " ", make(folded ? "p" : "span", piece.text));
  return [box];
}

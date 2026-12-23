// Estrutura escondida num parágrafo: rótulos ("Causa: …"), enumerações ("(a) … (b) …"), listas em ponto e vírgula,
// várias obrigações seguidas e blocos longos demais. Puro: divide o texto, sem trocar nenhuma palavra.
import { labelAt } from "./marks";

export type Piece =
  | { kind: "text"; text: string }
  | { kind: "label"; label: string; group: string; text: string }
  | { kind: "list"; ordered: boolean; lead: string; items: string[] };

/** Substitui um elemento (link, código) dentro do texto enquanto ele é dividido. */
export const HOLE = 0xe000;
const isHole = (c: string) => c >= "\ue000" && c <= "\uf8ff";
const ABBREVIATION = /(?:^|[\s(])(?:ex|p|art|sr|sra|dr|dra|nº|n|vs|etc|cf|e\.g|i\.e|approx|aprox)\.$/i;

/** Acima disto um parágrafo sem quebra cansa. */
const LONG = 600;
const COMFORTABLE = 320;

/** Frases de `text`, com o espaço que as separa no fim de cada uma. Não corta dentro de parênteses. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[.!?]/.test(text[i])) {
      const gap = /^[)"”']?\s+/.exec(text.slice(i + 1));
      const next = gap && text[i + 1 + gap[0].length];
      if (!gap || !next || !(/[\p{Lu}\d"“(*]/u.test(next) || isHole(next)) || ABBREVIATION.test(text.slice(start, i + 1))) continue;
      const end = i + 1 + gap[0].length;
      out.push(text.slice(start, end));
      start = end;
      i = end - 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** `(a) … (b) … (c)` ou `(1) … (2) …`: o que vem antes, os itens e o que vem depois. */
function enumeration(text: string): { before: string; items: string[]; after: string } | undefined {
  for (const first of ["a", "1"]) {
    const marks: number[] = [];
    let from = 0;
    for (let n = 0; n < 26; n++) {
      const label = first === "a" ? `(${String.fromCharCode(97 + n)}) ` : `(${n + 1}) `;
      const at = text.indexOf(label, from);
      if (at < 0) break;
      marks.push(at);
      from = at + label.length;
    }
    if (marks.length < 2) continue;
    const items = marks.map((at, i) => text.slice(at + 4, marks[i + 1] ?? text.length));
    const last = sentences(items[items.length - 1]);
    const after = last.slice(1).join("");
    items[items.length - 1] = last[0];
    return { before: text.slice(0, marks[0]), items: items.map((x) => x.replace(/[;,]?\s*(?:\b(?:e|and)\s*)?$/, "").trim()), after };
  }
  return undefined;
}

/** Uma frase com três ou mais `;` fora de parênteses: a introdução até os dois-pontos e os itens. */
function semicolons(sentence: string): { lead: string; items: string[] } | undefined {
  const cuts: number[] = [];
  let depth = 0;
  for (let i = 0; i < sentence.length; i++) {
    if (sentence[i] === "(") depth++;
    else if (sentence[i] === ")") depth = Math.max(0, depth - 1);
    else if (sentence[i] === ";" && !depth) cuts.push(i);
  }
  if (cuts.length < 3) return undefined;
  const colon = sentence.lastIndexOf(": ", cuts[0]);
  const from = colon >= 0 ? colon + 2 : 0;
  const items = [from, ...cuts.map((c) => c + 1)].map((at, i) => sentence.slice(at, cuts[i] ?? sentence.length).replace(/^\s*(?:e|and)\s+/, " ").trim());
  return items.every((x) => x) ? { lead: sentence.slice(0, from).trim(), items } : undefined;
}

function lists(text: string): Piece[] {
  if (!text.trim()) return [];
  const found = enumeration(text);
  if (found && (found.items.length > 2 || text.length > 240))
    return [...(found.before.trim() ? [{ kind: "list" as const, ordered: true, lead: found.before.trim(), items: found.items }] : [{ kind: "list" as const, ordered: true, lead: "", items: found.items }]), ...lists(found.after)];
  if (text.length > 240) {
    const all = sentences(text);
    for (let i = 0; i < all.length; i++) {
      const list = semicolons(all[i]);
      if (!list) continue;
      const before = all.slice(0, i).join("");
      return [...paragraphs(before), { kind: "list", ordered: false, ...list }, ...lists(all.slice(i + 1).join(""))];
    }
  }
  return paragraphs(text);
}

/** Parágrafo longo sem quebra → parágrafos de poucas frases. */
function paragraphs(text: string): Piece[] {
  if (!text.trim()) return [];
  if (text.length <= LONG) return [{ kind: "text", text: text.trim() }];
  const out: string[] = [];
  let now = "";
  for (const sentence of sentences(text)) {
    if (now && now.length + sentence.length > COMFORTABLE * 1.5) {
      out.push(now);
      now = "";
    }
    now += sentence;
  }
  // uma frase curta sozinha no fim fica com a anterior
  if (out.length && now.length < 80) out[out.length - 1] += now;
  else if (now) out.push(now);
  return out.map((t) => ({ kind: "text", text: t.trim() }));
}

/** Pedaços de um parágrafo; um só pedaço `text` quando não há o que separar. */
export function structure(text: string): Piece[] {
  const all = sentences(text);
  const out: Piece[] = [];
  let plain = "";
  let open: { label: string; group: string; text: string } | undefined;
  const flush = () => {
    if (open) out.push({ kind: "label", ...open, text: open.text.trim() });
    else out.push(...lists(plain));
    open = undefined;
    plain = "";
  };
  for (const sentence of all) {
    const label = labelAt(sentence);
    if (label) {
      flush();
      open = { label: label.text, group: label.group, text: sentence.slice(label.length) };
      // só a frase do rótulo é recolhida: a seguinte já pode ser outro assunto
      if (label.group === "descartado") flush();
    } else if (open) open.text += sentence;
    else plain += sentence;
  }
  flush();
  return out;
}

const FORCE = /(?<![\p{L}\p{N}_`])(?:(?:MUST|SHALL|SHOULD)(?: NOT)?|(?:NÃO )?(?:DEVE|DEVEM|PODE|PODEM|DEVERIA|DEVERIAM)|MAY)(?![\p{L}\p{N}_])/u;

/** Enunciado com duas ou mais frases de obrigação → uma por item; frase sem obrigação acompanha a anterior. */
export function obligations(text: string): { lead: string; items: string[] } | undefined {
  const all = sentences(text);
  if (all.filter((x) => FORCE.test(x)).length < 2) return undefined;
  let lead = "";
  const items: string[] = [];
  for (const sentence of all) {
    if (FORCE.test(sentence)) items.push(sentence);
    else if (items.length) items[items.length - 1] += sentence;
    else lead += sentence;
  }
  return { lead: lead.trim(), items: items.map((x) => x.trim()) };
}

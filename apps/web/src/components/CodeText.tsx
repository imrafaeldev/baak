// Semântica do texto corrido: nomes de código com link para a definição e as demais marcas de `canvas/marks` (cards,
// PRs, commits, rotas, requisitos, siglas, medidas, datas, ambientes, ressalvas). `codeHtml` trata HTML já sanitizado
// (Markdown); `CodeText`, texto puro. As duas desenham os mesmos segmentos. O texto não muda, com uma exceção: o id de
// um requisito dá lugar ao nome dele, que é o que a pessoa lê.
import { createElement, Fragment, type ReactNode, useContext, useMemo } from "react";
import type { CodeRef, TextRef } from "../api";
import { codeSpanName, placeKey, shortStart } from "../canvas/codeNames";
import { type Lookup, useLookup, type Wants } from "../canvas/codeStore";
import { findMarks, isConstant, type Mark, spanMark, tableKey } from "../canvas/marks";
import { RepeatContext } from "../canvas/repeats";
import { age as ageOf, ago, T } from "../i18n";
import { currentRoute } from "../router";
import { Hl } from "./Highlight";
import "../styles/marks.css";

const M = T.marks;
type Find = Pick<Lookup, "get" | "mark">;

/** O achado que vale um link: sem pista na forma do nome, só uma pasta, um arquivo ou uma declaração. */
function linkFor(find: Find, name: string | undefined, sure: boolean): CodeRef | undefined {
  const ref = name ? find.get(name) : undefined;
  return ref && (sure || ref.at.kind !== "symbol" || ref.at.declared) ? ref : undefined;
}

export const refKey = (ref: CodeRef) => placeKey({ name: ref.name, repo: ref.at.repo, path: ref.at.path, line: ref.at.line });

function panelHref(param: "codigo" | "marca", key: string): string {
  const { query } = currentRoute();
  const next = new URLSearchParams(query);
  next.delete("codigo");
  next.delete("marca");
  next.set(param, key);
  return `${(location.hash || "#/").split("?")[0]}?${next}`;
}

/** Endereço da tela atual com o painel do código aberto: serve para abrir em outra aba e compartilhar. */
export const placeHref = (key: string) => panelHref("codigo", key);
export const markHref = (key: string) => panelHref("marca", key);

const where = (ref: CodeRef) => T.code.goTo(`${ref.at.path}${ref.at.line ? `:${ref.at.line}` : ""}`, ref.at.definition || ref.at.kind !== "symbol");

/** Referência de uma chave, com as siglas gerais do próprio app quando o projeto não define a dele. */
export function markRef(find: Pick<Lookup, "mark">, key: string): TextRef | undefined {
  const own = find.mark(key);
  if (own || !key.startsWith("term:")) return own;
  const name = key.slice(5);
  const text = Object.hasOwn(M.glossary, name) ? M.glossary[name] : undefined;
  return text ? { key, kind: "term", title: name, text } : undefined;
}

// ------------------------------------------------------------------ segmentos

/** Um elemento a desenhar, no DOM ou no React. */
interface Seg {
  tag: string;
  attrs: Record<string, string | undefined>;
  kids: (Seg | string)[];
}
const el = (tag: string, attrs: Seg["attrs"], ...kids: Seg["kids"]): Seg => ({ tag, attrs, kids });

/** Pontos de quebra depois dos separadores. */
const breaks = (text: string): Seg["kids"] =>
  text.split(/(?<=[/_.:])(?=[^/_.:])/).filter(Boolean).flatMap((t, i) => (i ? [el("wbr", {}), t] : [t]));

/**
 * Pastas (até `cut`) à parte do nome do arquivo. Num caminho localizado elas ficam fora da vista, mas no texto: copiar,
 * buscar na página e o leitor de tela têm o caminho inteiro.
 */
const withFolder = (text: string, cut: number): Seg["kids"] => [...(cut ? [el("span", { class: "ref-pasta" }, ...breaks(text.slice(0, cut)))] : []), ...breaks(text.slice(cut))];

interface Env {
  find: Find;
  /** outros caminhos do mesmo texto: dizem quanto dá para encurtar */
  paths: string[];
  repeats: readonly string[];
  /** siglas já explicadas neste texto: só a primeira de cada uma é marcada */
  terms: Set<string>;
  now: number;
}

function codeSeg(text: string, path: boolean, ref: CodeRef | undefined, env: Env): Seg {
  const constant = !path && isConstant(text) ? " ref-estado" : "";
  if (!ref) return el("code", { class: `ref-cod${constant}` }, ...withFolder(text, path ? text.replace(/\/$/, "").lastIndexOf("/") + 1 : 0));
  const key = refKey(ref);
  const table = path ? undefined : tableKey(text);
  return el(
    "a",
    {
      class: `ref-cod${path ? " ref-caminho" : constant}${table && env.find.mark(table) ? " ref-tabela" : ""}`,
      href: placeHref(key),
      "data-codigo": key,
      "data-tipo": ref.at.kind,
      title: where(ref),
      "aria-label": path ? text : undefined,
    },
    ...withFolder(text, path ? shortStart(text, env.paths) : 0),
  );
}

function refTitle(ref: TextRef): string {
  if (ref.kind === "commit") return [ref.title, ref.author, ref.at && ago(ref.at), ref.repo].filter(Boolean).join(" · ");
  if (ref.kind === "requirement") return `${ref.requirementTitle ? `${ref.requirementTitle} · ` : ""}${ref.capability}`;
  if (ref.kind === "term") return ref.text ? `${ref.title}: ${ref.text}` : ref.title;
  return ref.title;
}

function refLink(ref: TextRef, extra: Seg["attrs"], ...kids: Seg["kids"]): Seg {
  // o endereço de fora fica no link: abrir em outra aba leva direto ao card ou ao PR; o clique abre o painel
  return el("a", { class: `ref-marca ref-${ref.kind}`, href: ref.url ?? markHref(ref.key), "data-marca": ref.key, title: refTitle(ref), ...extra }, ...kids);
}

const routeKids = (text: string): Seg["kids"] => {
  const [, method, path] = /^([A-Z]+) (.*)$/.exec(text) ?? [undefined, "", text];
  const parts = path!.split(/(\{[^}]*\}|\[[^\]]*\]|:[A-Za-z_]\w*)/);
  return [
    ...(method ? [el("span", { class: "ref-verbo", "data-verbo": method }, method), " "] : []),
    ...parts.flatMap((p, i) => (i % 2 ? [el("span", { class: "ref-param" }, p)] : breaks(p))),
  ];
};

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
const DAY = 86_400_000;
/** Dias depois dos quais uma observação datada merece aviso. */
const OLD = 30;

/** O elemento de uma marca, ou `undefined` para deixar o texto como está. */
function draw(m: Mark, env: Env): Seg | undefined {
  const ref = m.key ? markRef(env.find, m.key) : undefined;
  switch (m.kind) {
    case "code": {
      const { lookup, sure, path } = m.code!;
      const found = linkFor(env.find, lookup, sure);
      if (found || !lookup) return found || sure ? codeSeg(m.text, path, found, env) : undefined;
      const table = tableKey(lookup);
      const node = table ? env.find.mark(table) : undefined;
      if (node) return refLink(node, { class: "ref-cod ref-tabela" }, ...breaks(m.text));
      return sure ? codeSeg(m.text, path, undefined, env) : undefined;
    }
    case "state": {
      const found = env.find.get(m.text);
      return found && found.at.definition ? codeSeg(m.text, false, found, env) : undefined;
    }
    case "term": {
      if (!ref) return m.maybeState ? draw({ ...m, kind: "state" }, env) : undefined;
      if (env.terms.has(m.key!)) return undefined;
      env.terms.add(m.key!);
      return refLink(ref, {}, m.text);
    }
    case "id":
      return ref && refLink(ref, {}, m.text);
    case "pr":
      return ref && refLink(ref, { "data-repo": ref.named || !ref.repo || m.value?.includes(ref.repo.split("/").pop()!.toLowerCase()) ? undefined : ref.repo }, m.text);
    case "commit":
      return ref ? refLink(ref, {}, m.text) : el("code", { class: "ref-cod" }, m.text);
    case "route":
      return ref ? refLink(ref, { "aria-label": m.text }, ...routeKids(m.text)) : el("code", { class: "ref-cod ref-route" }, ...routeKids(m.text));
    case "req":
      return ref && refLink(ref, {}, ref.title);
    case "measure":
      return el("span", { class: "medida" }, m.text);
    case "skipped":
      return el("strong", { class: "pulados", title: M.skipped }, m.text);
    case "date": {
      const days = Math.floor((env.now - Date.parse(`${m.day}T12:00:00Z`)) / DAY);
      const age = days <= 0 ? M.today : ageOf(`${m.day}T12:00:00Z`, env.now);
      const old = !!m.observed && days > OLD;
      return el("time", { datetime: m.day, title: old ? M.old(age) : age, "data-idade": m.observed && days >= 0 ? age : undefined, "data-velha": old ? "" : undefined }, m.text);
    }
    case "env":
      return el("span", { class: "ambiente", "data-ambiente": m.value, title: M.env[m.value!] }, m.text);
    case "doubt":
      return el("span", { class: "duvida", title: M.doubt }, m.text);
    case "label":
      return el("strong", { class: "rotulo-frase", "data-grupo": m.value }, m.text);
    case "arrow":
      return el("span", { class: "seta", "aria-label": M.becomes, role: "img" }, m.text);
    case "pair": {
      const { from, arrow, to, delta } = m.pair!;
      const symbol = /→|->/.test(arrow);
      return el(
        "span",
        { class: "par" },
        el("span", { class: "medida par-antes" }, from),
        symbol ? el("span", { class: "seta", "aria-label": M.becomes, role: "img" }, arrow) : arrow,
        el("span", { class: "medida par-depois" }, to),
        ...(delta !== undefined && Math.abs(delta) >= 1 ? [el("span", { class: "variacao-par", "data-variacao": signed(delta), title: M.change(signed(delta)), role: "img", "aria-label": M.change(signed(delta)) })] : []),
      );
    }
    case "repeat":
      return el("span", { class: "repetido", title: m.text }, m.text);
  }
}

/** O que `marks` precisa localizar. */
function wantsOf(marks: Mark[]): Wants {
  const names = new Set<string>();
  const keys = new Set<string>();
  for (const m of marks) {
    if (m.key) keys.add(m.key);
    if (m.kind === "state" || m.maybeState) names.add(m.text);
    if (!m.code?.lookup) continue;
    names.add(m.code.lookup);
    const table = tableKey(m.code.lookup);
    if (table) keys.add(table);
  }
  return { names: [...names], keys: [...keys] };
}

const pathsOf = (marks: Mark[]) => marks.flatMap((m) => (m.code?.path ? [m.text] : []));

/** Segmentos de `text`: os desenhados e, entre eles, o texto como veio. */
function segments(text: string, env: Env, marks = findMarks(text, env.repeats)): (Seg | string)[] {
  const out: (Seg | string)[] = [];
  let last = 0;
  for (const m of marks) {
    const seg = draw(m, env);
    if (!seg) continue;
    if (m.start > last) out.push(text.slice(last, m.start));
    out.push(seg);
    last = m.end;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** O trecho que o autor marcou com crases: `inside` diz se o desenho fica dentro da caixa de código ou a substitui. */
function spanSegment(text: string, env: Env, near = ""): { seg: Seg; inside: boolean } | undefined {
  const mark = spanMark(text);
  if (mark) {
    const ref = mark.key ? markRef(env.find, mark.key) : undefined;
    // o nome do requisito já está escrito ao lado: repeti-lo no lugar do id não diz nada
    if (ref?.kind === "requirement" && near.includes(ref.title)) return undefined;
    if (ref || mark.kind === "route") {
      const seg = draw(mark, env);
      return seg && { seg, inside: false };
    }
  }
  const name = codeSpanName(text);
  const [own] = findMarks(text.trim());
  const path = !!own?.code?.path;
  const ref = linkFor(env.find, name, own?.sure ?? false);
  if (ref) return { seg: codeSeg(text, path, ref, env), inside: !path };
  const table = tableKey(name);
  const node = table ? env.find.mark(table) : undefined;
  return node && { seg: refLink(node, { class: "ref-cod ref-tabela" }, ...breaks(text)), inside: true };
}

function spanWants(text: string): Wants {
  const mark = spanMark(text);
  const name = codeSpanName(text);
  const table = tableKey(name);
  return { names: name ? [name] : [], keys: [...(mark?.key ? [mark.key] : []), ...(table ? [table] : [])] };
}

// ------------------------------------------------------------------ HTML

function toDom(doc: Document, seg: Seg | string): Node {
  if (typeof seg === "string") return doc.createTextNode(seg);
  const node = doc.createElement(seg.tag);
  for (const [name, value] of Object.entries(seg.attrs)) if (value !== undefined) node.setAttribute(name, value);
  node.append(...seg.kids.map((k) => toDom(doc, k)));
  return node;
}

const SKIP = "code, pre, a, kbd, svg, button, .ch-rfc, .ch-passo";

/** Num requisito ou num cenário, "não comprovado" é condição da regra, não uma ressalva de quem escreveu. */
const isRule = (node: Text) => !!node.parentElement?.closest(".ch-cenario-md, .ch-passos") || !!node.parentElement?.closest("p, li")?.querySelector(".ch-rfc");

function visit(doc: Document, onText: (text: Text) => void, onCode: (code: HTMLElement) => void) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(SKIP)) texts.push(n as Text);
  const codes = [...doc.body.querySelectorAll<HTMLElement>("code")].filter((c) => !c.closest("pre, a, button"));
  texts.forEach(onText);
  codes.forEach(onCode);
}

const merge = (all: Wants[]): Wants => ({ names: [...new Set(all.flatMap((w) => w.names))], keys: [...new Set(all.flatMap((w) => w.keys))] });

/** Tudo o que `codeHtml` vai querer localizar em `html`. */
export function htmlWants(html: string, repeats: readonly string[] = []): Wants {
  if (typeof DOMParser === "undefined") return { names: [], keys: [] };
  const all: Wants[] = [];
  visit(new DOMParser().parseFromString(`<body>${html}</body>`, "text/html"), (text) => all.push(wantsOf(findMarks(text.data, repeats))), (code) => all.push(spanWants(code.textContent ?? "")));
  return merge(all);
}

const envOf = (find: Find, paths: string[], repeats: readonly string[]): Env => ({ find, paths, repeats, terms: new Set(), now: Date.now() });

/** HTML sanitizado com as marcas desenhadas; o que já era link, bloco ou botão fica como está. `rule`: o texto inteiro é um passo de cenário. */
export function codeHtml(html: string, find: Find, repeats: readonly string[] = [], rule = false): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  let changed = false;
  const paths: string[] = [];
  visit(doc, (node) => paths.push(...pathsOf(findMarks(node.data))), (code) => paths.push(...pathsOf(findMarks((code.textContent ?? "").trim()))));
  const env = envOf(find, paths, repeats);
  visit(doc, (node) => {
    const found = findMarks(node.data, env.repeats);
    const segs = segments(node.data, env, rule || isRule(node) ? found.filter((m) => m.kind !== "doubt") : found);
    if (segs.every((s) => typeof s === "string")) return;
    node.replaceWith(...segs.map((s) => toDom(doc, s)));
    changed = true;
  }, (code) => {
    const text = code.textContent ?? "";
    const near = `${code.parentElement?.previousElementSibling?.textContent ?? ""}\n${code.previousSibling?.textContent ?? ""}`;
    const found = spanSegment(text, env, near);
    if (!found) return;
    // a etiqueta já tem caixa própria: a do código em volta sobra
    if (found.inside) code.replaceChildren(toDom(doc, found.seg));
    else code.replaceWith(toDom(doc, found.seg));
    changed = true;
  });
  if (changed) pairs(doc);
  return changed ? doc.body.innerHTML : html;
}

/** `` `pending` → `active` ``: os dois lados são elementos vizinhos da seta, e o par anda junto. */
function pairs(doc: Document) {
  const beside = (node: Node | null, next: boolean): Element | undefined => {
    let at = next ? node?.nextSibling : node?.previousSibling;
    if (at?.nodeType === 3 && !at.textContent?.trim()) at = next ? at.nextSibling : at.previousSibling;
    return at?.nodeType === 1 ? (at as Element) : undefined;
  };
  const isArrow = (e: Element | undefined) => !!e?.classList.contains("seta");
  for (const arrow of doc.body.querySelectorAll(".seta")) {
    const [from, to] = [beside(arrow, false), beside(arrow, true)];
    const chain = isArrow(beside(from ?? null, false)) || isArrow(beside(to ?? null, true));
    if (!from?.matches("code, a") || !to?.matches("code, a") || chain) continue;
    const box = doc.createElement("span");
    box.className = "par";
    from.before(box);
    while (box.nextSibling && box.lastChild !== to) box.append(box.nextSibling);
  }
}

// ------------------------------------------------------------------ texto puro

const PROPS: Record<string, string> = { class: "className", datetime: "dateTime" };

function toReact(seg: Seg | string, key: number): ReactNode {
  if (typeof seg === "string") return seg;
  const props: Record<string, unknown> = { key };
  for (const [name, value] of Object.entries(seg.attrs)) if (value !== undefined) props[PROPS[name] ?? name] = value;
  return createElement(seg.tag, props, ...(seg.kids.length ? seg.kids.map((k, i) => (typeof k === "string" ? k : toReact(k, i))) : []));
}

/** Texto com as marcas desenhadas; o resto passa por `rest` (por padrão, os destaques do canvas). */
export function CodeText({ text, rest = (t) => <Hl text={t} /> }: { text: string; rest?: (text: string) => ReactNode }) {
  const repeats = useContext(RepeatContext);
  const marks = useMemo(() => findMarks(text, repeats), [text, repeats]);
  const find = useLookup(useMemo(() => wantsOf(marks), [marks]));
  const segs = segments(text, envOf(find, pathsOf(marks), repeats), marks);
  return <>{segs.map((s, i) => (typeof s === "string" ? <Fragment key={i}>{rest(s)}</Fragment> : toReact(s, i)))}</>;
}

/** Trecho que o autor marcou com crases, em texto que não passa pelo Markdown (células de tabela). */
export function CodeSpan({ text }: { text: string }) {
  const find = useLookup(useMemo(() => spanWants(text), [text]));
  const found = spanSegment(text, envOf(find, [], []));
  if (!found) return <code>{text}</code>;
  return found.inside ? <code>{toReact(found.seg, 0)}</code> : <>{toReact(found.seg, 0)}</>;
}

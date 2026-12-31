// Perguntar ao mapa: lê uma frase curta em português ou inglês e devolve os nós que respondem, com o que foi entendido
// e o que ficou de fora. É uma gramática pequena e previsível, sem IA: o que ela não entende, ela diz.
import type { Node } from "../../api";
import { relationLabel, statusLabel, typeLabel } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { type GraphIndex, type StatusId, usageOf } from "./model";
import { fold } from "./terms";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);

export interface Answer {
  ids: string[];
  /** cada condição entendida, em palavras; vazio quando nada foi entendido */
  understood: string[];
  /** trechos que não viraram condição */
  ignored: string[];
}

const TYPES: Record<string, RegExp> = {
  service: /\b(servicos?|services?)\b/,
  module: /\b(modulos?|modules?)\b/,
  file: /\b(arquivos?|files?)\b/,
  concept: /\b(conceitos?|concepts?)\b/,
  "business-rule": /\b(regras?( de negocio)?|(business )?rules?)\b/,
  flow: /\b(fluxos?|flows?)\b/,
  endpoint: /\b(endpoints?|rotas?|routes?)\b/,
  event: /\b(eventos?|events?)\b/,
  table: /\b(tabelas?|tables?)\b/,
  decision: /\b(decis(ao|oes)|decisions?)\b/,
  research: /\b(pesquisas?|research(es)?)\b/,
  runbook: /\b(runbooks?)\b/,
  "failed-attempt": /\b(tentativas?( que falh(ou|aram))?|(failed )?attempts?)\b/,
};
const STATUS: [StatusId[], RegExp][] = [
  [["expired", "suspect"], /\b(a|para|por) revisar\b|\b(to|needs?) review\b/],
  [["expired"], /\b(vencid[oa]s?|expired)\b/],
  [["suspect"], /\b(suspeit[oa]s?|suspects?)\b/],
  [["obsolete"], /\b(obsolet[oa]s?|obsoletes?)\b/],
  [["active"], /\b(ativ[oa]s?|active)\b/],
];
// `verbo X`: quem tem a relação com X; a forma "de que X depende" é lida antes e inverte
const VERBS: [string | null, RegExp][] = [
  ["depends-on", /\b(dependentes?|dependem?|depends?) (d[eoa]s?|on)\b/],
  ["calls", /\b(chamam?|calls?)\b/],
  ["consumes", /\b(consomem?|consumes?)\b/],
  ["publishes", /\b(publicam?|publish(es)?)\b/],
  ["persists-to", /\b((persistem?|gravam?) (em|n[oa]s?)|persists? to)\b/],
  ["implements", /\b(implementam?|implements?)\b/],
  ["part-of", /\b((faz(em)? )?partes? d[eoa]s?|part of)\b/],
  ["decided-by", /\b(decidid[oa]s? (por|pel[oa]s?)|decided by)\b/],
  ["documented-in", /\b(documentad[oa]s? (em|n[oa]s?)|documented in)\b/],
  ["applies-rule", /\b(aplicam?( a)? regra|appl(y|ies)( the)? rule)\b/],
  ["exposes", /\b(expoem?|exposes?)\b/],
  ["replaces", /\b(substitu(i|em)|replaces?)\b/],
  [null, /\b((ligad|conectad|relacionad|vinculad)[oa]s? (a|ao|aos|as|com|d[eoa])|(linked|connected|related) (to|with))\b/],
];
const OUTGOING: [string, RegExp][] = [
  ["depends-on", /\b(?:d[eo]|o) que (.+?) dependem?\b|\bwhat (.+?) depends? on\b/],
  ["calls", /\bo que (.+?) chamam?\b|\bwhat (.+?) calls?\b/],
  ["consumes", /\bo que (.+?) consomem?\b|\bwhat (.+?) consumes?\b/],
  ["publishes", /\bo que (.+?) publicam?\b|\bwhat (.+?) publish(?:es)?\b/],
  ["exposes", /\bo que (.+?) expoem?\b|\bwhat (.+?) exposes?\b/],
];
const GAPS: [string, string, RegExp, (idx: GraphIndex, n: Node) => boolean][] = [
  ["sem fonte", "no sources", /\b(sem fontes?|without sources?|no sources?)\b/, (_, n) => !n.sources.length],
  ["sem ligação", "no links", /\b(sem (ligac(ao|oes)|relac(ao|oes))|solt[oa]s?|ilhad[oa]s?|(without|no) (links?|relations?)|isolated)\b/, (idx, n) => !idx.degree.get(n.id)],
  ["sem domínio", "no domain", /\b(sem dominio|(without( a)?|no) domain)\b/, (_, n) => !n.domain],
  ["sem canvas", "no canvas", /\b(sem canvas|(without( a)?|no) canvas)\b/, (idx, n) => !idx.canvasesOf.has(n.id)],
];
const NEVER_READ = /\b(nunca (foram |foi )?lid[oa]s?|ninguem (le|leu)|never read|nobody reads?|unread)\b/;
const PERIOD = /\b(?:n[oa]s? )?(?:ultim[oa]s?|last|past) (?:(\d+) )?(dias?|days?|semanas?|weeks?|mes(?:es)?|months?)\b|\b(hoje|today|esta semana|this week|este mes|this month)\b/;
const BY_CREATION = /\b(criad[oa]s?|nov[oa]s?|created|new)\b/;
const BY_REVIEW = /\b(revisad[oa]s?|validad[oa]s?|revalidad[oa]s?|reviewed|validated)\b/;
const BY_UPDATE = /\b(alterad[oa]s?|atualizad[oa]s?|mudad[oa]s?|modificad[oa]s?|mudaram|mudou|changed|updated)\b/;
const FILLER = new Set(
  (
    "a o e as os um uma uns umas de do da dos das em no na nos nas por para pela pelo com sem que se ao aos ou eu me mostre mostrar mostra liste listar quais qual quem onde sao esta estao foi foram tem ha todos todas " +
    "nos itens objetos coisas tudo sobre acerca ainda ja mais muito ser the an and or of to in on at by for from with that which are is was were have has show me list all what who where nodes items objects things about any every"
  ).split(" "),
);

/** A pergunta usa a telemetria de leitura? (quem chama a carrega antes) */
export const asksUsage = (text: string) => NEVER_READ.test(fold(text));

/** Nó citado pelo nome: título, apelido ou id exatos; senão, o mais ligado entre os que têm todas as palavras. */
export function resolveName(idx: GraphIndex, name: string): { node: Node; others: number } | null {
  const target = fold(name).trim();
  const parts = target.split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w));
  if (!parts.length) return null;
  const exact = idx.graph.nodes.find((n) => fold(n.title) === target || fold(n.id) === target || (n.aliases ?? []).some((a) => fold(a) === target));
  const list = idx.graph.nodes.filter((n) => {
    const text = fold([n.title, n.id, ...(n.aliases ?? [])].join(" "));
    return parts.every((p) => text.includes(p));
  });
  const node = exact ?? list.sort((a, b) => (idx.degree.get(b.id) ?? 0) - (idx.degree.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1))[0];
  return node ? { node, others: list.filter((n) => n !== node).length } : null;
}

export function ask(idx: GraphIndex, question: string): Answer {
  // o mesmo comprimento do original não importa: a leitura é toda sobre o texto sem acento
  let rest = ` ${fold(question).replace(/[“”"'?!.;:()]/g, " ").replace(/,/g, " , ").replace(/\s+/g, " ")} `;
  const understood: string[] = [];
  const ignored: string[] = [];
  const tests: ((n: Node) => boolean)[] = [];
  const take = (re: RegExp) => {
    const m = rest.match(re);
    if (m) rest = `${rest.slice(0, m.index)} | ${rest.slice(m.index! + m[0].length)}`;
    return m;
  };
  const NEXT = /\s(?:\||,|e|and|mas|but|que|that|which|com|with|sem|without|n[oa]s? ultim[oa]s?|(?:in the )?(?:last|past)|criad[oa]s?|created|vencid[oa]s?|suspeit[oa]s?|expired|suspects?)\s/;
  /** o nome que vem depois do verbo, até a próxima condição */
  const nameAfter = (at: number) => {
    const tail = rest.slice(at);
    const end = tail.search(NEXT);
    return (end < 0 ? tail : tail.slice(0, end)).trim();
  };

  const neighbours = (name: string, type: string | null, outgoing: boolean | null) => {
    const found = resolveName(idx, name);
    if (!found) {
      ignored.push(t(`não achei “${name.trim()}” no mapa`, `“${name.trim()}” is not on the map`));
      return;
    }
    const { node, others } = found;
    const ids = new Set<string>();
    for (const e of idx.edgesOf.get(node.id) ?? []) {
      if (type && e.type !== type) continue;
      // `outgoing`: o que o nó citado aponta; senão, quem aponta para ele
      if (outgoing !== false && e.from === node.id) ids.add(e.to);
      if (outgoing !== true && e.to === node.id) ids.add(e.from);
    }
    ids.delete(node.id);
    tests.push((n) => ids.has(n.id));
    const verb = type ? relationLabel(type) : t("ligado a", "linked to");
    const more = others ? t(` (há mais ${others} com esse nome)`, ` (${others} more with that name)`) : "";
    understood.push((outgoing ? `${node.title} → ${verb} → …` : `${verb} ${node.title}`) + more);
  };

  for (const [type, re] of OUTGOING) {
    const m = take(re);
    if (m) neighbours(m[1] ?? m[2], type, true);
  }
  for (const [type, re] of VERBS) {
    const m = rest.match(re);
    if (!m) continue;
    const name = nameAfter(m.index! + m[0].length);
    if (!name || name === "|") continue;
    const start = m.index!;
    const until = rest.indexOf(name, start + m[0].length) + name.length;
    rest = `${rest.slice(0, start)} | ${rest.slice(until)}`;
    neighbours(name, type, type ? false : null);
  }

  for (const [pt, en, re, test] of GAPS) if (take(re)) {
    tests.push((n) => test(idx, n));
    understood.push(t(pt, en));
  }
  if (take(NEVER_READ)) {
    if (idx.usage) {
      tests.push((n) => !usageOf(idx, n.id).read);
      understood.push(t(`ninguém leu em ${idx.usage.days} dias`, `nobody read in ${idx.usage.days} days`));
    } else ignored.push(t("leitura dos agentes (telemetria indisponível)", "agent reads (telemetry unavailable)"));
  }

  const domain = rest.match(/\b(?:dominio|domain) ([a-z0-9-]+)/);
  if (domain) {
    const id = idx.domains.find((d) => fold(d) === domain[1] || fold(idx.domainName(d)).startsWith(domain[1]));
    rest = rest.replace(domain[0], " | ");
    if (id) {
      tests.push((n) => n.domain === id);
      understood.push(t(`domínio ${idx.domainName(id)}`, `domain ${idx.domainName(id)}`));
    } else ignored.push(t(`domínio “${domain[1]}”`, `domain “${domain[1]}”`));
  }

  const period = take(PERIOD);
  if (period) {
    const unit = period[2] ?? "";
    const n = Number(period[1] ?? 1);
    const word = period[3] ?? "";
    const days = word ? (/hoje|today/.test(word) ? 1 : /mes|month/.test(word) ? 30 : 7) : n * (/^(semana|week)/.test(unit) ? 7 : /^(mes|month)/.test(unit) ? 30 : 1);
    const since = idx.now - days * 86_400_000;
    const by = take(BY_CREATION) ? "created" : take(BY_REVIEW) ? "reviewed" : "updated";
    take(BY_UPDATE);
    const at = (n2: Node) => (by === "created" ? n2.cycle.createdAt : by === "reviewed" ? n2.cycle.validatedAt : (n2.provenance?.updatedAt ?? n2.cycle.createdAt));
    tests.push((x) => +new Date(at(x)) >= since);
    const verb = by === "created" ? t("criado", "created") : by === "reviewed" ? t("revisado", "reviewed") : t("alterado", "changed");
    understood.push(t(`${verb} nos últimos ${days} dias`, `${verb} in the last ${days} days`));
  }

  const statuses = STATUS.flatMap(([ids, re]) => (take(re) ? ids : []));
  if (statuses.length) {
    tests.push((n) => statuses.includes(idx.status.get(n.id) ?? "active"));
    understood.push([...new Set(statuses)].map(statusLabel).join(t(" ou ", " or ")));
  }
  const custom = [...new Set(idx.graph.nodes.map((n) => n.type))].filter((type) => !TYPES[type]).map((type) => [type, new RegExp(`\\b${fold(type).replace(/[^a-z0-9]+/g, "[- ]")}s?\\b`)] as const);
  const types = [...Object.entries(TYPES), ...custom].flatMap(([type, re]) => (take(re) ? [type] : []));
  if (types.length) {
    tests.push((n) => types.includes(n.type));
    understood.push(types.map(typeLabel).join(t(" ou ", " or ")));
  }

  // o que sobrou é assunto: palavra que aparece em algum nó filtra pelo texto; a que não aparece é avisada
  const loose = [...new Set(rest.split(/[^a-z0-9-]+/).filter((w) => w.length > 1 && !FILLER.has(w)))];
  if (loose.length) {
    const text = new Map(idx.graph.nodes.map((n) => [n.id, fold([n.title, n.id, n.summary, ...(n.aliases ?? []), ...n.tags].join(" "))]));
    for (const w of loose) {
      const stem = w.length > 4 ? w.replace(/s$/, "") : w;
      if (![...text.values()].some((v) => v.includes(stem))) {
        ignored.push(`“${w}”`);
        continue;
      }
      tests.push((n) => text.get(n.id)!.includes(stem));
      understood.push(t(`contém “${w}”`, `contains “${w}”`));
    }
  }

  // sem dizer a situação, o obsoleto fica de fora, como no mapa
  const live = (n: Node) => statuses.length > 0 || idx.status.get(n.id) !== "obsolete";
  const ids = tests.length
    ? idx.graph.nodes
        .filter((n) => live(n) && tests.every((test) => test(n)))
        .sort((a, b) => (idx.degree.get(b.id) ?? 0) - (idx.degree.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1))
        .map((n) => n.id)
    : [];
  return { ids, understood, ignored };
}

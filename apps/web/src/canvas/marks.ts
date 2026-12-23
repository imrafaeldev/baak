// O que um trecho de texto corrido diz além das palavras: cards, PRs, commits, rotas, requisitos, siglas, estados,
// medidas, datas, ambientes, transições e ressalvas. Puro: só acha e classifica; quem desenha é `CodeText`.
//
// - `key`: o que perguntar ao baak (rota `/refs`).
// - `sure`: o desenho vale mesmo sem resposta. Os demais (um `UTF-8` tem a forma de um card) só com ela.
import { findCodeNames, type CodeName } from "./codeNames";

export type MarkKind =
  | "code" | "id" | "pr" | "commit" | "route" | "req" | "term" | "state"
  | "measure" | "date" | "env" | "doubt" | "pair" | "arrow" | "skipped" | "label" | "repeat";

export interface Mark {
  start: number;
  end: number;
  text: string;
  kind: MarkKind;
  sure: boolean;
  key?: string;
  code?: CodeName;
  /** rota: verbo; ambiente: qual; rótulo: qual; PR: o texto em volta, em minúsculas (pode já dizer o repositório) */
  value?: string;
  /** data: dia ISO; `observed` quando o texto diz que algo foi visto naquele dia */
  day?: string;
  observed?: boolean;
  /** sigla com cara de estado (`QUEUED`): se ninguém a define, vale procurar no código */
  maybeState?: boolean;
  /** transição entre dois valores: os lados e a variação em % */
  pair?: { from: string; arrow: string; to: string; delta?: number };
}

const NUMBER = "\\d[\\d.,]*";
const UNIT = "(?:ms|min|h|s|[KMGT]i?B|px|rps|req/s|linhas|dias|%)";
const METHOD = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";
const PATH = "/[\\w/{}.:*\\[\\]-]*[\\w}\\]*]";

/** Ressalvas: o que o próprio texto diz que ainda não se sabe. "por suposição" e "total em aberto" são outra coisa. */
const DOUBT = [
  "suposição[,:]? ainda não confirmada", "(?<!por )suposiç(?:ão|ões)(?: registradas?)?", "(?<!por )hipótese", "a confirmar", "(?<=(?:continuam?|seguem?|está|estão|ainda|permanecem?) )sem confirmação",
  "sem teste(?:s)? em [\\p{L}]+", "(?:dúvida|questão|ponto|decisão) em aberto", "não (?:se )?comprovam?", "não comprovad[oa]s?",
  "(?:ainda )?não (?:foi|foram|está|estão) (?:confirmad|verificad|testad|apurad|comprovad|medid|reproduzid)[oa]s?", "não apurad[oa]s?", "não encontrei",
  "assumption[,:]? not confirmed yet", "assumptions?", "to be confirmed", "unconfirmed", "open question", "(?:does|do) not prove", "not (?:yet )?(?:confirmed|verified|tested|measured)",
].join("|");

/** Rótulos que os autores repetem no começo de uma frase. O valor agrupa os que têm o mesmo papel. */
const LABELS: [string, string][] = [
  ["descartado", "Descartad[oa]s?|Alternativas? (?:rejeitada|descartada|considerada)s?|Discarded|Rejected(?: alternatives?)?|Alternatives? (?:rejected|considered)"],
  ["causa", "Causa(?:-raiz| raiz)?|Problemas?|Root cause|Cause|Problem"],
  ["correcao", "Correç(?:ão|ões)|Solução|Resolvido|Fix|Solution"],
  ["limite", "Limites?(?: aceitos?| conhecidos?)?|Custos? aceitos?|Fora do escopo|Riscos?|Atenção|Não comprovad[oa]|Suposiç(?:ão|ões)(?: registradas?)?|Pendentes?|Limits?(?: accepted)?|Known limits|Out of scope|Risks?|Caveats?|Assumptions?|Pending"],
  ["prova", "Testes?|Evidências?|Aceite|Observado|Verificado|Medido|Tests?|Evidence|Observed|Verified"],
  ["regra", "Regra|Decisão|Motivos?|Rule|Decision|Reason|Nunca|Sempre"],
];
const LABEL = new RegExp(`^(${LABELS.map(([, words]) => words).join("|")}):(?=\\s)`);
const LABEL_GROUPS = LABELS.map(([id, words]) => [id, new RegExp(`^(?:${words})$`)] as const);

/** Rótulo no começo de `text` ("Causa: …"), com o papel dele. */
export function labelAt(text: string): { text: string; length: number; group: string } | undefined {
  const m = LABEL.exec(text);
  return m ? { text: m[1], length: m[0].length, group: LABEL_GROUPS.find(([, re]) => re.test(m[1]))?.[0] ?? "regra" } : undefined;
}

const ENV_NAME = "[Dd]ev|DEV|[Pp]rod|[Pp]rodução|[Pp]roduction|[Ss]taging|[Hh]omologação|[Ss]andbox";
// a ordem é a prioridade
const TOKEN = new RegExp(
  [
    "(?<url>(?:https?|wss?|mailto):\\S+)",
    `(?<route>(?<![\\w-])(?:${METHOD}) ${PATH})`,
    `(?<path>(?<![\\w.)~/-])/(?:api|v\\d+)/[\\w/{}.:*-]*[\\w}*])`,
    "(?<req>(?<![\\w/.-])[a-z][\\w-]*(?:/[a-z][\\w-]*)+#[a-z0-9][\\w-]*(?:#[a-z0-9][\\w-]*)?)",
    `(?<change>\\b(?:de|from) (?<a1>${NUMBER})(?<u1> ?${UNIT})? (?:para|to) (?<b1>${NUMBER})(?<u2> ?${UNIT})(?![\\w]))`,
    `(?<swap>(?<![\\w.,→] ?)(?<a2>${NUMBER})(?<u3> ?${UNIT})? ?(?:→|->) ?(?<b2>${NUMBER})(?<u4> ?${UNIT})?(?![\\w.,]*\\w)(?! ?→))`,
    "(?<arrow>→|(?<= )->(?= ))",
    "(?<pr>(?<![\\w&/#])#\\d{1,6}(?![\\w-]))",
    "(?<id>(?<![\\w.-])(?<!(?<!\\d)/)[A-Z][A-Z0-9]{0,9}-\\d{1,6}(?![\\w-]))",
    "(?<commit>(?<![\\w/.-])(?=[0-9a-f]*\\d)(?=\\d*[a-f])[0-9a-f]{7,40}(?![\\w-]))",
    "(?<date>(?<![\\d/])(?:\\d{1,2}/\\d{1,2}/\\d{4}|\\d{4}-\\d{2}-\\d{2})(?![\\d/-]))",
    `(?<money>(?:R\\$|US\\$|€) ?${NUMBER})`,
    "(?<skipped>(?<![\\d.,])[1-9]\\d* (?:pulados?|skipped|skips?)\\b)",
    `(?<measure>(?<![\\w.,/:-])${NUMBER} ?${UNIT}(?![\\w/]))`,
    `(?<env>(?<=(?<!(?:código|build|branch|branches|binário|runtime|dependência|biblioteca)s? )\\b(?:em|no|de|do|para|in|on|ambiente|environment) )(?:${ENV_NAME})(?![\\w/-])|\\b(?:localmente|locally|ambiente local|local environment)\\b)`,
    `(?<doubt>(?<!\\p{L})(?:${DOUBT})(?!\\p{L}))`,
    "(?<term>(?<![\\w`./-])(?:gRPC|mTLS|[A-Z][A-Z0-9]{1,5})(?=s?(?![\\w/-]))s?)",
    "(?<state>(?<![\\w`./-])[A-Z]{4,}(?![\\w/-]))",
  ].join("|"),
  "gu",
);
const DOUBT_START = new RegExp(`(?<!\\p{L})(?:${DOUBT})(?!\\p{L})`, "giu");

const OBSERVED = /(?:observad|conferid|verificad|medid|medição|testad|inventário|fotografia|levantad|confirmad|apurad|execução|estado|situação|observed|checked|verified|measured|tested|snapshot|as of|state)[^.;\n]{0,48}$/i;
/** Palavras em maiúsculas que são ênfase, norma, SQL ou formato, nunca estado do sistema. */
const NOT_STATE = new Set(
  "MUST SHALL SHOULD REQUIRED RECOMMENDED OPTIONAL DEVE DEVEM DEVERIA DEVERIAM PODE PODEM OPCIONAL WHEN THEN GIVEN QUANDO DADO DADOS NUNCA SEMPRE TODO TODOS TODAS ANTES DEPOIS APENAS SOMENTE ONLY NEVER ALWAYS SELECT INSERT UPDATE DELETE CREATE DROP TABLE CHECK UNIQUE WHERE FROM INTO JOIN CASCADE TRUNCATE EXPLAIN README HTTP HTTPS HTML JSON YAML TOML UUID CORS CRUD ANSI POST PATCH HEAD LATAM".split(" "),
);
const NOT_TERM = new Set("OK NO NA DO DE EM SE OU PR PRS ID IDS UI TODO MUST MAY WHEN THEN AND GIVEN BUT DEVE PODE DADO GET POST PUT PATCH HEAD NOT DOIS SQL".split(" "));

const iso = (text: string): string | undefined => {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const day = br ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}` : text;
  const d = new Date(`${day}T00:00:00Z`);
  return !isNaN(+d) && d.toISOString().startsWith(day) ? day : undefined;
};

/** Valor de um número escrito em português ou inglês; `undefined` quando "8.395" pode ser milhar ou decimal. */
export function readNumber(text: string): number | undefined {
  const t = text.replace(/[.,]$/, "");
  if (/^0\d/.test(t)) return undefined;
  if (/^\d+$/.test(t)) return Number(t);
  if (/^(?:\d{1,3}(?:\.\d{3})*|\d{4,}),\d+$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+\.\d{1,2}$|^\d+\.\d{4,}$|^\d{4,}\.\d+$/.test(t)) return Number(t);
  if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(t)) return Number(t.replace(/\./g, ""));
  return undefined;
}

function delta(a: string, ua: string | undefined, b: string, ub: string | undefined): number | undefined {
  const unit = ub?.trim();
  if ((ua && ua.trim() !== unit) || (!unit && /[.,]/.test(a.replace(/[.,]$/, "") + b.replace(/[.,]$/, "")))) return undefined;
  const [from, to] = [readNumber(a), readNumber(b)];
  if (from === undefined || to === undefined || from === 0) return undefined;
  return Math.round(((to - from) / from) * 100);
}

/** De que repositório o texto fala em volta de `#158`: "Commons #158", "PR #149 do Commons", "Commons #158 e #160". */
function repositoryHint(text: string, start: number, end: number, previous: { end: number; hint: string } | undefined): string {
  if (previous && /^(?:,| e| and|\/|, e)? ?$/.test(text.slice(previous.end, start))) return previous.hint;
  const word = "[\\p{L}][\\p{L}\\d]*(?:-[\\p{L}\\d]+)*";
  const before = new RegExp(`((?:${word} )?${word}) (?:PRs? )?$`, "u").exec(text.slice(Math.max(0, start - 60), start))?.[1].replace(/ ?PRs?$/, "");
  const after = new RegExp(`^ (?:do|da|no|na|of|in) (${word})`, "u").exec(text.slice(end, end + 40))?.[1];
  // um nome próprio ou composto; "a correção no" não diz repositório nenhum
  const named = (t?: string) => (t && t.split(" ").some((w) => /^\p{Lu}/u.test(w) || w.includes("-")) ? t.toLowerCase() : undefined);
  return named(before) ?? named(after) ?? "";
}

/** As marcas de `text`, em ordem e sem sobreposição. `repeats` são trechos literais que se repetem no documento. */
export function findMarks(text: string, repeats: readonly string[] = []): Mark[] {
  const out: Mark[] = [];
  const taken: [number, number][] = [];
  const free = (start: number, end: number) => taken.every(([a, b]) => end <= a || start >= b);
  const add = (mark: Mark) => {
    if (!free(mark.start, mark.end)) return;
    taken.push([mark.start, mark.end]);
    out.push(mark);
  };
  for (const repeat of repeats)
    for (let at = text.indexOf(repeat); at >= 0; at = text.indexOf(repeat, at + repeat.length))
      add({ start: at, end: at + repeat.length, text: repeat, kind: "repeat", sure: true });
  const label = labelAt(text);
  if (label) add({ start: 0, end: label.length, text: text.slice(0, label.length), kind: "label", sure: true, value: label.group });
  let pull: { end: number; hint: string } | undefined;
  const marks: Mark[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const g = m.groups!;
    const start = m.index;
    const base = { start, end: start + m[0].length, text: m[0] };
    if (g.url) taken.push([base.start, base.end]);
    else if (g.route) marks.push({ ...base, kind: "route", sure: true, key: `route:${m[0]}`, value: m[0].split(" ")[0] });
    else if (g.path) marks.push({ ...base, kind: "route", sure: true, key: `route:${m[0]}` });
    else if (g.req) marks.push({ ...base, kind: "req", sure: false, key: `req:${m[0]}` });
    else if (g.change) {
      const [from, to] = [`${g.a1}${g.u1 ?? ""}`, `${g.b1}${g.u2 ?? ""}`];
      const at = m[0].indexOf(from);
      marks.push({ start: start + at, end: base.end, text: m[0].slice(at), kind: "pair", sure: true, pair: { from, arrow: m[0].slice(at + from.length, m[0].length - to.length), to, delta: delta(g.a1, g.u1, g.b1, g.u2) } });
    } else if (g.swap) {
      const [from, to] = [`${g.a2}${g.u3 ?? ""}`, `${g.b2}${g.u4 ?? ""}`];
      marks.push({ ...base, kind: "pair", sure: true, pair: { from, arrow: m[0].slice(from.length, m[0].length - to.length), to, delta: delta(g.a2, g.u3, g.b2, g.u4) } });
    } else if (g.arrow) marks.push({ ...base, kind: "arrow", sure: true });
    else if (g.pr) {
      const hint = repositoryHint(text, base.start, base.end, pull);
      pull = { end: base.end, hint };
      marks.push({ ...base, kind: "pr", sure: false, key: `pr:${hint}${m[0]}`, value: text.slice(Math.max(0, base.start - 60), base.end + 40).toLowerCase() });
    } else if (g.id) marks.push({ ...base, kind: "id", sure: false, key: `id:${m[0]}` });
    else if (g.commit) marks.push({ ...base, kind: "commit", sure: true, key: `commit:${m[0]}` });
    else if (g.date) {
      const day = iso(m[0]);
      if (day) marks.push({ ...base, kind: "date", sure: true, day, observed: OBSERVED.test(text.slice(Math.max(0, start - 64), start)) });
    } else if (g.skipped) marks.push({ ...base, kind: "skipped", sure: true });
    else if (g.money || g.measure) {
      const clean = m[0].replace(/[.,]+$/, "");
      marks.push({ start, end: start + clean.length, text: clean, kind: "measure", sure: true });
    } else if (g.env) {
      const name = m[0].toLowerCase();
      const value = name.startsWith("dev") ? "dev" : name.startsWith("prod") ? "prod" : name.includes("loca") ? "local" : "teste";
      marks.push({ ...base, kind: "env", sure: true, value });
    } else if (g.doubt) marks.push({ ...base, kind: "doubt", sure: true });
    else if (g.term) {
      const name = m[0].replace(/s$/, "");
      if (!NOT_TERM.has(name) && !NOT_STATE.has(name)) marks.push({ ...base, kind: "term", sure: false, key: `term:${name}`, maybeState: /^[A-Z]{4,}$/.test(m[0]) });
    } else if (g.state && !NOT_STATE.has(m[0])) marks.push({ ...base, kind: "state", sure: false });
  }
  // a ressalva pode começar a frase com maiúscula, que o padrão acima (sensível a maiúsculas por causa dos ids) perde
  for (const m of text.matchAll(DOUBT_START)) marks.push({ start: m.index, end: m.index + m[0].length, text: m[0], kind: "doubt", sure: true });
  marks.forEach(add);
  for (const code of findCodeNames(text)) add({ start: code.start, end: code.end, text: code.text, kind: "code", sure: code.sure, code });
  return out.sort((a, b) => a.start - b.start);
}

/** Um trecho entre crases que é, inteiro, uma referência (`` `ABC-548` ``, `` `GET /x` ``). */
export function spanMark(text: string): Mark | undefined {
  const t = text.trim();
  if (t.length > 240) return undefined;
  const [first] = findMarks(t);
  return first && first.start === 0 && first.end === t.length && ["id", "pr", "commit", "route", "req", "term"].includes(first.kind) ? first : undefined;
}

/** Nome de tabela possível: só minúsculas com `_`. */
export const tableKey = (name: string | undefined) => (name && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(name) ? `table:${name}` : undefined);

/** Constante ou estado do sistema (`ORDER_COMPLETED`): grafia própria, diferente da de uma função. */
export const isConstant = (name: string) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(name) && /[A-Z]{2}/.test(name);

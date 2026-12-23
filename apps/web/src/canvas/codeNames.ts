// Nomes de código em texto corrido: caminhos, símbolos, constantes, tabelas e opções de comando. Puro.
//
// - `sure`: a forma do nome já diz que é código (`snake_case`, `camelCase`, `arquivo.go`, `foo()`): ganha a grafia de
//   código mesmo sem ser achado no projeto.
// - Os demais são só candidatos (`OrderRepository`, `cmd/rebuild-all`): "entrada/saída" e nomes próprios têm a
//   mesma forma, então a grafia só vale quando o baak os acha no código.

export interface CodeName {
  start: number;
  end: number;
  text: string;
  /** o que perguntar ao baak; ausente quando não há o que procurar (opções, índices) */
  lookup?: string;
  sure: boolean;
  path: boolean;
}

const EXT =
  "go|rs|tsx?|jsx?|mjs|cjs|py|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|sql|proto|graphql|ya?ml|toml|json|jsonc|html|css|scss|vue|svelte|mdx?|tf|lock|service|conf|ini|env";
/** Pasta de um caminho; `(grupo)` e `[id]` são pastas de rota e precisam fechar o par. */
const SEG = "(?:[\\w@.-]+|\\([\\w.-]+\\)|\\[[\\w.-]+\\])";
const LINE = "(?::\\d+(?:-\\d+)?)?";
// a ordem é a prioridade: o endereço da web some primeiro, para nenhum pedaço dele virar código
const TOKEN = new RegExp(
  [
    "(?<url>(?:https?|wss?|mailto):\\S+|[\\w.+-]+@[\\w-]+\\.[\\w.]+)",
    `(?<file>(?:\\.{0,2}/)?(?:${SEG}/)*[\\w@.-]*\\w\\.(?:${EXT})(?![\\w/-])${LINE})`,
    "(?<dir>(?:\\.{0,2}/)?[\\w@.-]*\\w(?:/[\\w@.-]*\\w)+/?)",
    "(?<flag>(?<![\\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*)",
    "(?<index>[A-Za-z_]\\w*(?:\\.\\w+)*\\[\\w*\\](?:\\.\\w+)*)",
    "(?<name>[A-Za-z_]\\w*(?:(?:::|\\.)[A-Za-z_]\\w*)*(?:\\(\\))?)",
  ].join("|"),
  "gu",
);
const LETTER = /[\p{L}\p{N}_]/u;
/** Nomes de produto com a forma de um tipo. */
const PROPER = new Set("GitHub GitLab JavaScript TypeScript PostgreSQL MySQL SQLite GraphQL OpenAI OpenCode ChatGPT WhatsApp YouTube LinkedIn VSCode WebSocket MongoDB DevOps macOS iPhone iPad iOS".split(" "));

const SNAKE = /^_*[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/;
const CAMEL = /^[a-z]{2,}[a-z0-9]*(?:[A-Z][a-z0-9]+)+[A-Z]*$/;
const PASCAL = /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/;

function classify(text: string): Pick<CodeName, "sure" | "lookup"> | undefined {
  if (PROPER.has(text)) return undefined;
  const call = text.endsWith("()");
  const bare = call ? text.slice(0, -2) : text;
  const parts = bare.split(/::|\./);
  const last = parts[parts.length - 1];
  if (parts.length > 1) {
    // "etc.Depois" e "fim.Outra" são frases coladas; `pkg.Func` e `Baak::scope` têm outra pista
    const shaped = bare.includes("::") || call || parts.some((p) => SNAKE.test(p) || CAMEL.test(p) || PASCAL.test(p));
    return shaped ? { sure: true, lookup: last } : undefined;
  }
  if (call || SNAKE.test(bare) || CAMEL.test(bare)) return { sure: true, lookup: last };
  return PASCAL.test(bare) ? { sure: false, lookup: last } : undefined;
}

/** Os nomes de código de `text`, em ordem e sem sobreposição. */
export function findCodeNames(text: string): CodeName[] {
  const out: CodeName[] = [];
  if (!/[_/.()[\]A-Z-]/.test(text)) return out;
  for (const m of text.matchAll(TOKEN)) {
    const g = m.groups!;
    if (g.url) continue;
    const start = m.index;
    const end = start + m[0].length;
    // pedaço de palavra acentuada ("saída/á") não é nome de código
    if ((start > 0 && LETTER.test(text[start - 1])) || (end < text.length && LETTER.test(text[end]) && !m[0].endsWith("/"))) continue;
    const item = { start, end, text: m[0] };
    if (g.file) out.push({ ...item, lookup: m[0], sure: true, path: true });
    else if (g.dir) {
      if (!/^[\d/.]+$/.test(m[0])) out.push({ ...item, lookup: m[0], sure: false, path: true });
    } else if (g.flag || g.index) out.push({ ...item, sure: true, path: false });
    else {
      const kind = classify(m[0]);
      if (kind) out.push({ ...item, ...kind, path: false });
    }
  }
  return out;
}

/** O nome de um trecho que o autor já marcou como código (`` `foo` ``): qualquer identificador ou caminho serve. */
export function codeSpanName(text: string): string | undefined {
  const t = text.trim();
  if (t.length < 3 || t.length > 200 || /[\s,]/.test(t)) return undefined;
  if (/^[A-Za-z_]\w*(?:(?:::|\.)[A-Za-z_]\w*)*(?:\(\))?$/.test(t)) return findCodeNames(t)[0]?.path ? t : t.replace(/\(\)$/, "").split(/::|\./).pop();
  return /^(?:\.{0,2}\/)?[\w@()[\].-]+(?:\/[\w@()[\].-]+)*\/?(?::\d+(?:-\d+)?)?$/.test(t) && /[/.]/.test(t) ? t : undefined;
}

/** Nomes que se repetem em quase toda pasta: sozinhos não dizem de qual arquivo se fala. */
const GENERIC = /^(?:main|index|mod|lib|page|layout|route|routes|types|model|models|utils|config|setup|readme|__init__|package|cargo|dockerfile|makefile)(?:\.|$)/i;

/**
 * Onde começa a parte de `path` que basta mostrar: o arquivo ou a pasta final, com mais pastas quando o nome é genérico
 * (`rebuild/main.go`) ou quando outro caminho do mesmo texto (`others`) termina igual.
 */
export function shortStart(path: string, others: Iterable<string> = []): number {
  const clean = (p: string) => p.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.{0,2}\//, "").replace(/\/$/, "");
  const own = clean(path);
  const parts = own.split("/");
  const rivals = [...others].map(clean).filter((p) => p !== own && !own.endsWith(`/${p}`) && !p.endsWith(`/${own}`));
  let keep = GENERIC.test(parts[parts.length - 1]) ? 2 : 1;
  while (keep < parts.length && rivals.some((p) => `/${p}`.endsWith(`/${parts.slice(-keep).join("/")}`))) keep++;
  return keep >= parts.length ? 0 : path.indexOf(own) + own.length - parts.slice(-keep).join("/").length;
}

/** Onde um nome está no código; vai e volta da URL (`codigo=`). */
export interface CodePlace {
  name: string;
  repo: string;
  path: string;
  line?: number;
}

export const placeKey = (p: CodePlace) => `${p.name}@${p.repo}:${p.path}${p.line ? `:${p.line}` : ""}`;

export function parsePlace(key: string): CodePlace | undefined {
  const m = /^([^@]*)@([^:]*):(.+?)(?::(\d+))?$/.exec(key);
  return m ? { name: m[1], repo: m[2], path: m[3], line: m[4] ? Number(m[4]) : undefined } : undefined;
}

// Nó sem JSON: título, resumo e fonte primeiro; tipo e domínio pelo vocabulário do projeto; o identificador sai do
// título e tags, apelidos e fontes são listas. Escreve nos mesmos campos de texto do editor offline (`tags`, `aliases` e
// `sources` em JSON), então a fila e o motor são os de sempre e o modo avançado abre o mesmo rascunho.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Domain, Source } from "../api";
import { slug } from "../edit";
import { sourceKindLabel, T, typeLabel } from "../i18n";
import { nodeHref } from "../router";
import { sourceText } from "./common";
import { Icon } from "./Icon";

const N = T.sync.nodeForm;
type Fields = Record<string, string>;
export type Problems = Record<string, string>;

/** Lista guardada em texto JSON; `null` quando o modo avançado deixou algo que não é uma lista. */
function list<I>(text: string | undefined): I[] | null {
  try {
    const v = JSON.parse(text || "[]") as unknown;
    return Array.isArray(v) ? (v as I[]) : null;
  } catch {
    return null;
  }
}

/** O identificador que o título gera, com a mesma regra do servidor. */
export const nodeIdOf = (fields: Fields) => (slug(fields.title ?? "") ? `${fields.type}:${slug(fields.title)}` : "");

const KINDS = ["conversation", "doc", "code", "research"];
/** O campo principal de cada tipo de fonte: um endereço, um arquivo ou a referência em palavras. */
const main = (s: Source) => (s.kind === "conversation" ? s.reference : s.kind === "code" ? s.path : (s.url ?? s.path ?? s.reference)) ?? "";
function withMain(s: Source, text: string): Source {
  const { url: _u, path: _p, reference: _r, ...rest } = s;
  if (s.kind === "conversation") return { ...rest, reference: text };
  if (s.kind === "code") return { ...rest, path: text };
  if (/^https?:/i.test(text.trim())) return { ...rest, url: text.trim() };
  return s.kind === "doc" ? { ...rest, path: text } : { ...rest, reference: text };
}
/** Já conferida pelo servidor (tem resumo do conteúdo ou data): não se edita, só se retira. */
const settled = (s: Source) => !!(s.hash || s.at || s.commit);

const isPublic = (id: string) => /^[a-z0-9_-]+:[a-z0-9]/i.test(id);

/** O que falta para o servidor aceitar o nó, por campo; vazio quando está tudo certo. */
export function nodeProblems(fields: Fields, id: string, creating: boolean, exists: (id: string) => boolean): Problems {
  const out: Problems = {};
  if (!fields.title?.trim()) out.title = N.needs.title;
  if (!fields.summary?.trim()) out.summary = N.needs.summary;
  const sources = list<Source>(fields.sources);
  if (!sources || !list(fields.tags) || !list(fields.aliases)) out.advanced = N.needs.json;
  else if (creating && !sources.length) out.sources = N.needs.source;
  else {
    const wrong = sources.findIndex((s) => !settled(s) && (!main(s).trim() || (s.kind === "code" && !s.repo?.trim())));
    if (wrong >= 0) out.sources = sources[wrong].kind === "code" ? N.needs.code : N.needs.source;
  }
  if (creating) {
    const wanted = id.trim() || nodeIdOf(fields);
    if (wanted && !isPublic(wanted)) out.id = N.needs.id;
    else if (wanted && exists(wanted)) out[id.trim() ? "id" : "title"] = N.needs.exists;
  }
  return out;
}

/** Itens curtos em chips: Enter, vírgula ou sair do campo acrescentam; cada chip tem o seu retirar. */
function Chips({ label, hint, items, onChange }: { label: string; hint: string; items: string[]; onChange: (next: string[]) => void }) {
  const id = useId();
  const [text, write] = useState("");
  const add = () => {
    const next = text.split(",").map((t) => t.trim()).filter((t) => t && !items.includes(t));
    if (next.length) onChange([...items, ...next]);
    write("");
  };
  return (
    <div className="no-chips">
      <label htmlFor={id}>{label}</label>
      {items.length > 0 && (
        <ul aria-label={label}>
          {items.map((t) => (
            <li key={t} className="chip small">
              {t}
              <button type="button" aria-label={N.removeItem(t)} onClick={() => onChange(items.filter((x) => x !== t))}>
                <Icon name="fechar" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        value={text}
        aria-describedby={id + "-d"}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== ",") return;
          e.preventDefault();
          add();
        }}
        onBlur={add}
      />
      <span id={id + "-d"} className="dica">
        {hint}
      </span>
    </div>
  );
}

function SourceRow({ source: s, index, onChange, onRemove, invalid, describedBy }: {
  source: Source;
  index: number;
  onChange: (s: Source) => void;
  onRemove?: () => void;
  invalid: boolean;
  describedBy?: string;
}) {
  const [lines, setLines] = useState(s.lines ? `${s.lines[0]}-${s.lines[1]}` : "");
  const remove = onRemove && (
    <button type="button" onClick={onRemove} aria-label={N.removeSource(index + 1)}>
      {N.remove}
    </button>
  );
  if (settled(s))
    return (
      <li className="no-fonte">
        <span className="chip small">{sourceKindLabel(s.kind)}</span>
        <span className="no-fonte-txt">
          {sourceText(s)}
          {s.lines ? `:${s.lines[0]}-${s.lines[1]}` : ""}
        </span>
        {remove}
      </li>
    );
  const local = s.kind === "code" || (s.kind === "doc" && !!main(s) && !s.url);
  return (
    <li className="no-fonte">
      <label>
        {N.sourceKind}
        <select aria-label={N.sourceKind} value={s.kind} onChange={(e) => onChange(withMain({ kind: e.target.value }, main(s)))}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {N.kinds[k]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {N.sourceMain[s.kind]}
        <input value={main(s)} placeholder={N.sourceExample[s.kind]} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => onChange(withMain(s, e.target.value))} />
      </label>
      {local && (
        <>
          <label>
            {N.repo}
            <input value={s.repo ?? ""} placeholder="shop" onChange={(e) => onChange({ ...s, repo: e.target.value || undefined })} />
          </label>
          <label>
            {N.lines}
            <input
              value={lines}
              placeholder="10-24"
              onChange={(e) => {
                setLines(e.target.value);
                const m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(e.target.value);
                onChange({ ...s, lines: m ? [Number(m[1]), Number(m[2] ?? m[1])] : undefined });
              }}
            />
          </label>
        </>
      )}
      {remove}
    </li>
  );
}

export function NodeForm({
  project,
  id,
  fields,
  creating,
  problems = {},
  types,
  domains,
  exists,
  onChange,
  onId,
}: {
  project: string;
  /** identificador escolhido à mão; vazio usa o que sai do título */
  id: string;
  fields: Fields;
  creating: boolean;
  problems?: Problems;
  types: string[];
  domains: Domain[];
  exists: (id: string) => boolean;
  onChange: (fields: Fields) => void;
  onId: (id: string) => void;
}) {
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  // a correção é no campo: o foco vai ao primeiro com problema
  useEffect(() => {
    if (Object.keys(problems).length) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  const set = (k: string, v: string) => onChange({ ...fields, [k]: v });
  const problem = (k: string): ReactNode =>
    problems[k] && (
      <span className="erro-campo" id={`${ids}-${k}`}>
        {problems[k]}
      </span>
    );
  const bad = (k: string) => (problems[k] ? { "aria-invalid": true, "aria-describedby": `${ids}-${k}` } : {});
  const sources = list<Source>(fields.sources) ?? [];
  const setSources = (next: Source[]) => set("sources", JSON.stringify(next, null, 2));
  const generated = nodeIdOf(fields);
  const taken = creating && exists(id.trim() || generated) ? id.trim() || generated : "";
  const kinds = [...new Set([fields.type, ...types])].filter(Boolean);
  const more = !!(problems.id || problems.details);
  return (
    <div className="no-guiado" ref={root}>
      {problems.advanced && (
        <p className="erro-campo" role="alert">
          {problems.advanced}
        </p>
      )}
      <label>
        {T.sync.fields.title}
        <input aria-label={T.sync.fields.title} value={fields.title} placeholder={N.titleExample} required aria-required="true" {...bad("title")} onChange={(e) => set("title", e.target.value)} />
        {problem("title")}
      </label>
      {taken && (
        <p className="dica">
          {N.taken} <a href={nodeHref(project, taken)}>{N.openTaken}</a>
        </p>
      )}
      <label>
        {T.sync.fields.summary}
        <textarea aria-label={T.sync.fields.summary} rows={3} value={fields.summary} placeholder={N.summaryExample} aria-required="true" {...bad("summary")} onChange={(e) => set("summary", e.target.value)} />
        {problem("summary")}
      </label>
      <fieldset className="no-fontes">
        <legend>{T.sync.fields.sources}</legend>
        <p className="dica">{N.sourcesHint}</p>
        <ul>
          {sources.map((s, i) => (
            <SourceRow
              key={i}
              index={i}
              source={s}
              invalid={!!problems.sources && !settled(s) && !main(s).trim()}
              describedBy={problems.sources ? `${ids}-sources` : undefined}
              onChange={(next) => setSources(sources.map((x, k) => (k === i ? next : x)))}
              onRemove={sources.length > 1 || !creating ? () => setSources(sources.filter((_, k) => k !== i)) : undefined}
            />
          ))}
        </ul>
        {problem("sources")}
        <button type="button" onClick={() => setSources([...sources, { kind: "conversation", reference: "" }])}>
          <Icon name="mais" /> {N.addSource}
        </button>
      </fieldset>
      <div className="no-par">
        {creating && (
          <label>
            {T.sync.fields.type}
            <select aria-label={T.sync.fields.type} value={fields.type} {...bad("type")} onChange={(e) => set("type", e.target.value)}>
              {kinds.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)}
                </option>
              ))}
            </select>
            {problem("type")}
          </label>
        )}
        <label>
          {T.sync.fields.domain}
          <select aria-label={T.sync.fields.domain} value={fields.domain} {...bad("domain")} onChange={(e) => set("domain", e.target.value)}>
            <option value="">{N.noDomain}</option>
            {fields.domain && !domains.some((d) => d.id === fields.domain) && <option value={fields.domain}>{fields.domain}</option>}
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name || d.id}
              </option>
            ))}
          </select>
          {problem("domain")}
        </label>
      </div>
      <details className="no-mais" open={more || undefined}>
        <summary>{N.more}</summary>
        <label>
          {T.sync.fields.details}
          <textarea aria-label={T.sync.fields.details} rows={4} value={fields.details} {...bad("details")} onChange={(e) => set("details", e.target.value)} />
          {problem("details")}
        </label>
        <Chips label={T.sync.fields.tags} hint={N.tagsHint} items={list<string>(fields.tags) ?? []} onChange={(v) => set("tags", JSON.stringify(v))} />
        <Chips label={T.sync.fields.aliases} hint={N.aliasesHint} items={list<string>(fields.aliases) ?? []} onChange={(v) => set("aliases", JSON.stringify(v))} />
        {creating && (
          <label>
            {T.sync.identifier}
            <input aria-label={T.sync.identifier} value={id} placeholder={generated || "concept:…"} {...bad("id")} onChange={(e) => onId(e.target.value)} />
            {problem("id")}
            <span className="dica">{N.idHint}</span>
          </label>
        )}
      </details>
      {creating && generated && !id.trim() && (
        <p className="dica no-id">
          {T.sync.identifier}: <code>{generated}</code> · {N.fromTitle}
        </p>
      )}
    </div>
  );
}

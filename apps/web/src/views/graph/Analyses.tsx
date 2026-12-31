// Análises do mapa: perguntas que o desenho sozinho não responde. Cada uma acende no mapa o que achou e explica em texto,
// num painel por vez. Nenhuma grava: relacionar, revisar e propor continuam saindo daqui como pedido ou comando.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { WhatIfResult } from "../../api";
import { askAI } from "../../components/CanvasAI";
import { Icon } from "../../components/Icon";
import { announce } from "../../components/ui";
import { requestEdit } from "../../edit";
import { WriteOnly } from "../../role";
import { fmt, relationLabel, statusLabel, typeLabel } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { bridges } from "./bridges";
import { ANALYSIS } from "./commands";
import { compass, type Side } from "./compass";
import { type Loaded, useGraph } from "./context";
import { shortLabel, usageOf } from "./model";
import { panorama } from "./communities";
import { ANALYSES, COLORS_MAX, usePref } from "./state";
import { addDays, at, daysBetween, timeline, today } from "./timeline";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
const objects = (n: number) => t(`${fmt(n)} ${n === 1 ? "objeto" : "objetos"}`, `${fmt(n)} ${n === 1 ? "object" : "objects"}`);
const LISTED = 30;
/** A telemetria guarda só o dia: nada de horas. */
const dayLabel = (day: string) => {
  const days = daysBetween(day, today());
  if (days <= 0) return t("hoje", "today");
  if (days === 1) return t("ontem", "yesterday");
  return t(`há ${fmt(days)} dias`, `${fmt(days)} days ago`);
};

// ------------------------------------------------------------------ peças comuns

function NodeList({ ids, note }: { ids: string[]; note?: (id: string) => ReactNode }) {
  const { idx, actions } = useGraph();
  const [limit, more] = useState(LISTED);
  const shown = ids.filter((id) => idx.nodes.has(id));
  return (
    <>
      <ul className="analise-lista">
        {shown.slice(0, limit).map((id) => {
          const n = idx.nodes.get(id)!;
          return (
            <li key={id}>
              <button type="button" className="link" onClick={() => actions.selectId(id, { center: true, keepMode: true })}>
                {n.title}
              </button>
              <small>{note?.(id) ?? `${typeLabel(n.type)} · ${statusLabel(idx.status.get(id) ?? "active")}`}</small>
            </li>
          );
        })}
      </ul>
      {shown.length > limit && (
        <button type="button" onClick={() => more(limit + LISTED)}>
          {t(`Mostrar mais (${fmt(shown.length - limit)})`, `Show more (${fmt(shown.length - limit)})`)}
        </button>
      )}
    </>
  );
}

/** Levar uma resposta para o recorte, de onde saem as ações em lote. */
function TakeButton({ ids }: { ids: string[] }) {
  const { basket, actions } = useGraph();
  if (!ids.length) return null;
  return (
    <button
      type="button"
      onClick={() => {
        actions.setAnalysis("");
        basket.setPicked([...new Set([...basket.picked, ...ids])]);
      }}
    >
      + {t("Levar ao recorte", "Add to selection")}
    </button>
  );
}

function Waiting({ of, children }: { of: Loaded<unknown>; children: ReactNode }) {
  if (of.error) {
    return (
      <p className="erro" role="alert">
        {t("Não foi possível ler: ", "Could not read: ")}
        {of.error.message}
      </p>
    );
  }
  if (of.data === undefined) return <p role="status">{t("Lendo…", "Reading…")}</p>;
  return <>{children}</>;
}

// ------------------------------------------------------------------ barra lateral

export function AnalysesMenu() {
  const { state, actions } = useGraph();
  return (
      <nav className="modos" aria-label={t("Análises", "Analyses")}>
        {ANALYSES.map((id) => (
          <button
            key={id}
            type="button"
            title={ANALYSIS[id].hint}
            aria-pressed={state.analysis === id}
            onClick={() => (state.analysis === id ? actions.setAnalysis("") : actions.openAnalysis(id))}
          >
            <Icon name={ANALYSIS[id].icon} />
            <span>{ANALYSIS[id].label}</span>
          </button>
        ))}
      </nav>
  );
}

/** Alcance do mapa: inteiro ou em volta da seleção, com ou sem os nós que dominam o desenho. */
export function Reach() {
  const { state, idx, actions, analysis } = useGraph();
  const { giants } = analysis;
  const hasNode = idx.nodes.has(state.sel) || !!analysis.local;
  const hidden = giants.length > 0 && giants.every((id) => state.out.includes(id));
  const names = giants.map((id) => idx.nodes.get(id)!.title);
  return (
    <div className="alcance">
      <div className="linha-ctl">
        <span id="g-alcance">{t("Vizinhança", "Neighborhood")}</span>
        <div className="segmentado" role="radiogroup" aria-labelledby="g-alcance" aria-describedby="g-alcance-dica">
          {[0, 1, 2, 3].map((hops) => (
            <label key={hops}>
              <input type="radio" name="g-alcance" checked={state.local === hops} disabled={!hasNode && hops > 0} onChange={() => actions.setLocal(hops)} />
              {hops || t("Tudo", "All")}
            </label>
          ))}
        </div>
      </div>
      <p id="g-alcance-dica" className="dica-lente">
        {hasNode
          ? t("Só o que está a 1, 2 ou 3 relações do objeto selecionado.", "Only what is 1, 2 or 3 relations away from the selected object.")
          : t("Selecione um objeto para ver só a vizinhança dele.", "Select an object to see only its neighborhood.")}
      </p>
      {giants.length > 0 && (
        <>
          <label className="linha-ctl">
            <span>{t("Sem os nós dominantes", "Without dominant nodes")}</span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={hidden}
              onChange={(e) => actions.setOut(e.target.checked ? [...new Set([...state.out, ...giants])] : state.out.filter((id) => !giants.includes(id)))}
            />
          </label>
          <p className="dica-lente">
            {t("Concentram as ligações e escondem o resto: ", "They hold most links and hide the rest: ")}
            {names.slice(0, 3).join(", ")}
            {names.length > 3 && t(` e mais ${names.length - 3}`, ` and ${names.length - 3} more`)}.
          </p>
        </>
      )}
    </div>
  );
}

/** Buscas que ganham cor: a mesma frase que vale em Perguntar ao mapa vale aqui. */
export function ColorSearches() {
  const { analysis, state, actions } = useGraph();
  const [term, type] = useState("");
  const add = () => {
    const next = term.trim();
    if (next && !state.colors.includes(next)) actions.setColors([...state.colors, next].slice(0, COLORS_MAX));
    type("");
  };
  return (
    <>
      <p className="dica-lente">
        {t("Cada busca pinta os objetos que casam. Vale palavra ou frase, como “decisões vencidas”.", "Each search colors the objects that match. Use a word or a phrase, such as “expired decisions”.")}
      </p>
      {analysis.colors.length > 0 && (
        <ul className="canvases-lista cores-busca">
          {analysis.colors.map((c) => (
            <li key={c.term}>
              <span className="amostra" style={{ background: `var(${c.token})` }} aria-hidden="true" />
              <span className="rot">{c.term}</span>
              <span className="n">{fmt(c.count)}</span>
              <button type="button" className="icone fantasma" aria-label={t("Tirar a cor de ", "Remove color from ") + c.term} onClick={() => actions.setColors(state.colors.filter((x) => x !== c.term))}>
                <Icon name="fechar" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.colors.length < COLORS_MAX ? (
        <form
          className="guardar-visao"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input type="text" value={term} maxLength={80} onChange={(e) => type(e.target.value)} placeholder={t("palavra ou frase…", "word or phrase…")} aria-label={t("Busca a colorir", "Search to color")} />
          <button type="submit" disabled={!term.trim()}>
            {t("Colorir", "Color")}
          </button>
        </form>
      ) : (
        <p className="dica-lente">{t(`Até ${COLORS_MAX} buscas por vez.`, `Up to ${COLORS_MAX} searches at a time.`)}</p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ painel do palco

export function AnalysisPanel() {
  const { state, actions } = useGraph();
  const box = useRef<HTMLElement>(null);
  const id = state.analysis;
  const panel = id && id !== "tempo" ? id : null;
  useEffect(() => {
    if (panel) (box.current?.querySelector<HTMLElement>("input[data-inicio]") ?? box.current)?.focus({ preventScroll: true });
  }, [panel]);
  if (!panel || state.list) return null;
  const { label } = ANALYSIS[panel];
  return (
    <section
      ref={box}
      className="invest-tools analise"
      data-analise={panel}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        actions.setAnalysis("");
      }}
    >
      <header>
        <h2>{label}</h2>
        <button type="button" className="icone fantasma" aria-label={t("Fechar análise", "Close analysis")} onClick={() => actions.setAnalysis("")}>
          <Icon name="fechar" />
        </button>
      </header>
      {panel === "pergunta" && <AskPanel />}
      {panel === "rastro" && <TrailPanel />}
      {panel === "pontes" && <BridgesPanel />}
      {panel === "ese" && <WhatIfOnMap />}
    </section>
  );
}

const EXAMPLES = [
  t("decisões vencidas", "expired decisions"),
  t("serviços sem fonte", "services without sources"),
  t("criados nos últimos 7 dias", "created in the last 7 days"),
  t("ninguém leu", "never read"),
];

function AskPanel() {
  const { state, analysis, actions, project, idx } = useGraph();
  const [text, type] = useState(state.ask);
  useEffect(() => type(state.ask), [state.ask]);
  const { answer } = analysis;
  const selected = idx.nodes.get(state.sel);
  const examples = selected ? [t(`ligados a ${selected.title}`, `linked to ${selected.title}`), ...EXAMPLES.slice(0, 3)] : EXAMPLES;
  return (
    <>
      <form
        className="analise-pergunta"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) actions.ask(text);
        }}
      >
        <input data-inicio type="search" value={text} maxLength={200} onChange={(e) => type(e.target.value)} placeholder={t("decisões vencidas ligadas ao gateway", "expired decisions linked to the gateway")} aria-label={t("Pergunta ao mapa", "Question to the map")} />
        <button type="submit" className="primario" disabled={!text.trim()}>
          {t("Perguntar", "Ask")}
        </button>
      </form>
      {!answer && (
        <div className="analise-exemplos">
          <p>{t("Experimente:", "Try:")}</p>
          {examples.map((e) => (
            <button key={e} type="button" onClick={() => actions.ask(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      {answer && (
        <>
          <p role="status">
            <strong>{answer.understood.length ? objects(answer.ids.length) : t("Não entendi a pergunta.", "I did not understand the question.")}</strong>
            {analysis.beyond > 0 && t(` · ${fmt(analysis.beyond)} não couberam no mapa`, ` · ${fmt(analysis.beyond)} did not fit on the map`)}
          </p>
          {answer.understood.length > 0 && (
            <ul className="analise-entendi" aria-label={t("O que entendi", "What I understood")}>
              {answer.understood.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          )}
          {!answer.ids.length && answer.understood.length > 1 && <p className="analise-fora">{t("Nada atende a tudo isso junto. Tire uma condição e pergunte de novo.", "Nothing meets all of this together. Drop a condition and ask again.")}</p>}
          {answer.ignored.length > 0 && (
            <p className="analise-fora">
              {t("Ficou de fora: ", "Left out: ")}
              {answer.ignored.join(", ")}
            </p>
          )}
          <div className="invest-actions">
            <TakeButton ids={answer.ids} />
            {answer.ids.length > 0 && !state.colors.includes(state.ask) && state.colors.length < COLORS_MAX && (
              <button type="button" onClick={() => actions.setColors([...state.colors, state.ask])}>
                {t("Manter colorido", "Keep colored")}
              </button>
            )}
            <button type="button" aria-haspopup="dialog" onClick={() => askAI({ project, selection: answer.ids.slice(0, 50), intent: "answer", initialRequest: state.ask })}>
              <span aria-hidden="true">✧ </span>
              {t("Perguntar à IA", "Ask AI")}
            </button>
          </div>
          <NodeList key={state.ask} ids={answer.ids} />
        </>
      )}
    </>
  );
}

function TrailPanel() {
  const { analysis, state, actions, idx } = useGraph();
  const { usage, session } = analysis;
  const unread = useMemo(() => (usage.data ? idx.graph.nodes.filter((n) => idx.status.get(n.id) !== "obsolete" && !usageOf(idx, n.id).read).length : 0), [idx, usage.data]);
  // sem leitura nenhuma no período, "ninguém leu" diria mais da telemetria que dos itens
  const anyRead = Object.values(usage.data?.items ?? {}).some((i) => i.read);
  const mostUsed = useMemo(
    () =>
      Object.entries(usage.data?.items ?? {})
        .map(([id, i]) => ({ id, uses: (i.read ?? 0) + (i.used ?? 0) }))
        .filter((i) => i.uses && idx.nodes.has(i.id))
        .sort((a, b) => b.uses - a.uses || a.id.localeCompare(b.id))
        .slice(0, 10)
        .map((i) => i.id),
    [idx, usage.data],
  );
  const open = usage.data?.sessions.find((s) => s.session === state.session);
  const by = (s: { by?: string | null }) => s.by || t("sessão", "session");
  return (
    <Waiting of={usage}>
      {usage.data && (
        <>
          {!usage.data.telemetry && <p className="analise-fora">{t("A telemetria está desligada: só aparece o que foi escrito.", "Telemetry is off: only what was written shows up.")}</p>}
          {state.session ? (
            <>
              <button type="button" onClick={() => actions.setAnalysis("rastro")}>
                <Icon name="voltar" /> {t("Todas as sessões", "All sessions")}
              </button>
              <Waiting of={session}>
                {session.data && (
                  <>
                    <p>
                      <strong>{open ? by(open) : t("Sessão", "Session")}</strong>
                      {open?.task && ` · ${open.task}`}
                      {open && ` · ${dayLabel(open.day)}`}
                    </p>
                    <h3>
                      <span className="amostra" style={{ background: "var(--est-canvas)" }} aria-hidden="true" /> {t("Escreveu", "Wrote")} · {fmt(new Set(session.data.wrote.map((w) => w.id)).size)}
                    </h3>
                    <NodeList key={`w${state.session}`} ids={[...new Set(session.data.wrote.map((w) => w.id))]} />
                    <h3>
                      <span className="amostra" style={{ background: "var(--est-caminho)" }} aria-hidden="true" /> {t("Leu", "Read")} · {fmt(session.data.read.length)}
                    </h3>
                    <NodeList key={`r${state.session}`} ids={session.data.read} />
                    <TakeButton ids={[...new Set([...session.data.wrote.map((w) => w.id), ...session.data.read])].filter((id) => idx.nodes.has(id))} />
                    <p className="dica-lente">{t("A leitura guarda o dia, não a ordem.", "Reads keep the day, not the order.")}</p>
                  </>
                )}
              </Waiting>
            </>
          ) : (
            <>
              <p>{t(`Últimos ${usage.data.days} dias, pelas sessões dos agentes.`, `Last ${usage.data.days} days, from agent sessions.`)}</p>
              <div className="invest-actions">
                <button type="button" aria-pressed={state.filters.lens === "uso"} onClick={() => actions.setLens(state.filters.lens === "uso" ? "tipo" : "uso")}>
                  {t("Colorir pelo uso", "Color by usage")}
                </button>
                {anyRead && unread > 0 && (
                  <button type="button" onClick={() => actions.ask(t("ninguém leu", "never read"))}>
                    {t(`Ninguém leu: ${fmt(unread)}`, `Never read: ${fmt(unread)}`)}
                  </button>
                )}
              </div>
              {!anyRead && usage.data.telemetry && <p className="analise-fora">{t("Nenhuma leitura registrada no período.", "No read recorded in the period.")}</p>}
              <h3>{t("Sessões", "Sessions")}</h3>
              {usage.data.sessions.length ? (
                <ul className="analise-lista">
                  {usage.data.sessions.map((s) => (
                    <li key={s.session}>
                      <button type="button" className="link" onClick={() => actions.showSession(s.session)}>
                        {s.task || by(s)}
                      </button>
                      <small>
                        {[s.task && s.by, dayLabel(s.day), t(`leu ${fmt(s.read)}`, `read ${fmt(s.read)}`), t(`escreveu ${fmt(s.wrote)}`, `wrote ${fmt(s.wrote)}`)].filter(Boolean).join(" · ")}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("Nenhuma sessão registrada no período.", "No session recorded in the period.")}</p>
              )}
              {mostUsed.length > 0 && (
                <>
                  <h3>{t("Mais lidos e citados", "Most read and cited")}</h3>
                  <NodeList ids={mostUsed} />
                </>
              )}
              {usage.data.gaps.length > 0 && (
                <>
                  <h3>{t("Procuraram e não acharam", "Searched and not found")}</h3>
                  <ul className="analise-lista com-acao">
                    {usage.data.gaps.map((g) => (
                      <li key={g.term}>
                        <span>{g.term}</span>
                        <small>{t(`${fmt(g.searches)} ${g.searches === 1 ? "busca" : "buscas"}`, `${fmt(g.searches)} ${g.searches === 1 ? "search" : "searches"}`)}</small>
                        <WriteOnly>
                          <button type="button" onClick={() => requestEdit({ entity: "nodes", action: "create", fields: { title: g.term } })}>
                            {t("Criar nó", "Create node")}
                          </button>
                        </WriteOnly>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </>
      )}
    </Waiting>
  );
}

function BridgesPanel() {
  const { idx, view, analysis, project, partial } = useGraph();
  const [dismissed, dismiss] = usePref<string[]>(`pontes-dispensadas:${project}`, []);
  const all = useMemo(() => (partial ? [] : bridges(idx, panorama(idx, view))), [idx, view, partial]);
  const list = all.filter((b) => !dismissed.includes(b.id));
  const title = (id: string) => idx.nodes.get(id)?.title ?? id;
  if (partial) return <p role="status">{t("O mapa ainda está carregando.", "The map is still loading.")}</p>;
  return (
    <>
      <p>{t("Grupos que usam as mesmas palavras e quase não se ligam. É um palpite: confira antes de relacionar.", "Groups that use the same words and barely connect. It is a guess: check before linking.")}</p>
      {!list.length && <p role="status">{t("Nenhum par parecido sem ligação nesta visão.", "No similar unlinked pair in this view.")}</p>}
      <ul className="analise-pontes">
        {list.map((b) => {
          const on = analysis.bridge?.id === b.id;
          return (
            <li key={b.id} className={on ? "atual" : ""}>
              <strong>
                {shortLabel(b.a.title, 40)} ↔ {shortLabel(b.b.title, 40)}
              </strong>
              <small>
                {t("Em comum: ", "In common: ")}
                {b.terms.join(", ")} · {b.links ? t(`${fmt(b.links)} ${b.links === 1 ? "ligação" : "ligações"}`, `${fmt(b.links)} ${b.links === 1 ? "link" : "links"}`) : t("nenhuma ligação", "no links")}
              </small>
              <small>
                {t("Mais parecidos: ", "Most alike: ")}
                {title(b.pair.from)} · {title(b.pair.to)}
              </small>
              <div className="invest-actions">
                <button type="button" aria-pressed={on} onClick={() => analysis.setBridge(on ? null : b)}>
                  {t("Ver no mapa", "Show on map")}
                </button>
                <WriteOnly>
                  <button type="button" onClick={() => requestEdit({ entity: "edges", action: "create", fields: { from: b.pair.from, to: b.pair.to } })}>
                    {t("Relacionar…", "Link…")}
                  </button>
                </WriteOnly>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() =>
                    askAI({
                      project,
                      selection: [b.pair.from, b.pair.to],
                      intent: "answer",
                      initialRequest: t(
                        `Existe uma relação real entre “${title(b.pair.from)}” e “${title(b.pair.to)}”? Se existir, diga o tipo, o sentido e a evidência. Se não, diga por quê.`,
                        `Is there a real relation between “${title(b.pair.from)}” and “${title(b.pair.to)}”? If so, state its type, direction and evidence. If not, say why.`,
                      ),
                    })
                  }
                >
                  <span aria-hidden="true">✧ </span>
                  {t("Pedir à IA", "Ask AI")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (on) analysis.setBridge(null);
                    dismiss([...dismissed, b.id]);
                    announce(t("Sugestão dispensada neste navegador.", "Suggestion dismissed in this browser."));
                  }}
                >
                  {t("Dispensar", "Dismiss")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {dismissed.length > 0 && (
        <button type="button" className="link" onClick={() => dismiss([])}>
          {dismissed.length === 1 ? t("Mostrar a dispensada", "Show the dismissed one") : t(`Mostrar as ${fmt(dismissed.length)} dispensadas`, `Show the ${fmt(dismissed.length)} dismissed`)}
        </button>
      )}
    </>
  );
}

const GRADE: Record<string, string> = {
  direto: t("direto", "direct"),
  transitivo: t("por tabela", "indirect"),
  inferido: t("inferido", "inferred"),
};

type Consumer = WhatIfResult["consumidores"][number];

function WhatIfOnMap() {
  const { state, analysis, actions, idx, resolve } = useGraph();
  const { sim } = analysis;
  const selected = idx.nodes.get(state.sel);
  const target = state.sim ? idx.nodes.get(state.sim.id) : selected;
  if (!target) {
    return (
      <>
        <p>{t("Escolha o objeto que sairia ou mudaria.", "Pick the object that would go or change.")}</p>
        <button type="button" onClick={() => actions.pickNode(t("simular", "simulate"), (id) => actions.simulate(id, "remover"))}>
          {t("Escolher objeto…", "Pick object…")}
        </button>
      </>
    );
  }
  const r = sim.data;
  const felt = new Map((r?.consumidores ?? []).map((c) => [resolve(c.id), c]));
  // o caminho vem como requisito simulado, objeto, relação, nó, relação, nó…
  const grade = (c: Consumer) => GRADE[c.grau === "transitivo" && (c.caminho?.length ?? 6) <= 4 ? "direto" : c.grau] ?? c.grau;
  const why = (c: Consumer) => {
    const [a, type, b] = (c.caminho ?? []).slice(-3).map((x, i) => (i === 1 ? x : resolve(x)));
    const e = idx.edges.get(`${b}|${type}|${a}`) ?? idx.edges.get(`${a}|${type}|${b}`);
    return e ? `${idx.nodes.get(e.from)?.title ?? e.from} ${relationLabel(e.type)} ${idx.nodes.get(e.to)?.title ?? e.to}` : c.motivo;
  };
  return (
    <>
      <div className="segmentado" role="radiogroup" aria-label={t("O que acontece com o objeto", "What happens to the object")}>
        {(["remover", "alterar"] as const).map((op) => (
          <label key={op}>
            <input type="radio" name="g-simular" checked={state.sim?.op === op} onChange={() => actions.simulate(target.id, op)} />
            {op === "remover" ? t("Sair", "Goes") : t("Mudar", "Changes")}
          </label>
        ))}
      </div>
      <p>
        <strong>{target.title}</strong>
        {selected && selected.id !== target.id && (
          <>
            {" "}
            <button type="button" className="link" onClick={() => actions.simulate(selected.id, state.sim?.op ?? "remover")}>
              {t(`Simular ${selected.title}`, `Simulate ${selected.title}`)}
            </button>
          </>
        )}
      </p>
      {state.sim && (
        <Waiting of={sim}>
          {r && (
            <>
              <p role="status">
                {r.consumidores.length
                  ? t(`${objects(r.consumidores.length)} ${r.consumidores.length === 1 ? "sente" : "sentem"} a mudança.`, `${objects(r.consumidores.length)} would feel the change.`)
                  : t("Nenhum consumidor registrado sentiria a mudança.", "No recorded consumer would feel the change.")}
              </p>
              <NodeList
                key={target.id + state.sim.op}
                ids={[...felt.keys()]}
                note={(id) => {
                  const c = felt.get(id)!;
                  return `${grade(c)} · ${why(c)}`;
                }}
              />
              <TakeButton ids={[target.id, ...felt.keys()].filter((id) => idx.nodes.has(id))} />
              {r.requisitos.length > 0 && (
                <>
                  <h3>{t("Requisitos que o citam", "Requirements that cite it")} · {fmt(r.requisitos.length)}</h3>
                  <ul className="analise-lista">
                    {r.requisitos.map((q) => (
                      <li key={q.ref}>
                        <span>{q.nome || q.ref}</span>
                        <small>{q.ref}</small>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {r.arquivos.length > 0 && (
                <>
                  <h3>{t("Arquivos", "Files")} · {fmt(r.arquivos.length)}</h3>
                  <ul className="analise-lista">
                    {r.arquivos.slice(0, LISTED).map((f) => (
                      <li key={f.arquivo}>
                        <code>{f.arquivo}</code>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {r.lacunas.length > 0 && (
                <>
                  <h3>{t("O que não dá para saber", "What cannot be known")}</h3>
                  <ul className="analise-lista">
                    {r.lacunas.map((g, i) => (
                      <li key={i}>
                        <small>{g.motivo}</small>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="dica-lente">{t("Só entra o que está registrado. Nada foi gravado.", "Only what is recorded counts. Nothing was written.")}</p>
            </>
          )}
        </Waiting>
      )}
    </>
  );
}

// ------------------------------------------------------------------ mapa no tempo

const STEP_MS = 170;
const STEPS = 60;

/** Barra do tempo ao pé do palco: arrastar ou reproduzir; o resto do mapa não sai do lugar. */
export function TimeBar() {
  const { state } = useGraph();
  return (state.analysis === "tempo" || state.date) && !state.list ? <Player /> : null;
}

function Player() {
  const { engine, idx, view, state, actions, partial } = useGraph();
  const line = useMemo(() => timeline(idx, view.ids), [idx, view.ids]);
  const [day, go] = useState(state.date || line?.last || "");
  const [since, mark] = useState<string>();
  const [playing, play] = useState(false);
  // Voltar do navegador, link colado ou outra tela mudou a data
  useEffect(() => {
    if (state.date) go(state.date);
  }, [state.date]);
  const now = line && day ? (day > line.last ? line.last : day < line.first ? line.first : day) : "";
  const frame = useMemo(() => (now ? at(idx, view, now, since) : null), [idx, view, now, since]);
  useEffect(() => {
    engine?.showOnly(frame?.absent ?? new Set(), frame?.recent ?? new Set());
  }, [engine, frame]);
  useEffect(() => () => engine?.showOnly(new Set(), new Set()), [engine]);
  useEffect(() => {
    if (!playing || !line) return;
    if (now >= line.last) {
      play(false);
      mark(undefined);
      actions.setDate("");
      return;
    }
    const timer = setTimeout(() => {
      const next = addDays(now, Math.max(1, Math.ceil(daysBetween(line.first, line.last) / STEPS)));
      mark(now);
      go(next > line.last ? line.last : next);
    }, STEP_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, now, line]);
  if (!line || !frame) return null;
  const span = Math.max(1, daysBetween(line.first, line.last));
  const shown = new Date(`${now}T12:00:00Z`).toLocaleDateString(browserLocale(), { day: "numeric", month: "short", year: "numeric" });
  const text = t(`${fmt(frame.shown)} de ${fmt(view.ids.length)} objetos`, `${fmt(frame.shown)} of ${fmt(view.ids.length)} objects`);
  const commit = () => actions.setDate(now === line.last ? "" : now);
  return (
    <section className="barra-tempo" aria-label={ANALYSIS.tempo.label} data-dia={now}>
      <button
        type="button"
        className="primario"
        disabled={partial}
        onClick={() => {
          if (playing) {
            play(false);
            mark(undefined);
            commit();
            return;
          }
          if (now >= line.last) go(line.first);
          mark(undefined);
          play(true);
        }}
      >
        {playing ? t("Pausar", "Pause") : t("Reproduzir", "Play")}
      </button>
      <input
        type="range"
        min={0}
        max={span}
        value={daysBetween(line.first, now)}
        aria-label={t("Data do mapa", "Map date")}
        aria-valuetext={`${shown}, ${text}`}
        onChange={(e) => {
          play(false);
          mark(undefined);
          go(addDays(line.first, Number(e.target.value)));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <span className="barra-tempo-dia">
        <strong>{shown}</strong> <span aria-live={playing ? "off" : "polite"}>{text}</span>
      </span>
      <button
        type="button"
        className="icone fantasma"
        aria-label={t("Sair do mapa no tempo", "Leave the map over time")}
        onClick={() => {
          actions.setDate("");
          if (state.analysis === "tempo") actions.setAnalysis("");
        }}
      >
        <Icon name="fechar" />
      </button>
      <small>
        {t("Pela data de criação e pela validade de cada item. Texto e situação são os de hoje; o que foi removido não aparece.", "By each item's creation date and validity. Text and status are today's; what was removed does not show.")}
      </small>
    </section>
  );
}

// ------------------------------------------------------------------ bússola e o que saiu do mapa

const SIDE: Record<Side, string> = {
  norte: t("De onde vem", "Where it comes from"),
  sul: t("O que depende dele", "What depends on it"),
  oeste: t("O que o sustenta", "What supports it"),
  leste: t("Partes e relacionados", "Parts and related"),
};

/** Nomes das quatro regiões, no plano do mapa. */
export function CompassLabels() {
  const { engine, idx, view, state, analysis } = useGraph();
  const box = useRef<HTMLDivElement>(null);
  const { local } = analysis;
  const regions = useMemo(() => (local && state.layout === "bussola" ? compass(idx, view, local.root, 1 + (state.rep - 1) * 0.45).regions : []), [idx, view, local, state.layout, state.rep]);
  useEffect(() => {
    if (!engine || !regions.length) return;
    const place = () => {
      const { pan, zoom } = engine.camera();
      [...(box.current?.children ?? [])].forEach((el, i) => {
        const r = regions[i];
        const [x, half, width] = [r.x * zoom + pan.x, (el as HTMLElement).offsetWidth / 2 + 6, box.current!.clientWidth];
        // perto da borda o nome encosta nela em vez de sair cortado
        const kept = x > 0 && x < width ? Math.max(half, Math.min(width - half, x)) : x;
        (el as HTMLElement).style.transform = `translate(${Math.round(kept)}px, ${Math.round(r.y * zoom + pan.y)}px) translate(-50%, -50%)`;
      });
    };
    place();
    return engine.onViewport(place);
  }, [engine, regions]);
  if (!regions.length || state.list) return null;
  return (
    <div ref={box} className="bussola-nomes" role="group" aria-label={t("Regiões da bússola", "Compass regions")}>
      {regions.map((r) => (
        <span key={r.side} data-lado={r.side}>
          {SIDE[r.side]} · {fmt(r.count)}
        </span>
      ))}
    </div>
  );
}

/** Diz o que não está à vista por escolha da pessoa, com a saída ao lado. */
export function ReachNotice() {
  const { state, idx, view, analysis, actions } = useGraph();
  const { local } = analysis;
  const { out, orphans } = view.vis;
  if (local) {
    const title = idx.nodes.get(local.root)?.title ?? local.root;
    return (
      <p className="nota-alcance" role="note">
        {t(`Só a vizinhança de ${title}, até ${local.hops} ${local.hops === 1 ? "relação" : "relações"}.`, `Only the neighborhood of ${title}, up to ${local.hops} ${local.hops === 1 ? "relation" : "relations"}.`)}{" "}
        <button type="button" className="link" onClick={() => actions.setLocal(0)}>
          {t("Ver o mapa inteiro", "See the whole map")}
        </button>
      </p>
    );
  }
  if (state.layout === "bussola") {
    return (
      <p className="nota-alcance" role="note">
        {t("A bússola se abre em volta de um objeto: selecione um.", "The compass opens around an object: select one.")}
      </p>
    );
  }
  if (!out.size) return null;
  const names = [...out].slice(0, 3).map((id) => idx.nodes.get(id)!.title);
  return (
    <p className="nota-alcance" role="note" data-fora={out.size} data-orfaos={orphans.size}>
      {t("Fora do mapa: ", "Off the map: ")}
      {names.join(", ")}
      {out.size > 3 && t(` e mais ${fmt(out.size - 3)}`, ` and ${fmt(out.size - 3)} more`)}
      {orphans.size > 0 && t(`, com ${objects(orphans.size)} que só se ligavam a isso`, `, with ${objects(orphans.size)} linked only to that`)}.{" "}
      <button type="button" className="link" onClick={() => actions.setOut([])}>
        {t("Devolver", "Bring back")}
      </button>
    </p>
  );
}

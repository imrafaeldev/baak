import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { browserLocale } from "../../i18n/locale";
import { relationLabel } from "../../i18n";
import { CanvasAI } from "../../components/CanvasAI";
import { key } from "../../snapshots";
import type { GraphIndex } from "./model";
import { BatchActions } from "./BatchActions";
import { useGraph } from "./context";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
type Mark = { title: string; content: string; x?: number; y?: number };
type Baseline = { revision: number; entries: [string, Mark][] };
type Point = { x: number; y: number };

export function inside(p: Point, path: Point[]) {
  let hit = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const a = path[i],
      b = path[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function entries(idx: GraphIndex) {
  const result = new Map<string, Mark>();
  for (const n of idx.nodes.values())
    result.set(n.id, {
      title: n.title,
      content: JSON.stringify([n.title, n.summary, n.details, n.domain, n.tags, idx.status.get(n.id), n.sources]),
    });
  for (const e of idx.edges.values())
    result.set(e.id, {
      title: [idx.nodes.get(e.from)?.title, relationLabel(e.type), idx.nodes.get(e.to)?.title].join(" → "),
      content: JSON.stringify([e.description, e.proximity, e.sources, idx.status.get(e.id)]),
    });
  return result;
}
function readBase(k: string): Baseline | undefined {
  try {
    const b = JSON.parse(sessionStorage.getItem(k) || "null");
    if (
      Array.isArray(b?.entries) &&
      b.entries.every((r: unknown) => Array.isArray(r) && typeof r[0] === "string" && typeof r[1]?.title === "string")
    )
      return b;
  } catch {
    /* no tab storage */
  }
}

export function Investigation() {
  const { project, engine, idx, state, view, actions, basket, partial } = useGraph();
  const { picked, setPicked, expanded, setExpanded } = basket;
  const [open, toggle] = useState(picked.length > 0);
  const [lasso, draw] = useState(false);
  const [path, trace] = useState<Point[]>([]);
  const [diff, compare] = useState(false);
  const [error, fail] = useState("");
  const storage = "baak:graph-base:" + key(project);
  const [base, save] = useState(() => readBase(storage));
  const [limit, more] = useState(20);
  const ghost = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (picked.length && !state.list) toggle(true);
  }, [picked]);
  // o painel de uma análise ocupa o mesmo lugar: um de cada vez
  const covered = !!state.analysis && state.analysis !== "tempo" && !state.list;
  const selected = idx.nodes.get(state.sel);
  const chosen = idx.edges.get(state.sel);
  const ids = chosen ? [chosen.from, chosen.to] : selected ? [selected.id] : [];
  const visible = useMemo(() => new Set(view.ids), [view.ids]);
  const taken = useMemo(() => new Set(picked), [picked]);
  const edges = useMemo(
    () => (picked.length ? idx.graph.edges.filter((e) => taken.has(e.from) && taken.has(e.to)) : []),
    [idx, taken, picked],
  );
  const [omit, exclude] = useState<string[]>([]);
  const changes = useMemo(() => {
    if (!base || !diff || partial) return [];
    const old = new Map(base.entries),
      now = entries(idx);
    return [...new Set([...old.keys(), ...now.keys()])].flatMap((id) => {
      const before = old.get(id),
        after = now.get(id);
      return before?.content === after?.content
        ? []
        : [{ id, mark: after ?? before!, kind: !before ? "+" : !after ? "−" : "Δ" }];
    });
  }, [base, diff, idx, partial]);
  const adjacent = new Map<string, Set<string>>();
  if (open && selected)
    for (const e of idx.edgesOf.get(selected.id) ?? []) {
      const out = e.from === selected.id,
        other = out ? e.to : e.from;
      if (visible.has(other)) continue;
      const name = (out ? "→ " : "← ") + relationLabel(e.type);
      if (!adjacent.has(name)) adjacent.set(name, new Set());
      adjacent.get(name)!.add(other);
    }
  useEffect(() => {
    if (!engine) return;
    engine.markInvestigation(picked, changes);
    return () => engine.markInvestigation([], []);
  }, [engine, picked, changes, view]);
  useEffect(() => {
    if (!engine || !diff) return;
    const move = () => {
      const el = ghost.current;
      if (!el) return;
      const { pan, zoom } = engine.camera();
      el.setAttribute("transform", "translate(" + pan.x + " " + pan.y + ") scale(" + zoom + ")");
    };
    move();
    return engine.onViewport(move);
  }, [engine, diff, changes]);
  useEffect(() => {
    if (state.list) draw(false);
  }, [state.list]);
  function point(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function capture() {
    const marks = entries(idx);
    for (const [id, pos] of engine?.coordinates() ?? []) Object.assign(marks.get(id) ?? {}, pos);
    const snapshot = { revision: idx.graph.revision, entries: Array.from(marks) };
    try {
      sessionStorage.setItem(storage, JSON.stringify(snapshot));
      save(snapshot);
      fail("");
      compare(true);
    } catch {
      fail(t("Espaço insuficiente nesta aba.", "Insufficient tab storage."));
    }
  }
  const add = (next: string[]) => setPicked([...new Set([...picked, ...next])]);
  const hidden = picked.filter((id) => !visible.has(id)).length;
  const label = t("Recorte", "Selection");
  return (
    <>
      <button
        type="button"
        className="invest-open"
        aria-expanded={open && !covered}
        onClick={() => {
          if (covered) actions.setAnalysis("");
          toggle(covered || !open);
          draw(false);
          if (open && !covered) compare(false);
        }}
      >
        {label}
        {picked.length ? " · " + picked.length : ""}
      </button>
      {open && !covered && (
        <section className="invest-tools" aria-label={label}>
          <div className="invest-actions">
            {!state.list && (
              <button
                aria-pressed={lasso}
                onClick={() => {
                  draw(!lasso);
                  trace([]);
                }}
              >
                {t("Laço", "Lasso")}
              </button>
            )}
            {ids.length > 0 && <button onClick={() => add(ids)}>{t("Adicionar foco", "Add focus")}</button>}
            <button aria-pressed={diff} onClick={() => compare(!diff)}>
              {t("Comparar", "Compare")}
            </button>
            <button
              onClick={() => {
                toggle(false);
                draw(false);
                compare(false);
              }}
            >
              {t("Recolher", "Collapse")}
            </button>
          </div>
          {lasso && (
            <p>
              {t(
                "Contorne os nós no mapa. Na lista, marque as caixas.",
                "Draw around nodes on the map or use list checkboxes.",
              )}
            </p>
          )}
          {partial && <p>{t("Carregamento parcial", "Partial coverage")}</p>}
          {adjacent.size > 0 && (
            <details>
              <summary>{t("Expandir vizinhos", "Expand neighbours")}</summary>
              {[...adjacent].map(([name, next]) => (
                <button key={name} onClick={() => setExpanded([...new Set([...expanded, ...[...next].slice(0, 20)])])}>
                  {name} · +{Math.min(next.size, 20)} / {next.size}
                </button>
              ))}
            </details>
          )}
          {expanded.length > 0 && (
            <button onClick={() => setExpanded([])}>{t("Desfazer expansão", "Undo expansion")}</button>
          )}
          {picked.length > 50 && (
            <p>
              {t(
                "A seleção acima de 50 objetos fica apenas nesta tela. Use o agente via MCP.",
                "Selections over 50 stay on this screen. Use the MCP agent.",
              )}
            </p>
          )}
          {picked.length > 0 ? (
            <>
              <p role="status">
                {picked.length} {t("objetos", "objects")} · {hidden} {t("fora da visão", "outside view")} ·{" "}
                {edges.filter((e) => !omit.includes(e.id)).length} {t("relações", "relations")}
              </p>
              <ul>
                {picked.map((id) => (
                  <li key={id}>
                    <button className="link" onClick={() => actions.selectId(id)}>
                      {idx.nodes.get(id)?.title ?? id}
                    </button>
                    <button
                      aria-label={t("Remover ", "Remove ") + id}
                      onClick={() => setPicked(picked.filter((x) => x !== id))}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              {edges.length > 0 && (
                <details>
                  <summary>{t("Relações incluídas", "Included relations")}</summary>
                  {edges.map((e) => (
                    <label key={e.id}>
                      <input
                        type="checkbox"
                        checked={!omit.includes(e.id)}
                        onChange={() => exclude(omit.includes(e.id) ? omit.filter((v) => v !== e.id) : [...omit, e.id])}
                      />
                      {idx.nodes.get(e.from)?.title} → {relationLabel(e.type)} → {idx.nodes.get(e.to)?.title}
                    </label>
                  ))}
                </details>
              )}
              <CanvasAI
                project={project}
                selection={picked}
                contextText={t(
                  "Considere somente as relações incluídas no pedido.",
                  "Use only the included relations.",
                )}
                edges={edges.filter((e) => !omit.includes(e.id))}
              />
              <BatchActions ids={picked} />
              <button
                onClick={() => {
                  setPicked([]);
                  exclude([]);
                }}
              >
                {t("Limpar", "Clear")}
              </button>
            </>
          ) : (
            <p>
              {t(
                "Selecione um objeto, use o laço ou marque itens na Lista.",
                "Focus an object, draw a lasso or check items in List.",
              )}
            </p>
          )}
          {diff && (
            <div className="invest-diff">
              <button disabled={partial} onClick={capture}>
                {t("Guardar base nesta aba", "Save baseline in this tab")} · r{idx.graph.revision}
              </button>
              {base && (
                <>
                  <button
                    onClick={() => {
                      sessionStorage.removeItem(storage);
                      save(undefined);
                    }}
                  >
                    {t("Excluir base", "Delete baseline")}
                  </button>
                  <p>
                    r{base.revision} → r{idx.graph.revision}
                  </p>
                  {!partial && (
                    <>
                      <p>
                        {["+", "Δ", "−"]
                          .map(
                            (k, i) =>
                              k +
                              " " +
                              changes.filter((c) => c.kind === k).length +
                              " " +
                              [t("novos", "added"), t("alterados", "changed"), t("removidos", "removed")][i],
                          )
                          .join(" · ")}
                      </p>
                      {changes.slice(0, limit).map((c) => (
                        <button key={c.id} disabled={c.kind === "−"} onClick={() => actions.selectId(c.id)}>
                          {c.kind} {c.mark.title}
                        </button>
                      ))}
                      {limit < changes.length && <button onClick={() => more(limit + 20)}>{t("Mais", "More")}</button>}
                    </>
                  )}
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          )}
        </section>
      )}
      {!state.list && diff && (
        <svg aria-hidden="true" className="invest-ghost">
          <g ref={ghost}>
            {changes
              .filter((c) => c.kind === "−" && c.mark.x !== undefined)
              .map((c) => (
                <g key={c.id} transform={"translate(" + c.mark.x + " " + c.mark.y + ")"}>
                  <circle r="14" />
                  <text y="30" textAnchor="middle">
                    − {c.mark.title.slice(0, 35)}
                  </text>
                </g>
              ))}
          </g>
        </svg>
      )}
      {lasso && !state.list && (
        <svg
          className="invest-lasso"
          aria-hidden="true"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            trace([point(e)]);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) trace([...path, point(e)]);
          }}
          onPointerCancel={() => {
            trace([]);
            draw(false);
          }}
          onPointerUp={() => {
            if (engine && path.length >= 3)
              add(
                view.ids.filter((id) => {
                  const b = engine.renderedBox(id);
                  return b && inside({ x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }, path);
                }),
              );
            trace([]);
            draw(false);
          }}
        >
          <polygon points={path.map((p) => p.x + "," + p.y).join(" ")} />
        </svg>
      )}
    </>
  );
}

export function BasketCheck({ id, label }: { id: string; label: string }) {
  const {
    basket: { picked, setPicked },
  } = useGraph();
  return (
    <input
      type="checkbox"
      aria-label={t("Incluir no recorte ", "Include in selection ") + label}
      checked={picked.includes(id)}
      onChange={() => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])}
    />
  );
}

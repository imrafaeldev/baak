// De longe, o mapa fala por comunidades: uma silhueta e um nome legível por grupo, no lugar de pontos sem rótulo. De
// perto, os nomes dos nós assumem. O índice ao lado de Mapa | Lista traz o mesmo conteúdo em texto, com o que levar ao
// recorte. As comunidades são calculadas na hora e nunca viram relação.
import { useEffect, useMemo, useRef, useState } from "react";
import { askAI } from "../../components/CanvasAI";
import { announce } from "../../components/ui";
import { ago, fmt, statusLabel, typeLabel } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { useGraph } from "./context";
import { digest } from "./digest";
import { domainToken } from "./engine";
import { shortLabel, STATUSES } from "./model";
import { type Community, farness, panorama, READABLE } from "./communities";
import { usePref } from "./state";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
/** menor que isso, o nome no mapa atrapalha mais do que orienta (continua no índice) */
const NAMED = 3;
const MAX_NAMES = 24;

export function usePanorama() {
  const { idx, view: current, state, mobile, community, workOnly, whole, analysis, work, savedQuery, partial } = useGraph();
  const [on, setOn] = usePref("panorama", true);
  // com só uma parte à vista, o índice segue listando todas
  const view = whole ?? current;
  const data = useMemo(() => panorama(idx, view), [idx, view]);
  // seleção, modo, canvas e agrupamento já dizem para onde olhar
  const idle = state.mode === "foco" && !state.sel && !state.canvas && !state.changes && state.group === "nenhum";
  const drawn = on && idle && !state.list && !community && !workOnly;
  // sem nada do Trabalho nesta visão, ou depois de "Ver tudo", as comunidades voltam a orientar
  const working = !!work && !work.focus.all && (!work.focus.scope || work.kept > 0);
  const highlights = state.analysis || state.q || analysis.local || working || savedQuery;
  const opening = drawn && mobile && !highlights;
  const overview = opening && view.ids.length > READABLE && data.communities.length > 1;
  // com nós ainda chegando, as comunidades devem tomar a tela: preparar o mapa agora só as atrasaria
  return { data, view, on, setOn, overview, covers: overview || (opening && partial), drawn: drawn && !overview };
}
export type Panorama = ReturnType<typeof usePanorama>;

export function PanoramaLayer({ pano }: { pano: Panorama }) {
  const { engine, idx, mobile } = useGraph();
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => pano.data.communities.filter((c) => c.members.length >= NAMED), [pano.data]);
  useEffect(() => {
    const el = canvas.current;
    const box = names.current;
    if (!engine || !el || !box || !pano.drawn) return;
    const layer = document.createElement("canvas");
    const chips = [...box.children] as HTMLElement[];
    const sizes = chips.map((c) => ({ w: c.offsetWidth, h: c.offsetHeight }));
    // caixas no plano do grafo: enquanto a câmera se move, os nomes saem delas, sem reler os nós
    let bounds: ({ x1: number; y1: number; x2: number; y2: number } | null)[] = [];
    let painted = engine.camera();
    let timer = 0;

    /** Silhuetas de todas as comunidades numa passada; cara demais para repetir a cada quadro. */
    const paint = () => {
      const camera = engine.camera();
      const { zoom } = camera;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const ctx = el.getContext("2d");
      const pen = layer.getContext("2d");
      if (!farness(zoom) || !w || !h || !ctx || !pen) return;
      const ratio = window.devicePixelRatio || 1;
      for (const c of [el, layer]) {
        c.width = Math.round(w * ratio);
        c.height = Math.round(h * ratio);
      }
      const r = Math.max(13, 46 * zoom);
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.lineCap = pen.lineJoin = "round";
      bounds = [];
      const shapes = shown.flatMap((c) => {
        const at = new Map<string, { x: number; y: number }>();
        const b = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
        for (const id of c.members) {
          const p = engine.position(id);
          if (!p) continue;
          const { x, y } = p;
          at.set(id, { x: x * zoom + camera.pan.x, y: y * zoom + camera.pan.y });
          b.x1 = Math.min(b.x1, x);
          b.y1 = Math.min(b.y1, y);
          b.x2 = Math.max(b.x2, x);
          b.y2 = Math.max(b.y2, y);
        }
        bounds.push(at.size ? b : null);
        if (!at.size) return [];
        const path = new Path2D();
        for (const p of at.values()) {
          path.moveTo(p.x, p.y);
          path.lineTo(p.x + 0.01, p.y);
        }
        for (const [from, to] of c.spine) {
          const p = at.get(from);
          const q = at.get(to);
          if (!p || !q) continue;
          path.moveTo(p.x, p.y);
          path.lineTo(q.x, q.y);
        }
        return [{ path, color: engine.colors.get(c.domain ? domainToken(idx.domains, c.domain) : "--texto-3") }];
      });
      // traço grosso pelas ligações, com a borda mais forte que o miolo
      pen.lineWidth = r * 2;
      for (const s of shapes) {
        pen.strokeStyle = s.color;
        pen.stroke(s.path);
      }
      pen.globalCompositeOperation = "destination-out";
      pen.globalAlpha = 0.62;
      pen.lineWidth = r * 2 - 2.5;
      for (const s of shapes) pen.stroke(s.path);
      ctx.globalAlpha = 0.3;
      ctx.drawImage(layer, 0, 0);
      painted = camera;
      el.style.transform = "";
    };

    /** A cada quadro: desloca a imagem pronta e reposiciona os nomes. */
    const place = () => {
      const { pan, zoom } = engine.camera();
      const far = farness(zoom);
      box.style.opacity = el.style.opacity = String(far);
      box.inert = far < 0.5;
      box.style.visibility = far ? "visible" : "hidden";
      if (!far) return;
      const k = zoom / painted.zoom;
      el.style.transform = `translate(${pan.x - painted.pan.x * k}px, ${pan.y - painted.pan.y * k}px) scale(${k})`;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const r = Math.max(13, 46 * zoom);
      // o alto do palco é dos controles: o nome de um grupo que começa ali desce para dentro dele
      const chrome = mobile ? 122 : 50;
      const taken: { x1: number; y1: number; x2: number; y2: number }[] = [];
      chips.forEach((chip, i) => {
        const b = bounds[i];
        const { w: cw, h: ch } = sizes[i];
        const left = b ? b.x1 * zoom + pan.x : 0;
        const right = b ? b.x2 * zoom + pan.x : 0;
        const x = Math.max(6, Math.min(w - cw - 6, (left + right) / 2 - cw / 2));
        const y = b ? Math.max(chrome, b.y1 * zoom + pan.y - r - ch - 2) : 0;
        const spot = { x1: x - 4, y1: y - 2, x2: x + cw + 4, y2: y + ch + 2 };
        // os maiores escolhem primeiro; o que não cabe fica só no índice
        const free =
          !!b && b.y2 * zoom + pan.y > chrome && y < h && right > 0 && left < w &&
          !taken.some((o) => o.x1 < spot.x2 && o.x2 > spot.x1 && o.y1 < spot.y2 && o.y2 > spot.y1);
        chip.style.visibility = free ? "inherit" : "hidden";
        if (!free) return;
        taken.push(spot);
        chip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      });
    };
    const redraw = () => {
      paint();
      place();
    };
    const move = () => {
      place();
      clearTimeout(timer);
      timer = window.setTimeout(redraw, 90);
    };
    redraw();
    const off = engine.onViewport(move);
    const ro = new ResizeObserver(redraw);
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      off();
      ro.disconnect();
    };
  }, [engine, idx, shown, pano.drawn, mobile]);
  if (!pano.drawn) return null;
  return (
    <>
      <canvas ref={canvas} className="pano-fundo" aria-hidden="true" />
      <div
        ref={names}
        className="pano-nomes"
        role="group"
        aria-label={t("Comunidades no mapa", "Communities on the map")}
        onWheel={(e) => engine?.stage.dispatchEvent(new WheelEvent("wheel", e.nativeEvent))}
      >
        {shown.slice(0, MAX_NAMES).map((c) => (
          <Name key={c.key} c={c} />
        ))}
      </div>
    </>
  );
}

function useApproach() {
  const { actions, engine, mobile, community } = useGraph();
  return (c: Community) => {
    // numa tela estreita, enquadrar a comunidade no meio das outras não a deixa legível
    if (mobile || community) actions.setCommunity(c.hub);
    else engine?.goTo(c.members, { fit: true, padding: 70 });
    announce(t(`Comunidade ${c.title}, ${c.members.length} objetos`, `Community ${c.title}, ${c.members.length} objects`));
  };
}
export const reviewText = (n: number) => t(`${n} a revisar`, `${n} to review`);

function Name({ c }: { c: Community }) {
  const approach = useApproach();
  return (
    <button type="button" className="pano-nome" title={c.title} onClick={() => approach(c)}>
      <span>{shortLabel(c.title, 34)}</span>
      <small>
        {c.members.length}
        {c.review > 0 && <i> · {reviewText(c.review)}</i>}
      </small>
    </button>
  );
}

/** Do que a comunidade trata, contado na hora em que se abre; a explicação em texto é pedida à parte. */
function Digest({ c, within, onSelect }: { c: Community; within: string[]; onSelect: () => void }) {
  const { idx, project, actions } = useGraph();
  const [open, toggle] = useState(false);
  const d = useMemo(() => (open ? digest(idx, c.members, within) : null), [open, idx, c, within]);
  return (
    <details className="pano-resumo" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary aria-label={t("Resumo de ", "Summary of ") + c.title}>{t("Resumo", "Summary")}</summary>
      {d && (
        <>
          <p>{d.types.slice(0, 5).map(([type, n]) => `${fmt(n)} ${typeLabel(type)}`).join(" · ")}</p>
          <p>{STATUSES.flatMap((s) => (d.status[s] ? [`${fmt(d.status[s]!)} ${statusLabel(s)}`] : [])).join(" · ")}</p>
          {d.terms.length > 0 && (
            <p>
              {t("Fala de: ", "About: ")}
              {d.terms.join(", ")}
            </p>
          )}
          {d.decisions.length > 0 && (
            <p>
              {t("Decisões: ", "Decisions: ")}
              {d.decisions.map((id, i) => (
                <span key={id}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      onSelect();
                      actions.selectId(id, { center: true });
                    }}
                  >
                    {idx.nodes.get(id)?.title}
                  </button>
                </span>
              ))}
            </p>
          )}
          <p>
            {t(`${fmt(d.sources)} de ${fmt(c.members.length)} têm fonte`, `${fmt(d.sources)} of ${fmt(c.members.length)} have a source`)}
            {d.updatedAt && t(` · última mudança ${ago(d.updatedAt)}`, ` · last change ${ago(d.updatedAt)}`)}
          </p>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              onSelect();
              // o pedido leva no máximo 50 objetos: os mais ligados falam pelo grupo
              const selection = [...c.members].sort((a, b) => (idx.degree.get(b) ?? 0) - (idx.degree.get(a) ?? 0) || (a < b ? -1 : 1)).slice(0, 50);
              askAI({ project, selection, intent: "answer", initialRequest: t(`Do que trata o grupo “${c.title}”, como as partes se ligam e o que nele precisa de revisão?`, `What is the “${c.title}” group about, how do its parts connect and what in it needs review?`) });
            }}
          >
            <span aria-hidden="true">✧ </span>
            {t("Explicar com IA", "Explain with AI")}
          </button>
        </>
      )}
    </details>
  );
}

/** O panorama em texto: comunidades, com quem se ligam, e os objetos soltos. */
export function PanoramaIndex({ pano }: { pano: Panorama }) {
  const { actions, basket, idx, mobile, partial, state } = useGraph();
  const approach = useApproach();
  const root = useRef<HTMLDetailsElement>(null);
  const { communities: list, loose } = pano.data;
  if (state.list || (!list.length && !loose.length)) return null;
  const close = () => root.current?.removeAttribute("open");
  const take = (ids: string[]) => {
    basket.setPicked([...new Set([...basket.picked, ...ids])]);
    close();
  };
  return (
    <details
      ref={root}
      className="pano-indice"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !root.current?.open) return;
        e.stopPropagation();
        close();
        root.current.querySelector("summary")?.focus();
      }}
    >
      <summary>
        {t("Comunidades", "Communities")} · {list.length}
      </summary>
      <div>
        <p>
          {t(
            "Calculadas pelas ligações desta visão. Não são relações gravadas.",
            "Computed from the links in this view. They are not stored relations.",
          )}
          {partial && t(" O mapa ainda está carregando.", " The map is still loading.")}
        </p>
        <label>
          <input type="checkbox" checked={pano.on} onChange={(e) => pano.setOn(e.target.checked)} />
          {mobile ? t("Abrir o mapa por comunidades", "Open the map by communities") : t("Mostrar no mapa, de longe", "Show on the map when zoomed out")}
        </label>
        <ul>
          {list.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                className="link"
                onClick={() => {
                  close();
                  approach(c);
                }}
              >
                {c.title}
              </button>
              <small>
                {t(`${c.members.length} objetos`, `${c.members.length} objects`)}
                {c.review > 0 && ` · ${reviewText(c.review)}`}
                {c.near.length > 0 &&
                  t(" · liga-se a ", " · linked to ") + c.near.map((n) => `${shortLabel(n.title, 30)} (${n.count})`).join(", ")}
              </small>
              <button type="button" aria-label={t("Levar ao recorte: ", "Add to selection: ") + c.title} onClick={() => take(c.members)}>
                + {t("Recorte", "Selection")}
              </button>
              <Digest c={c} within={pano.view.ids} onSelect={close} />
            </li>
          ))}
        </ul>
        {loose.length > 0 && (
          <details>
            <summary>
              {t("Sem ligação nesta visão", "No links in this view")} · {loose.length}
            </summary>
            <ul>
              {loose.slice(0, 100).map((id) => (
                <li key={id}>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      close();
                      actions.selectId(id, { center: true });
                    }}
                  >
                    {idx.nodes.get(id)?.title ?? id}
                  </button>
                </li>
              ))}
            </ul>
            {loose.length > 100 && <p>{t(`Mostrando 100 de ${loose.length}. Veja todos na Lista.`, `Showing 100 of ${loose.length}. See all in List.`)}</p>}
          </details>
        )}
      </div>
    </details>
  );
}

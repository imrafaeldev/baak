// Selecionar um trecho do Canvas abre "Perguntar sobre o trecho" ao lado dele: o pedido leva a passagem, o bloco e a
// seção, sem copiar nada. Vale para mouse, toque e seleção pelo teclado.
import { type RefObject, useEffect, useState } from "react";
import type { CanvasDoc } from "../api";
import { blocksAt } from "../canvas/assistant";
import { browserLocale } from "../i18n/locale";
import { askAI } from "./CanvasAI";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
type Passage = { text: string; section?: string; block?: string; x: number; y: number };

export function PassageAsk({ project, doc, root }: { project: string; doc: CanvasDoc; root: RefObject<HTMLElement | null> }) {
  const [passage, pick] = useState<Passage>();
  useEffect(() => {
    let timer = 0;
    const look = () => {
      const s = document.getSelection();
      const text = s?.toString().replace(/\s+/g, " ").trim() ?? "";
      if (!s || s.isCollapsed || text.length < 3 || !s.rangeCount) return pick(undefined);
      const range = s.getRangeAt(0);
      const at = range.commonAncestorContainer;
      const el = at instanceof Element ? at : at.parentElement;
      const area = el?.closest(".leitura");
      if (!area || !root.current?.contains(area) || el?.closest("input, textarea, button")) return pick(undefined);
      const section = el?.closest<HTMLElement>("[data-secao]")?.dataset.secao;
      // um bloco dentro de abas ou sanfona não é alvo de revisão isolada: segue só como passagem
      const inside = el?.closest<HTMLElement>("[data-bloco]")?.dataset.bloco;
      const block = blocksAt(doc, section).find((b) => b.id === inside && ["markdown", "destaque"].includes(b.tipo))?.id;
      const r = range.getBoundingClientRect();
      const below = r.bottom + 52 < window.innerHeight;
      pick({
        text: text.slice(0, 1200),
        section,
        block,
        x: Math.max(8, Math.min(window.innerWidth - 240, r.left)),
        y: below ? r.bottom + 8 : Math.max(8, r.top - 48),
      });
    };
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(look, 180);
    };
    const hide = () => pick(undefined);
    document.addEventListener("selectionchange", later);
    window.addEventListener("scroll", hide, { passive: true, capture: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", later);
      window.removeEventListener("scroll", hide, { capture: true });
    };
  }, [doc, root]);
  if (!passage) return null;
  return (
    <div className="passagem-ia" role="group" aria-label={t("Trecho selecionado", "Selected passage")} style={{ left: passage.x, top: passage.y }}>
      <button
        type="button"
        className="botao primario"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          askAI({ project, doc, section: passage.section, block: passage.block, contextText: passage.text, intent: "answer" });
          pick(undefined);
        }}
      >
        {t("Perguntar sobre o trecho", "Ask about this passage")}
      </button>
    </div>
  );
}

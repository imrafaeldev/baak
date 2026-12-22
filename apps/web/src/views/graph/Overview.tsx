// Abertura do mapa no celular: centenas de nós não se leem em 400 px, então a tela mostra as comunidades, uma em cada
// lugar, com as ligações mais fortes entre elas. Tocar numa abre só os objetos dela; Voltar traz as comunidades.
import { useEffect, useMemo, useRef, useState } from "react";
import { fmt, typeLabel } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { arrange } from "./communities";
import { useGraph } from "./context";
import { domainToken } from "./engine";
import { lensActive, typeToken } from "./model";
import { type Panorama, reviewText } from "./Panorama";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);

export function Overview({ pano }: { pano: Panorama }) {
  const { actions, idx, partial } = useGraph();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { communities } = pano.data;
  const { placed, links } = useMemo(() => arrange(communities, size.w, size.h), [communities, size]);
  const largest = communities[0]?.members.length ?? 1;
  const rest = communities.length - placed.length;
  return (
    <div className="visao-comunidades" role="group" aria-label={t("Comunidades no mapa", "Communities on the map")}>
      <div ref={box} className="visao-mapa">
        {/* enquanto os nós chegam as comunidades ainda mudam: mostrar antes faria o mapa trocar sob o dedo */}
        {partial ? (
          <p role="status">{t("Carregando as comunidades…", "Loading communities…")}</p>
        ) : (
          size.w > 0 && (
            <>
              <svg aria-hidden="true">
                {links.map((l) => (
                  <line
                    key={`${l.from}|${l.to}`}
                    x1={placed[l.from].x}
                    y1={placed[l.from].y - 18}
                    x2={placed[l.to].x}
                    y2={placed[l.to].y - 18}
                    strokeWidth={Math.min(6, 1 + Math.log2(l.count))}
                  />
                ))}
              </svg>
              {placed.map(({ community: c, x, y }) => {
                const part = Math.sqrt(c.members.length / largest);
                const d = Math.round(24 + 30 * part);
                return (
                  <button
                    key={c.key}
                    type="button"
                    style={{ left: x, top: y, fontSize: 11 + 3 * part, "--cor": `var(${c.domain ? domainToken(idx.domains, c.domain) : "--texto-3"})` } as React.CSSProperties}
                    aria-label={`${c.title}, ${t(`${c.members.length} objetos`, `${c.members.length} objects`)}${c.review ? `, ${reviewText(c.review)}` : ""}`}
                    onClick={() => actions.setCommunity(c.hub)}
                  >
                    <b style={{ width: d, height: d }}>{fmt(c.members.length)}</b>
                    <span>{c.title}</span>
                  </button>
                );
              })}
            </>
          )
        )}
      </div>
      <div className="visao-acoes">
        {rest > 0 && !partial && (
          <button
            type="button"
            onClick={(e) => {
              const index = e.currentTarget.closest(".palco-area")?.querySelector<HTMLDetailsElement>(".pano-indice");
              if (!index) return;
              index.open = true;
              index.querySelector("summary")?.focus();
            }}
          >
            {t(`Mais ${fmt(rest)} comunidades`, `${fmt(rest)} more communities`)}
          </button>
        )}
        <button type="button" onClick={() => pano.setOn(false)}>
          {t("Ver todos os nós", "See all nodes")}
        </button>
      </div>
    </div>
  );
}

/** Que comunidade está aberta, com a volta ao lado. */
export function CommunityNotice() {
  const { actions, community, work } = useGraph();
  if (!community) return null;
  return (
    <p className="nota-alcance nota-comunidade" role="note">
      <button type="button" className="link" onClick={() => actions.setCommunity("")}>
        ← {work?.kept && !work.focus.all ? t("Trabalho", "Work item") : t("Comunidades", "Communities")}
      </button>
      <strong>{community.title}</strong>
    </p>
  );
}

/** Sem ícones no celular, as cores à vista dizem o tipo (ou o domínio) de cada nó. */
export function ColorKey() {
  const { idx, mobile, state, view } = useGraph();
  const byDomain = state.color === "dominio";
  const items = useMemo(() => {
    const count = new Map<string, number>();
    for (const id of view.ids) {
      const n = idx.nodes.get(id);
      const k = byDomain ? n?.domain : n?.type;
      if (k) count.set(k, (count.get(k) ?? 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k]) => k);
  }, [idx, view, byDomain]);
  // lente e buscas coloridas trazem a própria legenda
  if (!mobile || state.list || state.sel || state.analysis || state.date || lensActive(state.filters.lens) || state.colors.length || !items.length) return null;
  return (
    <ul className="cores-mapa" aria-label={t("Cores do mapa", "Map colors")} tabIndex={0}>
      {items.map((k) => (
        <li key={k} style={{ "--cor": `var(${byDomain ? domainToken(idx.domains, k) : typeToken(k)})` } as React.CSSProperties}>
          {byDomain ? idx.domainName(k) : typeLabel(k)}
        </li>
      ))}
    </ul>
  );
}

// Paleta do projeto (NAV-06): Ctrl+K ou o botão "Ir para…" do topo, em qualquer tela do projeto. Três grupos que
// não se misturam — "Ir para" (telas do projeto e da instalação), "Encontrar" (busca do servidor no projeto) e
// "Nesta tela" (copiar o link, voltar à origem). Nenhuma opção altera dados: só navega ou copia. No Grafo o atalho
// continua abrindo a paleta do Grafo, que tem os comandos próprios e também "Ir para".
import { requestEdit } from "../edit";
import { canWrite } from "../role";
import { graphOfCanvas } from "../canvas/return";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useQuery } from "../data";
import { T, typeLabel } from "../i18n";
import { useLayer } from "../layers";
import { contextualOrigin, currentRoute, href, navigate, nodeHref, parseHash, returnToOrigin } from "../router";
import { SCREENS } from "../screens";
import { destinations } from "./destinations";
import { Icon, type IconName } from "./Icon";
import { announce, writeClipboard } from "./ui";
import "../styles/palette.css";

interface Option {
  key: string;
  group: string;
  label: string;
  hint: string;
  icon: IconName;
  run: () => void;
}

export function ProjectPalette({ project, onClose }: { project: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const term = q.trim();
  const search = useQuery(term.length >= 2 ? ["search", project, term, "paleta-projeto"] : null, () => api.search(project, term, 8));
  useLayer("paleta-projeto", true, onClose);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const d = ref.current;
    if (d && !d.open) d.showModal();
    input.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const options = useMemo<Option[]>(() => {
    // primeiro o que dá para fazer com o que está aberto; depois os destinos
    const out: Option[] = [];
    const matches = (label: string) => !term || label.toLowerCase().includes(term.toLowerCase());
    const route = currentRoute();
    const here = (key: string, label: string, icon: IconName, run: () => void, group: string = T.palette.context) => {
      if (matches(label)) out.push({ key, group, label, hint: SCREENS[route.view]?.label ?? "", icon, run });
    };
    if (route.arg && route.view === "canvas") here("objeto:grafo", T.palette.openInGraph, "rede", () => navigate(graphOfCanvas(project, route.arg!)), T.palette.object(route.arg));
    if (route.arg && route.view === "tasks" && canWrite()) {
      here("objeto:vincular", T.palette.linkWork, "elo", () => requestEdit({ entity: "tasks", id: route.arg, action: "update", guided: true }), T.palette.object(route.arg));
    }
    const origin = contextualOrigin(project);
    if (origin) {
      const view = parseHash(origin.hash).view;
      here("voltar", T.palette.back(SCREENS[view]?.label ?? view), "voltar", () => returnToOrigin(project, href(project, route.view)));
    }
    here("copiar", T.palette.copyLink, "copiar", () => void writeClipboard(location.href).then(() => announce(T.palette.copied)));
    if (canWrite()) here("no", T.palette.newNode, "mais", () => requestEdit({ entity: "nodes", action: "create" }));
    out.push(...destinations(project, term).map((d) => ({
      key: d.key,
      group: T.palette.goTo,
      label: d.label,
      hint: d.scope,
      icon: d.icon,
      run: () => navigate(d.href),
    })));
    if (term.length >= 2) {
      out.push({
        key: "buscar",
        group: T.palette.find,
        label: T.palette.searchIn(term, project),
        hint: T.palette.scopeProject(project),
        icon: "lupa",
        run: () => navigate(href(project, "search", undefined, { q: term })),
      });
      for (const h of search.data ?? []) {
        const canvas = h.nature === "canvas";
        out.push({
          key: `achar:${h.nature}:${h.id}`,
          group: T.palette.find,
          label: h.title,
          hint: canvas ? T.palette.canvas : T.palette.node(typeLabel(h.type)),
          icon: canvas ? "documento" : "mira",
          run: () => navigate(canvas ? href(project, "canvas", h.id) : nodeHref(project, h.id)),
        });
      }
    }
    return out;
  }, [project, term, search.data]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (o: Option) => {
    onClose();
    requestAnimationFrame(() => o.run());
  };
  let lastGroup = "";
  return (
    <dialog
      ref={ref}
      className="dialogo-grafo paleta"
      aria-label={T.palette.title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="paleta-corpo">
        <div className="paleta-entrada">
          <Icon name="lupa" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="paleta-projeto-lista"
            aria-activedescendant={options[active] ? `paleta-projeto-op-${active}` : undefined}
            aria-label={T.palette.input}
            placeholder={T.palette.placeholder}
            value={q}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(options.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (options[active]) choose(options[active]);
              }
            }}
          />
        </div>
        <ul ref={list} id="paleta-projeto-lista" className="paleta-lista" role="listbox" aria-label={T.palette.results}>
          {search.loading && term.length >= 2 && <li className="muted">{T.palette.searching}</li>}
          {search.error && <li className="erro">{search.error.message}</li>}
          {!options.length && <li className="muted">{T.palette.empty}</li>}
          {options.map((o, i) => {
            const head = o.group !== lastGroup;
            lastGroup = o.group;
            return (
              <li key={o.key} role="presentation">
                {head && (
                  <div className="paleta-grupo" role="presentation">
                    {o.group}
                  </div>
                )}
                <div
                  id={`paleta-projeto-op-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === active}
                  className="paleta-item"
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => choose(o)}
                >
                  <Icon name={o.icon} />
                  <span className="rot">{o.label}</span>
                  <span className="dica">{o.hint}</span>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="paleta-rodape muted">{T.palette.hints}</p>
      </div>
    </dialog>
  );
}

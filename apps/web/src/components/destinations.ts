// Destinos de "Ir para" (NAV-06): as telas do menu do projeto, na ordem do menu, e as da instalação. Cada um diz o
// escopo (projeto ou instalação), para a paleta nunca misturar "ir para" com "encontrar" ou ações do contexto.
import { T } from "../i18n";
import { adminHref, href, projectsHref } from "../router";
import { PROJECT_MENU, SCREENS } from "../screens";
import type { IconName } from "./Icon";

export interface Destination {
  key: string;
  label: string;
  /** "projeto <nome>" ou "instalação" */
  scope: string;
  icon: IconName;
  href: string;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function destinations(project: string, term = ""): Destination[] {
  const ids = PROJECT_MENU.flatMap((e) => (typeof e === "string" ? [e] : e.screens));
  const all: Destination[] = [
    ...ids.map((id) => ({ key: `ir:${id}`, label: SCREENS[id].label, scope: T.palette.scopeProject(project), icon: SCREENS[id].icon, href: href(project, id) })),
    { key: "ir:projetos", label: T.app.allProjectsLabel, scope: T.palette.scopeInstall, icon: "mapa", href: projectsHref },
    { key: "ir:admin", label: T.nav.config, scope: T.palette.scopeInstall, icon: "engrenagem", href: adminHref },
  ];
  const f = fold(term.trim());
  return f ? all.filter((d) => fold(d.label).includes(f)) : all;
}

// Abas do grupo Trabalho (IA-03): Trabalhos, Changes, Specs vigentes e Roadmap são quatro leituras da mesma entrega.
// A mesma faixa aparece nos quatro índices e nos detalhes de Change e Spec, com os ids e endereços de sempre.
import { T } from "../i18n";
import { href } from "../router";
import { Tabs } from "./ui";

export type WorkView = "tasks" | "changes" | "specs" | "roadmap";

export function WorkTabs({ project, active }: { project: string; active: WorkView }) {
  return (
    <div className="abas-trabalho">
      <Tabs
        label={T.nav.work}
        active={active}
        items={[
          { id: "tasks", label: T.nav.tasks, href: href(project, "tasks") },
          { id: "changes", label: T.nav.changes, href: href(project, "changes") },
          { id: "specs", label: T.nav.specs, href: href(project, "specs") },
          { id: "roadmap", label: T.nav.roadmap, href: href(project, "roadmap") },
        ]}
      />
    </div>
  );
}

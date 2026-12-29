import { T } from "../i18n";
import { href } from "../router";
import { Tabs } from "./ui";

export type WorkView = "tasks" | "changes" | "specs" | "roadmap" | "reviews";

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
          { id: "reviews", label: T.nav.reviews, href: href(project, "reviews") },
          { id: "roadmap", label: T.nav.roadmap, href: href(project, "roadmap") },
        ]}
      />
    </div>
  );
}

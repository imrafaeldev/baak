import { CanvasAI } from "./CanvasAI";
import { browserLocale } from "../i18n/locale";
import { href } from "../router";
import { Icon } from "./Icon";

export function Investigate({
  project,
  ids = [],
  context,
  question,
}: {
  project: string;
  ids?: string[];
  context: string;
  question?: string;
}) {
  const nodes = [...new Set(ids.filter(Boolean))];
  const en = browserLocale() === "en-US";
  const first = nodes.slice(0, 50);
  return (
    <div className="baak-investigate">
      {first.length > 0 && (
        <a
          className="botao"
          href={href(project, "graph", undefined, { sel: first[0], recorte: JSON.stringify(first) })}
        >
          <Icon name="rede" />
          {en ? "Explore" : "Explorar"} · {nodes.length > 50 ? "50 / " + nodes.length : first.length}
        </a>
      )}
      <CanvasAI project={project} selection={nodes} contextText={context} initialRequest={question} />
    </div>
  );
}

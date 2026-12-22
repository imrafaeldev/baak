import { key } from "../snapshots";
import { currentRoute, href } from "../router";

type ReturnPoint = { id: string; section?: string; graph: string };

// Only keep a route within this tab and account. Never store prompts or generated content.
const sessionKey = (project: string) => "baak:canvas-return:" + key(project);

export function rememberCanvas(project: string, id: string, section?: string, selection?: string) {
  const route = currentRoute();
  const params = route.project === project && route.view === "graph"
    ? new URLSearchParams(route.query)
    : new URLSearchParams();
  if (selection && !params.has("sel")) params.set("sel", selection);
  params.set("c", id);
  params.delete("w");
  if (section) params.set("secao", section);
  else params.delete("secao");
  try {
    sessionStorage.setItem(sessionKey(project), JSON.stringify({ id, section, graph: params.toString() }));
  } catch { /* Private browsing can disable storage. */ }
}

export function lastCanvas(project: string): ReturnPoint | undefined {
  try {
    const point = JSON.parse(sessionStorage.getItem(sessionKey(project)) ?? "null");
    if (typeof point?.id === "string" && typeof point.graph === "string") return point;
  } catch { /* Invalid or unavailable storage. */ }
}

export function graphOfCanvas(project: string, id: string, section?: string) {
  const point = lastCanvas(project);
  const query = new URLSearchParams(point?.id === id ? point.graph : "");
  query.set("c", id);
  if (section) query.set("secao", section);
  else query.delete("secao");
  return href(project, "graph", undefined, query);
}

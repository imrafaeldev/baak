import { key } from "../snapshots";
import { currentRoute, href } from "../router";

type Camera = {zoom:number; pan:{x:number;y:number}};
type ReturnPoint = { id: string; section?: string; graph: string; camera?:Camera };

export function watchCamera(capture:()=>Camera){
 const update=(event:Event)=>{(event as CustomEvent<{camera?:Camera}>).detail.camera=capture()};
 window.addEventListener("baak:capture-camera",update);
 return ()=>window.removeEventListener("baak:capture-camera",update);
}

export function savedCamera(project:string,id:string,selection:string){
 const point=lastCanvas(project);
 if(!point||point.id!==id||(new URLSearchParams(point.graph).get("sel")??"")!==selection)return;
 const c=point.camera;
 if(c&&c.zoom>0&&[c.zoom,c.pan?.x,c.pan?.y].every(Number.isFinite))return c;
}

// Only keep a route within this tab and account. Never store prompts or generated content.
const sessionKey = (project: string) => "baak:canvas-return:" + key(project);

export function rememberCanvas(project: string, id: string, section?: string, selection?: string) {
  const route = currentRoute();
  const graph=route.project===project&&route.view==="graph";
  const previous=lastCanvas(project);
  const same=previous?.id===id;
  const params=new URLSearchParams(graph?route.query:same?previous.graph:"");
  const detail={camera:same?previous.camera:undefined};
  if(graph)window.dispatchEvent(new CustomEvent("baak:capture-camera",{detail}));
  if (selection && !params.has("sel")) params.set("sel", selection);
  params.set("c", id);
  params.delete("w");
  if (section) params.set("secao", section);
  else params.delete("secao");
  try {
    sessionStorage.setItem(sessionKey(project), JSON.stringify({ id, section, camera:detail.camera, graph: params.toString() }));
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

// Foco no Trabalho ativo (visualizador/foco-no-trabalho): o conjunto do que pertence ao Trabalho, lido uma vez por
// Trabalho e compartilhado pelas telas. `tudo=1` na URL é o "Ver tudo": a tela volta ao projeto inteiro.
import { useMemo } from "react";
import { useQuery } from "./data";
import { currentRoute, setParams, useActiveWork, useRoute } from "./router";
import { api, type WorkScope } from "./api";

export const ALL_PARAM = "tudo";

export interface WorkFocus {
  work: string;
  /** o usuário pediu o projeto inteiro (`tudo=1`) */
  all: boolean;
  scope: WorkScope | undefined;
  nodes: Set<string>;
  canvases: Set<string>;
  capabilities: Set<string>;
}

/** O Trabalho ativo e o que pertence a ele; `undefined` sem Trabalho ativo (as telas ficam como sempre). */
export function useWorkFocus(project: string | undefined): WorkFocus | undefined {
  const route = useRoute();
  const work = useActiveWork(project)?.id;
  const res = useQuery(project && work ? ["taskScope", project, work] : null, () => api.taskScope(project!, work!));
  const scope = res.data;
  const all = route.query.get(ALL_PARAM) === "1";
  return useMemo(() => {
    if (!project || !work) return undefined;
    return {
      work,
      all,
      scope,
      nodes: new Set(scope?.nodes ?? []),
      canvases: new Set(scope?.canvases ?? []),
      capabilities: new Set(scope?.capabilities ?? []),
    };
  }, [project, work, all, scope]);
}

/** Liga ou desliga o "Ver tudo" na URL da tela atual. */
export function setShowAll(on: boolean) {
  if (currentRoute().query.get(ALL_PARAM) === (on ? "1" : null)) return;
  setParams({ [ALL_PARAM]: on ? "1" : undefined });
}


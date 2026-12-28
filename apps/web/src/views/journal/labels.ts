import { fmt, natureLabel, operationLabel } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { nature, operation } from "./model";

export const locale = browserLocale();
const en = locale === "en-US";
export const L = en ? {
  subtitle: "Trace project changes and their history.",
  period: "Period", custom: "Date range", allTime: "All time", start: "Start date", end: "End date",
  apply: "Apply", datesInvalid: "Choose an end date on or after the start date.",
  summary: "Activity in the period", timeline: "Timeline", details: "Event details",
  eventCount: (n: number) => `${fmt(n)} ${n === 1 ? "event" : "events"}`,
  events: "Events", objects: "Objects", agents: "Agents", tasks: "Work items",
  search: "Search the journal", placeholder: "Title, ID, author, session or work item", filters: "Filters",
  operation: "Operation", kind: "Object type", agent: "Author", task: "Work item",
  any: "Any", clear: "Clear filters", load: "Load earlier events", loading: "Loading events…",
  shown: (n: number, total: number) => `${fmt(n)} of ${fmt(total)} events shown`,
  empty: "No activity in this period.", emptyFiltered: "No events match these filters.",
  eventMissing: "This event is outside the selected period or unavailable.",
  noSelection: "Select an event to see its details and object history.",
  topObjects: "Most changed objects", topAgents: "Most active authors",
  author: "Author", time: "Recorded at", session: "Session", fields: "Recorded changes",
  history: "Object history in this period", open: "Open object", follow: "Show only this object",
  inspect: "Inspect event", close: "Close", copy: "Copy event link", moreHistory: "More object events",
  list: "View chart data", other: "Other", retry: "Try again", back: "All journal activity",
  daily: "Activity over time", noDetails: "No field changes were recorded for this event.",
  offline: (saved: string) => `Offline copy saved ${saved}. Counts and search cover the events on this device.`,
  batch: (n: number) => `Batch of ${fmt(n)} events`,
  zone: (z: string) => `${z} time`,
} : {
  subtitle: "Investigue as mudanças e seu histórico.",
  period: "Período", custom: "Intervalo de datas", allTime: "Tudo", start: "Data inicial", end: "Data final",
  apply: "Aplicar", datesInvalid: "Escolha uma data final igual ou posterior à inicial.",
  summary: "Atividade no período", timeline: "Linha do tempo", details: "Detalhes do evento",
  eventCount: (n: number) => `${fmt(n)} ${n === 1 ? "evento" : "eventos"}`,
  events: "Eventos", objects: "Objetos", agents: "Agentes", tasks: "Trabalhos",
  search: "Buscar no Diário", placeholder: "Título, ID, autor, sessão ou Trabalho", filters: "Filtros",
  operation: "Operação", kind: "Tipo de objeto", agent: "Autor", task: "Trabalho",
  any: "Todos", clear: "Limpar filtros", load: "Carregar eventos anteriores", loading: "Carregando eventos…",
  shown: (n: number, total: number) => `${fmt(n)} de ${fmt(total)} eventos exibidos`,
  empty: "Nenhuma atividade neste período.", emptyFiltered: "Nenhum evento corresponde aos filtros.",
  eventMissing: "Este evento está fora do período selecionado ou indisponível.",
  noSelection: "Selecione um evento para ver seus detalhes e o histórico do objeto.",
  topObjects: "Objetos mais alterados", topAgents: "Autores mais ativos",
  author: "Autor", time: "Data do registro", session: "Sessão", fields: "Alterações registradas",
  history: "Histórico do objeto no período", open: "Abrir objeto", follow: "Ver só este objeto",
  inspect: "Investigar evento", close: "Fechar", copy: "Copiar link do evento", moreHistory: "Mais eventos do objeto",
  list: "Ver dados do gráfico", other: "Outras", retry: "Tentar novamente", back: "Ver todo o Diário",
  daily: "Atividade ao longo do tempo", noDetails: "O evento não registra quais campos foram alterados.",
  offline: (saved: string) => `Cópia offline salva em ${saved}. As contagens e a busca cobrem os eventos neste dispositivo.`,
  batch: (n: number) => `Lote de ${fmt(n)} eventos`,
  zone: (z: string) => `Horário de ${z}`,
};

export function opLabel(raw: string) {
  const op = operation(raw);
  if (op === "remove") return operationLabel("delete");
  if (op === "obsolete") return operationLabel("obsoletar");
  if (op === "maintenance") return operationLabel("manutencao");
  return operationLabel(op);
}

export function kindLabel(raw: string) {
  const kind = nature(raw);
  if (kind === "task") return L.task;
  if (kind === "change") return "Change";
  if (kind === "spec") return "Spec";
  return natureLabel(kind);
}

export const categoryNames: Record<string, string> = en
  ? { create: "Creations", update: "Updates", link: "Links", remove: "Removals", other: L.other }
  : { create: "Criações", update: "Atualizações", link: "Relações", remove: "Remoções", other: L.other };

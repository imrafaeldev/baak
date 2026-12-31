// Abertura contextual do editor offline (EDT-01): as telas pedem uma intenção ("Novo nó", "Relacionar a partir de A",
// "Editar este Canvas") e o editor (components/SyncCenter.tsx) abre o formulário certo, já preenchido. Sem cópia local,
// o editor explica o requisito e retoma a mesma intenção depois do download; nada entra na fila sem o envio do
// formulário, então voltar do download nunca cria duas vezes.

import { canWrite } from "./role";

export type EditAction = "create" | "update" | "delete";

export interface EditIntent {
  /** entidade do motor offline: nodes, edges, canvases, tasks… */
  entity: string;
  /** padrão: "update" quando há `id`, "create" quando não há */
  action?: EditAction;
  /** registro existente (update/delete) ou identificador sugerido (create) */
  id?: string;
  /** campos do formulário pré-preenchidos (texto, como no formulário) */
  fields?: Record<string, string>;
  /** versão que a pessoa abriu no dossiê antes de acionar o fluxo da Change */
  expected?: { revision: number; hash: string; state: string };
  /** formulário guiado em vez dos campos JSON (Canvas simples, vínculo de tarefa) */
  guided?: boolean;
}

export const EDIT_EVENT = "baak-edit";

export function requestEdit(intent: EditIntent) {
  if (!canWrite()) return;
  window.dispatchEvent(new CustomEvent<EditIntent>(EDIT_EVENT, { detail: intent }));
}

export const intentAction = (i: EditIntent): EditAction => i.action ?? (i.id ? "update" : "create");

/** Identificador a partir de um texto, como o `slugify` do baak-core: "Revisão de Fontes!" → "revisao-de-fontes". */
export const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * ID canônico de uma tarefa, como `tasks::task_id` do baak-core: "SHOP-582", "task-shop-582" e "tarefa-shop-582" são a mesma
 * tarefa "shop-582". O editor e a tela de tarefas usam este ID; os prefixos continuam aceitos na entrada (EDT-05).
 */
export function taskId(input: string) {
  const s = slug(input);
  return s.replace(/^(task|tarefa)-/, "");
}

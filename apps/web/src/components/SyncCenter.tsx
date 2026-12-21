import { useEffect, useId, useRef, useState } from "react";
import { useLayer } from "../layers";
import { changeState } from "../api";
import {
  decide,
  download,
  key,
  pendingState,
  queue,
  read,
  records,
  refreshSnapshot,
  syncProblem,
  uuid,
  type Snapshot,
  type WriteState,
} from "../snapshots";
import { draft, get } from "../replica";
import { difference, type Mutation, type Pending, type Receipt, type Row } from "../merge";
import { invalidate } from "../data";
import { EDIT_EVENT, intentAction, slug, taskId, type EditIntent } from "../edit";
import { relationLabel, T, typeLabel, when } from "../i18n";
import { href, nodeHref } from "../router";
import { CANVAS_FIELD_LABEL, CanvasForm, checkCanvas, fieldOfPath, simpleBlock, type FieldError } from "./CanvasForm";
import { additions, TaskLinkForm, type LinkKind } from "./TaskLinkForm";
import "./sync.css";

// Vocabulário visível e estável dos estados de uma escrita (EDT-04): o mesmo no indicador, na fila e nos recibos.
const STATES: Record<WriteState, { label: string; hint: string }> = {
  rascunho: { label: "Rascunho local", hint: "Só neste formulário; ainda não entrou na fila de envio." },
  fila: { label: "Aguarda envio", hint: "Guardada neste dispositivo; vai ao projeto quando houver conexão." },
  enviada: {
    label: "Enviada, aguarda confirmação",
    hint: "O servidor ainda não confirmou; não compartilhe como publicada.",
  },
  confirmada: { label: "Confirmada no projeto", hint: "O servidor aplicou; já está disponível no projeto." },
  falhou: { label: "Falhou", hint: "O servidor recusou. Corrija ou descarte a edição." },
  conflito: { label: "Conflito", hint: "Outra pessoa mudou os mesmos campos. Escolha qual versão fica." },
};
function StateTag({ state }: { state: WriteState }) {
  return (
    <span className="estado-escrita" data-estado={state}>
      {STATES[state].label}
    </span>
  );
}
const actionNames: Record<Mutation["action"], string> = { create: "criação", update: "alteração", delete: "remoção" };
const actionName = (entity: string, action: Mutation["action"]) =>
  action === "delete" ? (removal[entity]?.noun ?? actionNames.delete) : entity === "tasks" && action === "update" ? "vínculo" : actionNames[action];
/** Onde ver o registro depois de confirmado (nada quando ele deixou de existir). */
function receiptHref(project: string, r: Receipt): string | undefined {
  if (r.action === "delete" && !["nodes", "edges", "tasks", "changes", "specs"].includes(r.entity)) return;
  switch (r.entity) {
    case "nodes":
    case "edges":
      return nodeHref(project, r.entityId);
    case "canvases":
      return href(project, "canvas", r.entityId);
    case "tasks":
      return href(project, "tasks", r.entityId);
    case "changes":
    case "specs":
    case "workflow":
      return href(project, "changes", r.entityId);
  }
}
const creating: Record<string, string> = {
  nodes: "Novo nó",
  edges: "Nova relação",
  canvases: "Novo Canvas",
  tasks: "Nova tarefa",
  domains: "Novo domínio",
};
/** O que a tela pediu, em palavras (aparece enquanto falta a cópia local). */
function describe(i: EditIntent): string {
  const action = intentAction(i);
  if (action === "create") {
    const base = creating[i.entity] ?? "Criar " + (labels[i.entity] ?? i.entity).toLowerCase();
    return i.entity === "edges" && i.fields?.from ? `${base} a partir de ${i.fields.from}` : base;
  }
  if (action === "delete") return `${removal[i.entity]?.label ?? "Remover"}: ${i.id}`;
  return `${i.entity === "tasks" ? "Vincular" : "Editar"} ${(labels[i.entity] ?? i.entity).toLowerCase()}: ${i.id}`;
}
const opening: Record<string, string> = {
  canvases: "Abrir no leitor",
  tasks: "Abrir a tarefa",
  nodes: "Ver no Grafo",
  edges: "Ver no Grafo",
  changes: "Abrir a Change",
};
/** O que já está ligado à tarefa (tags `task-<id>` ou `tarefa-<id>`), para mostrar que continua ligado. */
function linkedTo(s: Snapshot, id: string): Record<LinkKind, string[]> {
  const has = (r: Row) => r.tags?.includes("task-" + id) || r.tags?.includes("tarefa-" + id);
  return {
    nodes: s.graph.nodes.filter(has).map((n) => n.id),
    canvases: s.documents.filter(has).map((c) => String(c.id)),
    specs: Object.values(s.specs).filter(has).map((c: Row) => c.capacidade),
  };
}
/** Nome legível do campo apontado por um erro do servidor. */
function fieldLabel(entity: string, path: string) {
  const field = entity === "canvases" ? fieldOfPath(path) : undefined;
  return field ? CANVAS_FIELD_LABEL[field] : (names[path] ?? path);
}
/** Resumo do indicador "Sincronização": o estado mais urgente primeiro. */
function summary(items: Pending[], draft: boolean, online: boolean, issue: string): { text: string; state?: WriteState } {
  const count: Record<string, number> = {};
  for (const p of items) count[pendingState(p)] = (count[pendingState(p)] ?? 0) + 1;
  const n = (k: WriteState, one: string, many: string) => `${count[k]} ${count[k] === 1 ? one : many}`;
  if (count.conflito) return { text: n("conflito", "em conflito", "em conflito"), state: "conflito" };
  if (count.falhou) return { text: n("falhou", "falhou", "falharam"), state: "falhou" };
  const waiting = (count.fila ?? 0) + (count.enviada ?? 0);
  if (waiting) {
    const text = count.fila
      ? n("fila", "aguarda envio", "aguardam envio")
      : n("enviada", "aguarda confirmação", "aguardam confirmação");
    return { text: (online ? "" : "Sem rede · ") + text, state: count.fila ? "fila" : "enviada" };
  }
  if (draft) return { text: STATES.rascunho.label, state: "rascunho" };
  if (issue) return { text: "Sincronização com problema" };
  return { text: "Tudo confirmado", state: "confirmada" };
}

const labels: Record<string, string> = {
  nodes: "Nó",
  edges: "Relação",
  domains: "Domínio",
  canvases: "Canvas e blocos",
  tasks: "Tarefa",
  metrics: "Métrica",
  measurements: "Medição",
  changes: "Change",
  workflow: "Fluxo de Change",
  specs: "Spec via Change",
};
// Um rótulo e um efeito por operação destrutiva (EDT-02): invalidar não é apagar, fechar e cancelar mantêm histórico.
// `noun` nomeia a operação na fila e nos recibos.
const removal: Record<string, { label: string; effect: string; noun: string }> = {
  nodes: {
    label: "Invalidar nó",
    effect: "O nó será marcado como obsoleto, sem apagar seu histórico.",
    noun: "invalidação",
  },
  edges: {
    label: "Invalidar relação",
    effect: "A relação será marcada como obsoleta, sem apagar seu histórico.",
    noun: "invalidação",
  },
  domains: {
    label: "Remover domínio",
    effect: "O domínio será retirado do vocabulário do projeto.",
    noun: "remoção",
  },
  canvases: { label: "Remover Canvas", effect: "O Canvas e suas revisões serão removidos.", noun: "remoção" },
  tasks: { label: "Fechar tarefa", effect: "A tarefa será encerrada, mantendo seu dossiê.", noun: "fechamento" },
  measurements: {
    label: "Remover medição",
    effect: "A medição selecionada será removida do nó.",
    noun: "remoção",
  },
  changes: {
    label: "Cancelar Change",
    effect: "A Change será cancelada, mantendo seu histórico.",
    noun: "cancelamento",
  },
  specs: {
    label: "Cancelar Change",
    effect: "A Change será cancelada; a especificação vigente não será alterada.",
    noun: "cancelamento",
  },
};
const templates: Record<string, Row> = {
  nodes: {
    type: "concept",
    title: "",
    summary: "",
    details: "",
    domain: "",
    tags: [],
    aliases: [],
    sources: [{ kind: "conversation", reference: "Edição no PWA" }],
  },
  edges: { from: "", type: "related-to", to: "", description: "", proximity: 0.5, sources: [] },
  domains: { name: "", description: "" },
  canvases: {
    titulo: "",
    descricao: "",
    tags: [],
    nos: [],
    blocos: [{ id: "introducao", tipo: "destaque", titulo: "Introdução" }],
  },
  tasks: { nodes: [], canvases: [], specs: [], remove: { nodes: [], canvases: [], specs: [] } },
  metrics: { name: "", unit: "ms", direction: "lower-better" },
  measurements: { metric: "", value: 0, environment: "", source: "conversation:PWA" },
  workflow: {
    command: "start",
    approvedBy: "",
    confirmation: "",
    task: "",
    status: "pendente",
    note: "",
    evidence: {},
  },
  changes: {
    contract: {
      esquema: 1,
      id: "",
      titulo: "",
      motivacao: "",
      objetivo: "",
      escopo: [],
      naoObjetivos: [],
      design: "",
      dependencias: [],
      decisoes: [],
      deltas: [],
      tarefas: [],
    },
    classifications: {},
  },
};
templates.specs = templates.changes;
const names: Record<string, string> = {
  type: "Tipo",
  title: "Título",
  summary: "Resumo",
  domain: "Domínio",
  details: "Detalhes",
  tags: "Tags",
  aliases: "Apelidos",
  sources: "Fontes",
  description: "Descrição",
  from: "Origem",
  to: "Destino",
  name: "Nome",
  titulo: "Título",
  descricao: "Descrição",
  reason: "Motivo",
  approvedBy: "Pessoa que aprovou",
  confirmation: "Confirmação expressa",
  task: "ID da tarefa",
  note: "Nota",
  evidence: "Evidência em JSON",
  contract: "Contrato",
  blocos: "Blocos",
  proximity: "Proximidade",
};
const print = (x: unknown) => JSON.stringify(x, null, 2);
type Form = {
  replace?: string;
  /** formulário guiado (Canvas simples, vínculos de tarefa) em vez dos campos JSON */
  guided?: boolean;
  entity: string;
  id: string;
  action: Mutation["action"];
  base: Row | null;
  fields: Record<string, string>;
};
/**
 * Comandos do Fluxo de Change aceitos em cada estado (os `require_state` das transições em
 * crates/baak-engine/src/changes.rs): proposta só inicia (ou registra aprovação); concluir só aparece em implementação.
 */
const WORKFLOW_COMMANDS: Record<string, string> = {
  approve: "Registrar aprovação humana",
  start: "Iniciar",
  task: "Atualizar tarefa",
  evidence: "Registrar evidência",
  verify: "Registrar verificação",
  archive: "Concluir e consolidar",
};
// três estados: aprovação e verificação são registros (não mudam o estado); concluir consolida nas specs
const WORKFLOW_STATES: Record<string, string[]> = {
  approve: ["proposta", "em-implementacao"],
  start: ["proposta"],
  task: ["em-implementacao"],
  evidence: ["em-implementacao"],
  verify: ["em-implementacao"],
  archive: ["em-implementacao"],
};
const workflowCommands = (state: unknown) => Object.keys(WORKFLOW_COMMANDS).filter((c) => WORKFLOW_STATES[c].includes(changeState(state)));
function form(entity: string, action: Form["action"], base: Row | null): Form {
  const template = templates[entity];
  const data =
    action === "delete"
      ? ["changes", "specs"].includes(entity)
        ? { reason: "" }
        : {}
      : entity === "tasks" && action === "create"
        ? {}
        : entity === "measurements"
          ? { ...template, at: new Date().toISOString() }
          : template;
  const fields = Object.fromEntries(
    Object.entries(data)
      .filter(([k]) => action !== "update" || !["from", "type", "to"].includes(k))
      .map(([k, v]) => {
        const value = base?.[k] ?? v;
        return [k, typeof value === "string" ? value : print(value)];
      }),
  );
  // o comando inicial é o primeiro que o estado do registro admite
  if (entity === "workflow" && base && !workflowCommands(base.state).includes(fields.command)) fields.command = workflowCommands(base.state)[0] ?? "";
  return { entity, id: base?.id ?? base?.node ?? "", action, base, fields };
}
function mutation(f: Form): Mutation {
  const { entity, action, fields } = f;
  const data: Row = {};
  for (const [k, v] of Object.entries(fields)) {
    const template = templates[entity][k];
    try {
      data[k] = template !== undefined && typeof template !== "string" ? JSON.parse(v) : v;
      if (Array.isArray(template) && !Array.isArray(data[k])) throw Error();
    } catch {
      throw Error("Confira o JSON de " + (names[k] ?? k));
    }
  }
  let id = f.id.trim();
  let base = f.base;
  if (entity === "edges" && action === "create") id = [data.from, data.type, data.to].join("|");
  // "tarefa-ui", "task-ui" e "UI" são a tarefa "ui": a fila e o recibo usam o ID canônico do servidor
  if (entity === "tasks" && action === "create") id = taskId(id);
  if (!id) throw Error("Informe o identificador");
  if (action !== "create" && !base) throw Error("Escolha um registro");
  // o servidor exige o motivo do cancelamento: perguntar antes da confirmação, não depois da fila
  if (action === "delete" && ["changes", "specs"].includes(entity) && !String(data.reason ?? "").trim())
    throw Error("Informe o motivo do cancelamento.");
  if (entity === "measurements" && base) {
    base = { ...base };
    delete base.node;
    if (fields.source === print(base.source)) delete data.source;
  }
  if (data.contract) data.contract.id = id;
  // a DSL recusa descrição vazia: sem texto, o campo fica de fora
  if (entity === "canvases" && typeof data.descricao === "string" && !data.descricao.trim()) delete data.descricao;
  if (entity === "nodes" && action === "create" && !data.domain) {
    delete data.domain;
    data.noDomain = true;
  }
  // campo ausente no registro e intocado no formulário não vira alteração (ex.: Canvas por seções sem `blocos`)
  if ((entity === "nodes" || entity === "canvases") && action === "update" && base)
    for (const k of Object.keys(data)) {
      if (base[k] == null && fields[k] === form(entity, action, null).fields[k]) delete data[k];
    }
  if (entity === "workflow") {
    if (base && !workflowCommands(base.state).includes(data.command))
      throw Error(`Esta ação não vale para uma Change em ${base.state}: escolha uma das ações oferecidas.`);
    const allowed: Record<string, string[]> = {
      task: ["task", "status", "note"],
      approve: ["approvedBy", "confirmation"],
      evidence: ["evidence"],
    };
    for (const k of Object.keys(data)) if (k !== "command" && !allowed[data.command]?.includes(k)) delete data[k];
    if (data.command === "approve" && (!data.approvedBy.trim() || !data.confirmation.trim()))
      throw Error("Informe a pessoa e a confirmação expressa da revisão.");
    if (
      ["archive", "approve"].includes(data.command) &&
      !confirm(
        "Confirmar " +
          (data.command === "approve" ? "aprovação" : "arquivamento") +
          " de " +
          id +
          " na revisão " +
          base?.revision +
          "?",
      )
    )
      throw Error("Operação cancelada");
  }
  const patch = action === "update" && base && entity !== "tasks" ? difference(base, data) : data;
  if (entity === "measurements" && action === "update" && fields.source?.startsWith("{") && data.source)
    patch.source = JSON.parse(fields.source);
  if (!Object.keys(patch).length && action === "update") throw Error("Nenhuma alteração");
  return { entity, entityId: id, action, patch, base, operationId: uuid(), dependencies: [] };
}

function Resolution({
  item,
  project,
  edit,
  blocked,
}: {
  item: Pending;
  project: string;
  edit: (form: Form, error?: FieldError) => void;
  blocked: boolean;
}) {
  const [choices, choose] = useState<Record<string, "local" | "remote">>({});
  const { op, remote, conflicts } = item;
  const state = pendingState(item);
  return (
    <article data-estado={state}>
      <strong>
        {labels[op.entity]} · {actionName(op.entity, op.action)} · {op.entityId}
      </strong>
      <p>
        <StateTag state={state} /> {item.error && <span>{item.error}</span>}
      </p>
      {item.field && (
        <p>
          Campo: <code>{fieldLabel(op.entity, item.field)}</code>
        </p>
      )}
      <p className="dica">
        {blocked && state === "fila" ? "Espera outra pendência desta fila que falhou." : STATES[state].hint}
      </p>
      {conflicts
        ?.filter((path) => path !== "registro")
        .map((path) => {
          const field = path.split(/[.\[]/)[0];
          return (
            <fieldset key={path}>
              <legend>{names[path] ?? path}</legend>
              <details>
                <summary>Antes</summary>
                <pre>{print(op.base?.[field])}</pre>
              </details>
              {(["local", "remote"] as const).map((side) => (
                <label key={side}>
                  <input
                    type="radio"
                    name={op.operationId + path}
                    onChange={() => choose({ ...choices, [path]: side })}
                  />
                  {side === "local" ? "Minha edição" : "Servidor"}
                  <pre>{print((side === "local" ? op.patch : remote)?.[field]) ?? "Removido"}</pre>
                </label>
              ))}
            </fieldset>
          );
        })}
      {conflicts?.includes("registro") && (
        <p>
          O registro foi criado, removido ou alterado por outra pessoa. Confira os dados antes de refazer a
          operação.
        </p>
      )}
      <details>
        <summary>Ver operação</summary>
        <pre>{print({ op, remote })}</pre>
      </details>
      {conflicts && Object.keys(choices).length === conflicts.length && (
        <button onClick={() => void decide(project, item, choices)}>Aplicar escolhas</button>
      )}
      {item.error && !item.sent && !conflicts?.length && (
        <button
          onClick={() => {
            const next = form(op.entity, op.action, op.base);
            for (const [k, v] of Object.entries(op.patch)) {
              if (k in next.fields) next.fields[k] = typeof v === "string" ? v : print(v);
            }
            const field = op.entity === "canvases" ? fieldOfPath(item.field) : undefined;
            edit(
              { ...next, id: op.entityId, replace: op.operationId, guided: op.entity === "canvases" },
              field && { field, message: item.error ?? "" },
            );
          }}
        >
          Corrigir edição
        </button>
      )}
      {!item.sent && (
        <button
          onClick={() => {
            if (confirm("Descartar esta edição local?")) void decide(project, item);
          }}
        >
          Descartar edição
        </button>
      )}
    </article>
  );
}
export function SyncCenter({ project }: { project: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // aberto/fechado acompanha o <dialog> nativo: o Voltar do aparelho fecha (o rascunho continua guardado) e o
  // navegador devolve o foco ao botão que o abriu
  const [open, setOpen] = useState(false);
  useLayer("sync", open, () => dialog.current?.close());
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const show = (focusQueue = false) => {
    if (!dialog.current?.open) dialog.current?.showModal();
    setOpen(true);
    // o indicador abre o mesmo diálogo, já na fila: não há uma segunda lista de pendências
    if (focusQueue) requestAnimationFrame(() => queueHeading.current?.focus());
  };
  const [snapshot, set] = useState<Snapshot>();
  const [message, say] = useState("");
  const [issue, problem] = useState("");
  const [online, connected] = useState(navigator.onLine);
  const [busy, wait] = useState(false);
  const [history, save] = useState<Form[]>([]);
  const [index, at] = useState(-1);
  const f = history[index];
  const update = (next: Form, error?: FieldError) => {
    setFieldError(error);
    const list = [...history.slice(0, index + 1), next].slice(-80);
    save(list);
    at(list.length - 1);
    void draft(key(project), next).catch(() => say("Falha ao guardar rascunho"));
  };
  const reset = () => {
    save([]);
    at(-1);
    void draft(key(project), null);
  };
  // criação acompanhada até o recibo do servidor: então o status oferece abrir o registro (leitor, tarefa, Grafo)
  const [follow, setFollow] = useState<string>();
  // campo do formulário guiado que precisa de correção (validação local ou erro do servidor)
  const [fieldError, setFieldError] = useState<FieldError>();
  // intenção vinda de uma tela (Novo nó, Relacionar, Editar…) à espera da cópia local
  const [intent, aim] = useState<EditIntent>();
  const begin = useRef((_: EditIntent, __: Snapshot) => {});
  begin.current = (next, s) => {
    const action = intentAction(next);
    if (action === "create") {
      const blank = form(next.entity, "create", null);
      if (next.entity === "canvases" && next.guided)
        blank.fields.blocos = print([{ id: "introducao", tipo: "markdown", texto: "" }]);
      update({ ...blank, id: next.id ?? "", fields: { ...blank.fields, ...next.fields }, guided: next.guided });
      return;
    }
    const base = records(s, next.entity).find((r) => r.id === next.id);
    if (!base) {
      say("Registro não encontrado na cópia local: " + next.id);
      return;
    }
    if (next.expected && (
      base.revision !== next.expected.revision ||
      base.hash !== next.expected.hash ||
      base.state !== next.expected.state
    )) {
      say(T.changeNext.changed);
      return;
    }
    const opened = form(next.entity, action, base);
    update({ ...opened, fields: { ...opened.fields, ...next.fields }, guided: next.guided });
  };
  useEffect(() => {
    let stopped = false;
    let stream: EventSource | undefined;
    let retry = 1000;
    let timer = 0;
    const sync = () => {
      clearTimeout(timer);
      if (stopped || document.hidden || !navigator.onLine) return;
      void refreshSnapshot(project)
        .then(
          () => {
            retry = 1000;
          },
          () => {
            retry = Math.min(30000, retry * 2);
          },
        )
        .finally(() => {
          if (!stopped) timer = window.setTimeout(sync, retry === 1000 ? 30000 : retry);
        });
    };
    const reload = async () => {
      const s = await read(project);
      if (stopped) return;
      set(s);
      if (s && !document.hidden && navigator.onLine && !stream && typeof EventSource !== "undefined") {
        stream = new EventSource("/api/projects/" + encodeURIComponent(project) + "/sync/events");
        stream.onmessage = (e) => {
          if (Number(e.data) !== s.cursor) sync();
        };
      }
    };
    const status = () => {
      connected(navigator.onLine);
      problem(syncProblem.get(key(project)) ?? "");
    };
    const refresh = () => {
      void reload();
      invalidate();
    };
    const edit = async (e: Event) => {
      const next = (e as CustomEvent<EditIntent>).detail;
      show();
      say("");
      const s = await read(project).catch(() => undefined);
      if (stopped) return;
      // sem cópia local: explica o requisito e guarda a intenção para depois do download
      if (!s) aim(next);
      else begin.current(next, s);
    };
    void get<Form>("drafts", key(project))
      .then((d) => {
        if (d && !stopped) {
          save([d]);
          at(0);
        }
      })
      .catch(() => {});
    const visibility = () => {
      if (document.hidden || !navigator.onLine) {
        clearTimeout(timer);
        stream?.close();
        stream = undefined;
      } else {
        void reload();
        sync();
      }
    };
    void reload();
    sync();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener(EDIT_EVENT, edit);
    window.addEventListener("baak-replica", refresh);
    window.addEventListener("baak-sync-status", status);
    window.addEventListener("online", visibility);
    window.addEventListener("offline", visibility);
    window.addEventListener("online", status);
    window.addEventListener("offline", status);
    return () => {
      stopped = true;
      stream?.close();
      clearTimeout(timer);
      window.removeEventListener(EDIT_EVENT, edit);
      window.removeEventListener("baak-replica", refresh);
      window.removeEventListener("baak-sync-status", status);
      window.removeEventListener("online", visibility);
      window.removeEventListener("offline", visibility);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", status);
      window.removeEventListener("offline", status);
    };
  }, [project]);
  const items = snapshot?.queue ?? [];
  const receipts = snapshot?.receipts ?? [];
  const failed = new Set(items.filter((p) => p.error).map((p) => p.op.operationId));
  const status = summary(items, !!f, online, issue);
  const arrived = follow ? receipts.find((r) => r.operationId === follow) : undefined;
  const arrivedHref = arrived && receiptHref(project, arrived);
  const rows = snapshot && f ? records(snapshot, f.entity) : [];
  const removalAction = f?.action === "delete" ? removal[f.entity] : undefined;
  const canGuide = f?.entity === "canvases" && f.action !== "delete" && simpleBlock(f.fields, f.base) !== undefined;
  const guided = canGuide && !!f?.guided;
  const taskGuided = f?.entity === "tasks" && f.action === "update" && !!f.guided && !!f.base;
  const start = (entity: string, action: Form["action"]) =>
    update(form(entity, entity === "workflow" ? "update" : action, null));
  const run = async (job: () => Promise<void>) => {
    wait(true);
    say("");
    setFollow(undefined);
    try {
      await job();
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <button className="baak-edit" aria-haspopup="dialog" onClick={() => show()}>
        Editar
      </button>
      {(snapshot || f) && (
        <button
          type="button"
          className="baak-sync-indicador"
          data-estado={status.state}
          aria-haspopup="dialog"
          aria-label={"Sincronização: " + status.text}
          title={issue || undefined}
          onClick={() => show(true)}
        >
          <span aria-hidden="true" className="ponto" />
          {status.text}
        </button>
      )}
      <dialog className="baak-sync" ref={dialog} aria-labelledby={titleId} onClose={() => {
          setOpen(false);
          aim(undefined);
        }}
        onClick={(e) => {
          // abrir um registro confirmado (leitor, tarefa, Grafo) fecha o editor; a casca faz a navegação
          if (e.target instanceof Element && e.target.closest("a[href^='#/']")) dialog.current?.close();
        }}>
        <div className="sync-bar">
          <h2 id={titleId}>{project} · Edição local</h2>
          <button onClick={() => dialog.current?.close()}>Fechar</button>
        </div>
        {!snapshot && intent ? (
          <section className="intencao" aria-labelledby={titleId + "-intencao"}>
            <h3 id={titleId + "-intencao"}>{describe(intent)}</h3>
            <p>
              Para criar ou editar, guarde antes uma cópia local deste projeto. As edições entram na fila deste
              dispositivo e só ficam disponíveis no projeto depois que o servidor confirmar.
            </p>
            <p className="dica">Depois do download, este mesmo formulário abre já preenchido.</p>
            <div className="sync-bar">
              <button
                disabled={busy || !online}
                onClick={() =>
                  void run(async () => {
                    await download(project);
                    const s = await read(project);
                    aim(undefined);
                    if (s) begin.current(intent, s);
                  })
                }
              >
                Baixar e continuar
              </button>
              <button type="button" onClick={() => aim(undefined)}>
                Agora não
              </button>
            </div>
          </section>
        ) : !snapshot ? (
          <button disabled={busy} onClick={() => void run(() => download(project))}>
            Baixar para editar offline
          </button>
        ) : (
          <>
            <div className="sync-bar">
              <span>
                {items.length} pendente(s) · posição {snapshot.cursor ?? "inicial"}
              </span>
              <button disabled={busy || !online} onClick={() => void run(() => refreshSnapshot(project))}>
                Sincronizar
              </button>
              <button
                onClick={() => {
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(
                    new Blob([print({ project, database: snapshot.database, items, draft: f })], {
                      type: "application/json",
                    }),
                  );
                  a.download = project + "-pendencias.json";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                }}
              >
                Exportar pendências
              </button>
            </div>
            <h3 ref={queueHeading} tabIndex={-1}>
              Fila de sincronização
            </h3>
            {!items.length && <p className="dica">Nada aguarda envio neste dispositivo.</p>}
            {items.map((p) => (
              <Resolution
                key={p.op.operationId}
                project={project}
                item={p}
                edit={update}
                blocked={p.op.dependencies.some((id) => failed.has(id))}
              />
            ))}
            {receipts.length > 0 && (
              <details className="recibos" open={!items.length}>
                <summary>Confirmadas recentemente ({receipts.length})</summary>
                <ul>
                  {receipts.map((r) => {
                    const link = receiptHref(project, r);
                    return (
                      <li key={r.operationId}>
                        <StateTag state="confirmada" /> {labels[r.entity] ?? r.entity} · {actionName(r.entity, r.action)} ·{" "}
                        {link ? <a href={link}>{r.entityId}</a> : <code>{r.entityId}</code>}{" "}
                        <time dateTime={r.at}>{when(r.at)}</time>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
            {!f ? (
              <button onClick={() => start("nodes", "create")}>Nova edição</button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    if (taskGuided && !additions(f.fields))
                      throw Error("Escolha ao menos um nó, Canvas ou Spec para vincular.");
                    if (guided) {
                      const problem = checkCanvas(f.fields, new Set(records(snapshot, "nodes").map((n) => n.id)));
                      if (problem) {
                        setFieldError(problem);
                        throw Error(`Confira o campo ${CANVAS_FIELD_LABEL[problem.field]}: ${problem.message}`);
                      }
                    }
                    const op = mutation(guided && !f.id.trim() ? { ...f, id: slug(f.fields.titulo) } : f);
                    // a cópia local já inclui a fila: criar de novo o mesmo registro nunca enfileira duas vezes
                    // (ao corrigir uma criação recusada, o registro local é a própria operação substituída)
                    if (f.action === "create" && !f.replace && rows.some((r) => r.id === op.entityId))
                      throw Error(
                        `${labels[f.entity]} ${op.entityId} já existe nesta cópia ou aguarda envio. Abra o registro para editar.`,
                      );
                    if (f.entity === "edges" && f.action === "create")
                      for (const end of [op.patch.from, op.patch.to])
                        if (!records(snapshot, "nodes").some((n) => n.id === end))
                          throw Error("Nó não encontrado na cópia local: " + (end || "(vazio)"));
                    if (removalAction) {
                      const revision = f.base?.revision ?? f.base?.revisao;
                      const target = f.entity === "measurements"
                        ? [op.entityId, f.base?.metric, f.base?.at].join(" · ")
                        : op.entityId;
                      const details = [
                        `${removalAction.label}: ${target}`,
                        `Projeto: ${project}`,
                        ...(revision == null ? [] : [`Revisão: ${revision}`]),
                        ...(op.patch.reason ? [`Motivo: ${op.patch.reason}`] : []),
                        removalAction.effect,
                      ];
                      if (!confirm(details.join("\n"))) return;
                    }
                    await queue(project, op, f.replace);
                    setFollow(
                      op.action === "create" || (op.entity === "tasks" && op.action === "update")
                        ? op.operationId
                        : undefined,
                    );
                    reset();
                    say(
                      (removalAction ? `${removalAction.label}: ${op.entityId}. ${removalAction.effect} ` : "") +
                        "Salvo neste dispositivo. Aguarda envio: só fica disponível no projeto quando aparecer como confirmada.",
                    );
                  });
                }}
              >
                <div className="sync-bar">
                  <select aria-label="Entidade" value={f.entity} onChange={(e) => start(e.target.value, "create")}>
                    {Object.entries(labels).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Operação"
                    value={f.action}
                    onChange={(e) => start(f.entity, e.target.value as Form["action"])}
                  >
                    {f.entity !== "workflow" && <option value="create">Criar</option>}
                    {f.entity !== "metrics" && (
                      <option value="update">{f.entity === "tasks" ? "Vincular" : "Editar"}</option>
                    )}
                    {removal[f.entity] && <option value="delete">{removal[f.entity].label}</option>}
                  </select>
                </div>
                <p className="dica">
                  <StateTag state="rascunho" /> {STATES.rascunho.hint}
                </p>
                {f.entity === "specs" && (
                  <p>
                    Edite os deltas no contrato da Change. A aprovação e a consolidação continuam no fluxo do Baak.
                  </p>
                )}
                {f.action === "create" ? (
                  f.entity !== "edges" && (
                    <label>
                      {f.entity === "measurements" ? "ID do nó" : "Identificador"}
                      <input
                        required={!guided}
                        value={f.id}
                        placeholder={
                          f.entity === "nodes"
                            ? "concept:meu-conceito"
                            : guided
                              ? "gerado do título: " + (slug(f.fields.titulo ?? "") || "…")
                              : ""
                        }
                        onChange={(e) => update({ ...f, id: e.target.value })}
                      />
                      {f.entity === "tasks" && f.id.trim() && taskId(f.id) !== f.id.trim() && (
                        <span className="dica">
                          ID canônico: <code>{taskId(f.id) || "(vazio)"}</code>
                        </span>
                      )}
                    </label>
                  )
                ) : (
                  <label>
                    Registro
                    <select
                      required
                      value={
                        f.base
                          ? String(
                              rows.findIndex((r) =>
                                f.entity === "measurements" ? print(r) === print(f.base) : r.id === f.id,
                              ),
                            )
                          : ""
                      }
                      onChange={(e) => update(form(f.entity, f.action, rows[Number(e.target.value)]))}
                    >
                      <option value="" disabled>
                        Selecione…
                      </option>
                      {rows.map((r, i) => (
                        <option key={i} value={i}>
                          {r.id ?? [r.node, r.metric, r.at].join(" · ")} {r.title ?? r.titulo ?? r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {f.entity === "workflow" && (
                  <>
                    {f.base && (
                      <details>
                        <summary>
                          Revisão {f.base.revision} · {f.base.state} · ler contrato
                        </summary>
                        <pre>{print(snapshot.contracts.find((c) => c.contrato.id === f.id)?.contrato)}</pre>
                      </details>
                    )}
                    <label>
                      Ação
                      <select
                        aria-label="Ação"
                        value={f.fields.command}
                        onChange={(e) => update({ ...f, fields: { ...f.fields, command: e.target.value } })}
                      >
                        {(f.base ? workflowCommands(f.base.state) : Object.keys(WORKFLOW_COMMANDS)).map((k) => (
                          <option key={k} value={k}>
                            {WORKFLOW_COMMANDS[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {f.entity === "tasks" && f.action === "update" && f.base && (
                  <div className="sync-bar">
                    <button type="button" onClick={() => update({ ...f, guided: !taskGuided })}>
                      {taskGuided ? "Modo avançado (JSON)" : "Modo guiado"}
                    </button>
                  </div>
                )}
                {taskGuided && (
                  <TaskLinkForm
                    task={f.id}
                    fields={f.fields}
                    onChange={(fields) => update({ ...f, fields })}
                    candidates={{
                      nodes: records(snapshot, "nodes").map((n) => ({ id: n.id, title: n.title })),
                      canvases: snapshot.documents.map((c) => ({ id: String(c.id), title: c.titulo })),
                      specs: Object.values(snapshot.specs).map((c: Row) => ({ id: c.capacidade, title: c.proposito })),
                    }}
                    linked={linkedTo(snapshot, f.id)}
                  />
                )}
                {f.entity === "canvases" && f.action !== "delete" && (
                  <div className="sync-bar">
                    {guided ? (
                      <button type="button" onClick={() => update({ ...f, guided: false })}>
                        Modo avançado (JSON)
                      </button>
                    ) : canGuide ? (
                      <button type="button" onClick={() => update({ ...f, guided: true })}>
                        Modo guiado
                      </button>
                    ) : (
                      <p className="dica">
                        Este Canvas tem blocos ou seções avançados: edite no modo avançado para não perder nada.
                      </p>
                    )}
                  </div>
                )}
                {guided && (
                  <CanvasForm
                    fields={f.fields}
                    nodes={records(snapshot, "nodes")}
                    error={fieldError}
                    onChange={(fields) => update({ ...f, fields })}
                  />
                )}
                {!guided &&
                  !taskGuided &&
                  Object.entries(f.fields)
                  .filter(
                    ([k]) =>
                      f.entity !== "workflow" ||
                      (
                        {
                          task: ["task", "status", "note"],
                          approve: ["approvedBy", "confirmation"],
                          evidence: ["evidence"],
                        } as Record<string, string[]>
                      )[f.fields.command]?.includes(k),
                  )
                  .map(([k, v]) => {
                    const label = names[k] ?? k;
                    const set = (value: string) => update({ ...f, fields: { ...f.fields, [k]: value } });
                    // relação: origem e destino escolhidos entre os nós da cópia local, tipo pelo vocabulário
                    if (f.entity === "edges" && (k === "from" || k === "to"))
                      return (
                        <label key={k}>
                          {label}
                          <input
                            aria-label={label}
                            list={titleId + "-nos"}
                            required
                            value={v}
                            placeholder="concept:…"
                            onChange={(e) => set(e.target.value)}
                          />
                        </label>
                      );
                    if (k === "type" && (f.entity === "edges" || f.entity === "nodes")) {
                      const kinds = (f.entity === "edges" ? snapshot.schema.relationTypes : snapshot.schema.nodeTypes) ?? [];
                      return (
                        <label key={k}>
                          {label}
                          <select aria-label={label} value={v} onChange={(e) => set(e.target.value)}>
                            {[...new Set([v, ...kinds])].filter(Boolean).map((t) => (
                              <option key={t} value={t}>
                                {f.entity === "edges" ? relationLabel(t) : typeLabel(t)} ({t})
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    }
                    return (
                    <label key={k}>
                      {label}
                      <textarea
                        aria-label={names[k] ?? k}
                        rows={Math.min(
                          14,
                          Math.max(["summary", "details", "descricao"].includes(k) ? 3 : 1, v.split("\n").length),
                        )}
                        value={v}
                        onChange={(e) => set(e.target.value)}
                      />
                    </label>
                    );
                  })}
                {f.entity === "edges" && (
                  <datalist id={titleId + "-nos"}>
                    {records(snapshot, "nodes").map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </datalist>
                )}
                <div className="sync-bar">
                  <button
                    type="button"
                    disabled={index <= 0}
                    onClick={() => {
                      at(index - 1);
                      void draft(key(project), history[index - 1]);
                    }}
                  >
                    Desfazer
                  </button>
                  <button
                    type="button"
                    disabled={index >= history.length - 1}
                    onClick={() => {
                      at(index + 1);
                      void draft(key(project), history[index + 1]);
                    }}
                  >
                    Refazer
                  </button>
                  <button type="button" onClick={reset}>
                    Descartar rascunho
                  </button>
                  <button disabled={busy} type="submit">
                    {removalAction?.label ?? "Salvar localmente"}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
        <p role="status">
          {busy ? (
            "Aguarde…"
          ) : arrived && arrivedHref ? (
            <>
              Confirmada no projeto: {actionName(arrived.entity, arrived.action)} de {labels[arrived.entity]}{" "}
              {arrived.entityId}.{" "}
              <a className="abrir-confirmado" href={arrivedHref}>
                {opening[arrived.entity] ?? "Abrir"}
              </a>
            </>
          ) : (
            issue || message || (!online ? "Sem rede. Suas edições ficam neste dispositivo." : "")
          )}
        </p>
      </dialog>
    </>
  );
}

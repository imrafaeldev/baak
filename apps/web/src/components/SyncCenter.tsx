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
import { api } from "../api";
import { invalidate, useQuery } from "../data";
import { EDIT_EVENT, intentAction, taskId, type EditIntent } from "../edit";
import { canWrite, WriteOnly } from "../role";
import { relationLabel, T, typeLabel, utc, when } from "../i18n";
import { href, nodeHref, useRoute } from "../router";
import { CanvasAI } from "./CanvasAI";
import { Icon } from "./Icon";
import { browserLocale } from "../i18n/locale";
import { CANVAS_FIELD_LABEL, fieldOfPath } from "./canvasFields";
import { NodeForm, nodeIdOf, nodeProblems, type Problems } from "./NodeForm";
import { additions, TaskLinkForm, type LinkKind } from "./TaskLinkForm";
import "./sync.css";

// Vocabulário visível e estável dos estados de uma escrita (EDT-04): o mesmo no indicador, na fila e nos recibos.
const STATES = T.sync.states as Record<WriteState, { label: string; hint: string }>;
function StateTag({ state }: { state: WriteState }) {
  return (
    <span className="estado-escrita" data-estado={state}>
      {STATES[state].label}
    </span>
  );
}
const actionNames = T.sync.actionNames as Record<Mutation["action"], string>;
/** O conteúdo de um Canvas só muda pela IA (CanvasAI); à mão, aqui, apenas a remoção do documento. */
const manual = (entity: string, action: Mutation["action"]) => entity !== "canvases" || action === "delete";
const actionName = (entity: string, action: Mutation["action"]) =>
  action === "delete" ? (removal[entity]?.noun ?? actionNames.delete) : entity === "tasks" && action === "update" ? T.sync.linkAction : actionNames[action];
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
const creating = T.sync.creating;
/** O que a tela pediu, em palavras (aparece enquanto falta a cópia local). */
function describe(i: EditIntent, title?: string): string {
  const action = intentAction(i);
  if (action === "create") {
    const base = creating[i.entity] ?? T.sync.createOther(labels[i.entity] ?? i.entity);
    return i.entity === "edges" && i.fields?.from ? T.sync.fromNode(base, String(i.fields.from)) : base;
  }
  if (action === "delete") return T.sync.intentDelete(removal[i.entity]?.label ?? T.sync.removeOther, String(i.id));
  return (i.entity === "tasks" ? T.sync.intentLink : T.sync.intentEdit)(labels[i.entity] ?? i.entity, title || String(i.id));
}
const opening = T.sync.opening;
/** O que já está ligado à tarefa (tags `task-<id>` ou `tarefa-<id>`), para mostrar que continua ligado. */
function linkedTo(s: Snapshot, id: string): Record<LinkKind, string[]> {
  const has = (r: Row) => r.tags?.includes("task-" + id) || r.tags?.includes("tarefa-" + id);
  // Specs carry no task tag: the link lives in the work item's record (`specs`)
  const recorded = s.graph.tasks?.[id]?.specs ?? [];
  return {
    nodes: s.graph.nodes.filter(has).map((n) => n.id),
    canvases: s.documents.filter(has).map((c) => String(c.id)),
    specs: Object.values(s.specs).filter((c: Row) => has(c) || recorded.includes(c.capacidade)).map((c: Row) => c.capacidade),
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
  if (count.conflito) return { text: T.sync.count.conflict(count.conflito), state: "conflito" };
  if (count.falhou) return { text: T.sync.count.failed(count.falhou), state: "falhou" };
  const waiting = (count.fila ?? 0) + (count.enviada ?? 0);
  if (waiting) {
    const text = count.fila ? T.sync.count.queued(count.fila) : T.sync.count.sent(count.enviada);
    return { text: (online ? "" : T.sync.offlinePrefix) + text, state: count.fila ? "fila" : "enviada" };
  }
  if (draft) return { text: STATES.rascunho.label, state: "rascunho" };
  if (issue) return { text: T.sync.problem };
  return { text: T.sync.allConfirmed, state: "confirmada" };
}

const labels = T.sync.labels;
// Um rótulo e um efeito por operação destrutiva (EDT-02): invalidar não é apagar, fechar e cancelar mantêm histórico.
// `noun` nomeia a operação na fila e nos recibos.
const removal = T.sync.removal;
const templates: Record<string, Row> = {
  nodes: {
    type: "concept",
    title: "",
    summary: "",
    details: "",
    domain: "",
    tags: [],
    aliases: [],
    sources: [{ kind: "conversation", reference: T.sync.defaultSource }],
  },
  edges: { from: "", type: "related-to", to: "", description: "", proximity: 0.5, sources: [] },
  domains: { name: "", description: "" },
  canvases: {
    titulo: "",
    descricao: "",
    tags: [],
    nos: [],
    blocos: [{ id: "introducao", tipo: "destaque", titulo: T.sync.introBlock }],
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
const names = T.sync.fields;
const print = (x: unknown) => JSON.stringify(x, null, 2);
type Form = {
  replace?: string;
  /** formulário guiado (nó, vínculos de tarefa) em vez dos campos JSON */
  guided?: boolean;
  /** aberto por uma tela para este registro: a entidade e a operação não se escolhem de novo */
  fixed?: boolean;
  /** o que corrigir, por campo (nó guiado) */
  problems?: Problems;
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
const WORKFLOW_COMMANDS = T.sync.workflow;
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
        // a work item's fields are additions and removals, never a copy of what is already linked
        const value = entity === "tasks" ? v : base?.[k] ?? v;
        return [k, typeof value === "string" ? value : print(value)];
      }),
  );
  // o comando inicial é o primeiro que o estado do registro admite
  if (entity === "workflow" && base && !workflowCommands(base.state).includes(fields.command)) fields.command = workflowCommands(base.state)[0] ?? "";
  return { entity, id: base?.id ?? base?.node ?? "", action, base, fields, guided: (entity === "nodes" && action !== "delete") || undefined };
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
      throw Error(T.sync.errors.json(names[k] ?? k));
    }
  }
  let id = f.id.trim();
  let base = f.base;
  if (entity === "edges" && action === "create") id = [data.from, data.type, data.to].join("|");
  // "tarefa-ui", "task-ui" e "UI" são a tarefa "ui": a fila e o recibo usam o ID canônico do servidor
  if (entity === "tasks" && action === "create") id = taskId(id);
  // sem identificador escolhido, vale o que sai do título
  if (entity === "nodes" && action === "create" && f.guided && !id) id = nodeIdOf(fields);
  if (!id) throw Error(T.sync.errors.id);
  if (action !== "create" && !base) throw Error(T.sync.errors.pick);
  // o servidor exige o motivo do cancelamento: perguntar antes da confirmação, não depois da fila
  if (action === "delete" && ["changes", "specs"].includes(entity) && !String(data.reason ?? "").trim())
    throw Error(T.sync.errors.reason);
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
      throw Error(T.sync.errors.wrongState(String(base.state)));
    const allowed: Record<string, string[]> = {
      task: ["task", "status", "note"],
      approve: ["approvedBy", "confirmation"],
      evidence: ["evidence"],
    };
    for (const k of Object.keys(data)) if (k !== "command" && !allowed[data.command]?.includes(k)) delete data[k];
    if (data.command === "approve" && (!data.approvedBy.trim() || !data.confirmation.trim()))
      throw Error(T.sync.errors.approval);
    if (
      ["archive", "approve"].includes(data.command) &&
      !confirm(T.sync.confirmWorkflow(data.command === "approve", id, String(base?.revision)))
    )
      throw Error(T.sync.errors.cancelled);
  }
  const patch = action === "update" && base && entity !== "tasks" ? difference(base, data) : data;
  if (entity === "measurements" && action === "update" && fields.source?.startsWith("{") && data.source)
    patch.source = JSON.parse(fields.source);
  if (!Object.keys(patch).length && action === "update") throw Error(T.sync.errors.noChanges);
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
  edit: (form: Form) => void;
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
      {op.entity==="canvases" && op.action==="update" && <>
        <a href={href(project,"canvas",op.entityId)}>{op.entityId}</a>
        {remote && item.error && !item.sent && !!conflicts?.length && !conflicts.includes("registro") &&
         <CanvasAI project={project} replace={op.operationId} doc={{...remote,id:op.entityId}}
           contextText={JSON.stringify({local:op.patch,conflicts})}
           initialRequest={browserLocale()==="en-US"?"Reconcile the local text with the server version. Preserve unrelated passages.":"Reconcilie os textos locais com a revisão do servidor. Preserve os trechos fora do conflito."}/>}
      </>}
      {item.field && (
        <p>
          {T.sync.field} <code>{fieldLabel(op.entity, item.field)}</code>
        </p>
      )}
      <p className="dica">
        {blocked && state === "fila" ? T.sync.blocked : STATES[state].hint}
      </p>
      {conflicts
        ?.filter((path) => path !== "registro")
        .map((path) => {
          const field = path.split(/[.\[]/)[0];
          return (
            <fieldset key={path}>
              <legend>{names[path] ?? path}</legend>
              <details>
                <summary>{T.sync.before}</summary>
                <pre>{print(op.base?.[field])}</pre>
              </details>
              {(["local", "remote"] as const).map((side) => (
                <label key={side}>
                  <input
                    type="radio"
                    name={op.operationId + path}
                    onChange={() => choose({ ...choices, [path]: side })}
                  />
                  {side === "local" ? T.sync.mine : T.sync.server}
                  <pre>{print((side === "local" ? op.patch : remote)?.[field]) ?? T.sync.removed}</pre>
                </label>
              ))}
            </fieldset>
          );
        })}
      {conflicts?.includes("registro") && (
        <p>{T.sync.recordChanged}</p>
      )}
      <details>
        <summary>{T.sync.viewOperation}</summary>
        <pre>{print({ op, remote })}</pre>
      </details>
      {conflicts && Object.keys(choices).length === conflicts.length && (
        <button onClick={() => void decide(project, item, choices)}>{T.sync.applyChoices}</button>
      )}
      {item.error && !item.sent && !conflicts?.length && op.entity !== "canvases" && (
        <button
          onClick={() => {
            const next = form(op.entity, op.action, op.base);
            for (const [k, v] of Object.entries(op.patch)) {
              if (k in next.fields) next.fields[k] = typeof v === "string" ? v : print(v);
            }
            const field = (item.field ?? "").split(/[.\[]/)[0];
            edit({
              ...next,
              id: op.entityId,
              replace: op.operationId,
              problems: op.entity === "nodes" && field && item.error ? { [field]: item.error } : undefined,
            });
          }}
        >
          {T.sync.fix}
        </button>
      )}
      {!item.sent && (
        <button
          onClick={() => {
            if (confirm(T.sync.discardConfirm)) void decide(project, item);
          }}
        >
          {T.sync.discard}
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
  const update = (next: Form) => {
    if (!manual(next.entity, next.action)) return;
    const list = [...history.slice(0, index + 1), next].slice(-80);
    save(list);
    at(list.length - 1);
    void draft(key(project), next).catch(() => say(T.sync.errors.draftFailed));
  };
  const reset = () => {
    save([]);
    at(-1);
    void draft(key(project), null);
  };
  // criação acompanhada até o recibo do servidor: então o status oferece abrir o registro (leitor, tarefa, Grafo)
  const [follow, setFollow] = useState<string>();
  // intenção vinda de uma tela (Novo nó, Relacionar, Editar…) à espera da cópia local
  const [intent, aim] = useState<EditIntent>();
  const begin = useRef((_: EditIntent, __?: Snapshot) => {});
  begin.current = (next, s) => {
    const action = intentAction(next);
    if (action === "create") {
      const blank = form(next.entity, "create", null);
      // a fonte é pedida à pessoa, não presumida
      const source: Record<string, string> = next.entity === "nodes" ? { sources: print([{ kind: "conversation", reference: "" }]) } : {};
      update({ ...blank, id: next.id ?? "", fields: { ...blank.fields, ...source, ...next.fields }, guided: next.guided ?? blank.guided, fixed: true });
      return;
    }
    if (!s) return;
    const base = records(s, next.entity).find((r) => r.id === next.id);
    if (!base) {
      say(T.sync.errors.notFound(String(next.id)));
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
    update({ ...opened, fields: { ...opened.fields, ...next.fields }, guided: next.guided ?? opened.guided, fixed: true });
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
      if (!manual(next.entity, intentAction(next))) return;
      show();
      say("");
      let s = await read(project).catch(() => undefined);
      if (stopped) return;
      // a tela veio do servidor e pode mostrar um registro que a cópia ainda não recebeu: atualiza antes de abrir
      if (s && intentAction(next) !== "create" && navigator.onLine && !records(s, next.entity).some((r) => r.id === next.id)) {
        await refreshSnapshot(project).catch(() => {});
        s = await read(project).catch(() => s);
        if (stopped) return;
      }
      // sem cópia local: o nó novo já pode ser preenchido (o primeiro salvamento baixa a cópia); o resto depende de um
      // registro da cópia, então explica o requisito e guarda a intenção para depois do download
      if (!s && !(next.entity === "nodes" && intentAction(next) === "create")) aim(next);
      else begin.current(next, s);
    };
    void get<Form>("drafts", key(project))
      .then((d) => {
        if (d && manual(d.entity, d.action) && !stopped) {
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
  // o formulário de nó abre antes da cópia local: o vocabulário vem do servidor enquanto ela não existe
  const firstSave = !snapshot && f?.entity === "nodes" && f.action === "create";
  const remote = useQuery(firstSave ? ["schema", project] : null, () => api.schema(project)).data;
  const schema = snapshot?.schema ?? remote;
  const nodeGuided = f?.entity === "nodes" && f.action !== "delete" && !!f.guided && (f.action === "create" || !!f.base);
  // o objeto aberto na tela: "Editar" diz sobre o que age
  const route = useRoute();
  const selected = route.view === "graph" ? (route.query.get("sel") ?? "") : "";
  const target: EditIntent | undefined =
    selected && !selected.includes(",")
      ? { entity: selected.split("|").length === 3 ? "edges" : "nodes", id: selected }
      : route.view === "tasks" && route.arg
        ? { entity: "tasks", id: taskId(route.arg), action: "update", guided: true }
        : undefined;
  const targetNode = useQuery(open && target?.entity === "nodes" ? ["node", project, target.id] : null, () => api.node(project, target!.id!)).data;
  const removalAction = f?.action === "delete" ? removal[f.entity] : undefined;
  const taskGuided = f?.entity === "tasks" && f.action === "update" && !!f.guided && !!f.base;
  const start = (entity: string, action: Form["action"]) => {
    const next = form(entity, entity === "workflow" ? "update" : entity === "canvases" ? "delete" : action, null);
    if (next.guided && action === "create") next.fields.sources = print([{ kind: "conversation", reference: "" }]);
    update(next);
  };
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
  const fila = snapshot && (
    <>
            <div className="sync-bar">
              <span>
                {T.sync.pendingCount(items.length)}
              </span>
              <button disabled={busy || !online} onClick={() => void run(() => refreshSnapshot(project))}>
                {T.sync.syncNow}
              </button>
              <button
                onClick={() => {
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(
                    new Blob([print({ project, database: snapshot!.database, items, draft: f })], {
                      type: "application/json",
                    }),
                  );
                  a.download = T.sync.exportFile(project);
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                }}
              >
                {T.sync.exportPending}
              </button>
            </div>
            <h3 ref={queueHeading} tabIndex={-1}>
              {T.sync.queue}
            </h3>
            {!items.length && <p className="dica">{T.sync.queueEmpty}</p>}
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
                <summary>{T.sync.receipts(receipts.length)}</summary>
                <ul>
                  {receipts.map((r) => {
                    const link = receiptHref(project, r);
                    return (
                      <li key={r.operationId}>
                        <StateTag state="confirmada" /> {labels[r.entity] ?? r.entity} · {actionName(r.entity, r.action)} ·{" "}
                        {link ? <a href={link}>{r.entityId}</a> : <code>{r.entityId}</code>}{" "}
                        <time dateTime={r.at} title={utc(r.at)}>{when(r.at)}</time>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
            <details className="diagnostico">
              <summary>{T.sync.diagnostics}</summary>
              <p className="dica">{T.sync.cursor(String(snapshot.cursor ?? T.sync.initialCursor))}</p>
            </details>
    </>
  );
  const editor = f && (
              <form
                noValidate={nodeGuided}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (nodeGuided) {
                    const problems = nodeProblems(f.fields, f.id, f.action === "create" && !f.replace, (id) => rows.some((r) => r.id === id));
                    if (Object.keys(problems).length) return update({ ...f, problems });
                  }
                  void run(async () => {
                    let copy = snapshot;
                    if (!copy) {
                      await download(project);
                      copy = await read(project);
                      if (!copy) throw Error(T.sync.errors.download);
                    }
                    const rows = records(copy, f.entity);
                    if (taskGuided && !additions(f.fields))
                      throw Error(T.sync.errors.pickLink);
                    const op = mutation(f);
                    // a cópia local já inclui a fila: criar de novo o mesmo registro nunca enfileira duas vezes
                    // (ao corrigir uma criação recusada, o registro local é a própria operação substituída)
                    if (f.action === "create" && !f.replace && rows.some((r) => r.id === op.entityId))
                      throw Error(T.sync.errors.exists(labels[f.entity], op.entityId));
                    if (f.entity === "edges" && f.action === "create")
                      for (const end of [op.patch.from, op.patch.to])
                        if (!records(copy, "nodes").some((n) => n.id === end))
                          throw Error(T.sync.errors.nodeNotFound(end || T.sync.errors.empty));
                    if (removalAction) {
                      const revision = f.base?.revision ?? f.base?.revisao;
                      const target = f.entity === "measurements"
                        ? [op.entityId, f.base?.metric, f.base?.at].join(" · ")
                        : op.entityId;
                      const details = [
                        `${removalAction.label}: ${target}`,
                        T.sync.confirmProject(project),
                        ...(revision == null ? [] : [T.sync.confirmRevision(String(revision))]),
                        ...(op.patch.reason ? [T.sync.confirmReason(String(op.patch.reason))] : []),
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
                        T.sync.saved,
                    );
                  });
                }}
              >
                {f.fixed ? (
                  <h3>{describe({ entity: f.entity, action: f.action, id: f.id, fields: f.fields }, f.base?.title ?? f.base?.titulo)}</h3>
                ) : (
                <div className="sync-bar">
                  <select aria-label={T.sync.entity} value={f.entity} onChange={(e) => start(e.target.value, "create")}>
                    {Object.entries(labels).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={T.sync.operation}
                    value={f.action}
                    onChange={(e) => start(f.entity, e.target.value as Form["action"])}
                  >
                    {f.entity !== "workflow" && manual(f.entity, "create") && <option value="create">{T.sync.create}</option>}
                    {f.entity !== "metrics" && manual(f.entity, "update") && (
                      <option value="update">{f.entity === "tasks" ? T.sync.link : T.sync.editOp}</option>
                    )}
                    {removal[f.entity] && <option value="delete">{removal[f.entity].label}</option>}
                  </select>
                </div>
                )}
                {firstSave && <p className="dica">{online ? T.sync.firstSave : T.sync.firstSaveOffline}</p>}
                <p className="dica">
                  <StateTag state="rascunho" /> {STATES.rascunho.hint}
                </p>
                {f.entity === "specs" && (
                  <p>{T.sync.specsHint}</p>
                )}
                {f.action === "create" ? (
                  f.entity !== "edges" && !nodeGuided && (
                    <label>
                      {f.entity === "measurements" ? T.sync.nodeId : T.sync.identifier}
                      <input
                        required
                        value={f.id}
                        placeholder={
                          f.entity === "nodes"
                            ? "concept:meu-conceito"
                            : ""
                        }
                        onChange={(e) => update({ ...f, id: e.target.value })}
                      />
                      {f.entity === "tasks" && f.id.trim() && taskId(f.id) !== f.id.trim() && (
                        <span className="dica">
                          {T.sync.canonical} <code>{taskId(f.id) || T.sync.errors.empty}</code>
                        </span>
                      )}
                    </label>
                  )
                ) : f.fixed ? null : (
                  <label>
                    {T.sync.record}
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
                        {T.sync.select}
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
                          {T.sync.revisionSummary(String(f.base.revision), String(f.base.state))}
                        </summary>
                        <pre>{print(snapshot?.contracts.find((c) => c.contrato.id === f.id)?.contrato)}</pre>
                      </details>
                    )}
                    <label>
                      {T.sync.action}
                      <select
                        aria-label={T.sync.action}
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
                      {taskGuided ? T.sync.advanced : T.sync.guided}
                    </button>
                  </div>
                )}
                {nodeGuided && (
                  <NodeForm
                    project={project}
                    id={f.action === "create" ? f.id : ""}
                    fields={f.fields}
                    creating={f.action === "create"}
                    problems={f.problems}
                    types={schema?.nodeTypes ?? []}
                    domains={snapshot ? (records(snapshot, "domains") as never) : (schema?.domains ?? [])}
                    exists={(id) => !f.replace && rows.some((r) => r.id === id)}
                    onChange={(fields) => update({ ...f, fields, problems: undefined })}
                    onId={(id) => update({ ...f, id, problems: undefined })}
                  />
                )}
                {f.entity === "nodes" && f.action !== "delete" && (f.action === "create" || f.base) && (
                  <button type="button" className="link" onClick={() => update({ ...f, guided: !f.guided, problems: undefined })}>
                    {f.guided ? T.sync.advanced : T.sync.guided}
                  </button>
                )}
                {taskGuided && snapshot && (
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
                {!taskGuided && !nodeGuided &&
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
                      const kinds = (f.entity === "edges" ? schema?.relationTypes : schema?.nodeTypes) ?? [];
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
                {f.entity === "edges" && snapshot && (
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
                    {T.sync.undo}
                  </button>
                  <button
                    type="button"
                    disabled={index >= history.length - 1}
                    onClick={() => {
                      at(index + 1);
                      void draft(key(project), history[index + 1]);
                    }}
                  >
                    {T.sync.redo}
                  </button>
                  <button type="button" onClick={reset}>
                    {T.sync.discardDraft}
                  </button>
                  <button disabled={busy || (firstSave && !online)} type="submit">
                    {removalAction?.label ?? (firstSave ? T.sync.downloadSave : T.sync.saveLocal)}
                  </button>
                </div>
              </form>
  );
  return (
    <>
      <WriteOnly>
        <button type="button" className="baak-edit fantasma" aria-haspopup="dialog" title={T.sync.edit} onClick={() => show()}>
          <Icon name="lapis" />
          <span>{T.sync.edit}</span>
        </button>
      </WriteOnly>
      {(snapshot || f) && (
        <button
          type="button"
          className="baak-sync-indicador"
          data-estado={status.state}
          aria-haspopup="dialog"
          aria-label={T.sync.indicator(status.text)}
          title={issue || undefined}
          onClick={() => show(true)}
        >
          <span aria-hidden="true" className="ponto" />
          <span className="sync-texto">{status.text}</span>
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
          <h2 id={titleId}>{T.sync.heading(project)}</h2>
          <button onClick={() => dialog.current?.close()}>{T.sync.close}</button>
        </div>
        {!snapshot && intent ? (
          <section className="intencao" aria-labelledby={titleId + "-intencao"}>
            <h3 id={titleId + "-intencao"}>{describe(intent)}</h3>
            <p>{T.sync.intentText}</p>
            <p className="dica">{T.sync.intentHint}</p>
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
                {T.sync.downloadContinue}
              </button>
              <button type="button" onClick={() => aim(undefined)}>
                {T.sync.notNow}
              </button>
            </div>
          </section>
        ) : !snapshot && !firstSave ? (
          <button disabled={busy} onClick={() => void run(() => download(project))}>
            {T.sync.download}
          </button>
        ) : (
          <>
            {/* com um formulário aberto, ele vem primeiro; a fila fica logo abaixo */}
            {f && editor}
            {snapshot && fila}
            {!f && snapshot && canWrite() && (
              <div className="sync-bar">
                {target && !items.some((p) => p.op.entityId === target.id) && (
                  <p className="objeto-aberto">
                    {T.sync.openObject} <strong>{targetNode?.title ?? target.id}</strong>{" "}
                    <button type="button" onClick={() => begin.current(target, snapshot)}>
                      {T.sync.editOpen(labels[target.entity])}
                    </button>
                  </p>
                )}
                <button onClick={() => start("nodes", "create")}>{T.sync.newEdit}</button>
              </div>
            )}
          </>
        )}
        <p role="status">
          {busy ? (
            T.sync.wait
          ) : arrived && arrivedHref ? (
            <>
              {T.sync.confirmed(actionName(arrived.entity, arrived.action), labels[arrived.entity], arrived.entityId)}{" "}
              <a className="abrir-confirmado" href={arrivedHref}>
                {opening[arrived.entity] ?? T.sync.open}
              </a>
            </>
          ) : (
            issue || message || (!online ? T.sync.offline : "")
          )}
        </p>
      </dialog>
    </>
  );
}

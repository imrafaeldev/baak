import { useState, type FormEvent } from "react";
import { invalidate, useQuery } from "../../data";
import { browserLocale } from "../../i18n/locale";
import { href, navigate } from "../../router";

const locale = browserLocale();
const en = locale === "en-US";
const text = {
  add: en ? "Add a project" : "Adicionar projeto",
  connect: en ? "Connect to a database" : "Conectar a um banco",
  import: en ? "Import JSON" : "Importar JSON",
  create: en ? "Create project" : "Criar projeto",
  connection: en ? "Database connection" : "Conexão do banco",
  default: en ? "Default database" : "Banco padrão",
  newConnection: en ? "Add a connection" : "Adicionar conexão",
  connectionName: en ? "Connection name" : "Nome da conexão",
  url: en ? "Database URL or absolute SQLite file path" : "URL do banco ou caminho absoluto do arquivo SQLite",
  token: en ? "Turso token (optional)" : "Token do Turso (opcional)",
  saveConnection: en ? "Test and save connection" : "Testar e salvar conexão",
  project: en ? "Project in the database" : "Projeto no banco",
  choose: en ? "Choose a project" : "Escolha um projeto",
  empty: en ? "This database has no projects." : "Esse banco não tem projetos.",
  name: en ? "Project name" : "Nome do projeto",
  root: en ? "Absolute checkout path (optional)" : "Caminho absoluto do checkout (opcional)",
  file: en ? "JSON file" : "Arquivo JSON",
  folder: en ? "Baak export folder" : "Pasta de exportação do Baak",
  preview: en ? "Preview import" : "Ver prévia da importação",
  commit: en ? "Confirm import" : "Confirmar importação",
  confirm: en ? "Link project" : "Vincular projeto",
  close: en ? "Close" : "Fechar",
  busy: en ? "Working…" : "Processando…",
  error: en ? "The request could not be completed." : "Não foi possível concluir a solicitação.",
  unavailable: en ? "Projects with an unavailable connection" : "Projetos com conexão indisponível",
  nodes: en ? "Nodes" : "Nós",
  edges: en ? "Edges" : "Relações",
  journal: en ? "Journal entries" : "Registros no diário",
  documents: en ? "Documents" : "Documentos",
};

type Mode = "attach" | "import" | "create";
type Catalog = { connections: string[]; unavailable: string[] };
type Preview = { nodes: number; edges: number; journal: number; documents: number; warnings: string[] };
type Upload = { path: string; file: File };

async function request<T>(route: string, data?: object | FormData): Promise<T> {
  const headers = new Headers({ "X-Baak-Locale": locale });
  let body: BodyInit | undefined;
  if (data instanceof FormData) body = data;
  else if (data) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(data);
  }
  const response = await fetch(`api/catalog${route}`, {
    method: body ? "POST" : "GET",
    headers,
    body,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error?.message ?? text.error);
  return payload;
}

const connectionLabel = (id: string) => id === "default" ? text.default : id;

export function ProjectCatalog() {
  const catalog = useQuery(["project-catalog"], () => request<Catalog>(""));
  const [expanded, setExpanded] = useState(false);
  if (!catalog.data) return null;
  return (
    <section className="project-catalog">
      <button className="botao" type="button" aria-expanded={expanded} aria-controls="project-catalog-form"
        onClick={() => setExpanded(!expanded)}>
        {expanded ? text.close : text.add}
      </button>
      {expanded && <CatalogForm catalog={catalog.data} reload={catalog.reload} />}
      {catalog.data.unavailable.length > 0 && (
        <p role="status">{text.unavailable} · {catalog.data.unavailable.join(", ")}</p>
      )}
    </section>
  );
}

function CatalogForm({ catalog, reload }: { catalog: Catalog; reload: () => Promise<unknown> }) {
  const [mode, setMode] = useState<Mode>("attach");
  const [connection, setConnection] = useState("default");
  const [connectionForm, setConnectionForm] = useState(false);
  const [connectionName, setConnectionName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [project, setProject] = useState("");
  const [name, setName] = useState("");
  const [root, setRoot] = useState("");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const projects = useQuery(
    mode === "attach" && !connectionForm ? ["catalog-origin-projects", connection] : null,
    () => request<{ projects: string[] }>("/projects", { connection }),
  );

  function selectConnection(next: string) {
    setConnection(next);
    setProject("");
    setPreview(undefined);
  }

  function loadFiles(files: FileList | null, folder: boolean) {
    const chosen = Array.from(files ?? []);
    setUploads(chosen.map((file) => ({
      file,
      path: folder ? file.webkitRelativePath.split("/").slice(1).join("/") : "graph.json",
    })));
    const label = folder ? chosen[0]?.webkitRelativePath.split("/")[0] : chosen[0]?.name.replace(/\.json$/i, "");
    const slug = label?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (slug && slug !== "graph") setName(slug);
    setPreview(undefined);
    setError("");
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : text.error);
    } finally {
      setBusy(false);
    }
  }

  function saveConnection(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      const result = await request<{ connection: string }>("/connections", {
        id: connectionName, url: url.trim(), token: token || null,
      });
      setUrl("");
      setToken("");
      setConnectionForm(false);
      await reload();
      selectConnection(result.connection);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      const target = { connection, name: mode === "attach" ? project : name.trim(), root: root.trim() || null };
      let result: { project: string };
      if (mode === "import") {
        const data = new FormData();
        data.append("options", JSON.stringify({ ...target, preview: !preview }));
        for (const upload of uploads) data.append(`file:${upload.path}`, upload.file);
        if (!preview) {
          setPreview(await request<Preview>("/import", data));
          return;
        }
        result = await request<{ project: string }>("/import", data);
      } else {
        result = await request<{ project: string }>(`/${mode}`, target);
      }
      invalidate("projectsLight");
      invalidate("projects");
      invalidate("project-catalog");
      invalidate("catalog-origin-projects");
      navigate(href(result.project));
    });
  }

  return (
    <div className="project-catalog-panel" id="project-catalog-form">
      <div className="project-catalog-modes">
        {([["attach", text.connect], ["import", text.import], ["create", text.create]] as const).map(([value, label]) => (
          <button key={value} className="botao" type="button" aria-pressed={mode === value} disabled={busy}
            onClick={() => { setMode(value); setPreview(undefined); setError(""); }}>
            {label}
          </button>
        ))}
      </div>
      {connectionForm ? (
        <form onSubmit={saveConnection}>
          <fieldset disabled={busy}>
            <label>{text.connectionName}<input type="text" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={connectionName} onChange={(event) => setConnectionName(event.target.value)} /></label>
            <label>{text.url}<input required type="password" autoComplete="off" value={url} onChange={(event) => setUrl(event.target.value)} /></label>
            <label>{text.token}<input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} /></label>
            <div className="project-catalog-modes">
              <button className="botao primario" type="submit">{text.saveConnection}</button>
              <button className="botao" type="button" onClick={() => { setConnectionForm(false); setUrl(""); setToken(""); setError(""); }}>{text.close}</button>
            </div>
          </fieldset>
        </form>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <label>{text.connection}
              <select value={connection} onChange={(event) => selectConnection(event.target.value)}>
                {catalog.connections.map((id) => <option key={id} value={id}>{connectionLabel(id)}</option>)}
              </select>
            </label>
            <button className="botao" type="button" onClick={() => { setConnectionForm(true); setError(""); }}>{text.newConnection}</button>
            {mode === "attach" ? (
              <label>{text.project}
                <select required value={project} onChange={(event) => setProject(event.target.value)}>
                  <option value="">{text.choose}</option>
                  {projects.data?.projects.map((id) => <option key={id}>{id}</option>)}
                </select>
              </label>
            ) : (
              <>
                {mode === "import" && (
                  <div className="project-catalog-files">
                    <label>{text.file}<input type="file" accept=".json,application/json" onChange={(event) => loadFiles(event.target.files, false)} /></label>
                    <label>{text.folder}<input type="file" {...{ webkitdirectory: "" }} onChange={(event) => loadFiles(event.target.files, true)} /></label>
                  </div>
                )}
                <label>{text.name}<input type="text" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={name} onChange={(event) => { setName(event.target.value); setPreview(undefined); }} /></label>
              </>
            )}
            <label>{text.root}<input type="text" value={root} onChange={(event) => { setRoot(event.target.value); setPreview(undefined); }} /></label>
            {mode === "attach" && projects.data?.projects.length === 0 && <p>{text.empty}</p>}
            {mode === "attach" && projects.error && <p role="alert">{String(projects.error.message ?? projects.error)}</p>}
            {preview && (
              <>
                <p role="status">{text.nodes} {preview.nodes} · {text.edges} {preview.edges} · {text.journal} {preview.journal} · {text.documents} {preview.documents}</p>
                {preview.warnings.length > 0 && <ul>{preview.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>}
              </>
            )}
            <button className="botao primario" type="submit" disabled={mode === "import" && !uploads.length}>
              {mode === "attach" ? text.confirm : mode === "create" ? text.create : preview ? text.commit : text.preview}
            </button>
          </fieldset>
        </form>
      )}
      {busy && <p role="status">{text.busy}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

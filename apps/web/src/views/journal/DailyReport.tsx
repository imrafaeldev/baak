import { canWrite } from "../../role";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../api";
import { Icon } from "../../components/Icon";
import { announce, CopyButton } from "../../components/ui";
import { invalidate, useQuery } from "../../data";
import { fmt } from "../../i18n";
import { locale } from "./labels";
import { zone } from "./model";
import "./daily-report.css";

export interface DailyReportSettings {
  enabled: boolean;
  hour: string;
  zone: string;
  agent: string;
  model: string;
  language: "pt-BR" | "en-US";
}
export interface DailyReportChoice { id: string; label: string }
type Failure = "workspace" | "orca_unavailable" | "launch" | "timeout" | "output" | "journal";
export interface DailyReportView {
  configured: boolean;
  settings: DailyReportSettings;
  nextDeadline: string | null;
  stage: "launching" | "reading" | "ready" | "failed" | null;
  failure: Failure | null;
  report: {
    text: string; from: string; through: string; generatedAt: string; eventCount: number;
    itemsReviewed: number; totalItems: number; model?: string | null;
  } | null;
}

const en = locale === "en-US";
const D = en ? {
  settings: "Configure Daily Report", empty: "Schedule a short update to read aloud in your daily stand-up.",
  scheduled: "Waiting for the first report.", running: "Orca is preparing today's report.",
  disabled: "Daily generation is paused.", next: "Next deadline", copy: "Copy report",
  loading: "Loading report…", unavailable: "The report is unavailable right now.",
  retry: "Try again", close: "Close", save: "Save schedule", saving: "Saving…",
  saved: "Daily Report schedule saved.", active: "Generate every day",
  hour: "Ready by", zone: "Time zone", agent: "Orca agent", model: "Model", language: "Report language",
  choose: "Select", catalog: "Reading the Orca catalog…",
  note: "Baak starts ten minutes before the deadline. The selected Orca agent receives activity from the previous 24 hours.",
  sampled: (n: number, total: number) => `Based on ${fmt(n)} of ${fmt(total)} recorded objects.`,
  errors: {
    workspace: "Link the project root to a workspace in the local Orca.",
    orca_unavailable: "Baak could not reach the local Orca or read its catalog.",
    launch: "Orca could not open a chat with that agent and model.",
    timeout: "Orca did not finish this report in time.",
    output: "The agent did not return a usable report.",
    journal: "Baak could not read the activity needed for the report.",
  },
} : {
  settings: "Configurar Daily Report", empty: "Agende um relato curto para ler na daily.",
  scheduled: "Aguardando o primeiro relato.", running: "O Orca está preparando o relato de hoje.",
  disabled: "A geração diária está pausada.", next: "Próximo prazo", copy: "Copiar relato",
  loading: "Carregando relato…", unavailable: "O relato está indisponível no momento.",
  retry: "Tentar novamente", close: "Fechar", save: "Salvar agendamento", saving: "Salvando…",
  saved: "Agendamento do Daily Report salvo.", active: "Gerar todos os dias",
  hour: "Pronto até", zone: "Fuso horário", agent: "Agente do Orca", model: "Modelo", language: "Idioma do relato",
  choose: "Selecione", catalog: "Consultando o catálogo do Orca…",
  note: "O Baak inicia a geração dez minutos antes do prazo. O agente escolhido recebe a atividade registrada nas 24 horas anteriores.",
  sampled: (n: number, total: number) => `Baseado em ${fmt(n)} de ${fmt(total)} objetos registrados.`,
  errors: {
    workspace: "Cadastre a raiz deste projeto como um workspace no Orca local.",
    orca_unavailable: "O Baak não conseguiu acessar o Orca local ou ler seu catálogo.",
    launch: "O Orca não conseguiu abrir um chat com esse agente e modelo.",
    timeout: "O Orca não terminou o relato a tempo.",
    output: "O agente não devolveu um relato válido.",
    journal: "O Baak não conseguiu ler a atividade necessária para o relato.",
  },
};

function localTimestamp(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone }).format(new Date(value));
}

function errorText(error: Error) {
  if (error instanceof ApiError && error.code === "ORCA_UNAVAILABLE") return D.errors.orca_unavailable;
  return error.message;
}

function SettingsDialog({ project, initial, close }: {
  project: string; initial: DailyReportView; close: () => void;
}) {
  const [draft, setDraft] = useState<DailyReportSettings>(() => initial.configured
    ? initial.settings : { ...initial.settings, zone, language: en ? "en-US" : "pt-BR" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => opener.current?.focus();
  }, []);
  const agents = useQuery(draft.enabled ? ["daily-orca-agents", project] : null,
    (signal) => api.dailyReportCatalog(project, undefined, signal));
  const models = useQuery(draft.enabled && draft.agent ? ["daily-orca-models", project, draft.agent] : null,
    (signal) => api.dailyReportCatalog(project, draft.agent, signal));
  const catalogError = agents.error ?? models.error;
  const canSave = !draft.enabled || agents.data?.some((a) => a.id === draft.agent)
    && models.data?.some((m) => m.id === draft.model);

  function set<K extends keyof DailyReportSettings>(key: K, value: DailyReportSettings[K]) {
    setDraft((before) => ({ ...before, ...(key === "agent" ? { model: "" } : {}), [key]: value }));
    setError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSave || saving) return;
    try {
      // Validate the typed IANA name before sending and retain the draft on errors.
      new Intl.DateTimeFormat(locale, { timeZone: draft.zone.trim() }).format();
    } catch {
      setError(en ? "Enter a valid time zone, such as America/Sao_Paulo." : "Informe um fuso válido, como America/Sao_Paulo.");
      return;
    }
    setSaving(true);
    try {
      await api.saveDailyReport(project, { ...draft, zone: draft.zone.trim() });
      invalidate("daily-report", project);
      announce(D.saved);
      close();
    } catch (err) {
      setError(err instanceof Error ? errorText(err) : D.unavailable);
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="daily-settings" aria-labelledby="daily-settings-title"
      onCancel={(e) => { e.preventDefault(); close(); }}>
      <form onSubmit={save}>
        <header><h2 id="daily-settings-title">{D.settings}</h2>
          <button type="button" aria-label={D.close} onClick={close}><Icon name="fechar" /></button>
        </header>
        <p>{D.note}</p>
        <label className="daily-enable"><input type="checkbox" checked={draft.enabled}
          onChange={(e) => set("enabled", e.currentTarget.checked)} />{D.active}</label>
        <div className="daily-settings-grid">
          <label>{D.hour}<input aria-label={D.hour} type="time" value={draft.hour} required
            onChange={(e) => set("hour", e.currentTarget.value)} /></label>
          <label>{D.zone}<input aria-label={D.zone} value={draft.zone} list="daily-time-zones" required
            onChange={(e) => set("zone", e.currentTarget.value)} /></label>
          <datalist id="daily-time-zones">
            {[...new Set([zone, "America/Sao_Paulo", "America/Bahia", "UTC"])].map((value) => <option key={value} value={value} />)}
          </datalist>
          <label>{D.agent}<select aria-label={D.agent} value={draft.agent} required={draft.enabled}
            disabled={!draft.enabled || !agents.data} onChange={(e) => set("agent", e.currentTarget.value)}>
            <option value="">{D.choose}</option>
            {draft.agent && !agents.data?.some((a) => a.id === draft.agent) && <option value={draft.agent} disabled>{draft.agent}</option>}
            {agents.data?.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          <label>{D.model}<select aria-label={D.model} value={draft.model} required={draft.enabled}
            disabled={!draft.enabled || !models.data} onChange={(e) => set("model", e.currentTarget.value)}>
            <option value="">{D.choose}</option>
            {draft.model && !models.data?.some((m) => m.id === draft.model) && <option value={draft.model} disabled>{draft.model}</option>}
            {models.data?.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          <label>{D.language}<select aria-label={D.language} value={draft.language}
            onChange={(e) => set("language", e.currentTarget.value === "en-US" ? "en-US" : "pt-BR")}>
            <option value="pt-BR">Português</option>
            <option value="en-US">English</option>
          </select></label>
        </div>
        {(agents.loading || models.loading) && draft.enabled && <p role="status">{D.catalog}</p>}
        {catalogError && draft.enabled && <p role="alert">{errorText(catalogError)}{" "}
          <button type="button" className="link" onClick={() => void (agents.error ? agents.reload() : models.reload())}>{D.retry}</button>
        </p>}
        {error && <p role="alert">{error}</p>}
        <footer><button type="submit" disabled={!canSave || saving}>{saving ? D.saving : D.save}</button></footer>
      </form>
    </dialog>
  );
}

export function DailyReport({ project }: { project: string }) {
  const resource = useQuery(["daily-report", project], (signal) => api.dailyReport(project, signal));
  const data = resource.data;
  const current = data?.report;
  const pending = data?.stage === "launching" || data?.stage === "reading";
  const [editing, setEditing] = useState(false);
  const reload = resource.reload;
  useEffect(() => {
    if (!data?.settings.enabled && !pending) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void reload();
    }, pending ? 5_000 : 30_000);
    return () => window.clearInterval(timer);
  }, [data?.settings.enabled, pending, reload]);

  const status = pending ? D.running : data?.failure ? D.errors[data.failure]
    : data?.settings.enabled ? current ? "" : D.scheduled
    : data?.configured ? D.disabled : D.empty;

  return (
    <section className="daily-report" aria-labelledby="daily-report-title">
      <header>
        <h2 id="daily-report-title"><Icon name="documento" />Daily Report</h2>
        <div className="daily-report-actions">
          {current && <CopyButton label={D.copy} text={current.text} />}
          {data && canWrite() && <button className="botao" type="button" onClick={() => setEditing(true)} aria-label={D.settings} title={D.settings}>
            <Icon name="engrenagem" />
          </button>}
        </div>
      </header>
      {current && data && <>
        <blockquote>{current.text}</blockquote>
        <p className="daily-coverage">
          <time dateTime={current.from}>{localTimestamp(current.from, data.settings.zone)}</time>
          <span aria-hidden="true"> → </span>
          <time dateTime={current.through}>{localTimestamp(current.through, data.settings.zone)}</time>
          {" · "}{data.settings.zone}
          {current.itemsReviewed < current.totalItems && <> · {D.sampled(current.itemsReviewed, current.totalItems)}</>}
        </p>
      </>}
      <div className="daily-report-status">
        {resource.error ? <span role="status">{D.unavailable}{" "}
          <button type="button" className="link" onClick={() => void reload()}>{D.retry}</button></span>
          : <span role="status">{data ? status : D.loading}</span>}
        {data?.nextDeadline && <small>{D.next}{" "}
          <time dateTime={data.nextDeadline}>{localTimestamp(data.nextDeadline, data.settings.zone)}</time>
          {!current && <> · {data.settings.zone}</>}
        </small>}
      </div>
      {data && editing && <SettingsDialog project={project} initial={data} close={() => setEditing(false)} />}
    </section>
  );
}

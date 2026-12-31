// Conta aberta: papel, troca de senha, saída e, para quem administra, as pessoas que podem entrar. A senha gerada de uma
// pessoa nova aparece uma única vez, aqui, para ser entregue a ela.
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { browserLocale } from "../i18n/locale";
import { useLayer } from "../layers";
import { currentSession, isAdmin, readOnlyText, type Role } from "../role";
import { Icon } from "./Icon";
import { announce, CopyButton } from "./ui";
import "../styles/account.css";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
interface Person {
  user: string;
  role: Role;
  owner: boolean;
}
const ROLES: Role[] = ["reader", "writer", "admin"];
const ROLE: Record<Role, [string, string]> = {
  reader: [t("Leitura", "Read"), t("vê tudo, não altera nada", "sees everything, changes nothing")],
  writer: [t("Escrita", "Write"), t("também altera os projetos", "also changes the projects")],
  admin: [t("Administração", "Admin"), t("também gerencia contas e conexões", "also manages accounts and connections")],
};

async function call(path: string, method = "GET", body?: object) {
  const response = await fetch(`/api/auth/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json", "X-Baak-Sync": "1", "X-Baak-Locale": browserLocale(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body && JSON.stringify(body),
  });
  const payload = response.status === 204 ? {} : await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error?.message ?? t("Não foi possível concluir.", "Could not complete."));
  return payload;
}

export function AccountButton({ onLogout }: { onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { account, role } = currentSession();
  const reading = role === "reader";
  const label = t(`Sua conta: ${account}`, `Your account: ${account}`) + (reading ? t(", só leitura", ", read only") : "");
  return (
    <>
      <button ref={button} type="button" className="icone fantasma conta-botao" data-papel={role} aria-haspopup="dialog" aria-label={label}
        title={reading ? readOnlyText() : label} onClick={() => setOpen(true)}>
        <Icon name="pessoa" />
      </button>
      {open && (
        <AccountDialog onLogout={onLogout} onClose={() => {
          setOpen(false);
          button.current?.focus();
        }} />
      )}
    </>
  );
}

function AccountDialog({ onClose, onLogout }: { onClose: () => void; onLogout: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const { account, role } = currentSession();
  useLayer("conta", true, onClose);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    onLogout();
  };
  return (
    <dialog ref={dialog} className="conta-dialogo" aria-labelledby={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <header>
        <h2 id={title}>{t("Sua conta", "Your account")}</h2>
        <button type="button" onClick={onClose}>{t("Fechar", "Close")}</button>
      </header>
      <p className="conta-atual">
        <strong>{account}</strong>
        <span className="selo" data-papel={role}>{ROLE[role][0]}</span>
        <span className="muted">{ROLE[role][1]}</span>
      </p>
      {role === "reader" && <p className="aviso">{readOnlyText()}</p>}
      <div className="conta-acoes">
        <button type="button" onClick={() => void signOut()}><Icon name="sair" /> {t("Sair", "Sign out")}</button>
      </div>
      <PasswordForm />
      {isAdmin() && <People />}
    </dialog>
  );
}

function PasswordForm() {
  const [state, set] = useState<{ busy?: boolean; error?: string; done?: boolean }>({});
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (data.get("password") !== data.get("confirm")) return set({ error: t("As senhas não coincidem.", "The passwords do not match.") });
    set({ busy: true });
    try {
      await call("password", "POST", { current: data.get("current"), password: data.get("password") });
      form.reset();
      set({ done: true });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  };
  return (
    <details>
      <summary>{t("Trocar a senha", "Change the password")}</summary>
      <form onSubmit={(e) => void submit(e)}>
        <label>{t("Senha atual", "Current password")}<input name="current" type="password" required autoComplete="current-password" /></label>
        <label>{t("Nova senha", "New password")}<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        <label>{t("Confirme a nova senha", "Confirm the new password")}<input name="confirm" type="password" required minLength={8} autoComplete="new-password" /></label>
        <button type="submit" className="primario" disabled={state.busy}>{t("Trocar senha", "Change password")}</button>
        {state.error && <p role="alert" className="erro">{state.error}</p>}
        {state.done && <p role="status">{t("Senha trocada. As outras sessões desta conta foram encerradas.", "Password changed. The other sessions of this account were ended.")}</p>}
      </form>
    </details>
  );
}

function People() {
  const heading = useId();
  const me = currentSession().account;
  const [people, setPeople] = useState<Person[]>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [secret, reveal] = useState<{ user: string; password: string }>();
  const [removing, setRemoving] = useState("");
  const load = useCallback(() => call("accounts").then((r) => setPeople(r.accounts), (e: Error) => fail(e.message)), []);
  useEffect(() => void load(), [load]);
  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    fail("");
    try {
      announce(await work());
    } catch (e) {
      fail((e as Error).message);
    } finally {
      await load();
      setBusy(false);
    }
  };
  const path = (user: string) => `accounts/${encodeURIComponent(user)}`;
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const made = await call("accounts", "POST", { user: data.get("user"), role: data.get("role") });
      form.reset();
      reveal({ user: made.user, password: made.password });
      return t(`${made.user} já pode entrar`, `${made.user} can sign in now`);
    });
  };
  return (
    <section aria-labelledby={heading} className="conta-pessoas">
      <h3 id={heading}>{t("Pessoas", "People")}</h3>
      <p className="muted">
        {t("Os papéis valem no visualizador. Agentes e a linha de comando usam o acesso direto ao banco e continuam gravando.",
          "Roles apply to the viewer. Agents and the command line use direct database access and keep writing.")}
      </p>
      {error && <p role="alert" className="erro">{error}</p>}
      {secret && (
        <div className="aviso conta-senha" role="status">
          <p>{t(`Senha de ${secret.user}. Copie agora: ela não aparece de novo.`, `Password of ${secret.user}. Copy it now: it is not shown again.`)}</p>
          <code>{secret.password}</code> <CopyButton text={secret.password} label={t("Copiar senha", "Copy password")} />
        </div>
      )}
      <ul>
        {people?.map((p) => (
          <li key={p.user} data-pessoa={p.user}>
            <strong>{p.user}</strong>
            {p.owner || p.user === me ? (
              <span className="muted">{ROLE[p.role][0]}{p.owner ? t(" · primeira conta", " · first account") : t(" · você", " · you")}</span>
            ) : (
              <>
                <select aria-label={t(`Papel de ${p.user}`, `Role of ${p.user}`)} value={p.role} disabled={busy}
                  onChange={(e) => {
                    const role = e.target.value as Role;
                    void run(async () => {
                      await call(path(p.user), "PUT", { role });
                      return t(`${p.user}: ${ROLE[role][0]}`, `${p.user}: ${ROLE[role][0]}`);
                    });
                  }}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE[r][0]}</option>)}
                </select>
                <button type="button" disabled={busy} aria-label={t(`Gerar nova senha para ${p.user}`, `Generate a new password for ${p.user}`)}
                  onClick={() => void run(async () => {
                    reveal({ user: p.user, password: (await call(path(p.user), "PUT", { resetPassword: true })).password });
                    return t("Senha nova gerada", "New password generated");
                  })}>
                  {t("Nova senha", "New password")}
                </button>
                <button type="button" disabled={busy} data-confirmar={removing === p.user || undefined}
                  aria-label={removing === p.user ? t(`Confirmar a remoção de ${p.user}`, `Confirm removing ${p.user}`) : t(`Remover ${p.user}`, `Remove ${p.user}`)}
                  onBlur={() => setRemoving("")}
                  onClick={() => {
                    if (removing !== p.user) return setRemoving(p.user);
                    setRemoving("");
                    void run(async () => {
                      await call(path(p.user), "DELETE");
                      return t(`${p.user} não entra mais`, `${p.user} can no longer sign in`);
                    });
                  }}>
                  {removing === p.user ? t("Confirmar", "Confirm") : t("Remover", "Remove")}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add}>
        <label>{t("Nome de usuário", "Username")}<input name="user" required maxLength={128} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <label>{t("Papel", "Role")}
          <select name="role" defaultValue="reader">
            {ROLES.map((r) => <option key={r} value={r}>{ROLE[r].join(": ")}</option>)}
          </select>
        </label>
        <button type="submit" className="primario" disabled={busy}>{t("Adicionar pessoa", "Add person")}</button>
      </form>
    </section>
  );
}

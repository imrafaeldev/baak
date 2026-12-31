// Raiz do app: lê a rota (router.ts), escolhe a tela no registro (screens.tsx) e a desenha dentro da casca
// (components/Shell.tsx). Sem projeto na URL mostra a lista de projetos; links antigos do viewer (`#sel=…`) abrem o
// grafo do último projeto usado.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CodeHost } from "./components/CodePanel";
import { Icon } from "./components/Icon";
import { LanguagePicker } from "./components/LanguagePicker";
import { Shell } from "./components/Shell";
import { Empty } from "./components/ui";
import { restoreSession, setSession } from "./role";
import { clearSnapshots, refreshSnapshot, reopenOffline, setAccount } from "./snapshots";
import { invalidate, queriesInFlight, resetQueries, useApi } from "./data";
import { T } from "./i18n";
import { bootstrapMessages } from "./i18n/bootstrap";
import { browserLocale } from "./i18n/locale";
import { adminRedirect, href, lastProject, legacyTarget, navigate, useRoute } from "./router";
import { SCREENS, startScreenPreload } from "./screens";
import { ConfigView } from "./views/Config";
import { ProjectsView } from "./views/home/ProjectsView";
import "./styles/setup.css";

export function App() {
  const [locale, setLocale] = useState(browserLocale);
  const messages = bootstrapMessages[locale];
  const [bootstrap, setBootstrap] = useState<"checking" | "setup" | "ready" | "remote">("checking");
  const [authenticated, setAuthenticated] = useState<boolean | undefined>();
  const [accountSetup, setAccountSetup] = useState<{ codeRequired: boolean } | null>(null);
  const [hasLogin, setHasLogin] = useState(true);
  const [message, setMessage] = useState("");
  const [startingDatabase, setStartingDatabase] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "baak.locale" || event.key === null) {
        const selected = browserLocale();
        document.documentElement.lang = selected;
        setLocale(selected);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/bootstrap", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok && response.headers.get("content-type")?.includes("application/json")
        ? await response.json() : null)
      .then((state) => {
        if (!state?.required) return setBootstrap("ready");
        if (state.origin && state.origin !== location.origin) {
          let target: URL;
          try { target = new URL(state.origin); } catch { return setBootstrap("remote"); }
          if (target.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
            || !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
            setBootstrap("remote");
          } else {
            location.replace(target.origin);
          }
          return;
        }
        setBootstrap("setup");
      })
      .catch(() => { if (!controller.signal.aborted) setBootstrap("ready"); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (bootstrap !== "ready") return;
    fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" })
      .then((response) => response.ok ? response.json() : { authenticated: false })
      .then(async (state) => {
        setAccountSetup(state.setupRequired === true ? { codeRequired: state.setupCodeRequired === true } : null);
        // no account: this server has no sign-in, so there is nothing to sign out of
        if (state.authenticated && !state.account) setHasLogin(false);
        if (state.authenticated) setSession(state.account ?? null, state.role);
        if (state.authenticated) await setAccount(state.account ?? null).catch(() => {});
        else await clearSnapshots().catch(() => {});
        setAuthenticated(state.authenticated === true);
      }, async () => {
        restoreSession();
        setAuthenticated(await reopenOffline().catch(() => false));
      });
  }, [bootstrap]);
  useEffect(() => {
    if (bootstrap !== "setup") return;
    let cancelled = false;
    let continuing = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (attempt: number) => {
      try {
        const response = await fetch(`/api/health?setup-transition=${Date.now()}`, { cache: "no-store" });
        if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
          if (!cancelled) location.reload();
          return;
        }
      } catch { /* server is switching to the configured database */ }
      if (!cancelled && attempt < 60) timer = setTimeout(() => void check(attempt + 1), 1000);
      else if (!cancelled) {
        setMessage(messages.databaseFailed);
        setStartupFailed(true);
      }
    };
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== "baak-setup-complete") return;
      if (continuing) return;
      continuing = true;
      setMessage(messages.databaseStarting);
      try {
        const response = await fetch("/api/setup/continuar", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
        });
        if (!response.ok) throw new Error("setup pending");
        if (cancelled) return;
        setStartingDatabase(true);
        void check(0);
      } catch {
        continuing = false;
        if (!cancelled) {
          setMessage(messages.continueFailed);
          setStartupFailed(true);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => { cancelled = true; if (timer) clearTimeout(timer); window.removeEventListener("message", onMessage); };
  }, [bootstrap, messages]);
  if (bootstrap === "checking") return <main className="baak-setup-loading" role="status">{messages.checking}</main>;
  if (bootstrap === "remote") return <main className="baak-setup-loading">{messages.remote}</main>;
  if (bootstrap === "setup") return (
    <main className="baak-setup-shell">
      {message && <p className="baak-setup-message" role="status">{message}</p>}
      {startupFailed && <button type="button" onClick={() => location.reload()}>{messages.retry}</button>}
      {!startingDatabase && <iframe ref={frame} className="baak-setup-frame" title={messages.setupTitle} src="/setup?auto=1" />}
    </main>
  );
  if (authenticated === undefined) return <main className="baak-setup-loading" role="status">{messages.checkingSession}</main>;
  return authenticated ? <Application onLogout={!hasLogin ? undefined : () => {
    resetQueries();
    void clearSnapshots().catch(() => {});
    setAuthenticated(false);
  }} /> : <Login
    key={accountSetup ? "setup" : "login"}
    setup={accountSetup}
    onSetupFinished={() => setAccountSetup(null)}
    onAuthenticated={() => {
      setAccountSetup(null);
      setAuthenticated(true);
    }}
  />;
}

function Login({ setup, onSetupFinished, onAuthenticated }: {
  setup: { codeRequired: boolean } | null;
  onSetupFinished: () => void;
  onAuthenticated: () => void;
}) {
  const english = browserLocale() === "en-US";
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = setup ? (english ? "Create account" : "Criar conta") : (english ? "Sign in" : "Entrar");
  const failed = setup ? (english ? "Could not create the account." : "Não foi possível criar a conta.")
    : (english ? "Could not sign in." : "Não foi possível entrar.");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (setup && password !== confirmPassword) {
      setError(english ? "The passwords do not match." : "As senhas não coincidem.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(setup ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ user, password, remember, ...(setup?.codeRequired ? { setupCode } : {}) }),
      });
      if (setup && response.status === 409) return onSetupFinished();
      if (!response.ok) {
        if (!setup && response.status === 401) {
          setError(english ? "Invalid username or password." : "Usuário ou senha inválidos.");
        } else if (setup && response.status === 403) {
          setError(english ? "Check the setup code and use HTTPS or open Baak on this server." : "Confira o código de configuração e use HTTPS ou abra o Baak no próprio servidor.");
        } else if (setup && response.status === 400) {
          setError(english ? "Enter a valid username and a password of at least 8 characters." : "Informe um usuário válido e uma senha de pelo menos 8 caracteres.");
        } else if (response.status === 429) {
          setError(english ? "Try again in a moment." : "Tente novamente em instantes.");
        } else {
          setError(failed);
        }
        return;
      }
      const state = await response.json();
      setSession(state.account ?? null, state.role);
      await setAccount(state.account ?? null).catch(() => {});
      onAuthenticated();
    } catch {
      setError(failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="baak-login-shell">
      <form className="baak-login-card" onSubmit={submit}>
        <p className="baak-login-marca"><Icon name="logo" className="ico logo" />{T.app.brand}</p>
        <h1>{title}</h1>
        {setup?.codeRequired && (
          <label>{english ? "Setup code shown on the server" : "Código de configuração exibido no servidor"}
            <input type="text" required autoComplete="off" autoCapitalize="none" spellCheck={false} value={setupCode} onChange={(e) => setSetupCode(e.target.value)} />
          </label>
        )}
        <label>{english ? "Username" : "Usuário"}<input type="text" required autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" /></label>
        <label>{english ? "Password" : "Senha"}<input type="password" required minLength={setup ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={setup ? "new-password" : "current-password"} /></label>
        {setup && (
          <label>{english ? "Confirm password" : "Confirme a senha"}
            <input type="password" required autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          </label>
        )}
        <label className="baak-login-lembrar">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {english ? "Remember this browser" : "Lembrar deste navegador"}
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primario" disabled={busy || !user.trim() || !password}>
          {busy ? (setup ? (english ? "Creating account…" : "Criando conta…") : (english ? "Signing in…" : "Entrando…")) : title}
        </button>
        <LanguagePicker className="baak-login-idioma" />
      </form>
    </main>
  );
}

function Application({ onLogout }: { onLogout?: () => void }) {
  const route = useRoute();
  const screen = route.project ? SCREENS[route.view] : route.view === "admin" ? SCREENS.config : undefined;
  useLegacyLinks();
  // Grafo e Canvas fora da entrada (PERF-01): baixados depois da primeira tela, em ociosidade ou por intenção
  useEffect(() => startScreenPreload(queriesInFlight), []);
  const legacyAdmin = adminRedirect(route);
  useEffect(() => {
    if (legacyAdmin) navigate(legacyAdmin, { replace: true });
  }, [legacyAdmin]);
  useEffect(() => {
    // a rede voltou: as telas abertas buscam de novo o que estava guardado
    const refresh = () => {
      if (route.project && navigator.onLine) void refreshSnapshot(route.project).catch(() => {});
    };
    refresh();
    const online = () => { refresh(); invalidate(); };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [route.project]);
  return (
    <Shell route={route} screen={screen} onLogout={onLogout}>
      {legacyAdmin ? null : route.view === "admin" ? (
        <ConfigView />
      ) : !route.project ? (
        <ProjectsView />
      ) : screen ? (
        <CodeHost project={route.project}>{screen.render({ project: route.project, arg: route.arg, route })}</CodeHost>
      ) : (
        <div className="pagina">
          <Empty action={<a href={href(route.project)}>{T.app.backHome}</a>}>{T.app.unknownScreen(route.view)}</Empty>
        </div>
      )}
    </Shell>
  );
}

/** `#sel=…`, `#c=…`, `#t=…`, `#mud=…`: estado do grafo do viewer antigo → grafo do último projeto (ou do primeiro). */
function useLegacyLinks() {
  const route = useRoute();
  const legacy = !route.project && /^#[^/]+=/.test(location.hash);
  const projects = useApi("projectsLight");
  useEffect(() => {
    if (!legacy || !projects.data?.length) return;
    const names = projects.data.map((p) => p.name);
    const last = lastProject();
    const project = last && names.includes(last) ? last : names[0];
    const target = legacyTarget(location.hash, project);
    if (target) navigate(target, { replace: true });
  }, [legacy, projects.data]);
}

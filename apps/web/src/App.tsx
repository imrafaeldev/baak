// Raiz do app: lê a rota (router.ts), escolhe a tela no registro (screens.tsx) e a desenha dentro da casca
// (components/Shell.tsx). Sem projeto na URL mostra a lista de projetos; links antigos do viewer (`#sel=…`) abrem o
// grafo do último projeto usado.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Shell } from "./components/Shell";
import { Empty } from "./components/ui";
import { clearSnapshots, refreshSnapshot, reopenOffline, setAccount } from "./snapshots";
import { invalidate, resetQueries, useApi } from "./data";
import { T } from "./i18n";
import { adminRedirect, href, lastProject, legacyTarget, navigate, useRoute } from "./router";
import { SCREENS } from "./screens";
import { ConfigView } from "./views/Config";
import { ProjectsView } from "./views/home/ProjectsView";
import "./styles/setup.css";

export function App() {
  const [bootstrap, setBootstrap] = useState<"checking" | "setup" | "ready" | "remote">("checking");
  const [authenticated, setAuthenticated] = useState<boolean | undefined>();
  const [message, setMessage] = useState("");
  const [startingDatabase, setStartingDatabase] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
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
        if (state.authenticated) await setAccount(state.account ?? null).catch(() => {});
        else await clearSnapshots().catch(() => {});
        setAuthenticated(state.authenticated === true);
      }, async () => setAuthenticated(await reopenOffline().catch(() => false)));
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
        setMessage("Não foi possível iniciar o banco configurado. Confira o terminal, reinicie o Baak e volte a esta página.");
        setStartupFailed(true);
      }
    };
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== "baak-setup-complete") return;
      if (continuing) return;
      continuing = true;
      setMessage("Configuração concluída. Iniciando o banco…");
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
          setMessage("Não foi possível continuar. Reabra a configuração para tentar novamente.");
          setStartupFailed(true);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => { cancelled = true; if (timer) clearTimeout(timer); window.removeEventListener("message", onMessage); };
  }, [bootstrap]);
  if (bootstrap === "checking") return <main className="baak-setup-loading" role="status">Verificando configuração…</main>;
  if (bootstrap === "remote") return <main className="baak-setup-loading">A configuração inicial deve ser feita localmente na máquina que executa o Baak, por segurança.</main>;
  if (bootstrap === "setup") return (
    <main className="baak-setup-shell">
      {message && <p className="baak-setup-message" role="status">{message}</p>}
      {startupFailed && <button type="button" onClick={() => location.reload()}>{T.ui.retry}</button>}
      {!startingDatabase && <iframe ref={frame} className="baak-setup-frame" title="Configuração inicial do Baak" src="/setup?auto=1" />}
    </main>
  );
  if (authenticated === undefined) return <main className="baak-setup-loading" role="status">Verificando sessão…</main>;
  return authenticated ? <Application onLogout={() => {
    resetQueries();
    void clearSnapshots().catch(() => {});
    setAuthenticated(false);
  }} /> : <Login onAuthenticated={() => setAuthenticated(true)} />;
}

function Login({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ user, password }),
      });
      if (!response.ok) throw new Error("Usuário ou senha inválidos.");
      await setAccount((await response.json()).account ?? null).catch(() => {});
      onAuthenticated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="baak-login-shell">
      <form className="baak-login-card" onSubmit={submit}>
        <h1>Entrar</h1>
        <label>Usuário<input autoFocus value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" /></label>
        <label>Senha<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy || !user || !password}>{busy ? "Entrando…" : "Entrar"}</button>
      </form>
    </main>
  );
}

function Application({ onLogout }: { onLogout: () => void }) {
  const route = useRoute();
  const screen = route.project ? SCREENS[route.view] : route.view === "admin" ? SCREENS.config : undefined;
  useLegacyLinks();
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
        screen.render({ project: route.project, arg: route.arg, route })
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

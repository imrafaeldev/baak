// Configuração dos harnesses (config.html): modelos, esforços e perfil por papel de cada harness, validação, preview do
// plano, aplicação e reversão. Fala com o painel local do baak (`baak config panel`), um servidor à parte com token de
// sessão (`X-Baak-Token`), `Host` e `Origin` conferidos e sem CORS (ver o comentário de transporte em api.ts): a tela
// só lê e escreve quando é servida pelo próprio painel; de outra origem mostra por que o navegador recusa.
import { useEffect, useId, useState } from "react";
import { api, clearPanelSession, type ConfigHarness, type ConfigState, type PanelConnection, PanelError, panelSession } from "../api";
import { Failure, Loading, Notice, ScreenHeader, TabPanel, Tabs } from "../components/ui";
import { invalidate, useQuery } from "../data";
import { T } from "../i18n";
import { href, lastProject, setParams, useRoute, useUrlParam } from "../router";
import { ApplyCard } from "./config/Apply";
import { ConnectForm } from "./config/Connect";
import { ProfileCard } from "./config/Profile";
import { useConfigPanel } from "./config/useConfigPanel";
import "../styles/config.css";

const K = T.config;

function HarnessInfo({ name, harness }: { name: string; harness: ConfigHarness }) {
  const cap = harness.capacidades;
  const label = K.harnessNames[name] ?? name;
  return (
    <>
      <p className="cf-meta">
        {cap.instalado ? K.info.installed(label, cap.versao || K.info.unknownVersion) : K.info.notInstalled(label)}
        {` · ${K.info.delegation}: ${cap.delegacao.mecanismo} · ${K.info.commands}: ${cap.comandos.formato}`}
      </p>
      {cap.avisos.length > 0 && (
        <ul className="cf-lista">
          {cap.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      <details className="cf-limites">
        <summary>{K.info.limitations}</summary>
        <ul className="cf-lista">
          {cap.limitacoes.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </>
  );
}

function Connected({ conn, onConnect, onDisconnect }: { conn: PanelConnection; onConnect: (base: string, token: string) => void; onDisconnect: () => void }) {
  const tabs = useId();
  const resource = useQuery(["config-state", conn.base, conn.token], () => api.configState(conn));
  // a revisão esperada do salvar sai deste estado: entrar na tela sempre lê de novo
  useEffect(() => invalidate("config-state"), []);
  const panel = useConfigPanel(conn, resource);
  const [wanted, setHarness] = useUrlParam("harness", "");
  const state: ConfigState | undefined = resource.data;
  const names = state ? Object.keys(state.harnesses) : [];
  const active = names.includes(wanted) ? wanted : names[0];
  const harness = state && active ? state.harnesses[active] : undefined;
  const draft = active ? panel.draftOf(active) : undefined;

  const failure = resource.error;
  const blocked = failure instanceof PanelError && failure.code === "PANEL_UNREACHABLE" && !!conn.base;

  return (
    <>
      <ScreenHeader
        title={K.title}
        sub={K.sub}
        actions={
          state && active ? (
            <button type="button" id="cf-atualizar" disabled={panel.busy} onClick={() => panel.refreshCatalogs(active)}>
              {K.refreshCatalogs}
            </button>
          ) : undefined
        }
      />
      <AdminSteps panel={conn.base} />
      <p className="cf-meta cf-sessao">
        {state ? `${K.host(hostOf(conn.base))} · ${K.project(state.projeto, state.diretorio, state.arquivo)}` : K.connect.session(conn.base)}{" "}
        <button type="button" className="link" onClick={onDisconnect}>
          {K.connect.other}
        </button>
      </p>
      {state === undefined && !failure && <Loading what={K.loading} />}
      {state === undefined && failure && (
        <>
          <Failure error={failure} retry={() => void resource.reload()} />
          {blocked && (
            <Notice tone="atencao">
              <div>
                <strong>{K.errors.blockedTitle}</strong>
                <p>{K.errors.blockedBody(conn.base, location.origin)}</p>
                <a href={`${conn.base}/#t=${encodeURIComponent(conn.token)}`} rel="noreferrer noopener">
                  {K.errors.openOwn}
                </a>
              </div>
            </Notice>
          )}
          <ConnectForm onConnect={onConnect} />
        </>
      )}
      {state && names.length === 0 && <p className="muted">{K.empty}</p>}
      {state && active && harness && draft && (
        <>
          <p className={`cf-estado${panel.status.text ? "" : " cf-estado-vazio"}`} role="status" aria-live="polite" data-tipo={panel.status.tone}>
            {panel.status.text || K.pick}
          </p>
          <Tabs
            ids={tabs}
            label={K.harnesses}
            active={active}
            onChange={(h) => {
              setHarness(h);
              panel.clearStatus();
            }}
            items={names.map((n) => ({ id: n, label: K.harnessNames[n] ?? n }))}
          />
          <TabPanel ids={tabs} active={active} className="cf-painel">
            <HarnessInfo name={active} harness={harness} />
            <ProfileCard
              state={state}
              harness={harness}
              draft={draft}
              busy={panel.busy}
              onOverride={(o) => panel.toggleOverride(active, o)}
              onChange={(role, next) => panel.edit(active, (d) => ({ ...d, dirty: true, errors: omitKey(d.errors, role), roles: { ...d.roles, [role]: next } }))}
              onValidate={() => panel.validate(active)}
              onSave={() => panel.save(active)}
            />
            <ApplyCard
              key={active}
              harness={harness}
              scope={panel.scopeOf(active)}
              plan={panel.plans[active]}
              dirty={draft.dirty}
              busy={panel.busy}
              onScope={(s) => panel.setScope(active, s)}
              onPreview={() => panel.preview(active)}
              onApply={(force) => panel.apply(active, force)}
              onRevert={() => panel.revert(active)}
            />
          </TabPanel>
        </>
      )}
    </>
  );
}

const hostOf = (base: string) => {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
};

const Cmd = ({ children }: { children: string }) => <code className="cf-cmd">{children}</code>;

/**
 * As três etapas que a administração local separa (NAV-05): registrar o MCP nos harnesses, testar a conexão com o
 * painel e aplicar perfis. Só comandos e o host do painel aparecem; o token fica na sessão do navegador.
 */
function AdminSteps({ panel }: { panel: string }) {
  const S = K.steps;
  return (
    <section className="cf-etapas" aria-labelledby="cf-etapas-titulo">
      <h2 id="cf-etapas-titulo">{S.title}</h2>
      <ol>
        <li>
          <strong>{S.register}</strong>
          <p>{S.registerBody}</p>
          <p>
            <Cmd>baak install</Cmd> <span className="muted">{S.undo}</span> <Cmd>baak uninstall</Cmd>
          </p>
        </li>
        <li>
          <strong>{S.test}</strong>
          <p>{S.testBody}</p>
          <p>
            <Cmd>baak config open</Cmd> <Cmd>baak config doctor</Cmd>
          </p>
          <p className={panel ? "cf-ok" : "muted"} role="status">
            {panel ? S.connected(hostOf(panel)) : S.notConnected}
          </p>
        </li>
        <li>
          <strong>{S.apply}</strong>
          <p>{S.applyBody}</p>
          <p>
            <Cmd>baak config preview</Cmd> <Cmd>baak config apply</Cmd> <span className="muted">{S.undo}</span> <Cmd>baak config revert</Cmd>
          </p>
        </li>
      </ol>
    </section>
  );
}

function omitKey<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = map;
  return rest;
}

import { LocalAssistant } from "../components/CanvasAI";
export function ConfigView() {
  const route = useRoute();
  const urlToken = route.query.get("t");
  const urlBase = route.query.get("u");
  const [conn, setConn] = useState<PanelConnection>(() => panelSession({ token: urlToken, base: urlBase }));
  // o token não fica na URL (histórico, compartilhamento): vai para a sessão do navegador e sai do endereço
  useEffect(() => {
    if (!urlToken && !urlBase) return;
    if (urlToken) setConn(panelSession({ token: urlToken, base: urlBase }));
    setParams({ t: undefined, u: undefined });
  }, [urlToken, urlBase]);

  const connect = (base: string, token: string) => setConn(panelSession({ token, base }));
  const disconnect = () => {
    clearPanelSession();
    setConn({ base: "", token: "" });
  };
  const last = lastProject();
  return (
    <div className="pagina pcf">
      <LocalAssistant />
      {last && (
        <a className="voltar" href={href(last)}>
          {K.backTo(last)}
        </a>
      )}
      {conn.token ? (
        <Connected key={`${conn.base}|${conn.token}`} conn={conn} onConnect={connect} onDisconnect={disconnect} />
      ) : (
        <>
          <ScreenHeader title={K.title} sub={K.sub} />
          <AdminSteps panel="" />
          <ConnectForm onConnect={connect} notice />
        </>
      )}
    </div>
  );
}

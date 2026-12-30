import { lastCanvas,graphOfCanvas } from "../../canvas/return";
// Tela Projetos (home.html do viewer): um cartão por projeto com totais, indicadores e trilhas.
import { useEffect, useState } from "react";
import { download, savedProjects } from "../../snapshots";
import { Async, CopyButton, ScreenHeader } from "../../components/ui";
import { useApi } from "../../data";
import { fmt, T } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { href } from "../../router";
import "../../styles/home.css";
import { ProjectCatalog } from "./ProjectCatalog";
import { useExampleProject } from "../../components/ViewerTours";
import { tourCopy } from "../../tourContent";

const P = T.projects;
const english = browserLocale() === "en-US";

export function ProjectsView() {
  const [saved, setSaved] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState("");
  useEffect(() => { void savedProjects().then(setSaved).catch(() => {}); }, []);
  async function save(name: string) {
    setBusy(name);
    setFailed("");
    try {
      await download(name);
      setSaved(await savedProjects());
    } catch {
      setFailed(name);
    } finally {
      setBusy("");
    }
  }
  const example = useExampleProject();
  const tour = tourCopy();
  const projects = useApi("projectsLight");
  const summaries = useApi("projects");
  return (
    <div className="pagina">
      <ScreenHeader title={P.title} sub={P.sub} />
      <ProjectCatalog />
      {desktop && !!projects.data?.length && (
        <p>
          <AddFolder />
        </p>
      )}
      <Async
        of={projects}
        loading={P.loading}
        empty={(list) => list.length === 0}
        emptyText={<NoProjects onRefresh={() => void projects.reload()} />}
      >
        {(list) => (
          <ul className="cartoes">
            {list.map((basic) => {
              const p = summaries.data?.find((summary) => summary.name === basic.name) ?? basic;
              const point=lastCanvas(p.name);
              const indicators = (
                [
                  ["overdue", p.overdue, P.overdue, true],
                  ["suspect", p.suspect, P.suspect, true],
                  ["openChanges", p.openChanges, P.openChanges, false],
                  ["writes7d", p.writes7d, P.writes7d, false],
                ] as const
              ).filter(([, n]) => typeof n === "number");
              return (
                <li key={p.name} className="projeto">
                  <a className="cartao projeto-cartao" href={href(p.name)}>
                    <strong>{p.name === example ? tour.example : p.name}</strong>
                    {p.name === example && <span className="muted">{tour.exampleDescription}</span>}
                    {p.nodes !== undefined && p.edges !== undefined && <span className="muted">{P.totals(p.nodes, p.edges, p.canvases)}</span>}
                    {p.root && <code className="muted">{p.root}</code>}
                    <span className="muted">{p.revision !== undefined && P.revision(p.revision)}</span>
                    {indicators.length > 0 && (
                      <ul className="indicadores" aria-label={P.indicators(p.name)}>
                        {indicators.map(([k, n, label, alert]) => (
                          <li key={k} className={alert && n ? "alerta" : undefined}>
                            {fmt(n ?? 0)} {label}
                          </li>
                        ))}
                      </ul>
                    )}
                  </a>
                  {point && <a className="botao" href={graphOfCanvas(p.name,point.id,point.section)}>{english?"Resume investigation":"Retomar investigação"}</a>}
                  <button className="botao" type="button" disabled={!!busy} onClick={() => void save(p.name)}>
                    {busy === p.name ? (english ? "Downloading…" : "Baixando…") : saved.includes(p.name) ? (english ? "Update offline copy" : "Atualizar cópia offline") : (english ? "Make available offline" : "Disponibilizar offline")}
                  </button>
                  {failed === p.name && <p role="alert">{english ? "Could not download the project. Try again." : "Não foi possível baixar o projeto. Tente novamente."}</p>}
                  {p.trails && p.trails.length > 0 && (
                    <ul className="trilhas" aria-label={P.trails(p.name)}>
                      {p.trails.map((t) => (
                        <li key={t.id}>
                          <a href={href(p.name, "graph", undefined, { t: t.id, passo: "1" })} title={P.trailOpen(t.title)}>
                            {t.title}
                          </a>
                          <small className="muted"> — {P.trailDetail(t)}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Async>
    </div>
  );
}

// The desktop app marks its window and answers this link with the system's folder picker (apps/desktop).
const desktop = "__BAAK_DESKTOP__" in globalThis;

function AddFolder() {
  return (
    <a className="botao" href="/desktop/add-folder">
      {P.addFolder}
    </a>
  );
}

function NoProjects({ onRefresh }: { onRefresh: () => void }) {
  const options = [
    [P.emptyCreateTitle, P.emptyCreateText, P.emptyCreateCommand],
    [P.emptyImportTitle, P.emptyImportText, P.emptyImportCommand],
  ] as const;
  const terminal = (
    <>
      <p>{P.emptyIntro}</p>
      <ul className="sem-projetos-opcoes">
        {options.map(([title, text, command]) => (
          <li key={title}>
            <h3>{title}</h3>
            <p className="muted">{text}</p>
            <div className="sem-projetos-cmd">
              <code>{command}</code>
              <CopyButton text={command} label={P.emptyCopy} />
            </div>
          </li>
        ))}
      </ul>
      <ul className="muted sem-projetos-notas">
        <li>{P.emptyDuplicate}</li>
        <li>{P.emptyRoot}</li>
        <li>{P.emptyOffline}</li>
      </ul>
      <p>
        {P.emptyRefresh}{" "}
        <button className="botao" type="button" onClick={onRefresh}>
          {P.emptyRefreshButton}
        </button>
      </p>
    </>
  );
  return (
    <div className="sem-projetos">
      <h2>{P.emptyTitle}</h2>
      {desktop ? (
        <>
          <p>{P.addFolderIntro}</p>
          <p>
            <AddFolder />
          </p>
          <details>
            <summary>{P.addFolderTerminal}</summary>
            {terminal}
          </details>
        </>
      ) : (
        terminal
      )}
    </div>
  );
}

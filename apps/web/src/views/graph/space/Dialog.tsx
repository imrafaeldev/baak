// Tela do espaço 3D. No computador a cena ocupa tudo e os painéis flutuam sobre ela: caminho e busca no alto, leitura à
// direita, tipos e linha do tempo embaixo. No celular há uma folha só, com um baralho: deslizar leva a câmera de uma
// comunidade a outra ou, com um objeto em foco, gira os vizinhos em volta dele.
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inverseOf } from "../../../api";
import { StatusChip, TypeChip } from "../../../components/common";
import { Icon, typeIcon } from "../../../components/Icon";
import { fmt, relationReading, shortDate, T, typeLabel } from "../../../i18n";
import { useTheme } from "../../../theme";
import { useGraph } from "../context";
import type { SpaceData } from "./data";
import { createScene, type Level, type SceneHandlers, type SpaceScene } from "./scene";
import { VideoExport } from "./VideoExport";
import "./space.css";

const copy = T.graph.spatial;
const ALL: Level = { kind: "all" };
const same = (a: Level, b: Level) => a.kind === b.kind && (a.kind === "all" || a.at === (b as { at: number }).at);
const tone = (token: string) => ({ "--cor": `var(${token})` }) as CSSProperties;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** a data do dia, sem o fuso empurrá-la para a véspera */
const dayLabel = (day?: string) => (day ? shortDate(`${day}T12:00:00`) : "");

export default function SpaceDialog({ data, close }: { data: SpaceData; close: () => void }) {
  const { mobile, reducedMotion, state, actions, project } = useGraph();
  const { theme, scheme } = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<SpaceScene>();
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** de onde se veio até aqui; o último é o que está na tela */
  const [trail, setTrail] = useState<Level[]>([ALL]);
  const level = trail[trail.length - 1];
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [type, setType] = useState("");
  const [touring, setTouring] = useState(false);
  const [timing, setTiming] = useState(false);
  const [playing, setPlaying] = useState(false);
  const { nodes, communities, days } = data;

  const go = useCallback((next: Level) => {
    setQuery("");
    setSearching(false);
    setTrail((t) => {
      if (same(t[t.length - 1], next)) return t;
      if (next.kind === "all") return [ALL];
      const back = t.findIndex((l) => same(l, next));
      if (back > 0) return t.slice(0, back + 1);
      return next.kind === "community" ? [ALL, next] : [...t, next];
    });
  }, []);
  /** escolha da pessoa: o passeio para */
  const pickLevel = (next: Level) => (setTouring(false), go(next));
  const up = () => (setTouring(false), setTrail((t) => (t.length > 1 ? t.slice(0, -1) : t)));

  const [moment, setMoment] = useState<number | null>(null);
  const live = useRef<SceneHandlers>(null!);
  live.current = {
    node: (at) => pickLevel({ kind: "node", at }),
    community: (at) => pickLevel({ kind: "community", at }),
    empty: up,
    grab: () => setTouring(false),
    time: (t, done) => {
      setMoment(done ? null : t);
      if (done) setPlaying(false);
    },
    lost: () => setFailed(true),
  };

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    el.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    let space: SpaceScene;
    try {
      space = createScene(host.current!, data, { mobile, reduced: reducedMotion }, {
        node: (i) => live.current.node(i),
        community: (i) => live.current.community(i),
        empty: () => live.current.empty(),
        grab: () => live.current.grab(),
        time: (t, done) => live.current.time(t, done),
        lost: () => live.current.lost(),
      });
    } catch {
      setFailed(true);
      return;
    }
    setScene(space);
    const chosen = nodes.findIndex((n) => n.id === state.sel);
    // com algo escolhido no mapa, o espaço se abre e segue até ele
    const later = chosen < 0 ? 0 : window.setTimeout(() => go({ kind: "node", at: chosen }), reducedMotion ? 0 : 1900);
    return () => {
      clearTimeout(later);
      setScene(undefined);
      space.dispose();
    };
    // a cena nasce uma vez por abertura; a seleção do mapa só vale nessa hora
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, mobile, reducedMotion]);
  useEffect(() => scene?.recolor(scheme === "claro"), [scene, theme, scheme]);

  const panel = !mobile && level.kind !== "all";
  const margins = useCallback(
    () => scene?.margins(mobile ? { top: 60, right: 0, bottom: sheet.current?.offsetHeight ?? 0 } : { top: 66, right: panel ? 384 : 0, bottom: 104 }),
    [scene, mobile, panel],
  );
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!scene) {
      opened.current = false;
      return;
    }
    margins();
    if (opened.current) scene.show(level);
    else {
      opened.current = true;
      scene.unfold();
    }
    // o painel que saiu pode levar o foco junto, e sem foco aqui as teclas não chegam
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [scene, level, margins]);
  // a folha do celular muda de altura com o conteúdo; a cena se recentraliza no que sobra
  useEffect(() => {
    if (!sheet.current) return;
    const watch = new ResizeObserver(margins);
    watch.observe(sheet.current);
    return () => watch.disconnect();
  }, [margins]);

  // ---------------------------------------------------------------- busca, tipos, passeio e tempo

  const term = plain(query.trim());
  const ranked = useMemo(() => nodes.map((_, i) => i).sort((a, b) => nodes[b].links.length - nodes[a].links.length), [nodes]);
  const hits = useMemo(() => (term ? ranked.filter((i) => plain(`${nodes[i].title} ${nodes[i].id}`).includes(term)) : null), [term, ranked, nodes]);
  useEffect(() => {
    if (!scene) return;
    if (!hits && !type) return scene.mark(null);
    scene.mark(new Set((hits ?? ranked).filter((i) => !type || nodes[i].type === type)));
  }, [scene, hits, type, ranked, nodes]);

  const stop = useRef(-1);
  useEffect(() => {
    if (!touring || !communities.length) return;
    const next = () => {
      stop.current = (stop.current + 1) % communities.length;
      go({ kind: "community", at: stop.current });
    };
    next();
    const timer = setInterval(next, 7500);
    return () => clearInterval(timer);
  }, [touring, communities, go]);

  function setTime(t: number | null) {
    setPlaying(false);
    setMoment(t);
    scene?.at(t);
  }
  function play() {
    if (playing) {
      scene?.pause();
      setPlaying(false);
      return;
    }
    setTouring(false);
    go(ALL);
    const from = moment ?? 0;
    setMoment(from);
    setPlaying(true);
    scene?.play(from);
  }

  async function leave(then?: () => void) {
    if (leaving) return;
    setLeaving(true);
    await scene?.fold();
    then?.();
    close();
  }
  const locate = (i: number, details = false) =>
    void leave(() => {
      actions.selectId(nodes[i].id, { center: true });
      if (details) actions.openDetails();
    });

  function key(e: React.KeyboardEvent) {
    e.stopPropagation();
    // o navegador só deixa segurar o primeiro Esc de uma sequência; aqui, todos sobem um nível
    if (e.key === "Escape") return cancel(e);
    const field = (e.target as HTMLElement).closest("input, textarea");
    if (field || e.ctrlKey || e.metaKey || e.altKey) return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key]) {
      const next = scene?.toward(...arrows[e.key]);
      if (next) pickLevel(next);
      e.preventDefault();
    } else if (e.key === "/") {
      setSearching(true);
      dialog.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      e.preventDefault();
    }
  }
  function cancel(e: React.SyntheticEvent) {
    e.preventDefault();
    if (query || searching) {
      setQuery("");
      setSearching(false);
    } else if (trail.length > 1) up();
    else void leave();
  }

  const types = useMemo(() => {
    const count = new Map<string, number>();
    for (const n of nodes) count.set(n.type, (count.get(n.type) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]);
  }, [nodes]);
  const tokenOf = useMemo(() => new Map(nodes.map((n) => [n.type, n.token])), [nodes]);

  const community = level.kind === "community" ? level.at : level.kind === "node" ? nodes[level.at].community : -1;
  const search = (
    <div className={`space-busca ${searching ? "aberta" : ""}`}>
      <label>
        <Icon name="lupa" />
        <input
          type="search"
          value={query}
          aria-label={copy.search}
          placeholder={copy.search}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits?.length) pickLevel({ kind: "node", at: hits[0] });
          }}
        />
      </label>
      {hits && (
        <ul>
          {hits.slice(0, 40).map((i) => (
            <li key={i}>
              <button type="button" style={tone(nodes[i].token)} onMouseEnter={() => scene?.hover(i)} onMouseLeave={() => scene?.hover(-1)} onClick={() => pickLevel({ kind: "node", at: i })}>
                <Icon name={typeIcon(nodes[i].type)} />
                {nodes[i].title}
              </button>
            </li>
          ))}
          {!hits.length && <li className="space-nada">{copy.noHits}</li>}
        </ul>
      )}
    </div>
  );
  const time = <Timeline days={days} moment={moment} playing={playing} onPlay={play} onChange={setTime} />;

  return (
    <dialog
      ref={dialog}
      className={`space ${mobile ? "de-bolso" : ""} ${leaving ? "saindo" : ""} ${scene ? "pronto" : ""} ${playing ? "crescendo" : ""}`}
      aria-label={copy.title}
      tabIndex={-1}
      onCancel={cancel}
      onClose={close}
      onKeyDown={key}
    >
      <div ref={host} className="space-host" aria-hidden="true" />
      <header className="space-topo">
        <button type="button" className="space-redondo" onClick={() => void leave()} aria-label={copy.back} title={copy.back}>
          <Icon name="voltar" />
          {!mobile && "2D"}
        </button>
        <nav aria-label={copy.crumbs}>
          <button type="button" aria-current={level.kind === "all" || undefined} onClick={() => pickLevel(ALL)}>
            <span>{project}</span>
          </button>
          {community >= 0 && (
            <button type="button" aria-current={level.kind === "community" || undefined} style={tone(communities[community].token)} onClick={() => pickLevel({ kind: "community", at: community })}>
              <i />
              <span>{communities[community].title}</span>
            </button>
          )}
        </nav>
        {!mobile && search}
        {mobile && (
          <>
            <button type="button" className="space-redondo" aria-pressed={timing} aria-label={copy.grow} onClick={() => (setTiming(!timing), setSearching(false), timing ? setTime(null) : undefined)}>
              <Icon name="relogio" />
            </button>
            <button type="button" className="space-redondo" aria-pressed={searching} aria-label={copy.search} onClick={() => (setSearching(!searching), setQuery(""))}>
              <Icon name="lupa" />
            </button>
          </>
        )}
        <VideoExport data={data} light={scheme === "claro"} disabled={!scene || failed || leaving} />
      </header>
      {mobile && searching && search}
      {failed && (
        <p role="alert" className="space-falha">
          {copy.error}
        </p>
      )}

      {mobile ? (
        <div ref={sheet} className="space-folha">
          {timing ? (
            <>
              {time}
              <p className="space-resumo">{summary(data, moment)}</p>
            </>
          ) : (
            <>
              {level.kind === "node" && <Focus key={`ficha ${level.at}`} data={data} at={level.at} onLocate={locate} />}
              <Deck key={level.kind === "node" ? `vizinhos ${level.at}` : "comunidades"} data={data} level={level} scene={scene} go={pickLevel} project={project} />
            </>
          )}
        </div>
      ) : (
        <>
          {panel && (
            <aside className="space-painel" key={`${level.kind}${level.at}`}>
              <button type="button" className="space-fechar" aria-label={copy.closePanel} onClick={up}>
                <Icon name="fechar" />
              </button>
              {level.kind === "node" ? <Reading data={data} at={level.at} scene={scene} go={pickLevel} onLocate={locate} /> : <About data={data} at={level.at} scene={scene} go={pickLevel} />}
            </aside>
          )}
          <div className="space-tipos" role="group" aria-label={copy.types}>
            {types.map(([t, n]) => (
              <button key={t} type="button" aria-pressed={type === t} style={tone(tokenOf.get(t)!)} onClick={() => setType(type === t ? "" : t)}>
                <Icon name={typeIcon(t)} />
                {typeLabel(t)} <small>{fmt(n)}</small>
              </button>
            ))}
          </div>
          <footer className="space-doca">
            {time}
            <button type="button" className="space-passeio" aria-pressed={touring} disabled={!communities.length} onClick={() => setTouring(!touring)}>
              <Icon name={touring ? "pausar" : "rota"} />
              {touring ? copy.tourStop : copy.tour}
            </button>
          </footer>
          <div className="space-zoom">
            <button type="button" aria-label={T.graph.zoomIn} onClick={() => scene?.zoom(0.7)}>
              <Icon name="mais" />
            </button>
            <button type="button" aria-label={T.graph.zoomOut} onClick={() => scene?.zoom(1.4)}>
              <Icon name="menos" />
            </button>
            <button type="button" aria-label={T.graph.fit} title={T.graph.fit} onClick={() => scene?.frame()}>
              <Icon name="ajustar" />
            </button>
          </div>
          {level.kind === "all" && !playing && <p className="space-dica">{copy.hint}</p>}
        </>
      )}
    </dialog>
  );
}

/** Quantos objetos e conexões existem no instante mostrado. */
function summary({ nodes, edges, communities, loose }: SpaceData, moment: number | null) {
  const n = moment === null ? nodes.length : nodes.filter((x) => x.birth <= moment).length;
  const e = moment === null ? edges.length : edges.filter((x) => x.birth <= moment).length;
  return [copy.objects(n), copy.relations(e), ...(moment === null ? [copy.communities(communities.length), ...(loose.length ? [copy.loose(loose.length)] : [])] : [])].join(" · ");
}

function Timeline({ days, moment, playing, onPlay, onChange }: { days: SpaceData["days"]; moment: number | null; playing: boolean; onPlay: () => void; onChange: (t: number | null) => void }) {
  const end = days.length;
  const at = moment ?? end;
  const tallest = Math.max(1, ...days.map((d) => d.count));
  const label = moment === null ? copy.today : dayLabel(days[Math.min(end - 1, Math.floor(at))]?.day);
  return (
    <div className="space-tempo">
      <button type="button" className="space-tocar" aria-label={playing ? copy.pause : copy.grow} title={playing ? copy.pause : copy.grow} onClick={onPlay}>
        <Icon name={playing ? "pausar" : "tocar"} />
      </button>
      <div className="space-dias" style={{ "--ate": `${(at / Math.max(1, end)) * 100}%` } as CSSProperties}>
        <div aria-hidden="true">
          {days.map((d, i) => (
            <i key={d.day} className={i < at ? "vivo" : ""} style={{ height: `${14 + 86 * Math.sqrt(d.count / tallest)}%` }} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={end}
          step={0.01}
          value={at}
          aria-label={copy.timeline}
          aria-valuetext={label}
          onChange={(e) => onChange(Number(e.target.value) >= end - 0.005 ? null : Number(e.target.value))}
        />
      </div>
      <output>{label}</output>
    </div>
  );
}

/** Conexões de um objeto agrupadas pela leitura da relação a partir dele, na ordem em que a cena as arruma. */
function useConnections(data: SpaceData, at: number) {
  const { idx } = useGraph();
  return useMemo(
    () =>
      [...data.nodes[at].links].map((l) => {
        const e = data.edges[l.edge];
        return { ...l, text: relationReading(e.type, l.out, inverseOf(idx.schema, e.type)).text, description: e.description, token: e.token };
      }),
    [data, at, idx],
  );
}

function Reading({ data, at, scene, go, onLocate }: { data: SpaceData; at: number; scene?: SpaceScene; go: (l: Level) => void; onLocate: (i: number, details?: boolean) => void }) {
  const { idx } = useGraph();
  const node = idx.nodes.get(data.nodes[at].id)!;
  const links = useConnections(data, at);
  const groups = new Map<string, typeof links>();
  for (const l of links) groups.set(l.text, [...(groups.get(l.text) ?? []), l]);
  return (
    <>
      <div className="chips">
        <TypeChip type={node.type} />
        <StatusChip status={data.nodes[at].status} />
      </div>
      <h2>{node.title}</h2>
      <p>{node.summary}</p>
      <small>{copy.created(shortDate(node.cycle.createdAt))}</small>
      <div className="space-acoes">
        <button type="button" onClick={() => onLocate(at)}>
          {copy.open}
        </button>
        <button type="button" onClick={() => onLocate(at, true)}>
          {copy.details}
        </button>
      </div>
      {[...groups].map(([text, list]) => (
        <section key={text}>
          <h3 style={tone(list[0].token)}>
            {text} <small>{fmt(list.length)}</small>
          </h3>
          <Objects data={data} list={list.map((l) => ({ at: l.other, note: l.description }))} scene={scene} go={go} />
        </section>
      ))}
      {!links.length && <p className="space-nada">{copy.noLinks}</p>}
    </>
  );
}

function Objects({ data, list, scene, go }: { data: SpaceData; list: { at: number; note?: ReactNode }[]; scene?: SpaceScene; go: (l: Level) => void }) {
  return (
    <ul className="space-lista">
      {list.map(({ at, note }, k) => (
        <li key={k} onMouseEnter={() => scene?.hover(at)} onMouseLeave={() => scene?.hover(-1)}>
          <button type="button" style={tone(data.nodes[at].token)} onFocus={() => scene?.hover(at)} onBlur={() => scene?.hover(-1)} onClick={() => go({ kind: "node", at })}>
            <Icon name={typeIcon(data.nodes[at].type)} />
            {data.nodes[at].title}
          </button>
          {note && <p>{note}</p>}
        </li>
      ))}
    </ul>
  );
}

function Mix({ mix }: { mix: SpaceData["communities"][number]["mix"] }) {
  return (
    <div className="space-mistura" aria-hidden="true">
      {mix.map((m) => (
        <i key={m.token} style={{ ...tone(m.token), flexGrow: m.count }} />
      ))}
    </div>
  );
}

function About({ data, at, scene, go }: { data: SpaceData; at: number; scene?: SpaceScene; go: (l: Level) => void }) {
  const c = data.communities[at];
  return (
    <>
      <small>{[copy.objects(c.members.length), ...(c.review ? [copy.review(c.review)] : [])].join(" · ")}</small>
      <h2>{c.title}</h2>
      <Mix mix={c.mix} />
      <section>
        <h3>{copy.connected}</h3>
        <Objects data={data} list={c.members.slice(0, 12).map((m) => ({ at: m }))} scene={scene} go={go} />
      </section>
      {c.near.length > 0 && (
        <section>
          <h3>{copy.nearest}</h3>
          <ul className="space-lista">
            {c.near.map((n) => (
              <li key={n.community}>
                <button type="button" style={tone(data.communities[n.community].token)} onClick={() => go({ kind: "community", at: n.community })}>
                  <Icon name="camadas" />
                  {data.communities[n.community].title}
                </button>
                <p>{copy.relations(n.count)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// ------------------------------------------------------------------ celular

function Focus({ data, at, onLocate }: { data: SpaceData; at: number; onLocate: (i: number) => void }) {
  const { idx } = useGraph();
  const [full, setFull] = useState(false);
  const node = idx.nodes.get(data.nodes[at].id)!;
  return (
    <div className="space-foco">
      <div className="chips">
        <TypeChip type={node.type} />
        <StatusChip status={data.nodes[at].status} />
        <button type="button" className="link" onClick={() => onLocate(at)}>
          {copy.open}
        </button>
      </div>
      <h2>{node.title}</h2>
      <button type="button" className={full ? "inteiro" : ""} aria-expanded={full} onClick={() => setFull(!full)}>
        {node.summary}
      </button>
    </div>
  );
}

function Deck({ data, level, scene, go, project }: { data: SpaceData; level: Level; scene?: SpaceScene; go: (l: Level) => void; project: string }) {
  const row = useRef<HTMLDivElement>(null);
  const focus = level.kind === "node" ? level.at : -1;
  const links = useConnections(data, Math.max(0, focus));
  // um cartão por vizinho, na mesma ordem da roda
  const cards = useMemo(() => {
    if (focus < 0) return [];
    const order = scene?.neighbors(focus) ?? [];
    return order.map((i) => links.filter((l) => l.other === i));
  }, [focus, links, scene]);
  const wanted = level.kind === "community" ? level.at + 1 : 0;
  const shown = useRef(0);
  const quiet = useRef(0);
  const guided = useRef(false);
  const nearest = () => {
    const el = row.current!;
    const mid = el.scrollLeft + el.clientWidth / 2;
    let best = 0;
    [...el.children].forEach((c, i) => {
      const x = (c as HTMLElement).offsetLeft + (c as HTMLElement).offsetWidth / 2;
      const b = el.children[best] as HTMLElement;
      if (Math.abs(x - mid) < Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid)) best = i;
    });
    return best;
  };
  const scroll = () => {
    const i = nearest();
    if (focus >= 0) scene?.turn(i);
    clearTimeout(quiet.current);
    quiet.current = window.setTimeout(() => {
      if (!guided.current && focus < 0 && i !== shown.current) {
        shown.current = i;
        go(i ? { kind: "community", at: i - 1 } : ALL);
      }
      guided.current = false;
    }, 110);
  };
  // tocar na cena também move o baralho
  useEffect(() => {
    const el = row.current;
    const card = el?.children[wanted] as HTMLElement | undefined;
    if (!el || !card || focus >= 0 || shown.current === wanted) return;
    shown.current = wanted;
    guided.current = true;
    el.scrollTo({ left: card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2, behavior: "smooth" });
  }, [wanted, focus]);
  useEffect(() => () => clearTimeout(quiet.current), []);
  return (
    <div ref={row} className="space-baralho" onScroll={scroll}>
      {focus >= 0
        ? cards.map((list) => {
            const n = data.nodes[list[0].other];
            return (
              <button key={n.id} type="button" style={tone(n.token)} onClick={() => go({ kind: "node", at: list[0].other })}>
                <small>{[...new Set(list.map((l) => l.text))].join(" · ")}</small>
                <b>
                  <Icon name={typeIcon(n.type)} />
                  <span>{n.title}</span>
                </b>
                <span>{list[0].description}</span>
              </button>
            );
          })
        : [
            <button key="tudo" type="button" onClick={() => go(ALL)}>
              <small>{copy.deck}</small>
              <b>
                <span>{project}</span>
              </b>
              <span>{summary(data, null)}</span>
            </button>,
            ...data.communities.map((c, i) => (
              <button key={i} type="button" style={tone(c.token)} onClick={() => go(level.kind === "community" && level.at === i ? { kind: "node", at: c.hub } : { kind: "community", at: i })}>
                <small>{[copy.objects(c.members.length), ...(c.review ? [copy.review(c.review)] : [])].join(" · ")}</small>
                <b>
                  <span>{c.title}</span>
                </b>
                <Mix mix={c.mix} />
              </button>
            )),
          ]}
      {focus >= 0 && !cards.length && <p className="space-nada">{copy.noLinks}</p>}
    </div>
  );
}

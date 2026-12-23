// "3 pontos a confirmar": as ressalvas que o próprio texto faz (suposições, coisas não testadas), reunidas no topo em
// vez de perdidas no meio dos parágrafos. Lê o que já está desenhado: cada item leva ao lugar exato.
import { type RefObject, useEffect, useState } from "react";
import { sentences } from "../canvas/structure";
import { T } from "../i18n";
import { Icon } from "./Icon";

const M = T.marks;
/** Matriz, progresso e tarefas repetem o estado de cada item: ali "não verificado" é dado, não ressalva. */
const DATA_SECTIONS = '[data-secao="conformidade"], [data-secao="progresso"], [data-secao="tarefas"], [data-secao="impacto"]';

interface Doubt {
  element: HTMLElement;
  text: string;
}

function read(root: HTMLElement): Doubt[] {
  const out: Doubt[] = [];
  const seen = new Set<string>();
  for (const element of root.querySelectorAll<HTMLElement>(".duvida")) {
    if (element.closest(DATA_SECTIONS)) continue;
    const box = element.closest<HTMLElement>("li, p, td, .rotulado, .cartao, .md") ?? element;
    const all = sentences(box.textContent ?? "");
    const text = (all.find((s) => s.includes(element.textContent ?? "")) ?? "").trim();
    // a mesma frase aparece no Antes e depois e nos Requisitos
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push({ element, text });
  }
  return out;
}

export function Doubts({ of }: { of: RefObject<HTMLElement | null> }) {
  const [list, setList] = useState<Doubt[]>([]);
  useEffect(() => {
    const root = of.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      timer = undefined;
      const next = read(root);
      setList((old) => (old.length === next.length && old.every((d, i) => d.element === next[i].element) ? old : next));
    };
    update();
    // os textos são redesenhados quando chegam os links
    const watch = new MutationObserver(() => (timer ??= setTimeout(update, 120)));
    watch.observe(root, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [of]);
  if (!list.length) return null;
  const go = (d: Doubt) => {
    for (let fold = d.element.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    d.element.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    d.element.tabIndex = -1;
    d.element.focus({ preventScroll: true });
  };
  return (
    <details className="duvidas" open={list.length <= 3}>
      <summary>
        <Icon name="ajuda" /> {M.doubts(list.length)}
      </summary>
      <ul>
        {list.map((d, i) => (
          <li key={i}>
            <button type="button" onClick={() => go(d)}>
              {d.text.length > 220 ? `${d.text.slice(0, 219)}…` : d.text}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

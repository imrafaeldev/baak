// Gestos sobre o mapa: toque, toque duplo, segurar, arrastar nó, grupo ou fundo, pinça, roda e cursor por cima. Aqui só
// se reconhece o gesto; o que ele faz é do motor (engine.ts), que também diz o que há sob um ponto.
import type { MapEdge, MapNode, Pos } from "./elements";

export type Target = MapNode | MapEdge | null;
export interface GestureHost {
  /** o que há sob o ponto da tela; o dedo alcança mais longe que o cursor */
  at: (p: Pos, touch: boolean) => Target;
  /** qualquer contato direto: a câmera para onde está */
  start: () => void;
  tap: (target: Target, p: Pos, touch: boolean) => void;
  doubleTap: (target: Target) => void;
  /** dedo parado sobre o alvo; devolve se fez algo (o toque que vem depois não conta) */
  hold: (target: Target) => boolean;
  /** começo, passo e fim do arraste de um nó ou grupo, em pontos da tela */
  grab: (n: MapNode) => void;
  drag: (n: MapNode, dx: number, dy: number) => void;
  drop: (n: MapNode) => void;
  pan: (dx: number, dy: number) => void;
  /** aproxima mantendo o ponto no lugar; `eased` para passos grandes de roda */
  zoom: (p: Pos, factor: number, eased: boolean) => void;
  over: (target: Target) => void;
}

const isNode = (t: Target): t is MapNode => !!t && "kind" in t;
const HOLD = 500;
const DOUBLE = 300;
const SLOP = { mouse: 4, touch: 9 };

export function listen(box: HTMLElement, host: GestureHost): () => void {
  const pointers = new Map<number, Pos>();
  let press: { id: number; from: Pos; last: Pos; target: Target; touch: boolean; moving: boolean; held: boolean } | null = null;
  let pinch: { distance: number; center: Pos } | null = null;
  let holdTimer = 0;
  let lastTap: { target: Target; time: number; at: Pos } | null = null;
  let hovered: Target = null;

  const point = (e: MouseEvent): Pos => {
    const r = box.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const hover = (target: Target) => {
    if (target === hovered) return;
    hovered = target;
    box.style.cursor = target && !(isNode(target) && target.group) ? "pointer" : "";
    host.over(target);
  };
  const letGo = () => {
    clearTimeout(holdTimer);
    if (press?.moving && isNode(press.target)) host.drop(press.target);
    press = null;
  };

  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = point(e);
    const touch = e.pointerType !== "mouse";
    pointers.set(e.pointerId, p);
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      /* o ponteiro já saiu */
    }
    host.start();
    if (pointers.size === 2) {
      letGo();
      pinch = spread();
      return;
    }
    if (pointers.size > 2) return;
    const target = host.at(p, touch);
    press = { id: e.pointerId, from: p, last: p, target, touch, moving: false, held: false };
    clearTimeout(holdTimer);
    const mine = press;
    holdTimer = window.setTimeout(() => {
      if (press === mine && !mine.moving) mine.held = host.hold(target);
    }, HOLD);
  };

  const move = (e: PointerEvent) => {
    const p = point(e);
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === "mouse" && !e.buttons) hover(host.at(p, false));
      return;
    }
    pointers.set(e.pointerId, p);
    if (pinch && pointers.size === 2) {
      const now = spread();
      host.pan(now.center.x - pinch.center.x, now.center.y - pinch.center.y);
      host.zoom(now.center, now.distance / pinch.distance, false);
      pinch = now;
      return;
    }
    if (!press || press.id !== e.pointerId) return;
    if (!press.moving) {
      if (Math.hypot(p.x - press.from.x, p.y - press.from.y) < (press.touch ? SLOP.touch : SLOP.mouse)) return;
      clearTimeout(holdTimer);
      press.moving = true;
      hover(null);
      if (isNode(press.target)) host.grab(press.target);
    }
    const dx = p.x - press.last.x;
    const dy = p.y - press.last.y;
    press.last = p;
    if (isNode(press.target)) host.drag(press.target, dx, dy);
    else host.pan(dx, dy);
  };

  const up = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pinch) {
      // sobrou um dedo: ele não vira arraste nem toque
      if (pointers.size < 2) pinch = null;
      return;
    }
    const mine = press;
    if (!mine || mine.id !== e.pointerId) return;
    letGo();
    if (e.type === "pointercancel" || mine.moving || mine.held) return;
    const p = point(e);
    host.tap(mine.target, p, mine.touch);
    const now = e.timeStamp;
    // na janela, não no palco: o primeiro toque pode abrir um painel e deslocar o palco
    const at = { x: e.clientX, y: e.clientY };
    if (lastTap && lastTap.target?.id === mine.target?.id && now - lastTap.time < DOUBLE && Math.hypot(at.x - lastTap.at.x, at.y - lastTap.at.y) < 20) {
      lastTap = null;
      host.doubleTap(mine.target);
    } else lastTap = { target: mine.target, time: now, at };
  };

  const leave = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) hover(null);
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    host.start();
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const delta = e.deltaY * lines;
    // a pinça do touchpad chega como roda com Ctrl, em passos bem menores
    const gain = e.ctrlKey && Math.abs(delta) < 50 ? 3.5 : 1;
    if (delta) host.zoom(point(e), 10 ** ((-delta / 250) * 0.3 * gain), Math.abs(delta) >= 50);
  };
  const context = (e: Event) => {
    // segurar o dedo não abre o menu do navegador por cima do mapa
    if (press?.touch) e.preventDefault();
  };

  box.addEventListener("pointerdown", down);
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
  box.addEventListener("pointerleave", leave);
  box.addEventListener("wheel", wheel, { passive: false });
  box.addEventListener("contextmenu", context);
  return () => {
    clearTimeout(holdTimer);
    box.removeEventListener("pointerdown", down);
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", up);
    box.removeEventListener("pointerleave", leave);
    box.removeEventListener("wheel", wheel);
    box.removeEventListener("contextmenu", context);
  };
}

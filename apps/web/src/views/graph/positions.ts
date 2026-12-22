// Mapa estável: onde cada nó ficou e o que a pessoa fixou, por projeto e por layout, guardados neste navegador. Um nó
// novo encontra os outros no lugar em que estavam. Só ids e coordenadas inteiras, nunca o conteúdo.
type Pos = { x: number; y: number };
export interface SavedLayout {
  at: Map<string, Pos>;
  pinned: Set<string>;
}
type Stored = { v: 1; used: number; layouts: Record<string, { used: number; at: Record<string, [number, number]>; pinned: string[] }> };

const PREFIX = "baak.grafo.mapa:";
/** layouts guardados por projeto; o usado há mais tempo sai primeiro */
const MAX_LAYOUTS = 4;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function read(scope: string): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + scope) ?? "null") as Stored | null;
    if (raw?.v === 1 && raw.layouts && typeof raw.layouts === "object") return raw;
  } catch {
    /* sem armazenamento, ou conteúdo que não é nosso */
  }
  return { v: 1, used: 0, layouts: {} };
}

export function loadLayout(scope: string, key: string): SavedLayout | null {
  const saved = read(scope).layouts[key];
  if (!saved?.at || typeof saved.at !== "object") return null;
  const at = new Map<string, Pos>();
  for (const [id, p] of Object.entries(saved.at)) if (Array.isArray(p) && finite(p[0]) && finite(p[1])) at.set(id, { x: p[0], y: p[1] });
  if (!at.size) return null;
  return { at, pinned: new Set((Array.isArray(saved.pinned) ? saved.pinned : []).filter((id) => at.has(id))) };
}

/** Guarda o layout; sem espaço, solta os mapas mais antigos (de qualquer projeto) antes de desistir. */
export function saveLayout(scope: string, key: string, layout: SavedLayout) {
  const stored = read(scope);
  stored.used = Date.now();
  stored.layouts[key] = {
    used: stored.used,
    at: Object.fromEntries([...layout.at].map(([id, p]) => [id, [Math.round(p.x), Math.round(p.y)]])),
    pinned: [...layout.pinned],
  };
  const keys = Object.keys(stored.layouts).sort((a, b) => stored.layouts[b].used - stored.layouts[a].used);
  for (const old of keys.slice(MAX_LAYOUTS)) delete stored.layouts[old];
  const text = JSON.stringify(stored);
  for (;;) {
    try {
      localStorage.setItem(PREFIX + scope, text);
      return true;
    } catch {
      if (!dropOldest(scope)) return false;
    }
  }
}

function dropOldest(except: string): boolean {
  try {
    const maps = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "").filter((k) => k.startsWith(PREFIX) && k !== PREFIX + except);
    const oldest = maps.map((k) => ({ k, used: read(k.slice(PREFIX.length)).used })).sort((a, b) => a.used - b.used)[0];
    if (!oldest) return false;
    localStorage.removeItem(oldest.k);
    return true;
  } catch {
    return false;
  }
}

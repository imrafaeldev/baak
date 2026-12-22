// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadLayout, saveLayout } from "./positions";

describe("mapa salvo", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });
  const layout = (n: number) => ({ at: new Map([["a", { x: n + 0.4, y: -n }], ["b", { x: 0, y: 0 }]]), pinned: new Set(["a"]) });
  it("volta com as posições e os nós fixados, por projeto e por layout", () => {
    saveLayout("p1", "nenhum|forcas", layout(10));
    expect(loadLayout("p1", "nenhum|forcas")).toEqual({ at: new Map([["a", { x: 10, y: -10 }], ["b", { x: 0, y: 0 }]]), pinned: new Set(["a"]) });
    expect(loadLayout("p2", "nenhum|forcas")).toBeNull();
    expect(loadLayout("p1", "nenhum|dominio")).toBeNull();
  });
  it("guarda os quatro layouts mais recentes e ignora conteúdo estragado", () => {
    const clock = vi.spyOn(Date, "now");
    ["a", "b", "c", "d", "e"].forEach((k, i) => {
      clock.mockReturnValue(1000 + i);
      saveLayout("p", k, layout(i));
    });
    expect(["a", "b", "e"].map((k) => !!loadLayout("p", k))).toEqual([false, true, true]);
    localStorage.setItem("baak.grafo.mapa:p", "{quebrado");
    expect(loadLayout("p", "e")).toBeNull();
    localStorage.setItem("baak.grafo.mapa:p", JSON.stringify({ v: 1, used: 1, layouts: { e: { used: 1, at: { a: ["x", 2], b: [3, 4] }, pinned: ["a", "b"] } } }));
    expect(loadLayout("p", "e")).toEqual({ at: new Map([["b", { x: 3, y: 4 }]]), pinned: new Set(["b"]) });
  });
  it("sem espaço, solta o mapa mais antigo de outro projeto", () => {
    saveLayout("velho", "k", layout(1));
    const real = Storage.prototype.setItem;
    let full = true;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (full) {
        full = false;
        throw new DOMException("cheio", "QuotaExceededError");
      }
      real.call(this, k, v);
    });
    expect(saveLayout("novo", "k", layout(2))).toBe(true);
    expect([loadLayout("velho", "k"), !!loadLayout("novo", "k")]).toEqual([null, true]);
  });
});

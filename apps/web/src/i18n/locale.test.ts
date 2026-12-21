import { describe, expect, it, vi } from "vitest";
import { browserLocale, resolveLocale, saveBrowserLocale } from "./locale";
import cases from "./locale-cases.json";

describe("locale preference", () => {
  it("uses the first preference and normalizes supported variants", () => {
    for (const item of cases) {
      expect(resolveLocale(item.explicit, item.environment, item.installation)).toBe(item.expected);
    }
  });

  it("persists an explicit browser preference ahead of the installation default", () => {
    const values = new Map<string, string>();
    const previous = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      } },
    });
    try {
      expect(browserLocale("en-US")).toBe("en-US");
      expect(saveBrowserLocale("pt-BR")).toBe(true);
      expect(browserLocale("en-US")).toBe("pt-BR");
      expect(saveBrowserLocale("en-US")).toBe(true);
      expect(browserLocale()).toBe("en-US");
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: previous });
    }
  });

  it("falls back to the installation preference when storage is unavailable", () => {
    const previous = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { get localStorage() { throw new Error("storage unavailable"); } },
    });
    try {
      expect(browserLocale("en")).toBe("en-US");
      expect(saveBrowserLocale("en-US")).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: previous });
    }
  });

  it("formats numbers and plural counts for both catalogs", async () => {
    const previous = globalThis.window;
    try {
      for (const item of [
        { locale: "pt-BR", number: "1.234,5", one: "nó", many: "nós", singular: "1 nó", plural: "2 nós" },
        { locale: "en-US", number: "1,234.5", one: "node", many: "nodes", singular: "1 node", plural: "2 nodes" },
      ]) {
        const values = new Map([["baak.locale", item.locale]]);
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          value: { localStorage: { getItem: (key: string) => values.get(key) ?? null } },
        });
        vi.resetModules();
        const { fmt, plural } = await import("../i18n");
        expect(fmt(1234.5)).toBe(item.number);
        expect(plural(1, item.one, item.many)).toBe(item.singular);
        expect(plural(2, item.one, item.many)).toBe(item.plural);
      }
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: previous });
      vi.resetModules();
    }
  });
});

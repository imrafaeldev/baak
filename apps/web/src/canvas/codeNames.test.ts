import { describe, expect, it } from "vitest";
import { codeSpanName, findCodeNames, parsePlace, placeKey, shortStart } from "./codeNames";

const names = (text: string, sure?: boolean) => findCodeNames(text).filter((n) => sure === undefined || n.sure === sure).map((n) => n.text);

describe("findCodeNames", () => {
  it("acha caminhos, símbolos, tabelas e constantes no texto de uma Change", () => {
    const text =
      "Em deriveOrderSummary (internal/repository/order_summary_projection.go) há dois pontos que zeram Values[2] e Values[3]: " +
      "quando stageRank > 0 e quando há ORDER_COMPLETED. O case QUEUED continua. A reconstrução por cmd/order-summary-rebuild, a partir de order_stage_facts.";
    expect(names(text, true)).toEqual([
      "deriveOrderSummary", "internal/repository/order_summary_projection.go", "Values[2]", "Values[3]", "stageRank", "ORDER_COMPLETED", "order_stage_facts",
    ]);
    expect(names(text, false)).toEqual(["cmd/order-summary-rebuild"]);
  });
  it("não toma prosa por código", () => {
    for (const text of [
      "Isto vale etc. Depois continua.", "O GitHub e o TypeScript no macOS e no iPhone.", "Veja https://exemplo.com/a/b_c/d.go agora", "fale com rafael_x@exemplo.com", "Fim da frase.Outra começa",
      "guarda-chuva e bem-vindo", "Versão 0.7.1 de 23/12/2026", "NÃO DEVE mudar", "(entre parênteses)", "configuração/sessão",
    ])
      expect(names(text, true), text).toEqual([]);
    expect(names("entrada/saida de HTML/SVG", true)).toEqual([]);
  });
  it("reconhece chamadas, qualificados, opções e linhas", () => {
    expect(names("Chame Baak::work_scope(), http.HandlerFunc e run() com --dry-run em src/a.ts:12-30.", true)).toEqual(["Baak::work_scope()", "http.HandlerFunc", "run()", "--dry-run", "src/a.ts:12-30"]);
    expect(findCodeNames("Baak::work_scope()")[0].lookup).toBe("work_scope");
    expect(findCodeNames("use --dry-run")[0].lookup).toBeUndefined();
  });
  it("aceita pastas de rota com parênteses e colchetes", () => {
    expect(names("em src/app/(dashboard)/[id]/page.tsx fica", true)).toEqual(["src/app/(dashboard)/[id]/page.tsx"]);
  });
});

describe("codeSpanName", () => {
  it("só pergunta por nomes e caminhos", () => {
    expect(codeSpanName("stageRank")).toBe("stageRank");
    expect(codeSpanName("Baak::scope()")).toBe("scope");
    expect(codeSpanName("fonts.css")).toBe("fonts.css");
    expect(codeSpanName("baak serve --web")).toBeUndefined();
    expect(codeSpanName("a > 0")).toBeUndefined();
  });
});

describe("shortStart", () => {
  const short = (path: string, others: string[] = []) => path.slice(shortStart(path, others));
  it("mostra só o fim do caminho, com a linha", () => {
    expect(short("internal/repository/order_summary_projection.go")).toBe("order_summary_projection.go");
    expect(short("cmd/order-summary-rebuild")).toBe("order-summary-rebuild");
    expect(short("./src/a.ts:12-30")).toBe("a.ts:12-30");
    expect(short("cmd/rebuild/")).toBe("rebuild/");
    expect(short("a.ts")).toBe("a.ts");
  });
  it("mantém a pasta quando o nome sozinho é ambíguo", () => {
    expect(short("cmd/rebuild/main.go")).toBe("rebuild/main.go");
    expect(short("api/user/store.go", ["web/user/store.go", "api/user/store.go"])).toBe("api/user/store.go");
    expect(short("x/api/store.go", ["x/web/store.go"])).toBe("api/store.go");
    // o mesmo arquivo citado por inteiro e só pelo nome não é outro arquivo
    expect(short("x/api/store.go", ["store.go"])).toBe("store.go");
  });
});

describe("placeKey", () => {
  it("vai e volta, com e sem linha", () => {
    for (const p of [{ name: "foo", repo: "projects/api", path: "a/b.go", line: 12 }, { name: "a/b", repo: "", path: "a/b", line: undefined }]) expect(parsePlace(placeKey(p))).toEqual(p);
  });
});

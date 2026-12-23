import { describe, expect, it } from "vitest";
import { findMarks, isConstant, labelAt, readNumber, spanMark } from "./marks";
import { findRepeats, stepsOf } from "./repeats";
import { obligations, sentences, structure } from "./structure";

const of = (text: string, kind: string) => findMarks(text).filter((m) => m.kind === kind);
const texts = (text: string, kind: string) => of(text, kind).map((m) => m.text);

describe("findMarks", () => {
  it("acha referências", () => {
    expect(of("Commons #158 (aberto), Loja #364 e #365, PR #149 do Billing", "pr").map((m) => m.key)).toEqual(["pr:commons#158", "pr:loja#364", "pr:loja#365", "pr:billing#149"]);
    expect(of("Corrigido em a1b2c3d, no PR #284; Painel Web #249", "pr").map((m) => m.key)).toEqual(["pr:#284", "pr:painel web#249"]);
    expect(texts("commit a1b2c3d e 4e5f6a7, valor 1234567 e palavra decade", "commit")).toEqual(["a1b2c3d", "4e5f6a7"]);
    expect(texts("card ABC-787 e a RN-05", "id")).toEqual(["ABC-787", "RN-05"]);
    expect(texts("cards ABC-553/ABC-552, e não docs/ABC-1", "id")).toEqual(["ABC-553", "ABC-552"]);
    expect(of("A rota GET /api/admin/v1/users/{id}/limits continua, e /api/v1/x.", "route").map((m) => m.key)).toEqual(["route:GET /api/admin/v1/users/{id}/limits", "route:/api/v1/x"]);
    expect(texts("de billing/resumo-pedidos#fila-preservada#troca-de-fila", "req")).toEqual(["billing/resumo-pedidos#fila-preservada#troca-de-fila"]);
    expect(texts("GMV e NMV no WAF por RPCs, com gRPC", "term")).toEqual(["GMV", "NMV", "WAF", "RPCs", "gRPC"]);
    expect(of("O case QUEUED continua e NUNCA muda; o SELECT também", "term").map((m) => [m.text, m.maybeState])).toEqual([["QUEUED", true]]);
    expect(texts("fica PROCESSING até o fim", "state")).toEqual(["PROCESSING"]);
    expect(findMarks("veja https://x.atlassian.net/browse/ABC-12#comentario-9 já")).toEqual([]);
  });

  it("acha valores e não confunde versões e datas curtas", () => {
    expect(texts("pico de 455,2 MiB em 30 s, R$ 50,00, 3,5% e 90 dias", "measure")).toEqual(["455,2 MiB", "30 s", "R$ 50,00", "3,5%", "90 dias"]);
    expect(of("caiu de 735,791 s para 26,676 s com paridade", "pair")[0].pair).toEqual({ from: "735,791 s", arrow: " para ", to: "26,676 s", delta: -96 });
    expect(of("877 → 3", "pair")[0].pair?.delta).toBe(-100);
    expect(of("8.4 → 8.5", "pair")[0].pair?.delta).toBeUndefined();
    expect(of("de 045 para 053", "pair")).toEqual([]);
    expect(texts("pending → active → done", "arrow")).toHaveLength(2);
    expect(readNumber("1.452,977")).toBe(1452.977);
    expect(readNumber("1452,977")).toBe(1452.977);
    expect(readNumber("8.395")).toBeUndefined();
    expect(texts("4 passaram · 132 pulados · 0 pulados", "skipped")).toEqual(["132 pulados"]);
  });

  it("datas: dia, observação e datas que não existem", () => {
    const [seen, plain] = of("Observado em dev em 22/12/2026: em 10/12 a origem. PRs de 08/12/2026", "date");
    expect([seen.day, seen.observed]).toEqual(["2026-12-22", true]);
    expect([plain.day, plain.observed]).toEqual(["2026-12-08", false]);
    expect(of("99/99/2026 e 2026-02-31", "date")).toEqual([]);
  });

  it("ambiente é lugar, não branch nem código de produção", () => {
    expect(of("sem teste em Dev, só em produção; rodou localmente", "env").map((m) => m.value)).toEqual(["prod", "local"]);
    expect(of("mergeado na dev, e o código de produção e o binário de produção mudam; ver origin/dev", "env")).toEqual([]);
    expect(of("Observado em dev", "env").map((m) => m.value)).toEqual(["dev"]);
  });

  it("ressalvas do próprio texto", () => {
    expect(texts("Suposição registrada: a causa não foi apurada e o prazo está a confirmar", "doubt")).toEqual(["não foi apurada", "a confirmar"]);
    expect(texts("É suposição e segue sem confirmação. Não comprova nada; o caso de comprar sem confirmação é outro", "doubt")).toEqual(["suposição", "sem confirmação", "Não comprova"]);
    expect(texts("sem apagar funcionalidades por suposição; o total em aberto é calculado", "doubt")).toEqual([]);
  });

  it("rótulos e trechos entre crases", () => {
    expect(labelAt("Causa: o reconciliador")?.group).toBe("causa");
    expect(labelAt("Descartado: criar o ID")?.group).toBe("descartado");
    expect(labelAt("Causa do erro")).toBeUndefined();
    expect(spanMark("ABC-548")?.kind).toBe("id");
    expect(spanMark("GET /reports/{definitionId}/data")?.kind).toBe("route");
    expect(spanMark("ABC-548 e mais")).toBeUndefined();
    expect(isConstant("ORDER_COMPLETED")).toBe(true);
    expect(isConstant("stageRank")).toBe(false);
  });
});

describe("structure", () => {
  it("separa rótulos e recolhe só a frase descartada", () => {
    expect(structure("O app cria o ID. Descartado: criar o ID na landing. Implementado em Dev. Causa: a revisão muda. Ela aborta.")).toEqual([
      { kind: "text", text: "O app cria o ID." },
      { kind: "label", label: "Descartado", group: "descartado", text: "criar o ID na landing." },
      { kind: "text", text: "Implementado em Dev." },
      { kind: "label", label: "Causa", group: "causa", text: "a revisão muda. Ela aborta." },
    ]);
  });
  it("enumerações e ponto e vírgula viram listas", () => {
    expect(structure("Correção em três partes (a) não compara; (b) confere (na aceitação; sempre); (c) incrementa. Depois segue.")).toEqual([
      { kind: "list", ordered: true, lead: "Correção em três partes", items: ["não compara", "confere (na aceitação; sempre)", "incrementa."] },
      { kind: "text", text: "Depois segue." },
    ]);
    const filler = "palavra ".repeat(12).trim();
    const [list] = structure(`O fluxo tem quatro passos: um ${filler}; dois (x; y) ${filler}; três ${filler}; e quatro.`);
    expect(list).toMatchObject({ kind: "list", ordered: false, lead: "O fluxo tem quatro passos:" });
    expect(list.kind === "list" && list.items.length).toBe(4);
  });
  it("não perde palavras e não quebra abreviações nem versões", () => {
    const text = `O acme-commons v0.36.0 (p. ex. Isto) falha. ${"Uma frase comum de tamanho médio que fala do sistema de pedidos. ".repeat(12)}`.trim();
    const parts = structure(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p) => (p.kind === "text" ? p.text : "")).join(" ")).toBe(text);
    expect(sentences("Veja p. ex. Isto. Fim")).toEqual(["Veja p. ex. Isto. ", "Fim"]);
  });
  it("obrigações em frases separadas viram itens", () => {
    expect(obligations("O resumo DEVE contar. Isso vale sempre. Um pedido NÃO DEVE repetir.")).toEqual({ lead: "", items: ["O resumo DEVE contar. Isso vale sempre.", "Um pedido NÃO DEVE repetir."] });
    expect(obligations("O resumo DEVE contar e DEVE somar.")).toBeUndefined();
  });
});

describe("findRepeats", () => {
  it("acha o trecho comum e deixa o que muda", () => {
    const names = ["Depósitos", "Pedidos", "Ticket médio", "Fluxo líquido", "GMV"];
    const md = names.map((n) => `- WHEN a pessoa consultar ${n} com acesso liberado e filtros escolhidos\n- THEN mostrar ${n} e permitir conferir os valores na tabela`).join("\n");
    expect(findRepeats(stepsOf(md)).map((r) => [r.text, r.count])).toEqual([
      ["com acesso liberado e filtros escolhidos", 5],
      ["e permitir conferir os valores na tabela", 5],
    ]);
    expect(findRepeats(["WHEN a", "THEN b"])).toEqual([]);
  });
});

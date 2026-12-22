import { expect, it } from "vitest";
import { unsupported } from "./grounding";

const evidence = ["Seletor de projetos", "O seletor pede a lista leve e, separadamente, o resumo completo em GET /api/projects.", "depende de"];

it("aceita frases com os termos do recorte, com flexão e acento diferentes", () => {
  expect(unsupported("Os seletores pedem a lista leve. O projeto depende do resumo em /api/projects.", evidence)).toEqual([]);
});

it("aponta o detalhe técnico que nenhuma fonte cita", () => {
  expect(unsupported("O seletor pede a lista leve em /api/v2/tenants.", evidence)).toEqual([
    { sentence: "O seletor pede a lista leve em /api/v2/tenants.", terms: ["/api/v2/tenants"].map((s) => s.slice(1)) },
  ]);
  expect(unsupported("A lista usa RedisCache.", evidence)[0].terms).toEqual(["RedisCache"]);
});

it("aponta a frase majoritariamente fora do recorte e não a que só usa um sinônimo", () => {
  expect(unsupported("Isso melhora bastante a segurança criptográfica dos usuários.", evidence)).toHaveLength(1);
  expect(unsupported("O seletor busca a lista de projetos. Somente leitura.", evidence)).toEqual([]);
});

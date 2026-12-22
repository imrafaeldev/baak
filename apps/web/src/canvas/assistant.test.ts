import { expect, it } from "vitest";
import { changeBlock, proposal } from "./assistant";

it("preserva identidade, referências e blocos fora do pedido", () => {
  const original = { id: "intro", tipo: "markdown", texto: "antes", no: "concept:a" };
  const sibling = { id: "outro", tipo: "lista", itens: ["x"] };
  const doc = { secoes: [{ id: "inicio", blocos: [original, sibling] }] };
  const updated = proposal({ id: "troca", texto: "depois", no: "concept:b" }, undefined, original);
  expect(changeBlock(doc, { section: "inicio", block: "intro" }, updated)).toEqual({
    secoes: [{ id: "inicio", blocos: [{ ...original, texto: "depois" }, sibling] }],
  });
  expect(original.texto).toBe("antes");
  expect(() => changeBlock(doc, { section: "inicio", block: "ausente" }, updated)).toThrow("AI_TARGET");
});

it("rejeita resposta vazia, imagem remota, texto incompleto e ligação fora da figura", () => {
  for (const texto of ["", "![x](https://example.org)", "A seguir:"]) {
    expect(() => proposal({ titulo: "T", texto })).toThrow("AI_RESPONSE");
  }
  expect(() => proposal({ titulo: "T", texto: "Explicação", nos: ["a", "b"],
    arestas: [{ de: 0, para: 2, rotulo: "chama" }] })).toThrow("AI_RESPONSE");
});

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
  expect(() =>
    proposal({ titulo: "T", texto: "Explicação", nos: ["a", "b"], arestas: [{ de: 0, para: 2, rotulo: "chama" }] }),
  ).toThrow("AI_RESPONSE");
});

import { documentParts, revisions, textPatch, scriptPatch } from "./revisions";

it("revisa só trechos aceitos, sem misturar IDs repetidos em seções diferentes", () => {
  const doc = { secoes: ["um", "dois"].map((id) => ({ id, blocos: [{ tipo: "markdown", id: "intro", texto: id }] })) };
  const sources = documentParts(doc).map((p) => p.block);
  const proposed = revisions({ alteracoes: [{ index: 1, texto: "novo", id: "injetado" }] }, sources);
  const patch = textPatch(doc, sources, proposed);
  expect(patch.secoes[0].blocos[0]).toBe(sources[0]);
  expect(patch.secoes[1].blocos[0]).toEqual({ ...sources[1], texto: "novo" });
  for (const index of [2, -1, 0.5, "0"])
    expect(() => revisions({ alteracoes: [{ index, texto: "erro" }] }, sources)).toThrow();
  expect(() => revisions({ alteracoes: [...proposed, ...proposed] }, sources)).toThrow();
});
it("roteiro aponta apenas para elementos existentes", () => {
  const diagram = { id: "mapa", nos: [{ id: "inicio" }] };
  const proposal = scriptPatch(diagram, [{ index: 0, texto: "Abra o mapa." }]);
  expect(proposal.roteiro.cenas[0].passos[0].operacoes[1].alvo).toEqual({ bloco: "mapa", no: "inicio" });
  expect(() => scriptPatch(diagram, [{ index: 1, texto: "erro" }])).toThrow();
});

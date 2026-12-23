# baak:verify — comprovar, cenário a cenário

Para alertas pertinentes, siga a investigação e retomada em [evidence.md](../evidence.md), inclusive sem hooks.

Este fluxo comprova; não corrige código nem edita o contrato. Se o pedido não disser qual Change verificar e houver
mais de uma candidata, pergunte qual.

1. `baak_change_conformance`: cada cenário está `aprovado`, `falhou`, `nao-verificado` ou `desatualizado`.
   Prova com fonte alterada/removida deixa o cenário `desatualizado` até ser refeita ou superada por prova
   válida registrada depois (por exemplo, o comando novo após renomear arquivos); a superada aparece com
   `superada: true`.
2. Para o que não está aprovado, produza prova real:
   - teste: rode pela CLI, que grava comando, saída e código de saída:
     `baak change evidence <id> --revision N --scenario <ref> --environment local --source codigo:<repo>:<arquivo> --run -- <comando>`
     (ou registre com `baak_change_evidence` o comando que você rodou e o resultado observado). Prefira `--run`: prova
     só declarada e sem saída (`semSaida`) vale menos. `nao-executado` (nenhum teste rodou) não comprova;
   - inspeção: `tipo: inspecao` com fontes (arquivo e linhas) e justificativa;
   - sem como provar: diga isso. Uma exceção só existe com justificativa e aprovação explícita do usuário
     (`tipo: excecao`, `aprovadoPor`, `confirmacao`, dentro do objeto `evidence`) e continua aparecendo como cenário sem prova.
3. Código divergente da spec é achado, não motivo para reescrever a spec. `baak_drift` mostra divergências vigentes.
4. Compare o diff com o contrato também no sentido inverso: o que o código faz e nenhum requisito, cenário ou decisão
   pede vai em `effects` de `baak_change_verify`, como `{descricao, fontes: ["codigo:<repo>:<arquivo>:N-M"]}`.
   `baak_change_verify` (com a `revision`) registra o resultado; ele não muda o estado da Change. Reprovou: mostre o que
   falta, não force.
5. Para cada teste usado como prova, diga que erro ele pegaria. Teste que passou não prova o que ele não exercita:
   aponte ao usuário o que depende de revisão humana.
6. Resuma: cenários aprovados, falhos, sem prova, exceções e efeitos fora do contrato.
   O próximo passo é `baak:archive` (concluir), quando o usuário pedir.

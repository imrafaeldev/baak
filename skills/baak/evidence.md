# Evidências e manutenção

- Confira a fonte, o intervalo, a revisão e a dependência por trás de uma afirmação. Um hash que bate confirma os bytes gravados ou o bloco normalizado. Confira o significado à parte. `files` no contexto confere as citações correspondentes nesta leitura. Uma lacuna pode refletir quarentena ou falta de correspondência.
- Ler nunca vale como revisão. Se um fato conferido se sustenta e a revisão venceu ou uma divergência foi resolvida, use `baak_revalidate` com `unchanged` e uma nota que identifique a evidência. Para uma afirmação que mudou, edite o conteúdo uma vez. Use `changed` ao revisar uma dependência alterada sem editar o texto. Use `invalid` só quando a afirmação estiver comprovadamente obsoleta.
- Investigue afirmações concorrentes com `baak_show` e o histórico. Compare escopo, versão e autoridade da fonte. Registre a discordância e a evidência dela na tarefa. Deixe afirmações não resolvidas fora das conclusões. Restaure ou substitua a evidência que falta antes de revalidar. Revise a origem antes dos dependentes. Confira `baak_pending` e `baak_health` depois do reparo.
- Um nó deve responder a uma pergunta revisável de forma independente. Divida fatos que vencem separadamente. Preserve o original e o histórico dele até as referências serem reconciliadas. Funda com `baak_merge` só afirmações equivalentes. Marque fatos parecidos mas distintos com `distinctFrom` e um motivo.
- Prefira o domínio inferido quando estiver correto. Acrescente tags sobrepostas para facetas. `architecture/auth` seleciona arquitetura afunilada por auth. Confira os dois escopos depois de mover um nó.
- Aponte um consumidor para o pré-requisito com `depends-on`, um componente para o todo com `part-of`, uma implementação para o contrato com `implements`. Descreva o mecanismo e cite a evidência. Associação, por si só, não implica causalidade. Use `isolatedAllowed` com um motivo quando não houver aresta real.
- Para mudanças entre projetos, compare leituras explícitas de cada projeto por contrato e versão. Não copie payloads privados através das fronteiras. Nunca deduza identidade pelo nome do repositório.
- Repita após um conflito só depois de reler os fatos afetados. Confira `baak_changes` para edições recentes. Simule um lote incerto antes de gravar. Só valores medidos vão em `baak_measure`.

Exemplo de lote MCP (troque por caminhos e identificadores conferidos)

```json
{"operations":[
  {"op":"create_node","ref":"$limite","type":"business-rule","title":"Limite diário de saque","summary":"Saques têm um limite diário por usuário.","sources":[{"kind":"code","repo":"workspace","path":"src/withdraw.rs"}]},
  {"op":"link","from":"service:wallet","type":"applies-rule","to":"$limite","description":"A carteira confere o total do dia antes de autorizar um saque."}
]}
```

## Leituras seletivas

- `baak_projects` com `linkedOnly: true` lista os projetos parceiros autorizados do padrão da sessão. Peça `baak_context` com `also: ["identity"]` e um grupo compartilhado como `contract-login`. Compare versões e preserve os IDs qualificados pelo projeto. Cada projeto recebe o mesmo orçamento. Não inclua arquivos locais, IDs de tarefa, texto privado da consulta, avaliações nem modo delta.
- Copie um identificador `emergingGroups[].group` de `baak_health` para `baak_context`. Por exemplo, `@depends-on/module:router` expande a âncora e os dependentes diretos ativos dela. Trate agrupamentos estruturais como sugestão. Confirme a ligação antes de atribuir tags persistentes.
- Use `adaptive: true` para empates léxicos ambíguos. Avaliações recentes de `baak_useful` por autores distintos podem desempatar. Avaliação nunca prova correção.
- Para leituras repetidas de um único projeto, use `delta: true` nas duas chamadas e envie o `etag` anterior como `ifNoneMatch`. Com `unchanged`, reaproveite a resposta guardada. Com `deltaFrom`, exija a base completa correspondente. Reconstrua **nodes, relations e attention** na ordem devolvida. Cada inteiro indexa, a partir de zero, o mesmo array anterior. Objetos substituem entradas. Descarte as entradas ausentes. Substitua todos os outros campos e descarte `deltaFrom` e `patchTokens`. Na dúvida, peça uma resposta completa sem validador. Nunca acrescente um patch.
- Confira `baak_health.contradictions`. Verifique o escopo e a evidência de cada afirmação oposta e então corrija, separe os contextos ou aposente a afirmação inválida. Uma revisão explícita, sozinha, não resolve afirmações opostas. Confira os portadores originais da medição em `baak_measurements.conflicts` antes de corrigir uma medição na chave original.

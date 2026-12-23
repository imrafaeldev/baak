# baak:propose — criar uma Change em TOON + Canvas

Para alertas pertinentes, siga a investigação e retomada em [evidence.md](../evidence.md), inclusive sem hooks.

Este fluxo só planeja. Não edite código nem specs e não comece a implementação na mesma resposta, mesmo que o pedido
diga "implemente" ou "corrija": isso não vale para cá. Implementar é `baak:apply`, num novo pedido.

1. Entenda o pedido. Sem pedido claro, pergunte o que mudar, sem oferecer opções prontas. Antes de fechar o contrato,
   procure um caso concreto em que as leituras plausíveis do pedido deem resultados diferentes (em escopo,
   comportamento, compatibilidade ou aceite). Se o pedido, uma spec ou uma delegação já resolve, siga sem perguntar.
   Senão, pergunte por esse caso, sem embutir a resposta na pergunta; se a pessoa não puder responder agora, registre
   a decisão com `situacao: aberta`, `pergunta` e `cenarios`. Detalhe menor: assuma o razoável e registre como
   suposição.
2. Contexto: `baak_context`, `baak_spec_list`/`baak_spec_get` e `baak_change_list`. Se já existe Change ativa sobre o
   mesmo assunto, mostre-a e pergunte se o usuário quer revisá-la (`baak_change_revise`) ou criar outra.
3. Leia as fontes antes de escrever: o código, os testes e a configuração que a mudança toca (`baak_about_file` em
   cada arquivo) e confirme o que o baak trouxer suspeito, vencido ou divergente (`baak_drift`). Fonte indisponível:
   diga a limitação e pergunte se ela afeta o plano. No contrato, separe o comportamento observado do que é suposição
   e do que é proposta. Conflito com spec vigente se mostra ao usuário, não se decide em silêncio.
4. Escreva o contrato (`change.toon`, ou o mesmo objeto em JSON) com todos os campos: `id`, `titulo`, `motivacao`,
   `objetivo`, `escopo`, `naoObjetivos`, `design`, `decisoes`, `deltas` e `tarefas`.
   Antes de redigir, leia `escrita.md` da skill baak.
   - deltas: `{id, capacidade, operacao: adicionar|modificar|remover|renomear, requisito, nome?, novoNome?, motivo?,
     conteudo: {enunciado com SHALL/MUST/DEVE, cenarios: [{id, nome, passos: ["WHEN ...", "THEN ..."]}], nos, fontes,
     depende}}`. `modificar` leva o requisito completo; cenário vigente que sai vai em `cenariosRemovidos`.
     Uma obrigação por frase; o nome do cenário diz o caso e não repete o do requisito.
   - tarefas: `{id, titulo, depende, escopo: [caminhos que a tarefa edita], cenarios: [capacidade#requisito#cenario],
     criterios}`. Escopo preciso permite executar em paralelo; sem escopo a tarefa roda sozinha. A descoberta é
     feita agora: nada de tarefa genérica do tipo "explorar o código" ou "planejar". O que ficar em aberto vira tarefa
     com a pergunta específica.
   - decisoes: `{id, titulo, texto, origem, por?, confirmacao?, requisito?, situacao?, pergunta?, cenarios?}`. O caso
     que separa as leituras vira cenário, citado em `cenarios` (`capacidade#requisito#cenario`). Toda decisão tomada
     leva `origem`: `pessoa` ou `delegada`, com `por` (o nome da pessoa) e `confirmacao` (a resposta dela, copiada);
     `spec`, com `requisito` vigente (`capacidade#requisito`); `suposicao`, para o que você assumiu. Nunca atribua à
     pessoa o que ela não disse.
5. Classifique cada tarefa: `classifications = {"<id>": {criterios: {risco, ambiguidade, alcance, concorrencia,
   criticidade, testabilidade}, justificativa}}` (0 a 3). O nível vem do risco e da estrutura, nunca do tamanho do
   texto: simples (local e reversível), medio (convencional), alto (integra vários componentes), complexo
   (arquitetura, invariantes críticas, concorrência, migração delicada).
6. `baak_change_create` (`contract` + `classifications`). Corrija pelos `codigo`, `caminho` e `dica` de cada erro.
7. Apresentação: o canvas padrão já referencia todos os itens. Para explicar melhor, publique uma narrativa com
   `baak_change_publish_canvas` (`narrative`, com blocos comuns); a narrativa explica, não cria requisitos.
8. `baak_change_validate` e trate `problemas` e `conflitos`. `baak_change_impact` para o impacto e as lacunas (o
   validar não traz impacto). A Change já nasce `proposta`.
9. Apresente ao usuário: objetivo, antes e depois, cenários, decisões com a origem,
   dúvidas em aberto, tarefas com nível e motivo, impacto e lacunas, e a URL de `baak_change_open`. Pergunte se ele quer ajustar algo (inclusive níveis). Não
   peça aprovação: aprovação é só um registro e não é pré-requisito do `baak:apply`.
10. Pare aqui. O próximo passo é `baak:apply`, quando o usuário pedir.

Refinar é `baak_change_revise` com a `revision` atual; mudar o conteúdo apaga o registro de aprovação da revisão anterior.

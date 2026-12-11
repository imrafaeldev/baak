# baak:propose — criar uma Change em TOON + Canvas

Este fluxo só planeja. Não edite código nem specs e não comece a implementação na mesma resposta, mesmo que o pedido
diga "implemente" ou "corrija": isso não vale para cá. Implementar é `baak:apply`, depois da aprovação e num novo pedido.

1. Entenda o pedido. Sem pedido claro, pergunte o que mudar, sem oferecer opções prontas. Ambiguidade que muda escopo,
   comportamento observável, compatibilidade ou critérios de aceite: pergunte antes de criar a Change. Detalhe menor:
   assuma o razoável e registre a suposição em `decisoes`.
2. Contexto: `baak_contexto`, `baak_spec_listar`/`baak_spec_obter` e `baak_change_listar`. Se já existe Change ativa sobre o
   mesmo assunto, mostre-a e pergunte se o usuário quer revisá-la (`baak_change_revisar`) ou criar outra.
3. Leia as fontes antes de escrever: o código, os testes e a configuração que a mudança toca (`baak_sobre_arquivo` em
   cada arquivo) e confirme o que o baak trouxer suspeito, vencido ou divergente (`baak_drift`). Fonte indisponível:
   diga a limitação e pergunte se ela afeta o plano. No contrato, separe o comportamento observado do que é suposição
   e do que é proposta. Conflito com spec vigente se mostra ao usuário, não se decide em silêncio.
4. Escreva o contrato (`change.toon`, ou o mesmo objeto em JSON) com todos os campos: `id`, `titulo`, `motivacao`,
   `objetivo`, `escopo`, `naoObjetivos`, `design`, `decisoes`, `deltas` e `tarefas`.
   - deltas: `{id, capacidade, operacao: adicionar|modificar|remover|renomear, requisito, nome?, novoNome?, motivo?,
     conteudo: {enunciado com SHALL/MUST/DEVE, cenarios: [{id, nome, passos: ["WHEN ...", "THEN ..."]}], nos, fontes,
     depende}}`. `modificar` leva o requisito completo; cenário vigente que sai vai em `cenariosRemovidos`.
   - tarefas: `{id, titulo, depende, escopo: [caminhos que a tarefa edita], cenarios: [capacidade#requisito#cenario],
     criterios}`. Escopo preciso permite executar em paralelo; sem escopo a tarefa roda sozinha. A descoberta é
     feita agora: nada de tarefa genérica do tipo "explorar o código" ou "planejar". O que ficar em aberto vira tarefa
     com a pergunta específica.
5. Classifique cada tarefa: `classificacoes = {"<id>": {criterios: {risco, ambiguidade, alcance, concorrencia,
   criticidade, testabilidade}, justificativa}}` (0 a 3). O nível vem do risco e da estrutura, nunca do tamanho do
   texto: simples (local e reversível), medio (convencional), alto (integra vários componentes), complexo
   (arquitetura, invariantes críticas, concorrência, migração delicada).
6. `baak_change_criar` (contrato + classificacoes). Corrija pelos `codigo`, `caminho` e `dica` de cada erro.
7. Apresentação: o canvas padrão já referencia todos os itens. Para explicar melhor, publique uma narrativa com
   `baak_change_canvas` (blocos comuns na seção `narrativa`); a narrativa explica, não cria requisitos.
8. `baak_change_validar` e trate `problemas` e `conflitos`. `baak_change_impacto` para o impacto e as lacunas (o
   validar não traz impacto). Depois, `baak_change_propor`.
9. Apresente ao usuário: objetivo, antes e depois, cenários, decisões e suposições, tarefas com nível e motivo,
   impacto e lacunas, e a URL de `baak_change_abrir`. Pergunte se ele quer ajustar algo (inclusive níveis) ou aprovar
   a revisão N. Se ele aprovar aqui mesmo, registre com `baak_change_aprovar` (`aprovadoPor` = a pessoa,
   `confirmacao` = a resposta dela). Nunca aprove por ele. Resposta a uma pergunta de design não é aprovação.
10. Pare aqui. O próximo passo é `baak:apply`, quando o usuário pedir.

Refinar é `baak_change_revisar` com a revisão atual; mudar o conteúdo invalida a aprovação anterior.

# Specs e Changes no baak

O grafo guarda **fatos observados**. O que o produto **deve** fazer fica em specs vigentes e Changes, por projeto:

```
data/<projeto>/specs/<capacidade>.toon          vigente (capacidade pode ter níveis: grafo/modelo)
data/<projeto>/changes/<id>/change.toon         contrato da revisão atual (fonte normativa)
data/<projeto>/changes/<id>/canvas.json         apresentação, vinculada à revisão e ao hash
data/<projeto>/changes/<id>/estado.json         progresso, aprovação, evidências e auditoria
data/<projeto>/changes/<id>/historico/<rev>/    o par de cada revisão
```

Não edite esses arquivos à mão: use as ferramentas `baak_spec_*`, `baak_change_*`, `baak_orchestrate_*` (CLI: `baak spec`,
`baak change`, `baak orchestrate`). Os fluxos prontos são `baak:explore`, `baak:propose`, `baak:apply`, `baak:verify`, `baak:archive`
e `baak:config` (textos em `fluxos/`).

## Contrato

```toon
esquema: 1
id: limite-saque
titulo: Limite diário de saque
objetivo: Recusar saques acima do limite diário.
escopo[1]: serviço de saque
naoObjetivos[1]: limite mensal
design: Validar antes do débito.
decisoes[1]{id,titulo,texto,origem}:
  dec1,Validar no serviço,A regra fica no domínio.,suposicao
deltas[1]:
  - id: d1
    capacidade: saque/limite
    operacao: adicionar
    requisito: limite-diario
    nome: Limite diário
    conteudo:
      enunciado: O sistema DEVE recusar saques acima do limite diário.
      cenarios[1]:
        - id: acima-do-limite
          nome: Acima do limite
          passos[2]: WHEN o saque passa do limite,THEN o saque é recusado
tarefas[1]:
  - id: "1.1"
    titulo: Validar o limite
    escopo[1]: wallet/internal/withdraw
```

Pode ser enviado em JSON com os mesmos campos. Regras:

- `adicionar` exige `nome` e `conteudo`; `modificar` exige o requisito **completo** (cenário que sai vai em
  `cenariosRemovidos`); `remover` exige `motivo`; `renomear` exige `novoNome`. A identidade (`requisito`) nunca muda
  nem é reaproveitada.
- Enunciado com `SHALL`, `MUST`, `DEVE` ou `DEVEM`; todo requisito tem cenário com `WHEN/QUANDO` e `THEN/ENTÃO`.
- A base de cada delta é preenchida pelo baak. Se a vigente andar, só `baak_change_rebase` resolve (`resolutions`: uma decisão por delta).
- Fonte que ainda não existe é aceita numa proposta; ela não torna o requisito um fato verificado.
- Decisão diz quem decidiu em `origem` (`pessoa`, `delegada`, `spec`, `suposicao`) e, se ainda não foi decidida, leva
  `situacao: aberta` e `pergunta`; os campos de cada caso estão em `fluxos/propose.md`. `baak_change_confirm` registra que
  uma pessoa confirmou uma suposição: não cria revisão nem descarta provas, e revisão que mude a decisão descarta a
  confirmação.

## Ciclo

Três estados: `proposta → em-implementacao → concluida` (ou `cancelada`, com histórico). Changes gravadas com os
nomes antigos (rascunho, aprovada, verificada, arquivada) são lidas no estado novo correspondente.

- **Aprovação e verificação são registros, não portões.** Aparecem como selos na Change e no `baak_change_get`, mas não
  mudam o estado nem bloqueiam passo nenhum. `baak_change_approve` registra uma aprovação humana explícita, com
  `approvedBy` (a pessoa) e `confirmation` (a resposta dela); nomes de agentes são recusados. `baak_change_verify`
  registra a matriz de conformidade. Nas ferramentas que mudam a Change, passe também a `revision` atual. Dispensar o
  ciclo de UI, aceitar modelo divergente e exceção de conformidade continuam exigindo a pessoa.
- Mudar o contrato cria uma revisão e apaga os registros de aprovação e verificação da anterior (o estado fica).
  Progresso, evidências e nível das tarefas são operacionais e não mudam a revisão.
- **Iniciar** (`baak_change_start`, o `baak:apply`): `proposta → em-implementacao`. Exige dependências concluídas e nenhum
  conflito bloqueante.
- **Concluir** (`baak_change_archive`, o `baak:archive`): `em-implementacao → concluida`, consolidando os deltas nas specs.
  Tarefas pendentes, cenários sem evidência e falta de aprovação ou verificação viram avisos (`notes` em
  `baak_change_next`), não bloqueios; exige dependências concluídas, nenhum conflito bloqueante e que a consolidação se
  aplique às specs vigentes. Repetir é seguro; uma interrupção deixa a versão antiga ou a nova, nunca a mistura.
  Na mesma transação, decisões de `pessoa`, `delegada` ou suposição confirmada viram nós `decision`; a resposta diz em
  `decisions` o que foi criado, o que já existia e o que ficou fora do grafo.

## Canvas da Change

O padrão é gerado junto e cita todos os itens por id em blocos `norma` (o conteúdo vem do contrato na leitura, no idioma de quem lê). Para
explicar, publique `narrative` (blocos comuns) com `baak_change_publish_canvas`; narrativa não cria requisito. Revisão
nova deixa o canvas `desatualizada` até regenerar.

## Conflitos, impacto e conformidade

- `baak_change_impact` (`depth`): graus `direto`, `transitivo`, `inferido`, `desconhecido`, com caminho e **lacunas**. Nunca
  diga que o impacto está completo.
- `baak_change_conflicts`: estruturais bloqueiam (mesmo requisito, identidade repetida, dependência removida, baseline
  divergente); arquivo, nó ou texto parecido só avisam. Resolva com `baak_change_resolve` (`conflict`, `precedent`, `justification`: quem segue primeiro).
- `baak_change_evidence`: `teste` (comando, ambiente, fonte ou commit), `inspecao` (fontes e justificativa) ou
  `excecao` (aprovação humana; continua "sem prova"). Prefira `baak change evidence ... --run -- <comando>`.
  Fonte que muda desatualiza a evidência. Execução em que nenhum teste rodou é `nao-executado` e não comprova; declarar
  `aprovado` com uma saída assim é recusado (`EVIDENCIA_SEM_TESTE`). O baak reconhece cargo test, pytest, unittest, go
  test, node --test, vitest, jest e playwright; nos demais comandos vale o código de saída.
- Efeito fora do contrato (`effects` de `baak_change_verify`; CLI `--effects`) é o que o código faz e o contrato não pede.
  Fica em aberto, sem bloquear, até ser resolvido pelo `id` com `situacao`: `aceito` (por uma pessoa: `aceitoPor`,
  `confirmacao`), `removido` (`justificativa`) ou `no-contrato` (`requisito`).
- `baak_drift`: spec vigente × fontes. Nunca reescreva a spec para combinar com o código.

## Orquestração

Níveis por risco e estrutura (0 a 3 em `risco`, `ambiguidade`, `alcance`, `concorrencia`, `criticidade`,
`testabilidade`): **complexo** se concorrência ≥ 2, criticidade 3 ou risco 3; senão **alto** se alcance, risco ou
criticidade ≥ 2, ou ambiguidade/testabilidade 3; **simples** só sem alcance, concorrência nem criticidade e com risco,
ambiguidade e testabilidade ≤ 1; o resto é **medio**. O orquestrador coordena e não é nível.

`baak_orchestrate_plan` → `baak_orchestrate_dispatch` (`lease` e `package` mínimo) → delegue como `howToDelegate` manda →
`baak_orchestrate_result` com a `effectiveConfig` que o harness informou (ou nada). Sessão caiu: `baak_orchestrate_resume`,
confira o estado real, `baak_orchestrate_reconcile`.
Escalonamento só por complexidade, se a política local permitir, sem rebaixar e sem passar por cima de nível escolhido
pelo usuário.

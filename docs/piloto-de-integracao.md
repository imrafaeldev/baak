# Piloto de integração

Versão em inglês: [integration-pilot.en.md](integration-pilot.en.md).

Este protocolo avalia se o Baak ficou mais fácil de compreender e operar depois
das frentes F7 a F11 da proposta "Baak · Conhecimento conectado em todas as
telas" (canvas `baak-da-intencao-a-prova`, seção 10). Ele compara a versão atual
com a proposta, usando os mesmos dados, e registra cada rodada como medição do
projeto.

As metas orientam a leitura dos resultados e não bloqueiam conclusões
(decisão `metas-orientam` da Change `escala-e-colaboracao`).

## Dados e versões

- Projeto de demonstração descrito em [demo-project-selector.md](demo-project-selector.md),
  carregado igual nas duas versões.
- Versão A: o build anterior à frente F7.
- Versão B: o build com a ontologia de relações, a prévia entre telas, a
  confiança e o tempo das relações, as ações e os agentes a partir da seleção,
  as consultas salvas, a simulação e a colaboração.
- Registre a revisão do Baak avaliada (`revision` de `GET /api/projects/<p>/graph`)
  antes da primeira tarefa. Ela entra em todas as medições da rodada.

## Participantes e ordem

Cada participante faz as seis tarefas nas duas versões. A ordem das versões
alterna entre participantes, para que o aprendizado com a primeira versão não
favoreça sempre a mesma:

| Participante | Primeira versão | Segunda versão |
| --- | --- | --- |
| P1, P3, P5… | A | B |
| P2, P4, P6… | B | A |

Entre as versões, troque a tarefa de abertura (a primeira das seis passa a
ser a última) para reduzir o efeito de ordem dentro da rodada.

## Tarefas

| # | Tarefa | Critério de sucesso |
| --- | --- | --- |
| 1 | Exploração sem Trabalho | Explicar quem consulta o catálogo, localizar a fonte e voltar ao trecho certo sem criar registro operacional. |
| 2 | Mudança com agente | Reconhecer qual prova falta, pedir a verificação e localizar o resultado sem copiar IDs. |
| 3 | Revisão concorrente | Alterar a revisão durante o teste. A evidência antiga continua identificada e não aprova automaticamente a nova versão. |
| 4 | Confiança parcial | Distinguir falta de dados, resultado vazio, teste reprovado e fonte inacessível. |
| 5 | Acessibilidade e continuidade | Completar os dois percursos em celular e por teclado. Retomar seleção, posição e foco ao voltar. |
| 6 | Compatibilidade | Abrir links anteriores e obter a mesma interpretação para o mesmo contexto autorizado em web, CLI e MCP. |

## Métricas

Meça o acerto antes da velocidade. Uma tarefa só conta tempo quando a
resposta está correta.

| Métrica | ID | Unidade | Direção | Como medir |
| --- | --- | --- | --- | --- |
| Acerto | `piloto-acerto` | % | maior é melhor | Tarefas concluídas pelo critério da tabela, sobre as seis. |
| Tempo até a resposta correta | `piloto-tempo-ate-resposta` | s | menor é melhor | Do enunciado lido à resposta correta, por tarefa. |
| Buscas repetidas | `piloto-buscas-repetidas` | contagem | menor é melhor | Buscas com os mesmos termos na mesma tarefa. |
| Perdas de posição | `piloto-perdas-de-posicao` | contagem | menor é melhor | Vezes em que a pessoa perde a seleção, o trecho ou o foco ao voltar. |
| Trocas manuais de contexto | `piloto-trocas-de-contexto` | contagem | menor é melhor | Cópias de ID, trocas de projeto ou de Trabalho feitas à mão. |
| Aceites indevidos | `piloto-aceites-indevidos` | contagem | menor é melhor | Evidência ou revisão aceita sem prova da revisão atual. |

A latência fica em [performance.md](../apps/web/tests/performance.md), com o
primeiro acesso e o acesso com cache da prévia, do caminho e da consulta salva,
e o volume de nós e relações consultados.

## Metas iniciais

- Nenhum aceite indevido nos casos de teste.
- Nenhuma cópia manual de identificador.
- Redução de 30% no tempo mediano até a resposta correta, sem perda de
  acerto.

## Registro de uma rodada

Declare as métricas uma vez por projeto:

```sh
baak metrics add piloto-acerto --name "Acerto nas tarefas do piloto" --unit % --direction higher-better
baak metrics add piloto-tempo-ate-resposta --name "Tempo até a resposta correta" --unit s --direction lower-better
baak metrics add piloto-buscas-repetidas --name "Buscas repetidas" --unit contagem --direction lower-better
baak metrics add piloto-perdas-de-posicao --name "Perdas de posição" --unit contagem --direction lower-better
baak metrics add piloto-trocas-de-contexto --name "Trocas manuais de contexto" --unit contagem --direction lower-better
baak metrics add piloto-aceites-indevidos --name "Aceites indevidos" --unit contagem --direction lower-better
```

O projeto `baak` já tem essas seis métricas no catálogo.

Grave cada valor no nó `concept:piloto-de-integracao`, com as condições que
identificam a rodada. A revisão do Baak avaliada vai em `revisao-baak`:

```sh
baak measure concept:piloto-de-integracao --metric piloto-tempo-ate-resposta --value 95 \
  --at 2026-12-22 --environment piloto --source doc:docs/piloto-de-integracao.md \
  --condition rodada=1 --condition participante=p2 --condition versao=B \
  --condition ordem=B-A --condition tarefa=1 --condition revisao-baak=<revisão> --by "$USER"
```

Pelo MCP, use `baak_measure` com os mesmos campos. As condições fazem parte da
chave de idempotência. Repetir o comando com outro valor corrige a medição.

Para comparar as versões:

```sh
baak measurements piloto-tempo-ate-resposta --condition rodada=1 --condition versao=A
baak measurements piloto-tempo-ate-resposta --condition rodada=1 --condition versao=B
```

`apps/web/tests/colaboracao.mjs` registra uma rodada de exemplo e confere que a
revisão avaliada volta na leitura.

## Decisão depois do piloto

O zoom semântico no Grafo fica fora até o piloto medir quantos projetos têm
composição `part-of` suficiente (decisão `zoom-depois-do-piloto`). Registre
essa contagem junto da rodada, como medição do projeto.

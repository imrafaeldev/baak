# Conceitos

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](concepts.en.md)

O Baak responde a três perguntas sobre um sistema: **o que ele faz hoje**, **o que ele deve fazer** e **o que prova uma
mudança**. Cada pergunta tem a sua peça, e as peças se ligam.

```mermaid
flowchart LR
    sources["Fontes<br/>código, testes, docs, Git"] --> graph_["Grafo de conhecimento<br/>o que o sistema faz"]
    graph_ --> change["Change<br/>como isso vai evoluir"]
    spec["Spec<br/>o que ele deve fazer"] --> change
    change -->|ao concluir| spec
    graph_ --> canvas["Canvas<br/>uma explicação visual"]
```

- [As peças](#as-peças)
- [Como um fato continua confiável](#como-um-fato-continua-confiável)
- [Como uma mudança é provada](#como-uma-mudança-é-provada)
- [Por que não só um CLAUDE.md?](#por-que-não-só-um-claudemd)
- [O que o Baak não faz](#o-que-o-baak-não-faz)
- [Glossário](#glossário)

## As peças

**Grafo de conhecimento.** Os fatos sobre o sistema e as relações entre eles. Um fato é um *nó*: um serviço, uma tabela, uma
regra de negócio, uma decisão. Uma relação é uma *aresta* com motivo: o Checkout *chama* o Payments porque cobra o pedido.

**Tentativa que falhou.** Um tipo de fato para o que foi tentado e não deu certo: o que foi feito, por que falhou e quando vale
tentar de novo. Quando um agente vai mexer no mesmo assunto ou arquivo, o Baak mostra a tentativa antes dos outros fatos, para
ninguém repetir o erro. Se um dia ela passar a funcionar, o fato fica obsoleto e o aviso some.

**Spec.** O que uma parte do produto deve fazer hoje, em requisitos com cenários.

**Change.** Uma proposta para mudar esse comportamento. Guarda o requisito antes e depois, as tarefas, as decisões e as
evidências. Quando ela é concluída, as Specs são atualizadas.

**Canvas.** Uma explicação para pessoas: diagramas, sequências, código com notas e um roteiro que toca passo a passo. Ele se
liga aos fatos que explica, então também mostra quando eles precisam de revisão.

## Como um fato continua confiável

1. **Ele é registrado com uma fonte.** Para código, o Baak guarda o arquivo, as linhas e uma impressão digital do conteúdo.
2. **A fonte é conferida.** Se as linhas só mudaram de lugar, o fato as acompanha. Se mudaram ou sumiram, o fato fica
   **suspeito**, e o que depende dele também.
3. **Alguém revisa.** Uma pessoa ou um agente compara o fato com a fonte e registra o resultado: continua válido, mudou ou não
   é mais verdade.
4. **Ele vence se ninguém olhar.** Todo fato tem uma data de revisão. Fatos confirmados ganham prazos maiores.
5. **Arquivos intactos adiam a data.** Quando um fato vence e todos os arquivos que ele cita estão iguais, o Baak adia a data
   sozinho, por até 90 dias depois da última revisão. Isso não conta como revisão nem aumenta a confiança. Um fato que cita uma
   página da internet, ou só uma conversa, continua esperando alguém. `sourceRenewalDays` no schema muda o limite; 0 desliga.

Uma fonte igual mostra que o código é o mesmo de quando o fato foi escrito. Não mostra que o fato estava certo desde o começo.
Por isso todo fato também guarda quem escreveu e o histórico.

## Como uma mudança é provada

Cada requisito tem cenários, escritos com QUANDO e ENTÃO. Para cada um, a Change registra uma evidência: um teste que rodou,
com o comando e a saída, ou uma inspeção. O próprio Baak pode executar o comando e guardar o resultado.

A evidência vale para uma revisão e para os arquivos que ela cobriu. Se o contrato ou o código mudar, ela aparece como
**vencida**.

Aprovação e verificação são registros, não travas: uma Change pode ser concluída sem elas, e o Baak mostra o que faltou. A sua
equipe decide se quer exigir.

## Por que não só um CLAUDE.md?

Mantenha o seu `CLAUDE.md` ou `AGENTS.md`. Eles são o lugar certo para instruções curtas, que valem em toda sessão. O
conhecimento sobre o sistema tem outras necessidades:

| | Arquivo de instruções | Baak |
|---|---|---|
| **Carregado** | Inteiro, em toda sessão | Só o que importa para a tarefa |
| **Quando o código muda** | Fica como está | O fato vira suspeito |
| **De onde veio** | O que o autor tiver escrito | Uma fonte em cada fato |
| **Entre agentes** | Um arquivo para cada convenção | O mesmo projeto para todos |
| **Para pessoas** | Texto | Grafo, Canvas, roadmap e busca |

Um projeto pequeno, com instruções estáveis, pode não precisar de nada além do arquivo.

## O que o Baak não faz

- Não lê o código inteiro para montar o grafo. O projeto novo começa vazio. Existe uma extração estrutural para alguns padrões
  (rotas HTTP em Go, migrações SQL e tópicos Kafka), ligada por projeto.
- Não escreve código. Quem escreve é o seu agente, com o que o Baak sabe.
- Não decide se um fato é verdadeiro. Ele mostra a fonte, o autor e o histórico, e pede uma revisão.

## Glossário

| Termo | Significado |
|---|---|
| **Fato** ou **nó** | Uma afirmação verificável sobre o sistema |
| **Relação** ou **aresta** | Uma ligação com tipo entre dois fatos, com o motivo |
| **Fonte** | De onde o fato vem: código, documento, conversa ou pesquisa |
| **Suspeito** | A fonte, ou algo de que o fato depende, mudou |
| **Vencido** | A data de revisão passou |
| **Obsoleto** | Não é mais verdade, guardado pelo histórico |
| **Spec** | Os requisitos vigentes de uma capacidade |
| **Cenário** | Uma verificação QUANDO e ENTÃO de um requisito |
| **Change** | Uma proposta versionada de mudança, com tarefas e evidências |
| **Evidência** | A prova de um cenário: um teste ou uma inspeção |
| **Canvas** | Uma explicação visual ligada a fatos e código |
| **Trabalho** | Uma unidade de trabalho que reúne fatos, Changes e sessões |
| **Harness** | O programa que roda o agente, como Claude Code ou Codex |

Os nomes usados nos dados e na API estão em [Idiomas](i18n.pt-BR.md#glossário).

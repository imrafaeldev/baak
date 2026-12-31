# Engineering review

[Português](#pt-br)

Run `$baak:review` in your coding agent after [setting up its Baak commands](operations.en.md#agents-and-mcp).
The agent reviews the local code, architecture and requirements together. Open **Work → Reviews** in the project
to inspect the result. You can start with uncommitted changes, even without a Change. The review is advisory.

For example, a payment event now publishes `total`. The receipt reader in a second repository already uses
the new name. The ledger reader still requires `amount`. Ask the agent to trace both consumers, identify
which version each expects and check whether a compatibility layer still supplies the old field.

## Choose a scope

The CLI captures a snapshot. The agent performs the analysis and records findings via MCP.
The existing `baak review` command maintains the freshness of graph facts.

```sh
baak --project shop engineering-review create --repo wallet --repo receipt
baak --project shop engineering-review create --staged --quick
baak --project shop engineering-review create --branch main --deep --architecture --spec
baak --project shop engineering-review create --range HEAD~1 HEAD --change payment-limits
baak --project shop engineering-review list
```

Each create command starts a separate review. By default the target covers detected repositories,
including staged changes, working files and eligible new files. Branch comparisons use the merge base.
A range compares the two specified endpoints. Run IDs distinguish successive snapshots of the same target.

| Profile | Graph distance | Patch budget |
| --- | ---: | ---: |
| Quick | 1 | 512 KiB |
| Standard, default | 2 | 1 MiB |
| Deep | 3 | 2 MiB |

Check coverage before drawing conclusions. The limit is 500 changed files and 96 KiB per patch.
Omitted or masked content and missing links leave gaps. Captures, including code excerpts, are stored in
the configured project database, which can be remote. Exclude repositories you cannot share with that
database or agent. Automatic masking cannot recognize every secret.

## Inspect and decide

1. In the overview, select a component or finding. Compare both sides of the diff and inspect the sources,
   graph paths, Change revision and Spec scenarios. An inferred dependency alone cannot prove a defect.
2. A finding starts as a hypothesis. Confirmation requires a captured citation, a recorded attempt to
   disprove the claim and a test, human inspection or independent assessment. Reviewer identities and
   test outcomes are declared by the caller. Check the underlying evidence. Confidence is an estimate.
3. In the action plan, select confirmed findings with a suggested fix. Creating a corrective Change records
   tasks and regression scenarios. Implementation is a separate decision. The corrective Change preserves
   the current Specs. Use an ordinary Change to change the expected behavior.
4. After fixing the issue, run `baak --project shop engineering-review rerun REVIEW_ID` and have the
   agent inspect the new run. A missing finding awaits proof of resolution. A human decision and a new
   citation or passing test can resolve it. Reappearance is tracked across runs.

The MCP operations use the prefix `baak_engineering_review_` followed by `create`, `list`, `get`, `context`,
`submit`, `validate`, `finish`, `rerun` or `propose`. Use `context` to page through files and hunks, then
submit one consolidated set per run. If analysis stops, record the failure and rerun. A review never
publishes to a PR, modifies a checkout or blocks a Change.

## See what a diff touches

`impact` lists the facts, requirements and open Changes behind a diff. It saves nothing and needs no agent, so it fits a
pull request:

```sh
baak --project shop engineering-review impact --branch origin/main
baak --project shop engineering-review impact --branch origin/main --markdown | gh pr comment --body-file -
```

A fact goes to **facts to check** when the content it cites changed. If it cites lines and they are the same, it is only counted.
The command reads the database of the project, so run it where that database can be reached. The comment shows titles and the
start of each fact: check that they can be public before posting it on a public repository.

## Reproduce the trial

```sh
cargo build --locked -p baak-cli
python3 scripts/engineering_review_bench.py target/debug/baak
python3 scripts/test_engineering_review.py target/debug/baak
```

The first script compares a fixed evidence probe with and without the graph over the same synthetic
Git diff. It checks which issues have enough information to investigate. Model quality requires a
separate evaluation. Pass `--reviewer PATH` to run a local evaluator using the JSON interface in the
[trial](../scripts/engineering_review_bench.py). The second script exercises the MCP lifecycle,
a failing regression test, a correction, verification and reappearance in disposable repositories.

## PT-BR

Execute `$baak:review` no agente depois de [configurar os comandos do Baak](operacao.md#agentes-e-mcp).
Abra **Trabalho → Revisões** para investigar o resultado. A revisão é opcional e funciona antes do commit,
com ou sem Change. A tela exibe o resultado. A análise começa pelo agente.

Imagine que o evento de pagamento passou a enviar `total`. O leitor de recibos já usa o campo novo,
mas o serviço de lançamentos ainda exige `amount`. Peça ao agente para investigar os dois consumidores,
conferir as versões e procurar uma camada de compatibilidade antes de confirmar uma quebra.

### Escolha o que revisar

Use os [comandos de captura](#choose-a-scope) para revisar vários repositórios, apenas o staging,
uma branch desde o ancestral comum ou um intervalo de commits. Cada captura inicial cria uma revisão.
Sem filtros, o Baak inclui os repositórios detectados, as alterações locais, o staging e os arquivos
novos elegíveis. O comando `baak review` continua responsável pela manutenção do conhecimento do grafo.

O agente analisa código, arquitetura e requisitos em conjunto. A revisão rápida percorre uma relação
do grafo, a padrão percorre duas e a profunda percorre três. Os limites de diff são 512 KiB, 1 MiB e
2 MiB, respectivamente, com até 500 arquivos e 96 KiB por patch. Confira arquivos omitidos, trechos
ocultos e lacunas. O banco configurado para o projeto pode ser remoto e guarda trechos do código.
Restrinja o escopo ao que pode ser compartilhado com esse banco e com o agente. A filtragem automática
pode deixar passar segredos.

### Veja o que um diff toca

`impact` lista os fatos, requisitos e Changes abertas por trás de um diff. Não grava nada e não precisa de agente, então serve
para um pull request:

```sh
baak --project shop engineering-review impact --branch origin/main
baak --project shop engineering-review impact --branch origin/main --markdown | gh pr comment --body-file -
```

Um fato entra em **fatos a conferir** quando o conteúdo que ele cita mudou. Se ele cita linhas e elas continuam iguais, só entra
na contagem. O comando lê o banco do projeto, então rode onde esse banco pode ser acessado. O comentário mostra títulos e o
começo de cada fato: confira se podem ser públicos antes de publicar num repositório público.

### Da hipótese à correção

1. Selecione um achado na visão geral e confira o diff, os caminhos do grafo, as fontes e os cenários.
   Uma relação inferida indica onde investigar.
2. Para confirmar um problema, cite o trecho capturado, registre como tentou refutar a hipótese e
   apresente um teste, inspeção humana ou análise independente. Confira as provas. Quem envia a análise
   declara a autoria e os resultados dos testes. A confiança é uma estimativa.
3. No plano de ação, selecione os achados confirmados com solução sugerida. A Change corretiva registra
   tarefas e cenários de regressão, preservando as Specs vigentes. Você decide quando delegar a
   implementação. Para mudar o comportamento esperado, use uma Change normativa.
4. Após corrigir, execute `baak --project shop engineering-review rerun REVIEW_ID` e peça ao agente para
   analisar a nova execução. Um achado ausente fica pendente até uma decisão humana com nova evidência
   ou teste aprovado. O histórico registra se ele reaparecer.

As operações MCP listadas acima compartilham as revisões da CLI e do visualizador. A revisão não publica
comentários em PRs nem bloqueia a entrega. Os [testes reproduzíveis](#reproduce-the-trial) usam três
repositórios descartáveis. A comparação padrão mede a disponibilidade de evidências com regras fixas.
A opção `--reviewer PATH` permite avaliar um revisor local separadamente.

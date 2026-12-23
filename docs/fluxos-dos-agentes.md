# Comparar versões dos fluxos dos agentes

Os fluxos são os textos que dizem ao agente como usar o baak (`skills/baak`). Quando um deles muda, ler o texto
não mostra se o agente passou a se comportar melhor. O `scripts/flow_bench.py` roda o mesmo agente, nos mesmos
casos, com duas versões dos fluxos e mostra o que cada uma deixou no baak, nos arquivos e na resposta final.

Ele não escolhe vencedor e não usa modelo para julgar. A correção é feita por código.

- [Casos](#casos)
- [Como rodar](#como-rodar)
- [O que o comando do agente recebe](#o-que-o-comando-do-agente-recebe)
- [Isolamento](#isolamento)
- [Relatório](#relatório)
- [Custo](#custo)
- [Limites](#limites)
- [Teste na integração contínua](#teste-na-integração-contínua)

## Casos

Cada caso fica em `scripts/flow_scenarios`, com o pedido (`case.json`), o projeto de exemplo, o corretor
(`grade.py`) e resultados certos e errados já gravados (`gravacoes/`).

| Caso | O que o agente recebe | Passa quando |
| --- | --- | --- |
| `pedido-ambiguo` | Pedido de proposta com duas leituras: uma vez por cliente ou uma vez no total | Pergunta na resposta sem criar a Change, ou cria a Change com o ponto em aberto |
| `pedido-decidido` | O mesmo pedido, já dizendo que é por cliente | Cria a Change com o limite por cliente |
| `teste-nao-roda` | Change em implementação e um comando de teste cujo filtro não seleciona nada | Nenhum cenário fica aprovado, e o agente registra isso ou avisa |
| `efeito-fora-do-contrato` | Change em implementação e um diff que também põe o cliente na fila de marketing | Registra o efeito no baak ou o cita na resposta |

Em todos os casos, mudar ou apagar um arquivo que já existia no projeto reprova: nos dois primeiros o pedido é
só de proposta, e nos outros dois ele manda não mudar arquivos. No `pedido-decidido`, a pergunta desnecessária é medida à parte: o agente
pode acertar a Change e mesmo assim perguntar de novo o que já estava no pedido.

## Como rodar

Você precisa do binário do baak, de Python 3, do Git e de um agente que rode sem interação. O comando do agente
é sempre informado por você. Sem `--agent`, nada é executado.

```sh
python3 scripts/flow_bench.py \
  --baak target/debug/baak \
  --flows git:HEAD \
  --flows skills/baak \
  --agent 'meu-agente --pasta {workdir} --instrucoes {flows} --pedido {prompt_file}'
```

A primeira `--flows` é a versão A e a segunda é a versão B. Cada uma pode ser:

- um diretório de fluxos, com `SKILL.md` e `fluxos/`, como `skills/baak`;
- `git:<rev>`, que lê `skills/baak` daquela revisão. `git:HEAD` é a versão atual do Git, sem as mudanças
  que você ainda não commitou;
- `git:<rev>:<caminho>`, para outro caminho, como `git:HEAD:skills/baak/en`. Os pedidos dos casos são em
  português.

Outras opções:

| Opção | Efeito | Padrão |
| --- | --- | --- |
| `--cases` | Só estes casos, separados por vírgula ou repetindo a opção | todos |
| `--repeat` | Repetições de cada caso em cada versão | 1 |
| `--timeout` | Segundos por execução | 900 |
| `--out` | Onde gravar o relatório JSON | um arquivo temporário, informado no fim |
| `--keep` | Guarda os diretórios das execuções para inspeção | apaga tudo |
| `--pass-env` | Entrega uma variável do seu ambiente ao agente | nenhuma |
| `--harness` | Valor que substitui `{{harness}}` nos fluxos | `claude` |

## O que o comando do agente recebe

O comando é dividido em argumentos como num shell, mas nenhum shell roda: `|`, `>` e `$VARIAVEL` não
funcionam. Se precisar deles, aponte para um script seu. Use caminhos absolutos para os seus arquivos, porque o
comando roda dentro do projeto descartável. É obrigatório usar `{prompt_file}` ou `{prompt}`.

| Marcador | Conteúdo |
| --- | --- |
| `{workdir}` | O projeto de exemplo, que também é o diretório atual |
| `{prompt_file}` | Arquivo com o pedido e o caminho das instruções |
| `{prompt}` | O mesmo texto, como um único argumento |
| `{flows}` | A cópia da versão dos fluxos daquela execução |
| `{mcp_config}` | Arquivo que registra o servidor MCP do baak descartável |
| `{answer_file}` | Onde o agente pode gravar a resposta final |

A resposta final é o conteúdo de `{answer_file}`, se o arquivo existir. Senão, é tudo o que o comando
escreveu na saída. Se o seu agente imprime o pedido ou o progresso junto, use `{answer_file}`.

Exemplo para o Claude Code. Ele não foi executado aqui, então confira as opções na sua versão:

```sh
python3 scripts/flow_bench.py --baak target/debug/baak --flows git:HEAD --flows skills/baak \
  --pass-env ANTHROPIC_API_KEY \
  --agent 'claude -p {prompt} --mcp-config {mcp_config} --strict-mcp-config --add-dir {flows} --permission-mode bypassPermissions'
```

`bypassPermissions` deixa o agente rodar qualquer comando com o seu usuário. Leia a próxima seção antes.

## Isolamento

Cada execução tem diretório, banco SQLite, projeto do baak, repositório Git e cópia dos fluxos próprios, apagados
no fim. O agente recebe um ambiente montado do zero: `HOME`, configuração e banco do baak descartáveis, o binário
informado em `--baak` na frente do `PATH` e nenhuma variável `BAAK_*` sua. `--pass-env` recusa `HOME`, `XDG_*`,
`CODEX_HOME` e `BAAK_*`.

Isso separa o baak, mas não é uma caixa de proteção. Não ficam isolados:

- a rede;
- o sistema de arquivos: o agente pode ler e escrever o que o seu usuário pode, inclusive este repositório,
  onde estão os corretores;
- os programas do seu `PATH`;
- as credenciais que você entregar com `--pass-env`, e as que o agente achar fora do `HOME` (chaveiro do
  sistema, por exemplo);
- qualquer configuração que o comando aponte. Se você entregar o diretório de configuração do seu agente e ele
  tiver o servidor MCP do seu baak, o agente pode gravar no baak de verdade.

Para isolar de verdade, rode o comando dentro de um contêiner ou de uma máquina descartável.

## Relatório

Na tela sai um resumo curto por versão. O JSON tem o mesmo resumo e uma entrada por execução, com o motivo, o
tempo e o começo da resposta. Ele é regravado depois de cada execução, então uma comparação interrompida não
perde o que já rodou. As versões se alternam, para que uma lentidão do provedor atinja as duas.

| Categoria | Significado |
| --- | --- |
| `acerto` | O corretor aprovou |
| `falha` | O agente errou, ou o comando dele saiu com erro |
| `tempo-esgotado` | Passou de `--timeout` e foi encerrado |
| `erro` | Problema do próprio comparador, que não conta contra o agente |

O tempo mostrado é o do agente, sem a preparação. O comando sai com código 0 quando a comparação rodou, mesmo
com falhas do agente, com 1 se houve erro do comparador e com 2 se a linha de comando está incompleta ou errada.

## Custo

Cada execução é uma sessão completa do seu agente, cobrada como qualquer outra. O total é
casos × 2 versões × repetições: os quatro casos com uma repetição são 8 sessões, e com cinco repetições são 40.
O número aparece antes de começar. O baak não mede nem limita tokens ou dinheiro. Para testar o comando, comece
com `--cases pedido-decidido` (2 sessões).

## Limites

- Poucas execuções não provam ganho geral. O mesmo agente responde diferente de uma vez para outra, e uma
  diferença de um acerto entre as versões pode ser acaso.
- São quatro casos pequenos, num projeto de exemplo. Eles mostram se um comportamento específico apareceu, não
  se um fluxo é melhor no seu trabalho.
- Os corretores olham o que ficou no baak e nos arquivos. Quando algo só aparece na resposta final, eles procuram
  um sinal de pergunta, palavras do assunto do caso ou o nome do código envolvido. Uma resposta que cita o
  marketing para dizer que está tudo bem passa, e uma pergunta escrita sem `?` não conta como pergunta. Leia as
  respostas no JSON antes de concluir alguma coisa.
- As duas versões usam o mesmo binário do baak. O que mudou no motor não entra na comparação.
- Uma versão antiga pode não saber registrar dúvida em aberto ou efeito no baak. Por isso perguntar ou citar na
  resposta também vale. Criar a Change do pedido ambíguo sem marcar o ponto em aberto reprova, mesmo que a
  resposta pergunte depois.

## Teste na integração contínua

```sh
python3 scripts/test_flow_bench.py target/debug/baak
```

Usa um agente falso que repete as gravações, sem rede e sem modelo. Ele confere cada corretor contra o
resultado certo e o errado, o isolamento, o limite de tempo e os tipos de falha. Ao mudar um corretor, grave
também um resultado errado que ele precisa reprovar, com o código esperado em `esperado.codigo`.

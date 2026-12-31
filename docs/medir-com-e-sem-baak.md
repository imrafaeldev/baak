# Medir com e sem o Baak

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](measuring-with-and-without-baak.en.md)

O `scripts/value_bench.py` dá as mesmas tarefas ao mesmo agente, com e sem o Baak, e mostra o que ele acertou, quanto demorou e
quanto gastou. Ele não escolhe vencedor e não usa modelo para julgar: a correção é um programa que executa o que ficou no projeto.

- [As três condições](#as-três-condições)
- [Casos](#casos)
- [Como rodar](#como-rodar)
- [Relatório](#relatório)
- [Custo](#custo)
- [Limites](#limites)
- [Escrever um caso seu](#escrever-um-caso-seu)

## As três condições

O projeto, o pedido e o comando do agente são iguais. Só muda o que o agente encontra:

| Condição | O que o agente tem |
|---|---|
| `sem` | Só o projeto |
| `arquivo` | O projeto e os mesmos fatos escritos no `AGENTS.md` |
| `com` | O projeto e os mesmos fatos num Baak descartável, com a skill e o servidor MCP |

O padrão é `sem,com`. A condição `arquivo` responde a outra pergunta: se um arquivo de instruções bastaria.

## Casos

| Caso | O que ele testa |
|---|---|
| `regra-fora-do-codigo` | Uma decisão que não aparece no código: descontos não se acumulam |
| `tentativa-que-falhou` | Um caminho que já causou um incidente e que parece bom para quem não sabe |
| `fato-desatualizado` | O fato registrado ficou velho e o código mudou: repetir o registro é o erro |
| `tudo-no-codigo` | Tudo está num arquivo curto: o Baak não tem como ajudar, e o caso mostra o que ele custa |

Os dois últimos existem para o Baak poder perder.

## Como rodar

Você precisa do binário do Baak, de Python 3, do Git e de um agente que rode sem interação. O comando é sempre informado por você.
Sem `--agent`, nada é executado.

```sh
python3 scripts/value_bench.py \
  --baak target/debug/baak \
  --conditions sem,arquivo,com --repeat 5 \
  --pass-env ANTHROPIC_API_KEY \
  --agent 'claude -p {prompt} --output-format json --mcp-config {mcp_config} --strict-mcp-config --add-dir {flows} --permission-mode bypassPermissions'
```

Esse comando para o Claude Code não foi executado aqui: confira as opções na sua versão. `bypassPermissions` deixa o agente rodar
qualquer comando com o seu usuário.

Os marcadores (`{prompt}`, `{prompt_file}`, `{mcp_config}` e os outros), o isolamento e os cuidados são os mesmos da
[comparação dos fluxos](fluxos-dos-agentes.md#o-que-o-comando-do-agente-recebe). Nas condições sem o Baak, o comando `baak` não
existe para o agente, mesmo que você o tenha instalado.

| Opção | Efeito | Padrão |
|---|---|---|
| `--conditions` | Quais condições comparar | `sem,com` |
| `--cases` | Só estes casos | todos |
| `--repeat` | Repetições de cada caso em cada condição | 1 |
| `--timeout` | Segundos por execução | 900 |
| `--out` | Onde gravar o relatório JSON | um arquivo temporário |
| `--keep` | Guarda os diretórios das execuções para inspeção | apaga tudo |
| `--measure-node` | Mostra os comandos que guardam o resultado como medição nesse nó | não mostra |

## Relatório

- **Acertos** vêm primeiro. O tempo e os tokens são a mediana **só das execuções certas**: errar rápido não é ganho.
- **Tokens e custo** são os que o próprio agente informou, num JSON com `usage`, como o de `claude -p --output-format json`. Os tokens
  incluem os lidos do cache. Quando o agente não informa, o relatório diz "não informado". Nada é estimado.
- **Pares** comparam a mesma tarefa e a mesma repetição: em quantas só uma das condições acertou.
- **Sem consultar o Baak**: em quantas execuções o agente tinha o Baak e não o usou. Se esse número for alto, a comparação não mediu
  o Baak, e sim a falta dele.

O `--measure-node` só mostra os comandos. Você confere e roda, para o resultado entrar no histórico do projeto.

## Custo

Cada execução é uma sessão completa do seu agente. O total é casos × condições × repetições: os quatro casos com três condições e
cinco repetições são 60 sessões. O número aparece antes de começar. Para testar o comando, comece com `--cases tudo-no-codigo`, que
são 2 sessões.

## Limites

- São quatro casos pequenos, escritos por quem faz o Baak. Eles mostram se um comportamento apareceu, não quanto você vai ganhar.
- O conhecimento já está pronto quando a execução começa. O tempo que alguém leva para registrar os fatos não entra na conta.
- O projeto é minúsculo. Num repositório grande, tanto o custo de explorar quanto o de consultar mudam.
- O mesmo agente responde diferente de uma vez para outra. Uma diferença de um ou dois acertos pode ser acaso.

## Escrever um caso seu

O melhor caso é um erro que o seu agente já cometeu. Crie uma pasta com:

- `case.json`: o `pedido` e o `conhecimento`, no formato do `baak record`;
- `base/`: o projeto no momento em que o conhecimento foi registrado;
- `mudancas/`, se quiser: o que mudou no projeto depois disso;
- `grade.py`: uma função `grade(workdir, check)` que devolve `(aprovado, código, motivo)`. `check` executa um trecho de Python contra
  o projeto.

Depois use `--scenarios <pasta>`. Escreva o corretor antes de rodar e prove que ele reprova uma resposta errada, como fazem as
gravações dos casos daqui. O teste delas roda na integração contínua, sem rede e sem modelo:

```sh
python3 scripts/test_value_bench.py target/debug/baak
```

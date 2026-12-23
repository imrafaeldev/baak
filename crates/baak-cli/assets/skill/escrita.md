## Escrita: o que gravar para outra pessoa entender

Quem lê um nó, um canvas ou uma Change não viu a sua sessão. Escreva para essa pessoa, sem perder fatos.

## Leitor

- Comece pela resposta ou pelo fato.
- Faça o resumo se entender sozinho, sem depender do título ou da conversa.
- Diga o que a coisa faz antes de citar o identificador dela.
- Explique cada sigla e cada código de tarefa na primeira vez.
- Fora de diagramas e notação, escreva a palavra em vez de uma seta.

## O que proteger

Ao enxugar um texto, preserve:

- números, datas e nomes;
- ressalvas e grau de certeza: "parece" não vira "é", e "em geral" não vira "sempre";
- citações, código e ids, exatamente como estão;
- os termos de `semantica.termos`, que são literais.

## O que cortar

- A primeira frase que só repete o título.
- Texto que fala do próprio documento.
- Contraste com algo que ninguém disse.
- Frase de efeito no fim.
- Itens de lista postos só para completar três.
- Negrito decorativo.
- Sobras da conversa, como "conforme pedido" ou "ótima pergunta".

## Exemplo: resumo de um nó

Título do nó: "Instalação da skill pelo baak install".

Antes:

> Instalação da skill pelo baak install: este nó descreve `install_skill` → copia a skill para Claude Code, Codex e Cursor, não para o OpenCode; pasta do usuário → mantida, salvo com `--force`.

Depois:

> O `baak install` copia a skill para Claude Code, Codex e Cursor, mas não para o OpenCode. Se a pasta da skill for do usuário, ela é mantida, a não ser com `--force`. Quem copia é `install_skill`.

Os dois trazem os mesmos fatos. O segundo dispensa o título e as setas.

Baseado em ideias de [humanizer](https://github.com/blader/humanizer) e [humanizar-texto-ia](https://vverner.com/skills/humanizar-texto-ia/), ambos MIT.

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

## O que o visualizador reconhece

O texto continua corrido. Escrito assim, ele também vira link, bloco ou aviso na tela:

- Comece a frase pelo rótulo, com dois-pontos, quando ela tiver esse papel: `Causa:`, `Correção:`, `Descartado:`,
  `Limites aceitos:`, `Evidência:`. Um assunto por rótulo.
- Diga o que não está confirmado com as palavras certas: "Suposição registrada", "a confirmar", "não foi testado".
  Essas frases aparecem reunidas no topo. Não as use para o que já foi conferido.
- Escreva uma obrigação por frase, com uma só palavra de força no projeto inteiro: `DEVE` em português, `MUST` em
  inglês.
- Três itens ou mais vão em lista, não num parágrafo com ponto e vírgula.
- Dê ao cenário um nome que diga o caso dele, diferente do nome do requisito. O que vale para todos os cenários vai no
  enunciado.
- Escreva o repositório ao lado do PR ("Commons #158"), a rota com o verbo (`GET /api/v1/pedidos/{id}`) e a referência
  inteira do requisito (`capacidade#requisito`).
- Date o que foi observado, com o ano: "observado em 21/12/2026".
- Sigla do negócio merece um nó próprio, com a sigla no começo do título: "GMV (valor bruto vendido)". Daí em
  diante, ela se explica em qualquer texto.

## Exemplo: resumo de um nó

Título do nó: "Instalação da skill pelo baak install".

Antes:

> Instalação da skill pelo baak install: este nó descreve `install_skill` → copia a skill para Claude Code, Codex, Cursor e OpenCode; pasta do usuário → mantida, salvo com `--force`.

Depois:

> O `baak install` copia a skill para Claude Code, Codex, Cursor e OpenCode. Se a pasta da skill for do usuário, ela é mantida, a não ser com `--force`. Quem copia é `install_skill`.

Os dois trazem os mesmos fatos. O segundo dispensa o título e as setas.

Baseado em ideias de [humanizer](https://github.com/blader/humanizer) e [humanizar-texto-ia](https://vverner.com/skills/humanizar-texto-ia/), ambos MIT.

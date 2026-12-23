## Canvas: quando e como

Crie um canvas quando a resposta ganha com estrutura visual: a composição de um sistema, a ordem das mensagens, causa e efeito, estados, uma decisão condicional, antes e depois, comparação, evolução, código que sustenta uma afirmação. Para perguntas longas ("do conceito aos casos de borda"), use uma **coleção profunda** (`canvas_deep` acompanha).

Planeje antes da DSL: a pergunta do leitor e uma resposta de uma frase que já ensina; a relação decisiva (parte e todo, transformação, contraste, causa, condição, tempo, dependência) escolhe o padrão visual, não a variedade; valores medidos (comparação, tendência, participação, correlação, distribuição) vão num gráfico `visual` com `unidade` e números conferidos; um exemplo concreto tirado das fontes ou marcado como ilustração. Antes de escrever os textos do canvas, leia [escrita.md](escrita.md).

- Só a DSL de [`canvas.md`](canvas.md). Nunca HTML, CSS, JS, SVG livre ou coordenadas: o layout é do baak.
- `nos` liga o canvas aos nós do grafo que ele explica; `fontes` usa a mesma notação das fontes dos nós.
- `procedencia` (`verificado`, `inferido`, `hipotetico`) só como a evidência permitir. Ausência não é verificação.
- **Não digite o que o baak já sabe:** `canvas_generate` devolve blocos válidos sem gravar (tabela e recorte de nós, as relações de um nó, tabelas e gráficos de dados, a linha do tempo de uma tarefa, o modelo de um canvas existente). Inclua-os, ajuste o texto e grave.
- Use o menor conjunto de blocos que responde à pergunta; seções separam perguntas distintas. Para orientar quem chega a um domínio, mantenha uma trilha de leitura por domínio (`trilha`, veja `canvas.md`).

## Erros e revisões

- Um erro traz `code`, `path` e `hint`: corrija só aquele ponto, não regenere blocos válidos. `canvas_validate` testa sem gravar; avisos editoriais (`nivel: "editorial"`) não bloqueiam a gravação.
- `canvas_update` exige a `revision` atual. Com `CANVAS_REVISAO_CONFLITANTE`, o erro resume o que mudou desde a sua revisão e os autores no meio do caminho: veja a diferença completa com `canvas_diff` (`from` = a sua, `to` = a atual), reaplique a sua mudança sobre a versão atual e envie a nova revisão. Nunca apague o trabalho de outro agente.
- O patch substitui campos de topo inteiros (`blocos`, `secoes`, `semantica`...); `null` remove um campo opcional.
- Canvas desatualizado (uma fonte ou um nó mudou): confira as divergências, ajuste o conteúdo e atualize com `review: true`.

## Antes de entregar um canvas

- **Troca de título:** se trocar o assunto deixa a página igual, falta conteúdo específico.
- **Sem cliques, sem cor:** a tese e a relação ficam visíveis e compreensíveis pelos rótulos e pelo texto?
- **Fidelidade:** toda relação, data e conclusão tem fonte ou marca de inferida ou hipotética?
- **Valide com `strict: true`:** `canvas_validate` com `strict: true` transforma avisos editoriais em erros (verificado sem fonte, datas relativas, termo de `semantica.termos` ausente do texto, seção sem âncora, métrica sem unidade, link interno quebrado). Corrija cada um pelo `path` e pela `hint`. Marcadores `[[preencher: ...]]` de um modelo nunca são gravados: substitua todos.
- **Leitura:** se puder, abra o canvas (`canvas_open`) no computador e no celular, nos dois temas.

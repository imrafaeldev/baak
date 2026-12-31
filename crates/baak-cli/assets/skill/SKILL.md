---
name: baak
description: Consulte o conhecimento do workspace antes de explorar o código e registre o que descobriu ao fechar a tarefa. Use para evidências do grafo, Specs, Changes e explicações em canvas.
---

# Fluxo do Baak

1. Confirme o projeto antes de gravar. Projeto explícito ou `BAAK_PROJECT` vence, depois as raízes registradas e a descoberta autorizada pelo Git. Na dúvida, use `baak_projects`.
2. Reaproveite o briefing recebido ou chame `baak_context` com uma consulta curta e os arquivos conhecidos. Afunile por grupo ou tarefa. Reaproveite um etag via `ifNoneMatch` só com a resposta guardada. Confira `truncated` antes de ampliar com `baak_show`, `baak_neighbors` ou `baak_search`. Quando o aviso da sessão mostrar `trabalho ativo`, retome com `baak_context task=<id>`: `work` traz as Changes vinculadas, o próximo passo e os bloqueios da Change em destaque, o conhecimento a revisar e as sessões recentes.
3. Avalie cada fato e relação usados. Confira na fonte as afirmações que pesam na decisão. Sem hook de arquivo, chame `baak_about_file` antes de editar. Trate alertas, conflitos e itens inativos só como investigação. Leia `failedAttempts` antes de escolher o caminho: não repita o que já falhou sem dizer o que mudou. Veja [evidence.md](evidence.md) para reparo, grupos, leituras entre projetos, ranking adaptativo e deltas.
Antes de responder ou concluir, assuma os alertas pertinentes e siga a investigação em [evidence.md](evidence.md); faça o mesmo sem hooks.

4. Leia as Specs e Changes aplicáveis antes de mudar comportamento. Nunca aprove pela pessoa fora do `baak:apply` (chamar o apply é a aprovação: `baak_change_start` aprova implicitamente) e nunca reescreva requisitos para combinar com o código. Crie uma Change dentro do Trabalho dela passando `task` para `baak_change_create` (ou vincule com `baak_task_link` `changes`). Carregue [changes.md](changes.md) e o fluxo pertinente em `fluxos/` para trabalhar com contratos.
5. Busque antes de criar. Atualize fatos existentes. Registre descobertas duráveis com fontes e ligações significativas num único `baak_record` atômico. Um caminho tentado e abandonado também é descoberta: grave como `failed-attempt`. Para tarefas acompanhadas, use `baak_task_dossier`, `baak_task_report` e depois `baak_task_close`. Para mudanças de código sem aprendizado durável, use `baak_nothing_to_record` com motivo, host e sessão. Antes de redigir, leia [escrita.md](escrita.md).

Nunca inclua credenciais. Um aviso de segredo exige confirmação explícita, sem repetir o valor.

Para explicações visuais, reaproveite ou crie um canvas ligado ao grafo, valide em modo estrito e devolva a URL de `canvas_open`. Leia então [visual-review.md](visual-review.md) e [canvas.md](canvas.md).

Os nomes de ferramentas, parâmetros, códigos e campos são os mesmos em português e inglês; só o texto para pessoas muda de idioma.

Para investigar alterações locais de engenharia, com ou sem Change, siga [baak:review](fluxos/review.md).

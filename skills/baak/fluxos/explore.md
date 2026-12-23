# baak:explore — investigar e discutir, sem implementar

Para alertas pertinentes, siga a investigação e retomada em [evidence.md](../evidence.md), inclusive sem hooks.

Neste fluxo você **não edita código, não cria nem revisa Changes e não altera specs**. É leitura e conversa; a única escrita permitida está no passo 6.

1. `baak_context` com `query` = a ideia em poucas palavras (e `files`, se souber).
2. `baak_spec_list` / `baak_spec_get`: o que o produto já DEVE fazer sobre o assunto.
3. `baak_change_list`: Changes ativas que tocam no mesmo requisito (`baak_change_get` por seção).
4. Ancore a conversa no código: leia as fontes relevantes, não só o grafo, e confirme nelas tudo que vier como
   suspeito, vencido ou divergente (`baak_drift`). O que não ficou claro se investiga mais, não se finge entender.
5. Discuta: o que existe, o que falta, alternativas, riscos e perguntas em aberto. Questione as suposições, inclusive
   as do usuário e as suas. Separe fato observado (grafo e código) de requisito vigente (spec) e de proposta (Change).
   Se um diagrama explicar melhor, use um canvas.
6. Pode gravar só fato observado no grafo (`baak_record`) e canvas explicativo. Resposta a uma pergunta de design
   não é pedido para criar Change.
7. Quando houver decisão para virar mudança, sugira `baak:propose` — não comece sozinho.

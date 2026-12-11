# baak:explore — investigar e discutir, sem implementar

Neste fluxo você **não edita código, não cria nem revisa Changes e não altera specs**. É leitura e conversa; a única escrita permitida está no passo 6.

1. `baak_contexto` com a ideia em poucas palavras (e `arquivos`, se souber).
2. `baak_spec_listar` / `baak_spec_obter`: o que o produto já DEVE fazer sobre o assunto.
3. `baak_change_listar`: Changes ativas que tocam no mesmo requisito (`baak_change_obter` por seção).
4. Ancore a conversa no código: leia as fontes relevantes, não só o grafo, e confirme nelas tudo que vier como
   suspeito, vencido ou divergente (`baak_drift`). O que não ficou claro se investiga mais, não se finge entender.
5. Discuta: o que existe, o que falta, alternativas, riscos e perguntas em aberto. Questione as suposições, inclusive
   as do usuário e as suas. Separe fato observado (grafo e código) de requisito vigente (spec) e de proposta (Change).
   Se um diagrama explicar melhor, use um canvas.
6. Pode gravar só fato observado no grafo (`baak_registrar`) e canvas explicativo. Resposta a uma pergunta de design
   não é pedido para criar Change.
7. Quando houver decisão para virar mudança, sugira `baak:propose` — não comece sozinho.

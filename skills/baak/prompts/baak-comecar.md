# Começar uma tarefa pelo baak

Antes de tocar no código, monte o contexto com o baak em uma ida só:

1. Chame `baak_contexto` com `consulta` = a descrição da tarefa (e `arquivos` que vai tocar). Ele devolve nós
   relevantes, relações, seções de canvas, `atencao` (vencidos/suspeitos) e `lacunas`.
2. Vá direto às fontes citadas e **confirme nelas** tudo que vier em `atencao` antes de se apoiar; revalide
   (`baak_revalidar`) o que usar.
3. O que estiver em `lacunas` (termos e arquivos sem conhecimento) é o que você deve registrar ao final.
4. Só então abra os arquivos e comece.

Os resources anexados a este prompt trazem os primeiros resultados da busca pela descrição; os marcados como
vencido ou suspeito precisam de confirmação na fonte antes de valer.

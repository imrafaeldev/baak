# Explain with a canvas

Explain the subject as a baak canvas (the explanation becomes visible and reviewable, not just text in the conversation):

1. Check whether it already exists: `canvas_list` (each canvas lists the nodes it cites) or `canvas_search`. If it does, update it.
2. If it does not, create it with the DSL (`nos` linking to the nodes it explains, `fontes` with a hash, `procedencia`
   according to the evidence) and hand over the `canvas_open` URL.
3. Prefer the smallest set of blocks that answers the question; the decisive relation picks the visual pattern.
4. Before handing it over: `canvas_validate` with `strict: true` and a review at the sources.

The attached resources bring the subject's nodes and the canvases that already cite them.

## Why

No grafo do shop, 257 das 383 arestas (67%) são `relacionado-a`. Esse tipo não diz nada sobre a natureza da ligação, não serve para análise de impacto nem para propagar suspeita, e deixa a vizinhança de um nó pouco informativa para o agente que a consulta. Os agentes escolhem `relacionado-a` porque é o caminho sem atrito: nada no `ligar` mostra um tipo melhor, e trocar o tipo de uma aresta hoje significa apagar e recriar (o id inclui o tipo).

## What Changes

- `baak_ligar` / `baak ligar` passa a devolver `sugestoesTipo` (tipos candidatos com confiança e motivo) e um aviso quando o tipo escolhido é `relacionado-a` e existe candidato com confiança alta.
- A sugestão combina três sinais, sem dependências externas: **tabela de tipos de nó** (ex.: `servico`→`tabela` ⇒ `persiste-em`), **verbos da descrição** (PT/EN: "grava", "publica", "consome", "chama", "implementa"...) e **o que o próprio grafo já usa** para o mesmo par de tipos de nó.
- **Correção na leitura:** `baak_mostrar` e `baak_vizinhos` anotam cada aresta `relacionado-a` que tenha candidato forte com `tipoSugerido`, para que o agente que lê a vizinhança corrija o tipo ali mesmo.
- Nova operação **retipar aresta** (`baak_retipar`, CLI `baak retipar <id> --tipo <novo>`), que troca o tipo preservando descrição, fontes, proximidade e histórico do ciclo, e acrescenta ao histórico uma entrada `alterado` com nota (não revalida: status e divergências ficam como estão).
- `baak saude` ganha `proporcaoGenerica` e um aviso quando ela passa de `relacoes.genericaMaxima` do schema (padrão 0.3).

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `grafo-conhecimento/modelo`: sugestão de tipo ao ligar e na leitura; nova operação de troca de tipo de aresta.
- `grafo-conhecimento/ciclo-de-vida`: relatório de saúde mede a proporção de relações genéricas.

## Impact

- `scripts/baaklib/modelo.py` (`ligar`, nova `retipar`), novo módulo `scripts/baaklib/relacoes.py` com o sugeridor, `scripts/baaklib/busca.py` (`vizinhos`, `saude`), `scripts/baaklib/servico.py`, `scripts/baaklib/mcp.py`, `scripts/baak.py`.
- Schema: campo opcional `relacoes.genericaMaxima`.
- Skill `skills/baak/SKILL.md`: orientar a aceitar `tipoSugerido` quando correto.
- Testes: `tests/test_baak_modelo.py`, `tests/test_baak_mcp.py`.

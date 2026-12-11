## Why

62 dos 237 nós do shop (26%) não têm domínio. Eles somem dos filtros por domínio do visualizador, não entram nas regiões nem no agrupamento por domínio e ficam fora de buscas filtradas por `dominio`, que é justamente como um agente restringe o contexto antes de explorar. Hoje o único estímulo é um aviso de `baak validar` para serviços sem domínio. Como quem grava é sempre um agente, o próprio baak pode deduzir o domínio com boa precisão a partir do que já sabe.

## What Changes

- Ao **criar** um nó sem `dominio`, o baak infere um a partir de quatro sinais: repositório das fontes (mapa `dominios[].repos` no schema), domínio predominante dos vizinhos citados na mesma operação ou já ligados, domínio de outros nós da mesma `tarefa` e semelhança textual com a `descricao` de cada domínio. Com confiança suficiente, o domínio é **aplicado** e o nó recebe `dominioOrigem: "inferido"`.
- Ao **ligar** um nó ainda sem domínio, a inferência é refeita (vizinhos novos são o sinal mais forte que falta na criação).
- `--sem-dominio` / `sem_dominio: true` continua sendo uma escolha explícita: nós marcados assim nunca recebem domínio inferido.
- Domínio informado pelo agente prevalece e grava `dominioOrigem: "declarado"`.
- **Correção na leitura:** `baak_mostrar` de um nó sem domínio traz `dominioSugerido` quando a confiança é baixa demais para aplicar, para o agente decidir.
- `baak manutencao --inferir-dominios` (MCP: `baak_manutencao` com `inferir_dominios`) aplica a inferência aos nós existentes sem domínio e relata o que aplicou e o que ficou de fora.

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `grafo-conhecimento/modelo`: inferência e aplicação automática de domínio, com origem registrada, e sugestão na leitura.

## Impact

- `scripts/baaklib/modelo.py` (`adicionar_no`, `ligar`), novo `scripts/baaklib/dominios.py`, `scripts/baaklib/servico.py`, `scripts/baak.py` (`manutencao`).
- Schema: campo opcional `dominios[].repos` (lista de nomes de repositório). `data/shop/schema.json` passa a mapear os repos `shop-*` conhecidos.
- Nó: campo opcional `dominioOrigem` (`declarado` | `inferido` | `nenhum`). Classificação, não conta como revalidação.
- Testes: `tests/test_baak_dominio.py`.

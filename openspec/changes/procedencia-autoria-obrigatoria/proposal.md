## Why

O baak não sabe quem criou a maior parte do que guarda: `adicionar_no` nem recebe `por`, e o autor só aparece em entradas de revalidação, quando há. No shop, 184 dos 237 nós não têm autor em lugar nenhum. Sem autoria e sessão, não dá para auditar a qualidade por agente, desfazer o que uma sessão problemática gravou, nem saber se um fato se apoiou em código ainda não commitado. Como todo o baak é escrito por agentes, toda escrita pode e deve dizer de onde veio.

## What Changes

- Todo nó passa a ter `origem` e toda aresta `procedencia` (mesma estrutura; nas arestas `origem` já é o nó de saída): `criadoPor`, `sessao` e, a cada mudança, `atualizadoPor`/`atualizadoEm`. Toda entrada de histórico (de nó, aresta ou canvas) passa a registrar `por` e `sessao`.
- **Autoria obrigatória:** uma escrita sem autor (nem `por`, nem `BAAK_AGENTE`) é recusada com `AUTORIA_AUSENTE`. A instalação já define `BAAK_AGENTE` por host, então agentes instalados não percebem diferença.
- **Sessão automática:** o servidor MCP gera um id de sessão ao iniciar (ou usa `BAAK_SESSAO`, quando o host fornecer) e o aplica a todas as escritas daquele processo; a CLI usa `BAAK_SESSAO` ou gera um por chamada.
- **Código não commitado sinalizado:** ao registrar uma fonte `codigo` de um repositório git cujo arquivo tem mudanças não commitadas, a fonte grava `naoCommitado: true` e a resposta avisa que o fato se apoia em código que pode não chegar ao repositório.
- `baak_buscar` e `baak_pendentes` aceitam o filtro `por`; `baak saude` passa a ter `porAgente` (itens criados e revalidados por agente) e `semAutoria`.
- Novo `baak_sessao <id>` (CLI `baak sessao`) lista tudo que uma sessão criou ou alterou, para auditoria e correção.
- Dados existentes recebem `criadoPor: "desconhecido"` (em `origem` ou `procedencia`) na primeira manutenção, sem inventar autoria.

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `grafo-conhecimento/modelo`: bloco `origem` em nós e `procedencia` em arestas, sinalização de fonte não commitada e consulta por sessão.
- `conhecimento-canvas/integracao-agentes`: autoria passa a ser obrigatória e acompanhada de sessão em todas as escritas.

## Impact

- `scripts/baaklib/modelo.py` (`adicionar_no`, `atualizar_no`, `ligar`, `revalidar_item`), `scripts/baaklib/ciclo.py` (`_registrar`), `scripts/baaklib/canvas.py` (`_registrar`, `_por`), `scripts/baaklib/fontes.py` (`normalizar`: estado do worktree), `scripts/baaklib/mcp.py`, `scripts/baaklib/servico.py`, `scripts/baak.py`, `scripts/baaklib/busca.py` (`saude`, filtros).
- **Comportamento novo:** escrita sem autor falha (antes era aceita). Testes existentes que escrevem sem `por` passam a definir `BAAK_AGENTE` no apoio (`tests/baak_apoio.py`).
- Testes: `tests/test_baak_modelo.py`, `tests/test_baak_mcp.py`, `tests/test_baak_canvas.py`.

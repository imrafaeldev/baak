## Why

O momento em que o conhecimento do baak mais vale é quando o agente abre ou vai editar um arquivo: ali ele precisa saber que regra aquele código implementa, que decisão o explica e se há um canvas sobre ele. Hoje o baak só responde a termos de busca; perguntar "o que se sabe sobre `internal/withdraw/service.go`?" exige adivinhar palavras. E, mesmo que existisse a pergunta, depender de o agente lembrar de fazê-la a cada arquivo não funciona. Por isso a resposta precisa chegar sozinha.

## What Changes

- Nova consulta **sobre arquivo**: `baak_sobre_arquivo` (CLI `baak sobre <repo/caminho> [--linhas N-M]`) devolve os nós, arestas e canvases cujas fontes citam o arquivo (ou o diretório), ordenados pela sobreposição com as linhas pedidas, com o status de cada item e o **estado atual da fonte** (confere, movida, alterada), calculado na hora.
- Itens com fonte `alterada` vêm marcados para confirmação: o agente está olhando o código atual e é quem pode revalidá-los naquele momento.
- **Contexto automático no Claude Code:** `baak instalar` passa a registrar, para o alvo `claude`, um hook em `Read`, `Edit` e `Write` que chama `baak sobre --hook` e injeta um resumo curto (até 12 linhas) do que o baak sabe sobre o arquivo, só na primeira vez que o arquivo aparece na sessão e só quando há conhecimento. `baak desinstalar` remove o hook; `baak doutor` verifica.
- Para outros hosts sem hooks equivalentes, a skill orienta chamar `baak_sobre_arquivo` antes de editar.

## Capabilities

### New Capabilities

- `grafo-conhecimento/sobre-arquivo`: consulta reversa de arquivo para o conhecimento que o cita, com estado atual das fontes.

### Modified Capabilities

- `conhecimento-canvas/integracao-agentes`: instalação reversível de um hook do Claude Code que injeta o conhecimento sobre o arquivo lido ou editado.

## Impact

- Novo `scripts/baaklib/sobre_arquivo.py`; `scripts/baaklib/servico.py`, `scripts/baaklib/mcp.py`, `scripts/baak.py` (subcomando `sobre`, modo `--hook` que lê o JSON do hook no stdin).
- `scripts/baaklib/instalacao.py`: hooks em `~/.claude/settings.json` (ou `<projeto>/.claude/settings.json` com `--projeto`), com backup e marcação de gerenciado, como já é feito para o MCP.
- Estado de deduplicação por sessão em arquivo temporário fora do repositório.
- Testes: novo `tests/test_baak_sobre_arquivo.py`, `tests/test_baak_instalar.py`.

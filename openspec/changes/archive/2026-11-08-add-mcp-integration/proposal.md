## Why

Hoje os agentes falam com o baak só pela CLI, e cada host precisa aprender os comandos pelo protocolo em texto. O OpenCanvas expõe suas ferramentas por MCP a qualquer agente (Claude Code, Codex, Cursor, OpenCode), instala a integração com backup e diagnostica cada host. Para o baak virar o sistema de conhecimento de tudo que a IA faz, o grafo e os canvases precisam estar a uma chamada de ferramenta de qualquer agente, com o mesmo contrato e as mesmas validações.

## What Changes

- `baak mcp`: servidor MCP por stdio (JSON-RPC 2.0, Python stdlib) com ferramentas do grafo (`baak_buscar`, `baak_mostrar`, `baak_vizinhos`, `baak_pendentes`, `baak_saude`, `baak_adicionar_no`, `baak_atualizar_no`, `baak_ligar`, `baak_revalidar`) e dos canvases (`canvas_criar`, `canvas_obter`, `canvas_atualizar`, `canvas_listar`, `canvas_buscar`, `canvas_remover`, `canvas_validar`, `canvas_deep`, `canvas_abrir`). As ferramentas chamam as mesmas funções da CLI e devolvem os mesmos dados do `--json`; erros de validação voltam como resultado de erro com `codigo`, `caminho` e `dica`.
- Autoria: cada host é registrado com `BAAK_AGENTE` próprio, de modo que revisões e histórico mostram qual agente escreveu.
- `canvas_abrir` garante um servidor do visualizador só em `127.0.0.1` e devolve a URL do canvas, sem abrir o navegador.
- `baak instalar [--alvos claude,codex,cursor,opencode] [--projeto <dir>] [--simular]`: registra o servidor MCP em cada host (com backup do arquivo alterado, sem duplicar a entrada) e copia a skill `baak` para os hosts que têm skills. `baak desinstalar` remove só o que o baak gerencia. `baak doutor` diagnostica cada alvo.
- Skill `skills/baak/SKILL.md` e guia `skills/baak/canvas.md` (contrato da DSL, catálogo de padrões e guia de explicação, reescritos do OpenCanvas para o baak).

## Capabilities

### New Capabilities
- `conhecimento-canvas/integracao-agentes`: servidor MCP, ferramentas, autoria por agente, instalação, desinstalação e diagnóstico por host, e a skill distribuída.

### Modified Capabilities
<!-- nenhuma: a CLI continua igual; o MCP é outra porta para as mesmas funções -->

## Impact

- `scripts/baaklib/mcp.py`, `scripts/baaklib/instalacao.py`; subcomandos `mcp`, `instalar`, `desinstalar`, `doutor` em `baak.py`.
- Arquivos de configuração dos hosts, só quando o usuário roda `baak instalar`: `~/.claude.json` (ou `<dir>/.mcp.json` com `--projeto`), `~/.codex/config.toml`, `~/.cursor/mcp.json`, `~/.config/opencode/opencode.json`, e as skills em `~/.claude/skills/baak/`, `~/.codex/skills/baak/` e `~/.cursor/skills/baak/`.
- `skills/baak/`; testes `tests/test_baak_mcp.py` e `tests/test_baak_instalar.py` com `HOME` temporário.

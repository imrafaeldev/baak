## Why

O servidor MCP do baak só anuncia ferramentas (`capabilities: {tools}`). Isso obriga o agente a "chamar" o baak até para coisas que são conteúdo: um nó ou um canvas não pode ser anexado à conversa como contexto, referenciado por URI nem acompanhado quando muda. E o fluxo recomendado (começar consultando, registrar ao final, explicar com canvas) vive só na skill, que nem todo host carrega do mesmo jeito. O MCP tem duas primitivas feitas para isso, **resources** e **prompts**, e os hosts já as expõem ao usuário e ao agente (anexar com `@`, comandos com `/`).

## What Changes

- **Resources:** o servidor passa a anunciar `resources` com URIs estáveis:
  - `baak://<projeto>/no/<id>` e `baak://<projeto>/aresta/<id>` (Markdown legível: título, resumo, detalhes, status, fontes e relações);
  - `baak://<projeto>/canvas/<id>` e `baak://<projeto>/canvas/<id>/secao/<secao>` (DSL JSON do canvas ou da seção);
  - `baak://<projeto>/saude` (relatório de saúde).
  - `resources/list` pagina os canvases e os nós; `resources/templates/list` publica os modelos de URI.
- **Assinaturas:** `resources/subscribe` faz o servidor avisar (`notifications/resources/updated`) quando o nó ou canvas assinado muda, inclusive por outro agente; `listChanged` avisa quando surgem ou somem canvases.
- **Prompts:** `baak-comecar` (tarefa, descrição), `baak-registrar` (tarefa), `baak-explicar` (assunto, nós) e `baak-revisar-canvas` (id), que produzem a instrução do fluxo correspondente já com os dados do baak embutidos (por exemplo, `baak-comecar` inclui os resultados da busca como resources incorporados).
- O texto dos prompts fica em `skills/baak/prompts/*.md`, fonte única usada pelo servidor e citada pela skill, para não divergir.

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `conhecimento-canvas/integracao-agentes`: o servidor MCP expõe resources com URIs e assinaturas, e prompts dos fluxos do baak.

## Impact

- `scripts/baaklib/mcp.py`: `initialize` com `resources` (`subscribe`, `listChanged`) e `prompts`; métodos `resources/list`, `resources/templates/list`, `resources/read`, `resources/subscribe`, `resources/unsubscribe`, `prompts/list`, `prompts/get`; uma thread de observação que emite notificações com trava de escrita no stdout.
- Novos `scripts/baaklib/mcp_recursos.py` (URIs, leitura, Markdown de nó) e `scripts/baaklib/mcp_prompts.py`; novos arquivos `skills/baak/prompts/*.md`.
- `baak instalar` já copia a skill inteira; os prompts vão junto.
- Testes: `tests/test_baak_mcp.py` (novos métodos, notificação após escrita).

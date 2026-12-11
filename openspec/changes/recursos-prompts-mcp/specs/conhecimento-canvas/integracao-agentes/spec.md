## ADDED Requirements

### Requirement: Resources do baak
O servidor MCP SHALL anunciar a capacidade `resources` (com `subscribe` e `listChanged`) e responder `resources/list`, `resources/templates/list` e `resources/read` para as URIs `baak://<projeto>/no/<id>`, `baak://<projeto>/aresta/<id>`, `baak://<projeto>/canvas/<id>`, `baak://<projeto>/canvas/<id>/secao/<secao>` e `baak://<projeto>/saude`. Nós e arestas MUST ser servidos como `text/markdown` (título, tipo, resumo, detalhes, status efetivo, fontes e relações com descrição); canvases e seções como `application/json` com a DSL e a revisão; saúde como `application/json`. `resources/list` MUST listar canvases e nós não obsoletos com nome e descrição curta, paginando com `nextCursor`. Uma URI desconhecida ou de outro projeto MUST resultar em erro JSON-RPC com a indicação do formato esperado.

#### Scenario: Anexar um nó à conversa
- **WHEN** o host lê `baak://shop/no/servico:shop-wallet`
- **THEN** recebe um Markdown com título, resumo, status, fontes e relações do nó

#### Scenario: Ler uma seção
- **WHEN** o host lê `baak://shop/canvas/carteira-saque/secao/riscos`
- **THEN** recebe o JSON só dessa seção, com a revisão do canvas

#### Scenario: URI inválida
- **WHEN** o host lê `baak://shop/coisa/x`
- **THEN** recebe um erro que lista os formatos de URI aceitos

### Requirement: Assinatura de resources
O servidor SHALL aceitar `resources/subscribe` e `resources/unsubscribe` e, enquanto houver assinaturas, verificar periodicamente (a cada 2 segundos) se o grafo ou os canvases mudaram em disco, emitindo `notifications/resources/updated` para cada resource assinado cujo conteúdo mudou, e `notifications/resources/list_changed` quando canvases ou nós forem criados ou removidos. As notificações MUST ser escritas no stdout sem intercalar com respostas, e MUST considerar mudanças feitas por qualquer processo, não só pelo próprio servidor.

#### Scenario: Outro agente altera o canvas
- **WHEN** um host assinou `baak://shop/canvas/carteira-saque` e outro agente grava a revisão 8 desse canvas
- **THEN** o servidor emite `notifications/resources/updated` com essa URI em até 2 segundos

### Requirement: Prompts dos fluxos do baak
O servidor SHALL anunciar a capacidade `prompts` e oferecer `baak-comecar` (argumentos `descricao` obrigatório e `tarefa`), `baak-registrar` (`tarefa`), `baak-explicar` (`assunto` obrigatório e `nos`) e `baak-revisar-canvas` (`id` obrigatório). Cada prompt MUST devolver mensagens com a instrução do fluxo, lida de `skills/baak/prompts/<nome>.md`, e os dados do baak relevantes incorporados como resources: `baak-comecar` com os primeiros resultados da busca pela descrição e os itens vencidos ou suspeitos entre eles; `baak-registrar` com os itens já gravados na tarefa; `baak-explicar` com os nós citados e os canvases existentes sobre eles; `baak-revisar-canvas` com o canvas, sua desatualização e os nós citados. Argumento obrigatório ausente MUST resultar em erro JSON-RPC.

#### Scenario: Começar uma tarefa pelo prompt
- **WHEN** o usuário aciona o prompt `baak-comecar` com `descricao: "limite de saque por jogador"`
- **THEN** o agente recebe a instrução de começar pelo baak com os resultados da busca incorporados e os que precisam ser confirmados na fonte destacados

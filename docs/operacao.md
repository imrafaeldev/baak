# Operação do Baak

[Voltar ao README](../README.pt-BR.md) · [English](operations.en.md)

- [Agentes e MCP](#agentes-e-mcp)
- [Configuração inicial](#configuração-inicial)
- [PostgreSQL gerenciado](#postgresql-gerenciado-neon-e-supabase)
- [Diagnóstico de carregamento](#diagnóstico-de-carregamento)
- [Contas e papéis no visualizador](#contas-e-papéis-no-visualizador)
- [Cache de leitura e uso offline](#cache-de-leitura-e-uso-offline)
- [Idiomas](i18n.pt-BR.md)

## Agentes e MCP

Use `baak mcp` para iniciar o servidor MCP via stdio. Consulte `baak --help` para
ver os comandos disponíveis. Ajuda, mensagens e skill seguem o idioma
configurado; veja [Idiomas](i18n.pt-BR.md).

A administração local fica em `#/admin`, no grupo **Mais → Esta instalação**. O
endereço antigo `#/p/<projeto>/config` abre a mesma tela. Ela vale para a
máquina, não para um projeto. As etapas são separadas:

1. **Registrar o MCP:** `baak install` registra servidor, skill e hooks nos
   harnesses, com backup. `baak uninstall` desfaz.
2. **Testar a conexão:** `baak config open` abre o painel local em loopback.
   `baak config doctor` confere a configuração aplicada.
3. **Aplicar perfis:** escolha modelos e esforços por papel. Depois use
   `baak config preview` e `baak config apply`. `baak config revert` desfaz.

## Configuração inicial

No primeiro uso sem banco configurado, `baak serve` mostra o assistente
automaticamente na interface web, mesmo se o SQLite padrão já existir e
estiver vazio. Um banco com projetos ou uma URL explícita permite entrar
direto na aplicação. Ao concluir o assistente, a aplicação abre usando o
banco escolhido. Faça a configuração inicial na máquina que executa o Baak.
Depois de concluída, a aplicação pode ser acessada pela rede.

Após `baak install` em um terminal interativo, o assistente também pode ser
executado na CLI. Para reabri-lo, execute `baak wizard`; para abrir diretamente
o painel local, execute `baak wizard --web`. Comandos não interativos não
solicitam respostas.

Para usar o assistente de terminal em inglês, defina o idioma antes de abri-lo:
`BAAK_LANG=en-US baak wizard`. A escolha fica salva em `setup.json` e é propagada
para a integração MCP quando `baak install` registra o harness.

O assistente testa a conexão antes de salvar. Para um arquivo SQLite novo,
verifica a possibilidade de escrita no diretório ancestral; o arquivo e as
migrações são criados quando o banco for aberto. Em caso de banco remoto na
CLI, forneça a URL em `BAAK_SETUP_DATABASE_URL` e o token Turso, quando
necessário, em `BAAK_SETUP_DATABASE_TOKEN`; não inclua credenciais no comando.
Na interface web, o exemplo muda conforme o banco selecionado e a URL fica
visível durante a edição. O token Turso é digitado em um campo com máscara.

O endereço e o token escolhidos são armazenados em `setup.json` no diretório
privado de configuração do usuário (`BAAK_CONFIG_DIR`, ou `XDG_CONFIG_HOME/baak`,
ou `~/.config/baak`), com permissão 0600. O assistente recusa salvá-los dentro
de um repositório Git. `--database-url` e `BAAK_DATABASE_URL` continuam tendo
prioridade sobre essa configuração. A troca de banco **não migra dados**.

Os perfis escolhidos precisam ter os cinco papéis preenchidos e ser aplicados
aos arquivos de agentes de cada harness. O assistente mostra a prévia antes
de aplicar e não substitui arquivos de terceiros sem autorização. Se algum
perfil ficar pendente, reabra `baak wizard --web`, complete-o e aplique-o no
painel; em seguida, selecione **Verificar perfis e concluir**. Enquanto houver
perfis pendentes, o novo banco ainda não se torna a configuração ativa.
A configuração de modelos não garante acesso a um modelo ou provedor.
Neon e Supabase ainda não foram validados neste projeto com
bancos reais; use apenas endpoints verificados no seu ambiente.

## PostgreSQL gerenciado: Neon e Supabase

Configure a URL PostgreSQL em `BAAK_DATABASE_URL` ou no assistente do Baak. Use
um banco dedicado ao Baak e mantenha as credenciais fora do repositório e da
linha de comando.

- **Neon.** Copie a URL em **Connect** e mantenha `channel_binding=require`.
  Use `sslmode=verify-full` para verificar o certificado e o nome do servidor.
  A conexão com channel binding usa o cliente PostgreSQL com OpenSSL. Para
  compilar no Linux, instale os arquivos de desenvolvimento do OpenSSL.
  [Conexão segura no Neon](https://neon.com/docs/connect/connect-securely)
- **Supabase.** Em **Connect**, copie a URL direta ou, em redes somente IPv4,
  a URL do pooler em modo de sessão. Use `sslmode=verify-full` e
  `sslrootcert=/caminho/para/certificado.cer` com o certificado do painel.
  [Conexão PostgreSQL no Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)

```sh
export BAAK_DATABASE_URL='<url-postgresql-segura-do-provedor>'
cargo run --locked -p baak-cli -- migrate
cargo run --locked -p baak-cli -- serve
```

A inicialização aplica migrações e altera o banco informado; faça backup antes
de usar um banco existente. Uma URL apontando para outro banco não transfere
dados automaticamente. O comando `migrate` oculta a URL em sua saída.

**Estado da validação.** Migração, persistência e rollback foram exercitados
em PostgreSQL local com `sslmode=verify-full`. A validação com os endpoints hospedados do Neon e do
Supabase está pendente. O pooler compartilhado do Supabase em modo de
transação não aceita as instruções preparadas que o Baak usa.
[Limitações do modo de transação](https://supabase.com/docs/guides/database/connecting-to-postgres#transaction-mode-limitations)

### Testes opt-in em bancos dedicados

Configure `BAAK_TEST_NEON_DATABASE_URL` ou `BAAK_TEST_SUPABASE_DATABASE_URL` no
ambiente, sem compartilhar seus valores, e execute respectivamente. Para o
Turso, configure também `BAAK_TEST_TURSO_DATABASE_URL` e
`BAAK_TEST_TURSO_DATABASE_TOKEN`:

```sh
cargo test -p baak-store postgres_backend::tests::neon -- --ignored
cargo test -p baak-store postgres_backend::tests::supabase -- --ignored
cargo test -p baak-store connection_tests::turso_dedicated_database -- --ignored
```

Os testes aplicam migrações, criam e removem um projeto de teste e verificam
persistência e rollback. Uma falha pode deixar dados de teste para trás. Use
somente bancos descartáveis dedicados, nunca produção. A suíte padrão não
executa esses testes nem exige credenciais dos provedores.

## Diagnóstico de carregamento

O seletor usa `GET /api/projects?light=true` para mostrar os projetos sem esperar
os indicadores; `GET /api/projects` mantém a resposta completa. Para investigar
latência no PostgreSQL, inicie o servidor com `BAAK_LOG=baak_store=debug,baak_server=debug`.
Os logs de leitura mostram tempo de espera pelo pool (`pool_ms`), consulta e
recebimento (`sql_ms`), decodificação (`decode_ms`) e quantidade de linhas. O
tempo de construção da resposta HTTP (`response_ms`) inclui o trabalho da rota
e a serialização, mas não o envio ao navegador. `json_encode_us` mede a
codificação final JSON separadamente por requisição; não inclui a construção
anterior dos valores JSON nem o envio pela rede. Na rota do grafo,
`graph_value_us` mede também a conversão do grafo em valor JSON.
Os logs não incluem os parâmetros das consultas.

## Onde ficam os repositórios de um projeto

Uma fonte como `code:shop-wallet:README.md` é procurada em `<raiz>/shop-wallet`.
Se os repositórios ficam juntos numa pasta da raiz, diga qual é:

```bash
baak project set-layout loja --repos-dir repos --docs-dir docs/manual --platform "Plataforma da loja"
```

`--docs-dir` e `--platform` são usados pelo `baak seed`, que cria um nó para cada
repositório e para cada seção da documentação. O comando substitui o layout
anterior; sem opções, volta ao padrão.

## Nomes de código nos textos

Arquivos, pastas, funções, tabelas e constantes citados nos textos do projeto
ganham grafia de código e, quando o baak os acha, um link para a definição. A
busca usa `git grep` nos arquivos versionados dos repositórios até três níveis
abaixo da raiz do projeto; não há índice para atualizar, e arquivos fora do Git
não aparecem.

Um caminho localizado vira uma etiqueta só com o nome do arquivo ou da pasta
(`main.go` e outros nomes comuns levam também a pasta de cima). O caminho
completo continua no texto copiado, na dica do link e no painel. Caminhos que o
baak não acha aparecem por inteiro.

O painel mostra o lugar, o link do GitHub ou GitLab e o que o grafo sabe do
arquivo. O trecho do código segue a regra da prévia de fontes: só sai quando o
servidor escuta em loopback. `BAAK_FONTES_REMOTAS=1` o libera nos demais casos;
use só se todos que alcançam o servidor puderem ler o código.

## Referências e estrutura nos textos

Cards, PRs, commits, rotas, tabelas, requisitos, regras (`RN-05`) e siglas
citados nos textos abrem um painel com o que o baak sabe deles. Não há nada a
configurar:

- o endereço dos cards vem dos links do Jira ou do Linear já gravados como fonte;
- o repositório de um PR vem das fontes e do `origin` dos repositórios locais. Um
  número sem repositório só vira link quando um único repositório serve;
- a explicação de uma sigla vem do nó cujo título começa por ela, como
  "GMV (valor bruto vendido)", ou que a tem como apelido. Sem nó, vale um
  glossário geral de siglas técnicas;
- a explicação de uma regra vem da linha do código que a define, e segue a mesma
  regra do trecho: só sai em loopback ou com `BAAK_FONTES_REMOTAS=1`.

A tela também organiza o que já está escrito, sem trocar o texto gravado:
rótulos como "Causa:" viram blocos, enumerações viram listas, ressalvas aparecem
reunidas no topo e trechos iguais em vários cenários aparecem uma vez. `SHALL`,
`MUST` e `DEVE` aparecem numa palavra só, no idioma da tela; a original fica na
dica. O guia `escrita.md` da skill diz aos agentes como escrever para isso.

## Registrar e revisar pela tela

- **Primeiro registro.** Num projeto vazio, o Início oferece criar um nó,
  conectar um agente ou ver um exemplo. O nó pede título, resumo e fonte. O
  identificador sai do título e pode ser trocado antes de salvar.
- **Revisão do conhecimento.** A fila fica em **Atividade**. Abra um item,
  confira a fonte e registre a decisão, com uma nota se quiser. A gravação leva a versão que
  a tela mostrou: se outra pessoa ou um agente mudou o item nesse meio-tempo, o
  servidor recusa e a tela mostra a versão nova para comparar. Essa gravação
  precisa de rede. O caminho pelo terminal continua disponível.
- **Estado de um canvas.** A Busca, a Biblioteca e o leitor mostram duas
  informações separadas: a versão do texto e quantos nós de apoio precisam de
  conferência.
- **Pedidos ao agente.** O pedido copiado leva um código, como
  `pedido-1a2b3c4d`. O agente o repete na nota da revisão do canvas, e o Início
  mostra o pedido como concluído quando acha o código. O acompanhamento fica
  neste navegador e não guarda o texto do pedido.

## Contas e papéis no visualizador

A primeira conta criada no visualizador administra as outras. Cada pessoa tem um papel:

| Papel | O que faz |
|---|---|
| `reader` | Vê tudo e não altera nada |
| `writer` | Também altera os projetos: fatos, revisões, Changes, consultas salvas |
| `admin` | Também gerencia as contas e as conexões de banco |

Pela tela, abra o botão da conta no canto superior direito. Pelo terminal da máquina que serve o visualizador:

```sh
baak accounts add rita --role reader     # mostra uma senha gerada, uma única vez
baak accounts role rita writer
baak accounts password rita              # gera outra senha e encerra as sessões dela
baak accounts remove rita
```

Para escolher a senha, use `--password-stdin`: ela nunca vai nos argumentos. Mudar o papel, trocar a senha ou remover alguém vale no
pedido seguinte, sem reiniciar o servidor. Cada pessoa pode trocar a própria senha na tela. A primeira conta é sempre `admin` e não
pode ser removida.

**O papel protege o visualizador, não o banco.** Quem tem a URL e o token do banco grava pelo terminal ou por um agente, sem passar
pelas contas. Para impedir isso, dê às pessoas o endereço do visualizador e não as credenciais do banco, ou crie um usuário de
leitura no próprio banco. O nome da conta também não é autenticação para o MCP.

As contas ficam no `viewer-auth.json` da pasta de configuração, com as senhas em Argon2. Uma versão anterior do Baak abre esse
arquivo, mas só reconhece a primeira conta.

## Cache de leitura e uso offline

Para usar o editor, abra um projeto no PWA e selecione **Editar → Baixar para
editar offline**. A tela de projetos também oferece **Disponibilizar offline**.
O primeiro download precisa de conexão. Instale ou abra o PWA em HTTPS ou
localhost para permitir o service worker. Use a mesma origem ao voltar.

- Use **Nova edição** ou abra o inspetor de um nó ou relação. O formulário
  guarda o rascunho no dispositivo e permite desfazer ou refazer durante a sessão.
  Um nó tem campos próprios para tags, apelidos e fontes. Blocos e contratos
  usam JSON, que também está disponível como modo avançado.
- **Salvar localmente** grava a operação no IndexedDB. A lista mostra pendências,
  conflitos e erros que precisam de correção. **Exportar pendências** salva
  um arquivo JSON com o rascunho e a fila. O arquivo pode conter dados privados.
- É possível editar nós, relações, tags, aliases, fontes, domínios, canvases,
  tarefas, medições e Changes e cadastrar métricas. Invalidar um nó ou relação
  preserva o histórico. Fechar uma tarefa e cancelar uma Change também seguem
  as regras do motor.
- Specs são alteradas pelos deltas do contrato. Em **Fluxo de Change**,
  confira a revisão antes de registrar uma decisão humana. Ações de fluxo
  usam a revisão, o hash e o estado vistos pelo usuário. A aprovação exige
  identificação e confirmação expressa. Uma Change pode ser concluída sem
  aprovação ou verificação: elas são registros, e a tela mostra o que falta.
- Reabra o projeto com rede para concluir envios. A aba recebe avisos por SSE,
  consulta o servidor a cada 30 segundos e tenta novamente após falhas.
  Operações independentes seguem em lotes. As dependentes aguardam confirmação.
  Se dois clientes alterarem o mesmo campo com valores diferentes, escolha
  a versão desejada. As outras alterações são mescladas automaticamente.
  Uma remoção concorrente ou colisão de ID exige revisar o registro.
- **Sair** desativa a reabertura offline e remove as cópias sem trabalho
  pendente. Cópias com fila ou rascunho continuam no dispositivo para a mesma
  conta. A proteção depende do perfil do navegador. Limpar dados do site
  ou perder o dispositivo pode destruir alterações ainda sem confirmação.

O armazenamento local mantém a versão confirmada separada das edições.
A busca textual roda em um Web Worker e pode ordenar os resultados de modo
diferente do servidor. A cópia inclui os canvases atuais e até 10 mil entradas
iniciais do diário. Relatórios derivados, como os totais da página inicial,
podem refletir o último download. Use **Atualizar cópia offline** para renová-los.
O PWA não baixa todos os arquivos-fonte nem o histórico completo de revisões.

### Servidor

A migração 3 cria uma identidade por banco e a geração de leitura. A migração 4
cria eventos ordenados por projeto, recibos de operações e posições dos
dispositivos em SQLite e PostgreSQL. Os gatilhos registram escritas do motor,
incluindo CLI e MCP. Os endpoints ficam em `/api/projects/{projeto}/sync/`
e incluem `status`, `pull`, `events`, `push` e `ack`. Escritas exigem origem
correspondente ao host, o cabeçalho `X-Baak-Sync: 1` e a sessão configurada.
O servidor mantém eventos por 30 dias e recibos por 90 dias, com limpeza no
ack. Um cursor expirado exige nova cópia e preserva a fila. O reenvio usa
o mesmo ID e conteúdo para recuperar o recibo de um envio interrompido.

O cache HTTP mantém até 32 MiB de JSON em memória. Para PostgreSQL e Turso,
o segundo nível usa SQLite em `$XDG_CACHE_HOME/baak/http/responses.sqlite`
ou `~/.cache/baak/http/responses.sqlite`. O limite de conteúdo é 128 MiB
e 1.024 entradas. Use `BAAK_READ_CACHE_PATH` para escolher outro arquivo privado
ou uma string vazia para desativar o disco. Consultas de busca ficam em memória.
`BAAK_SEARCH_CACHE_MIB` controla o orçamento estimado dos índices de busca
(512 MiB por padrão). O cabeçalho `X-Baak-Read-Cache` informa `miss`, `memory`
ou `sqlite`. Respostas têm ETag e aceitam If-None-Match. As respostas em cache são
guardadas por idioma (`x-baak-locale`).

O servidor reutiliza a verificação da revisão remota por até 750 ms.
Um push ou pull do PWA invalida essa verificação. Início, Changes e busca
também usam janelas de um minuto. A primeira busca constrói o índice do
projeto e pode ser significativamente mais lenta que as seguintes.

### Validação

Execute na raiz, com o Chromium do Playwright instalado.

```sh
cargo test --workspace
cargo build -p baak-cli
npm --prefix apps/web run build
apps/web/node_modules/.bin/vitest run --root apps/web
node apps/web/tests/offline.mjs
```

O teste no navegador cria um SQLite temporário, usa uma porta local livre
e valida recarga offline, edição concorrente, resolução por campo,
dependências e perda de resposta após a gravação. Veja as
[medições de desempenho](../apps/web/tests/performance.md).

# Change walkthrough · A lighter project selector

[Português (Brasil)](#pt-br)

Baak’s project selector needed to show project names while summary counts were loading. The shipped change added `GET /api/projects?light=true` for the lightweight list. The default `GET /api/projects` continued to return complete summaries. The script reconstructs that change with a baseline Spec, a versioned Change, source-backed graph records and a Canvas. It runs both response checks against the current local code and records the results in Baak. The reconstructed records describe the demo workflow around the shipped behavior. [Introducing commit](https://github.com/imrafaeldev/baak/commit/fa05d137b5932dfc945cd002a8fb6cb923eb98fd) · [API handler and compatibility test](../crates/baak-server/src/routes/api.rs#L130) · [Web caller](../apps/web/src/views/home/ProjectsView.tsx#L30)

## Run the demo

Build the CLI and web app from the repository root. You can skip the build if you already built the current checkout. The demo also requires Python 3 and curl.

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli

python3 scripts/demo_project_selector.py
```

The script creates a disposable SQLite database and serves it on a free loopback port. Open the printed **Change**, **Canvas**, and **Spec** links. Press Ctrl+C when done. To run just the reconstruction and verification, add `--check`.

## Walkthrough

1. **Understand.** Open the **Canvas**. Follow the project selector’s link to the catalog API, then read the two request/response pairs and inspect the referenced handler and web caller. The demo covers the web selector and the local HTTP contract. Other consumers and performance are outside its scope.
2. **Specify.** Open the **Change**. In **Before and after** and **Requirements and scenarios**, inspect the original requirement alongside the delta. It adds an opt-in lightweight response and preserves the default summary. The **Explanation** section links back to the Canvas.
3. **Inspect the implementation.** In the [API handler](../crates/baak-server/src/routes/api.rs#L130), follow the branch selected by `light=true`. In the [web caller](../apps/web/src/views/home/ProjectsView.tsx#L30), see the independent calls for project metadata and the full summary.
4. **Check both responses.** In **Evidence and conformance**, find the two scenarios with recorded test commands and source references. Each runs curl against the disposable Baak server. The lightweight response includes the fixture’s project name without the `nodes` or `canvases` counts. The default response includes that same name and both counts.
5. **Recover the result.** Open the **Spec**. The updated requirement preserves the original behavior and adds the new one. The Change retains the record of how both scenarios were verified.

To inspect the response bodies yourself, substitute the port printed by the script.

```sh
curl -fsS 'http://127.0.0.1:PORT/api/projects?light=true'
curl -fsS 'http://127.0.0.1:PORT/api/projects'
```

## PT-BR

O seletor de projetos do Baak passou a buscar uma lista leve com `GET /api/projects?light=true` enquanto carrega os totais em outra consulta. A chamada padrão a `GET /api/projects` preserva o resumo completo. A demonstração reconstrói a Change em um banco SQLite descartável e executa as duas checagens HTTP contra o código local. [Código da API e teste de compatibilidade](../crates/baak-server/src/routes/api.rs#L130) · [Componente do seletor](../apps/web/src/views/home/ProjectsView.tsx#L30)

Execute os [comandos acima](#run-the-demo) na raiz do repositório. Abra os links que o script imprime. Use Ctrl+C para encerrar ou acrescente `--check` para verificar e sair automaticamente.

1. **Canvas.** Veja a relação entre o seletor e a API, as duas respostas e os arquivos que sustentam a explicação. O exemplo cobre o contrato HTTP local e o seletor.
2. **Change.** Em **Antes e depois** e **Requisitos e cenários**, confira o requisito anterior e o delta. A resposta leve é opcional e o resumo padrão continua disponível. A seção **Explicação** leva de volta ao Canvas.
3. **Evidências e conformidade.** Confira as duas execuções registradas por cenário. A resposta leve contém o nome do projeto. A resposta padrão contém o mesmo nome e os contadores `nodes` e `canvases`. Os comandos acima também permitem inspecionar os corpos.
4. **Spec vigente.** Veja os dois comportamentos registrados no requisito consolidado. A Change guarda a revisão e as evidências usadas na verificação.

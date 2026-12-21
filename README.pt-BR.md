<p align="center">
  <img src="apps/web/public/icon-192.png" width="80" height="80" alt="">
</p>

<h1 align="center">Knowledge Base</h1>

<p align="center">Um grafo de conhecimento para agentes de código.</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Português (Brasil)</strong>
</p>

O Baak oferece um lugar compartilhado para agentes registrarem o que aprendem
sobre um repositório e recuperarem esse conhecimento em outras sessões. Use a
CLI ou o servidor MCP em Rust e explore projetos, grafos e canvases pela
interface web em React.

## O que você pode fazer

- **Dar contexto do projeto aos agentes.** Recupere fatos relevantes, relações
  e referências às fontes pelo MCP ou pela CLI.
- **Acompanhar de onde vêm os fatos.** Anexe evidências de arquivos e revise
  os alertas de contexto quando a fonte mudar.
- **Explorar o grafo no navegador.** Busque conhecimento do projeto e navegue
  pelas relações entre os nós.

## Executar localmente

Instale **Rust 1.88+** e **Node.js 22+** e execute os comandos abaixo a partir
da raiz do repositório.

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli

target/debug/baak project create knowledge-base --root . --database-url sqlite:knowledge-base.db
target/debug/baak serve --database-url sqlite:knowledge-base.db
```

Abra [127.0.0.1:7420](http://127.0.0.1:7420) e selecione **knowledge-base**.
Os comandos criam um banco SQLite local no diretório do repositório.

## Documentação

- [Conectar o Codex e registrar o primeiro fato](docs/quickstart.pt-BR.md)
- [Usar contexto, evidências e benchmarks](docs/contexto-baak.md)
- [Configurar agentes e MCP](docs/operacao.md#agentes-e-mcp)
- [Configuração inicial, bancos e uso offline](docs/operacao.md)

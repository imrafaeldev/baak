<p align="center">
  <img src="apps/web/public/icon-192.png" width="56" height="56" alt="">
</p>

<h1 align="center">Knowledge Base</h1>

<p align="center">Dê aos agentes de código uma memória compartilhada do seu repositório.</p>

<p align="center">
  <a href="#executar-localmente">Executar localmente</a> ·
  <a href="docs/quickstart.pt-BR.md">Conectar o Codex</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/graph-pt-BR.webp" width="100%" alt="Grafo do Baak que liga checkout a pagamentos, pedidos, reembolso e reprocessamento">
  <br>
  <sub>Um sistema de checkout de exemplo no visualizador web do Baak</sub>
</p>

O Baak é um grafo de conhecimento para agentes de código. Registre e recupere o
que os agentes aprendem pela CLI em Rust ou pelo MCP e explore o grafo pela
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

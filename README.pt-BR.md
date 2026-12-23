<p align="center">
  <img src="apps/web/public/icon-192.png" width="56" height="56" alt="">
</p>

<h1 align="center">Baak</h1>

<p align="center">Conecte o que seu sistema faz ao que você muda.</p>

<p align="center">
  <a href="#executar-localmente">Executar localmente</a> ·
  <a href="docs/demo-project-selector.md#pt-br">Ver demonstração de uma Change</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/graph-pt-BR.webp" width="100%" alt="Grafo do Baak que liga checkout a pagamentos, pedidos, reembolso e reprocessamento">
  <br>
  <sub>Um sistema de checkout de exemplo no visualizador web do Baak</sub>
</p>

O Baak é uma plataforma de conhecimento de engenharia para equipes que usam
agentes de código. Desenvolvedores e agentes têm uma visão compartilhada de
como o software funciona, o que uma mudança deve fazer e quais evidências
sustentam o resultado.

O grafo de conhecimento liga componentes, dependências, regras de negócio e
decisões às suas fontes. Uma Spec registra o comportamento esperado. Uma
Change versionada define como esse comportamento deve evoluir e indica os
cenários a verificar. Desenvolvedores podem explorar o grafo e ler
explicações ligadas às fontes no Canvas. Agentes podem investigar, atualizar
registros e relatar resultados pela CLI ou pelo MCP enquanto trabalham em
seus próprios ambientes.

## Veja uma mudança real

O seletor de projetos do próprio Baak precisava de uma resposta leve da API
sem perder o resumo completo para os clientes existentes. A
[demonstração da Change](docs/demo-project-selector.md#pt-br) reconstrói
essa mudança já entregue em um ambiente local. Siga a dependência entre
navegador e API, confira os cenários de aceite e veja o resultado de duas
checagens HTTP registradas na Change.

## Executar localmente

Para usar o Baak sem compilar, [baixe o instalador](docs/install.pt-BR.md) para Debian,
Fedora, Windows ou macOS. Para rodar a partir do código:

Instale **Rust 1.89+** e **Node.js 22+** e execute os comandos abaixo a partir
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

- [Conectar um agente de código](docs/quickstart.pt-BR.md)
- [Usar contexto, evidências e benchmarks](docs/contexto-baak.md)
- [Configurar agentes e MCP](docs/operacao.md#agentes-e-mcp)
- [Configuração inicial, bancos e uso offline](docs/operacao.md)
- [Idiomas, glossário e verificação de traduções](docs/i18n.pt-BR.md)
- [Notas da versão](docs/releases/v0.7.1.pt-BR.md)

## Licença

[MIT](LICENSE) © 2026 [LVI Tecnologia](https://lvitecnologia.com)

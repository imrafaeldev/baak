<div align="center">

<img src="apps/web/public/icon-192.png" width="72" height="72" alt="">

# Baak

**Conecte o que seu sistema faz ao que você muda.**

Uma base de conhecimento ligada às fontes, compartilhada por desenvolvedores e seus agentes de código.

[![Versão][release-badge]](docs/releases/v0.12.0.pt-BR.md)
[![CI][ci-badge]][ci]
![Rust][rust-badge]
![MCP][mcp-badge]
[![Licença][license-badge]](LICENSE)

[Como funciona](#-como-funciona) · [Primeiros passos](#-primeiros-passos) · [Agentes](#-conecte-seus-agentes) ·
[Documentação](#-documentação) · [English](README.md)

<p>
  <img src="docs/assets/graph-pt-BR.webp" width="100%" alt="Grafo do Baak que liga checkout a pagamentos, pedidos, reembolso e reprocessamento">
  <br>
  <em>Um sistema de checkout de exemplo no visualizador web do Baak</em>
</p>

</div>

---

## 💡 O que é o Baak

Agentes de código começam cada sessão do zero. Leem de novo os mesmos arquivos, não sabem da decisão tomada no mês
passado e deixam o que aprenderam em uma conversa fechada.

O Baak, *Base of AI-Assisted Knowledge* (base de conhecimento assistida por IA), guarda esse conhecimento em um só lugar:

- 🧠 **Os agentes consultam antes de explorar** o código e registram o que descobriram ao terminar.
- 🔗 **Todo fato aponta para a fonte.** Quando a fonte muda, o fato é marcado para revisão.
- 👀 **Você vê o mesmo que eles**, em um visualizador web com o grafo, as mudanças e explicações visuais.

> [!NOTE]
> Em holandês, *baak* é um farol: a marca que diz aos navios onde eles estão.

## 🧩 Como funciona

```mermaid
flowchart LR
    fontes["📄 Fontes<br/><sub>código, testes, documentos, Git</sub>"]

    subgraph baak["Baak"]
        grafo["Grafo de conhecimento<br/><sub>o que o sistema faz</sub>"]
        spec["Spec<br/><sub>o que ele deve fazer</sub>"]
        change["Change<br/><sub>como isso vai evoluir</sub>"]
        canvas["Canvas<br/><sub>explicação visual</sub>"]
        grafo --> change
        spec --> change
        change -->|conclusão| spec
        grafo --> canvas
    end

    agentes["🤖 Agentes de código"]
    pessoas["🧑‍💻 Desenvolvedores"]

    fontes --> grafo
    agentes <-->|MCP ou CLI| baak
    pessoas <-->|visualizador web| baak
```

| Peça | O que guarda |
|---|---|
| **Grafo de conhecimento** | Componentes, dependências, regras de negócio e decisões, cada um ligado à sua fonte |
| **Spec** | O comportamento que o produto deve ter hoje, com cenários |
| **Change** | Uma proposta versionada de mudar esse comportamento, com tarefas, cenários a verificar e evidências |
| **Canvas** | Uma explicação visual ligada ao grafo, para fluxos e arquitetura |

### Veja em uma mudança real

O seletor de projetos do próprio Baak precisava de uma resposta mais leve da API sem quebrar quem já a usava. A
[demonstração da Change](docs/demo-project-selector.md#pt-br) reconstrói na sua máquina essa mudança já entregue: siga a
dependência do navegador até a API, leia os cenários e veja as duas checagens HTTP registradas como evidência.

<p align="right"><a href="#baak">↑ voltar ao topo</a></p>

## 🚀 Primeiros passos

### Instale o aplicativo

O instalador traz o aplicativo, o serviço local e o comando `baak`. Você não precisa de Rust nem de Node.js.

| Sistema | Arquivo |
|---|---|
| Debian 12+, Ubuntu 22.04+ | `.deb` |
| Fedora | `.rpm` |
| Windows 10 e 11 | `.exe` |
| macOS 11+ | `.dmg` |

Siga o [guia de instalação](docs/install.pt-BR.md), abra o **Baak** e escolha a pasta do seu código para criar um
projeto.

> [!IMPORTANT]
> Os instaladores ainda não são assinados, por isso o Windows e o macOS mostram um aviso na primeira vez. O
> [guia](docs/install.pt-BR.md) explica como abrir.

### Ou rode a partir do código

Você precisa de **Rust 1.89+** e **Node.js 22+**.

```sh
# 1. Clone o repositório
git clone https://github.com/imrafaeldev/baak.git
cd baak

# 2. Compile o visualizador web e o comando
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli

# 3. Crie um projeto e inicie o servidor
target/debug/baak project create baak --root . --database-url sqlite:baak.db
target/debug/baak serve --database-url sqlite:baak.db
```

Abra [127.0.0.1:7420](http://127.0.0.1:7420), crie sua conta do visualizador e selecione **baak**. O servidor salva a
conta em `viewer-auth.json`, na pasta de configuração do Baak, e verifica a senha com Argon2id. O primeiro acesso também
vale para instalações que usavam `BAAK_AUTH_USER` e `BAAK_AUTH_PASSWORD`. Os dados dos projetos ficam em `baak.db`,
um arquivo SQLite local que o Git ignora.

Se o servidor escutar na rede ou tiver `BAAK_ALLOWED_HOSTS` definido, informe o código de configuração exibido no log
do servidor. Abra a tela de cadastro no próprio servidor ou por HTTPS. Para desenvolvimento local, `BAAK_AUTH_MODE=off`
dispensa o login quando o servidor escuta apenas em loopback e a lista de hosts adicionais está vazia.

<p align="right"><a href="#baak">↑ voltar ao topo</a></p>

## 🤖 Conecte seus agentes

O Baak funciona com **Claude Code**, **Codex**, **Cursor** e **OpenCode**. No aplicativo, conecte os agentes pelo menu da
bandeja. No terminal:

```sh
baak install --dry-run   # mostra o que mudaria
baak install             # registra o servidor MCP, a skill e os hooks, com backup
```

`baak uninstall` desfaz. O [guia de início rápido](docs/quickstart.pt-BR.md) mostra como fazer isso com o binário
compilado do código e como conferir a conexão.

Use estes fluxos para investigar, implementar e revisar uma mudança. A revisão também funciona sem uma Change.

| Fluxo | Use para |
|---|---|
| `baak:explore` | Investigar e discutir uma ideia sem mudar o código |
| `baak:propose` | Criar a Change, com as tarefas e um Canvas |
| `baak:apply` | Implementar as tarefas, delegando cada uma a um agente |
| `baak:review` | [Revisar alterações Git locais](docs/engineering-review.md#pt-br) com o grafo e as Specs em **Trabalho → Revisões** |
| `baak:verify` | Registrar as evidências, cenário a cenário |
| `baak:archive` | Concluir a Change e atualizar as Specs |
| `baak:config` | Escolher os modelos e esforços de cada agente |

> [!TIP]
> Os fluxos viram comandos no seu agente depois que você escolhe os modelos em `baak config open` e
> [aplica os perfis](docs/operacao.md#agentes-e-mcp).

## 📚 Documentação

| | Documento | Leia para |
|---|---|---|
| ⭐ | [Início rápido](docs/quickstart.pt-BR.md) | Criar um projeto e conectar o primeiro agente. **Comece por aqui** |
| 📦 | [Instalação](docs/install.pt-BR.md) | Instalar o aplicativo no Linux, Windows ou macOS |
| 🔧 | [Operação](docs/operacao.md) | Configurar agentes, SQLite, PostgreSQL ou Turso, e o uso offline |
| 🔎 | [Demonstração de uma Change](docs/demo-project-selector.md#pt-br) | Acompanhar uma mudança real do começo ao fim |
| 🧪 | [Contexto e evidências](docs/contexto-baak.md) | Entender contexto, evidências e benchmarks |
| 🌎 | [Idiomas](docs/i18n.pt-BR.md) | Trocar o idioma ou trabalhar em uma tradução |
| 📝 | [Notas da versão](docs/releases/v0.12.0.pt-BR.md) | Ver as novidades e como instalar |

## 🏗️ Por dentro do repositório

<details>
<summary><kbd>Pastas e crates</kbd></summary>

<br>

```text
baak/
├── apps/
│   ├── web/            # visualizador web, instalável e com edição offline (React)
│   └── desktop/        # aplicativo e instaladores (Tauri)
├── crates/
│   ├── baak-core/      # modelo de domínio e validação
│   ├── baak-store/     # SQLite, Turso e PostgreSQL
│   ├── baak-engine/    # casos de uso, busca e contexto
│   ├── baak-server/    # API HTTP e hospedagem do visualizador
│   ├── baak-mcp/       # servidor MCP para agentes
│   ├── baak-legacy/    # importação do formato JSON antigo
│   └── baak-cli/       # o comando baak
├── skills/baak/        # o que os agentes leem para usar o Baak
├── scripts/            # verificações, demonstração e benchmarks
└── docs/               # guias e notas de versão
```

</details>

Antes de enviar uma mudança, leia o [`AGENTS.md`](AGENTS.md) e rode as verificações:

```sh
python3 scripts/private_names.py --install   # uma vez por clone
cargo test --locked --workspace
python3 scripts/doc_links.py
```

> [!CAUTION]
> Este repositório é público. Nomes de clientes, empresas ou projetos reais nunca entram em código, testes, documentos
> ou commits.

---

<div align="center">

<sub>[MIT](LICENSE) © 2026 · Feito pela <b><a href="https://lvitecnologia.com">LVI Tecnologia</a></b> 🧡</sub>

<a href="#baak">↑ voltar ao topo</a>

</div>

[release-badge]: https://img.shields.io/badge/vers%C3%A3o-0.12.0-4C8DFF
[ci-badge]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml/badge.svg?branch=main
[ci]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml
[rust-badge]: https://img.shields.io/badge/Rust-1.89+-B7410E?logo=rust&logoColor=white
[mcp-badge]: https://img.shields.io/badge/MCP-servidor-8A2BE2
[license-badge]: https://img.shields.io/badge/licen%C3%A7a-MIT-555

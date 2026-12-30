<div align="center">

<img src="apps/web/public/icon-192.png" width="72" height="72" alt="">

# Baak

**Conecte o que o sistema faz ao que você muda.**

Uma visão do sistema, com fontes, que você divide com os seus agentes de código:
como ele funciona, o que uma mudança deve fazer e o que prova o resultado.

[![Versão][release-badge]][latest]
[![CI][ci-badge]][ci]
[![Licença][license-badge]](LICENSE)

[**Baixar**][latest] · [Início rápido](docs/quickstart.pt-BR.md) · [Documentação](docs/README.pt-BR.md) ·
[Perguntas](docs/faq.pt-BR.md) · [English](README.md)

<a href="docs/assets/baak-features.pt-BR.mp4">
  <img src="docs/assets/baak-features.pt-BR.webp" width="100%" alt="O Baak em movimento: o grafo 3D de uma loja, uma regra esperando revisão, um Canvas tocando passo a passo e o roadmap em raias">
</a>

<sub>Uma loja de exemplo no Baak, com o conteúdo em inglês. [Veja o vídeo completo](docs/assets/baak-features.pt-BR.mp4) (54 s, sem som) ou [abra a loja na sua máquina](#experimente-a-loja-de-exemplo).</sub>

</div>

## Por que o Baak

Os agentes de código começam cada sessão do zero. Leem os mesmos arquivos de novo, perdem a decisão do mês passado e deixam o que
aprenderam em um chat fechado.

O Baak, *Base of AI-Assisted Knowledge*, guarda isso em um lugar só, que você divide com os agentes:

- **Todo fato aponta para a fonte.** Uma regra cita o arquivo e as linhas de onde veio.
- **Quando a fonte muda, o fato pede revisão.** O agente é avisado para ainda não confiar nele.
- **Cada cenário de uma mudança guarda a evidência.** O comando, a saída e a revisão que ela cobriu.

## Comece em três passos

1. **Instale.** Baixe a [versão mais recente][latest] para Linux (`.deb`, `.rpm`), Windows (`.exe`) ou macOS (`.dmg`). Ela traz o
   aplicativo e o comando `baak`. Não precisa de Rust, Node.js, Docker nem conta on-line.
2. **Escolha uma pasta.** Abra o Baak e use **Escolher pasta** para transformar o seu código em um projeto.
3. **Conecte o seu agente.** Use **Conectar agentes…** no menu da bandeja, ou rode `baak install`. Depois, abra uma sessão nova.

O [início rápido](docs/quickstart.pt-BR.md) vai daí até o seu primeiro fato registrado.

> [!NOTE]
> Os instaladores ainda não têm assinatura, então o Windows e o macOS mostram um aviso na primeira vez. Veja
> [como abrir](docs/install.pt-BR.md#instaladores-sem-assinatura).

## O que o seu agente vê

Antes de explorar o código, o agente pergunta ao Baak sobre a tarefa. Esta é a saída real da loja de exemplo, encurtada:

```console
$ baak context "retry a payment"
```

```jsonc
{
  "nodes": [
    {
      "id": "decision:payments-the-idempotency-key-comes-from-the-order",
      "title": "The idempotency key comes from the order",
      "summary": "The browser may lose its own key; the order id survives a page reload.",
      "source": "workspace:docs/decisions/payments.md"
    }
    // … Checkout, Payment step, POST /payments e as relações entre eles
  ],
  "attention": [
    {
      "id": "business-rule:payments-a-retried-payment-charges-once",
      "status": "suspect",
      "divergences": ["source changed: workspace:services/payments/charge.py"],
      "nextAction": "Run baak_review_acquire, check the sources, then record the outcome …"
    }
    // …
  ]
}
```

Alguém mudou o `charge.py` depois que a regra foi escrita. Por isso a regra não vem misturada com os fatos que continuam valendo:
ela vem em `attention`, com o arquivo a conferir.

Os hooks levam isso ao agente quando a sessão começa e pedem que ele registre o que aprendeu no fim. No Cursor, quem faz essa
parte é a skill.

## Da pergunta à evidência

Você pede uma mudança com as suas palavras. O agente usa o Baak para planejar, construir e provar:

| Você pede | O que fica no Baak |
|---|---|
| `baak:explore` por que alguns pedidos são cobrados duas vezes? | Nada muda no código. O agente lê os fatos e as fontes |
| `baak:propose` cobrar uma vez quando o pagamento se repete | Uma **Change**: o requisito antes e depois, os cenários e as tarefas |
| `baak:apply` | O código, com o andamento de cada tarefa |
| `baak:verify` | A evidência de cada cenário: o teste que rodou e a saída |
| `baak:archive` | A **Spec** atualizada com o comportamento novo |

<img src="docs/assets/change.pt-BR.webp" width="100%" alt="Evidências de uma Change no Baak: dois cenários aprovados, cada um com o comando que rodou">

Se o código por trás de uma evidência mudar depois, o cenário aparece como vencido. O `baak:review` também
[revisa as mudanças locais do Git](docs/engineering-review.md#pt-br), com ou sem uma Change.

> [!TIP]
> Esses fluxos viram comandos no seu agente depois que você
> [escolhe os modelos e aplica os perfis](docs/operacao.md#agentes-e-mcp).

## Veja do seu jeito

| | |
|---|---|
| <img src="docs/assets/graph-3d.pt-BR.webp" alt="Grafo 3D da loja de exemplo"> | <img src="docs/assets/graph-pt-BR.webp" alt="Grafo 2D com uma regra suspeita selecionada e os detalhes dela"> |
| **Grafo 3D.** Voe pelo sistema ou veja ele crescer dia a dia. Exporta em MP4. | **Grafo 2D.** Busque, filtre, siga um caminho ou veja o que uma mudança alcança. |
| <img src="docs/assets/canvas.pt-BR.webp" alt="Canvas com um diagrama e o roteiro"> | <img src="docs/assets/lanes.pt-BR.webp" alt="Roadmap em raias com três fases"> |
| **Canvas.** Explique um fluxo passo a passo, ligado ao código e aos fatos. | **Roadmap.** As Changes em raias, em linha ou por dependência. |

### Experimente a loja de exemplo

Com o Baak instalado, isto abre a loja do vídeo em uma pasta temporária e a remove quando você aperta Ctrl+C. Precisa de Python 3 e
Git, e não toca nos seus projetos:

```sh
git clone --depth 1 https://github.com/imrafaeldev/baak.git
python3 baak/scripts/demo_shop.py --lang pt-BR
```

## Funciona com os seus agentes

| Agente | Ferramentas (MCP) e skill | Contexto no início e registro no fim |
|---|---|---|
| Claude Code | ✅ | hooks |
| Codex | ✅ | hooks, depois que você aprova uma vez em `/hooks` |
| OpenCode | ✅ | plugin |
| Cursor | ✅ | segue a skill |

`baak install --dry-run` mostra cada arquivo antes de mexer, `baak install` guarda uma cópia, e `baak uninstall` remove só o que ele
acrescentou. Outros clientes MCP podem iniciar o `baak mcp` por stdio.

## Como ele se compara

Estes projetos resolvem problemas próximos, e dá para combinar alguns. Tirado do README de cada um em 30 de dezembro de 2026:

| | Foco | De onde vem o conhecimento | Escolha quando |
|---|---|---|---|
| **Baak** | Fatos, Specs e evidências de cada mudança, ligados | Escrito por você e pelos agentes, com fonte | Você quer uma visão do que o sistema faz, do que deve mudar e do que prova isso |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | Specs e propostas de mudança | Arquivos Markdown no repositório | Você quer specs em arquivos comuns, versionadas com o código |
| [Graphicle](https://github.com/Graphicle-AI/graphicle) | Grafo de código e memória | Lido do código, mais memórias revisadas | Você quer funções e chamadas mapeadas sem trabalho manual |
| [projectmem](https://github.com/riponcm/projectmem) | Tentativas que falharam e correções | Registrado pelo agente, no repositório | Você quer um aviso antes de uma correção que já falhou |
| [claude-mem](https://github.com/thedotmack/claude-mem) | Memória entre sessões | Um segundo agente toma notas enquanto o primeiro trabalha | Você quer as sessões lembradas sem registrar nada |

O Baak não lê o seu código inteiro: o projeto novo começa vazio e cresce conforme você e os agentes trabalham.
[Mais sobre as diferenças](docs/comparison.pt-BR.md).

## Perguntas

<details>
<summary><b>Meu código ou meus dados saem do computador?</b></summary>

Por padrão, não. O Baak roda na sua máquina, com um arquivo SQLite local e sem conta on-line. Ele conta quais fatos são usados, só no
seu próprio banco (`BAAK_TELEMETRY=0` desliga), e não envia dados de uso para nós. Os dados vão para outro lugar quando você escolhe:
um banco hospedado ou um serviço externo de embeddings. O seu agente tem os próprios termos de privacidade, e ele lê o que o Baak
responde.

</details>

<details>
<summary><b>Por que não só um CLAUDE.md ou AGENTS.md?</b></summary>

Mantenha os dois: eles são bons para instruções curtas. Mas não percebem quando o código que descrevem muda, e o agente carrega tudo
toda vez. O Baak traz só o que importa para a tarefa e marca o que pode estar velho.
[Conceitos](docs/concepts.pt-BR.md#por-que-não-só-um-claudemd).

</details>

<details>
<summary><b>Serve para uma equipe?</b></summary>

Sim, com um banco PostgreSQL ou Turso em comum. Neon e Supabase ainda não foram validados com bancos reais. Veja
[como operar o Baak](docs/operacao.md#postgresql-gerenciado-neon-e-supabase).

</details>

<details>
<summary><b>O que acontece se eu desinstalar?</b></summary>

`baak uninstall` tira o Baak dos seus agentes. Os dados ficam em `.local/share/baak`, na sua pasta pessoal, até você apagar.

</details>

Mais respostas nas [perguntas frequentes](docs/faq.pt-BR.md) e na [solução de problemas](docs/troubleshooting.pt-BR.md).

## Documentação

- **Comece:** [Início rápido](docs/quickstart.pt-BR.md) · [Instalação](docs/install.pt-BR.md)
- **Entenda:** [Conceitos e glossário](docs/concepts.pt-BR.md) · [Comparação](docs/comparison.pt-BR.md)
- **Use:** [Revisão de engenharia](docs/engineering-review.md#pt-br) · [Operação](docs/operacao.md) · [Idiomas](docs/i18n.pt-BR.md)
- **Consulte:** [Comandos e ferramentas MCP](docs/reference.pt-BR.md) · [Todos os documentos](docs/README.pt-BR.md)

## Contribua

Relatos de erro e ideias são bem-vindos nas [issues](https://github.com/imrafaeldev/baak/issues). Para compilar o Baak ou enviar uma
mudança, leia o [CONTRIBUTING](CONTRIBUTING.md) (em inglês). Para relatar uma vulnerabilidade, leia o [SECURITY](SECURITY.md).

---

<div align="center">

Em holandês, *baak* é uma baliza: o sinal que diz aos navios onde eles estão.

<sub>[MIT](LICENSE) © 2026 · Feito pela <b><a href="https://lvitecnologia.com">LVI Tecnologia</a></b></sub>

</div>

[latest]: https://github.com/imrafaeldev/baak/releases/latest
[release-badge]: https://img.shields.io/github/v/release/imrafaeldev/baak?color=4C8DFF&label=vers%C3%A3o
[ci-badge]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml/badge.svg?branch=main
[ci]: https://github.com/imrafaeldev/baak/actions/workflows/rust.yml
[license-badge]: https://img.shields.io/badge/licen%C3%A7a-MIT-555

# O Baak e os projetos próximos

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](comparison.en.md)

Esta página ajuda a escolher. Ela usa o que cada projeto diz no próprio README, lido em **30 de dezembro de 2026**. Esses
projetos mudam rápido, então confira antes de decidir. Se algo aqui estiver errado ou velho,
[abra uma issue](https://github.com/imrafaeldev/baak/issues).

## Do que o Baak trata

O Baak liga três coisas que costumam viver separadas: fatos sobre o sistema, os requisitos do produto e as evidências de cada
mudança. O conhecimento é escrito de propósito, por você e pelos agentes, cada fato com uma fonte. Quando a fonte muda, o fato
pede uma revisão.

O custo dessa escolha: o projeto novo começa vazio, e alguém precisa registrar o que importa.

## OpenSpec

O [OpenSpec](https://github.com/Fission-AI/OpenSpec) guarda specs e propostas de mudança em Markdown no repositório, com comandos para
explorar, propor, aplicar e arquivar. Tem um painel próprio e uma versão beta de stores, para compartilhar specs entre
repositórios.

- **Escolha ele** se você quer specs em arquivos comuns, revisadas no mesmo pull request do código.
- **Escolha o Baak** se você também quer os fatos do sistema atual ligados a essas specs, com alerta quando o código por trás
  deles muda, e a evidência registrada em cada cenário.

## Graphicle

O [Graphicle](https://github.com/Graphicle-AI/graphicle) monta um grafo de funções, classes, chamadas e imports lendo o código, e o mantém
em dia com hooks do Git. Também tem memória do projeto: uma memória envelhece quando o código dela muda, e as que o agente
propõe esperam aprovação.

- **Escolha ele** se você quer a estrutura do código mapeada sem trabalho manual, como quem chama uma função.
- **Escolha o Baak** se o que falta não está na sintaxe: regras de negócio, decisões, requisitos e o que prova uma mudança.

## projectmem

O [projectmem](https://github.com/riponcm/projectmem) registra problemas, tentativas, correções e decisões no repositório, e avisa o agente
antes de ele repetir algo que falhou. Confere as memórias com o histórico do Git e tem um painel local.

- **Escolha ele** se o seu maior problema é um agente que tenta de novo o que já falhou.
- **Escolha o Baak** se você quer um mapa do sistema e dos requisitos, e não só o histórico do trabalho.

## claude-mem

O [claude-mem](https://github.com/thedotmack/claude-mem) roda um segundo agente que toma notas enquanto o primeiro trabalha, e abre a sessão
seguinte com um índice delas. Funciona com muitos agentes e tem sincronização opcional na nuvem.

- **Escolha ele** se você quer que as sessões sejam lembradas sem registrar nada.
- **Escolha o Baak** se você prefere menos fatos, escritos de propósito, com uma fonte que dá para abrir e um estado que diz se
  eles ainda valem.

## Usar juntos

O Baak conversa com os agentes por MCP e não toma o lugar dos arquivos do repositório. Você pode manter um grafo de código ou uma
memória de sessões ao lado dele. Cuide do tamanho do contexto: cada ferramenta soma as próprias instruções à sessão.

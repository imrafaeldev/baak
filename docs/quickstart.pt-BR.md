# Início rápido

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](quickstart.en.md)

Em alguns minutos você instala o Baak, conecta o seu agente, registra um fato do projeto e vê o que acontece quando o código
por trás dele muda.

- [1. Instale e abra](#1-instale-e-abra)
- [2. Escolha uma pasta](#2-escolha-uma-pasta)
- [3. Conecte o seu agente](#3-conecte-o-seu-agente)
- [4. Registre o primeiro fato](#4-registre-o-primeiro-fato)
- [5. Recupere em uma sessão nova](#5-recupere-em-uma-sessão-nova)
- [6. Mude o código](#6-mude-o-código)
- [O mesmo caminho no terminal](#o-mesmo-caminho-no-terminal)
- [Se você já escreve as decisões](#se-você-já-escreve-as-decisões)
- [Próximos passos](#próximos-passos)

## 1. Instale e abra

Baixe o instalador do seu sistema na [versão mais recente](https://github.com/imrafaeldev/baak/releases/latest) e abra o
**Baak**. O [guia de instalação](install.pt-BR.md) traz os passos de cada sistema e o que fazer com o aviso de instalador sem
assinatura.

A primeira tela cria uma **conta local**, que protege o visualizador neste computador. O usuário e a senha ficam na sua
máquina.

## 2. Escolha uma pasta

Use **Escolher pasta** e aponte a pasta do seu código. O Baak cria um projeto com o nome dela e não altera os seus arquivos.
O projeto novo começa vazio: ele cresce conforme você e os agentes registram o que descobrem.

## 3. Conecte o seu agente

No menu da bandeja, use **Conectar agentes…**. Ou, no terminal:

```sh
baak install --dry-run   # mostra quais arquivos mudariam
baak install             # registra o Baak nos agentes encontrados neste computador
```

Os dois servem para Claude Code, Codex, Cursor e OpenCode, e guardam uma cópia de cada arquivo que mudam. Para escolher só
alguns, acrescente `--targets claude,codex`.

Depois, **abra uma sessão nova** do agente. As sessões abertas só enxergam o Baak depois de reiniciar.

- O **Codex** pede que você aprove os hooks novos uma vez, em `/hooks`.
- O **Cursor** recebe as ferramentas e a skill. Ele não tem hooks de sessão, então peça para ele usar o Baak quando importar.

Para conferir a conexão, rode `baak doctor`.

## 4. Registre o primeiro fato

Em uma sessão aberta na pasta do projeto, cole isto:

> Encontre uma regra de negócio deste projeto que você consiga confirmar no código. Registre no Baak com o arquivo e as linhas
> como fonte, e me diga o id.

Abra o projeto no Baak e olhe o grafo: a regra está lá, com o link para o código.

## 5. Recupere em uma sessão nova

Feche o agente, abra uma sessão nova na mesma pasta e pergunte sobre o assunto da regra:

> Antes de abrir qualquer arquivo, o que o Baak sabe sobre *assunto da regra*?

A resposta deve trazer a regra e a fonte dela.

## 6. Mude o código

Edite uma das linhas que a regra cita e confira as fontes:

```sh
baak verify-sources
```

A regra fica **suspeita**. No grafo ela mostra um aviso e, na próxima vez que um agente perguntar sobre o assunto, ela vem
separada, como algo a confirmar antes de confiar. Peça ao agente para revisar: ele compara a regra com o código e registra o
resultado. Desfaça a edição quando terminar.

## O mesmo caminho no terminal

Você não precisa de um agente para ver funcionar. Na pasta de um repositório Git, com um arquivo seu no lugar de
`src/charge.py`:

```sh
baak project add .
baak add-node --by eu --type business-rule \
  --title "Repetir o pagamento cobra uma vez" \
  --summary "Por 24 horas, o pedido repetido devolve a primeira cobrança." \
  --source code:workspace:src/charge.py:1-5
baak context "repetir pagamento"
```

Mude uma dessas linhas e rode:

```sh
baak verify-sources
baak pending
```

A regra volta como `suspect`, com a causa: a fonte `workspace:src/charge.py` mudou.

`workspace` é a raiz do projeto. Quando a pasta do projeto guarda vários repositórios, use o nome do repositório.

## Se você já escreve as decisões

O `baak suggest` lê os registros de decisão do projeto (Markdown em pastas chamadas `adr`, `adrs`, `decisions`, `decisoes` ou `decision-records`) e imprime um lote
com um fato para cada um. Ele não grava nada. Leia o lote, tire o que não vale mais e então registre:

```sh
baak suggest > lote.json
baak record --from-json lote.json --by eu
```

## Próximos passos

- [Abra a loja de exemplo](../README.pt-BR.md#experimente-a-loja-de-exemplo) para ver um projeto com histórico, Changes e Canvas.
- [Conheça os conceitos](concepts.pt-BR.md): fato, fonte, Spec, Change, evidência e Canvas.
- [Ative os fluxos `baak:*`](operacao.md#agentes-e-mcp) para propor, construir e provar uma mudança.
- [Algo deu errado?](troubleshooting.pt-BR.md)

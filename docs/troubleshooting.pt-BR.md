# Solução de problemas

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](troubleshooting.en.md)

Comece por `baak doctor`: ele confere cada agente e se o serviço responde.

## O agente não enxerga o Baak

1. Abra uma sessão nova. A sessão que já estava aberta não carrega ferramentas novas.
2. Rode `baak doctor`. Se o agente mostrar `"mcp": "absent"`, rode `baak install` de novo.
3. No **Codex**, abra `/hooks` e aprove os hooks do Baak.
4. No **Cursor**, não há hooks de sessão. Peça ao agente para usar o Baak.
5. Se você já tinha uma entrada própria chamada `baak`, o instalador a mantém. `baak install --force` substitui.

## O agente usa o projeto errado, ou pergunta qual é

O Baak encontra o projeto pela pasta em que a sessão está aberta. Abra o agente dentro da pasta do projeto, ou confira as pastas
cadastradas com `baak project list`. Para cadastrar uma, rode `baak project add <pasta>`.

## A resposta do contexto vem vazia

O projeto novo começa vazio, então isso é esperado até que algo seja registrado. Se já há fatos, tente as palavras usadas nos
títulos, ou `baak search`. O campo `gaps` da resposta lista os termos que não acharam nada.

## Um fato ficou suspeito e eu não mexi nele

O arquivo que ele cita mudou, ou ele depende de outro fato que ficou suspeito. `baak pending` mostra a causa de cada um. Confira a
fonte e registre o resultado em **Atividade**, ou peça ao agente para revisar.

Se tudo ficou suspeito depois de trocar de branch, confirme que você está na branch que os fatos descrevem antes de revisar.

## A fonte não foi encontrada ao registrar

O caminho é lido a partir da raiz do projeto. Em `code:workspace:src/charge.py:1-5`, `workspace` é a própria raiz. Se a pasta do
projeto guarda vários repositórios, use o nome do repositório.

## `AUTHOR_MISSING` no terminal

Toda escrita precisa de um autor. Acrescente `--by <nome>` ou defina `BAAK_AGENT`.

## Esqueci a senha do visualizador

Encerre o Baak, renomeie o `viewer-auth.json` em `.config/baak`, na sua pasta pessoal, e abra o Baak de novo para criar outra conta.
Os projetos não são afetados.

Se a primeira conta ainda existe, não precisa renomear nada: rode `baak accounts password <usuário>` e use a senha que ele mostrar.

## O ícone da bandeja não aparece

O GNOME só mostra ícones de bandeja com a extensão *AppIndicator*. Sem ela, abra o Baak de novo para trazer a janela de volta, e
use o menu do ícone do aplicativo para encerrar.

## O serviço não inicia

Outro programa pode estar usando a porta 7420. Um Baak que já esteja rodando é reaproveitado. A mensagem na tela traz o caminho do
log. No terminal, `baak serve --addr 127.0.0.1:7421` inicia em outra porta.

## O sistema bloqueia o instalador

Veja [instaladores sem assinatura](install.pt-BR.md#instaladores-sem-assinatura).

## Ainda com problema?

[Abra uma issue](https://github.com/imrafaeldev/baak/issues/new/choose) com o seu sistema, a saída de `baak --version` e
`baak doctor`, e o que você esperava. Remova antes nomes e caminhos privados.

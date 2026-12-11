## Why

Só 3 dos 237 nós do shop têm apelidos, e `sinonimos` no schema está vazio, embora a busca já dê aos apelidos o peso do título e expanda os sinônimos. Na prática, quem busca "carteira", "KYC" ou o nome antigo de um serviço não acha o nó. Depender de o agente lembrar de preencher `apelidos` não funcionou. Além disso, hoje a skill diz que os sinônimos do projeto são editados pelo usuário, o que contradiz o princípio do baak: ele é 100% operado por agentes e os humanos só consultam.

## What Changes

- **Apelidos automáticos de alta precisão:** ao trocar o título de um nó, o título anterior vira apelido; siglas explícitas no título ("Know Your Customer (KYC)") e a expansão de siglas conhecidas viram apelidos. Gravados sem pedir nada ao agente, com `apelidosOrigem` registrando a regra.
- **Apelidos sugeridos:** traduções PT↔EN de termos do título (léxico embutido + `sinonimos` do projeto) voltam em `apelidosSugeridos` na criação e na leitura, para o agente aceitar com `baak_atualizar_no`.
- **Lacunas de busca viram sugestões:** o servidor MCP lembra, por sessão, as consultas com `termosAusentes`. Quando, na mesma sessão, o agente mostra, cria ou atualiza o nó que procurava, a resposta sugere o termo ausente como apelido, com o motivo.
- **Sinônimos do projeto mantidos por agentes:** nova ferramenta `baak_sinonimos` (CLI `baak sinonimos adicionar|remover|listar`) edita `sinonimos` no `schema.json` dos dados, com validação.
- `baak manutencao --sinonimos` propõe grupos de sinônimos minerados dos apelidos (o mesmo apelido traduzindo o mesmo termo em vários nós).
- Skill atualizada: sinônimos deixam de ser "do usuário".

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `grafo-conhecimento/modelo`: geração automática e sugestão de apelidos, sugestões a partir de lacunas de busca, e manutenção de sinônimos do projeto por agentes.

## Impact

- `scripts/baaklib/modelo.py` (`adicionar_no`, `atualizar_no`), novo `scripts/baaklib/apelidos.py` (siglas, léxico PT↔EN), `scripts/baaklib/mcp.py` (memória de sessão de lacunas), `scripts/baaklib/servico.py`, `scripts/baak.py`, `scripts/baaklib/armazenamento.py` (escrita atômica do `schema.json`).
- Nó: campo opcional `apelidosOrigem` (`{apelido: regra}`).
- Skill e README: seção de apelidos e sinônimos reescrita.
- Depende da busca unificada (apelidos e sinônimos na busca), já implementada na mudança `busca-unificada`.
- Testes: `tests/test_baak_apelidos.py`, `tests/test_baak_mcp.py`.

## 1. Geração automática

- [x] 1.1 Criar `scripts/baaklib/apelidos.py` com extração de sigla, léxico PT↔EN e expansão de siglas; testes unitários
- [x] 1.2 Gerar apelidos em `modelo.adicionar_no` e `modelo.atualizar_no` (título anterior com distância > 2, siglas), gravando `apelidosOrigem` e respeitando `apelidosRejeitados`; testes dos três cenários em `tests/test_baak_apelidos.py`

## 2. Sugestões

- [x] 2.1 Calcular `apelidosSugeridos` (traduções e grupos de sinônimos) em criação, atualização e `servico.mostrar`, sem gravar; testes
- [x] 2.2 Guardar lacunas de busca por sessão no processo MCP (limite e expiração) e incluí-las nas sugestões de `baak_mostrar`/`baak_adicionar_no`/`baak_atualizar_no`; teste de sessão em `tests/test_baak_mcp.py`

## 3. Sinônimos do projeto

- [x] 3.1 Implementar a edição atômica de `sinonimos` no `schema.json` dos dados com validação e trava; testes dos cenários
- [x] 3.2 Expor `baak_sinonimos` (listar/adicionar/remover) e `baak sinonimos` na CLI; teste de MCP
- [x] 3.3 Implementar `baak manutencao --sinonimos` (grupos minerados, sem aplicar) e testar com fixture

## 4. Documentação

- [x] 4.1 Reescrever as seções de apelidos e sinônimos do README e de `skills/baak/SKILL.md` (agentes mantêm os sinônimos; aceitar sugestões que procedem) e rodar a suíte Python

## ADDED Requirements

### Requirement: Hook de contexto por arquivo no Claude Code
`baak instalar` para o alvo `claude` SHALL registrar um hook nas ferramentas `Read`, `Edit` e `Write` que executa `baak sobre --hook`, na configuração do usuário ou, com `--projeto`, na do projeto, com backup e marcação de entrada gerenciada, sem duplicar. `baak desinstalar` MUST remover apenas o hook que instalou, e `baak doutor` MUST informar se o hook está presente e se o comando responde. `--simular` MUST mostrar a mudança sem gravar.

#### Scenario: Instalação e remoção
- **WHEN** o usuário roda `baak instalar --alvos claude` e depois `baak desinstalar --alvos claude`
- **THEN** o hook aparece na configuração após a instalação e some após a remoção, preservando os demais hooks do usuário

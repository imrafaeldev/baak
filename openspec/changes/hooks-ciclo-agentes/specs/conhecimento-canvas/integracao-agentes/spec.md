## ADDED Requirements

### Requirement: Hooks e plugin de sessão instalados por host
`baak instalar` SHALL instalar a integração de sessão de cada alvo pedido, com backup, sem duplicar e com `--simular` mostrando a mudança sem gravar:
- `claude`: hooks de início de sessão, pós-ferramenta de edição e parada no `settings.json` do usuário ou, com `--projeto`, no `.claude/settings.json` do projeto;
- `codex`: as entradas `SessionStart`, `PostToolUse` (matcher `Edit|Write`) e `Stop` no `hooks.json` do usuário (`$CODEX_HOME`, padrão `~/.codex`) ou, com `--projeto`, no `.codex/hooks.json` do projeto, mesclando com as entradas existentes sem alterá-las;
- `opencode`: um arquivo de plugin gerado no diretório de plugins do usuário (`~/.config/opencode/plugins/baak.js`) ou, com `--projeto`, do projeto (`.opencode/plugins/baak.js`), com cabeçalho que o identifica como gerado pelo baak.

Todas as entradas MUST executar o mesmo núcleo (`baak hook <evento> --host <alvo>`). No Codex, a instalação MUST avisar que hooks novos ou alterados só rodam depois de aprovados em `/hooks` e MUST NOT usar nenhuma forma de contornar essa aprovação. `baak desinstalar` MUST remover só o que o baak instalou: no Codex, apenas as entradas cujo comando é o do baak, preservando as de terceiros; no opencode, apenas o arquivo com o cabeçalho do baak.

#### Scenario: Codex com hooks de terceiros
- **WHEN** o `~/.codex/hooks.json` já tem hooks `PreToolUse`, `PostToolUse` e `Stop` de outra ferramenta, e o usuário roda `baak instalar --alvos codex`
- **THEN** o arquivo passa a ter também as entradas do baak, as de terceiros ficam idênticas, e a saída avisa para aprovar os hooks em `/hooks`

#### Scenario: Remoção no Codex
- **WHEN** o usuário roda `baak desinstalar --alvos codex`
- **THEN** só as entradas do baak saem do `hooks.json`, e as de terceiros permanecem

#### Scenario: Plugin do opencode
- **WHEN** o usuário roda `baak instalar --alvos opencode`
- **THEN** existe `~/.config/opencode/plugins/baak.js` com o cabeçalho do baak, e outros plugins do diretório não mudam

### Requirement: Diagnóstico da integração de sessão
`baak doutor` SHALL informar, por alvo: se a integração está instalada; se o núcleo responde a um evento de exemplo do host no formato esperado; no Codex, que a aprovação em `/hooks` é necessária para hooks novos ou alterados; no opencode, se a versão instalada da API de plugins oferece os ganchos usados (prompt de sistema, compactação, pós-ferramenta e eventos de sessão), indicando quais faltam; e, para o Cursor, que o ciclo depende só da skill. Com `BAAK_HOOKS=0`, o núcleo MUST emitir apenas a saída neutra do host e sair com sucesso, e o diagnóstico MUST informar que os hooks estão desligados.

#### Scenario: Diagnóstico dos três hosts
- **WHEN** o usuário roda `baak doutor` com a integração instalada no Claude Code, no Codex e no opencode
- **THEN** o relatório mostra cada um como instalado e respondendo, o Codex com o lembrete de aprovação e o opencode com os ganchos disponíveis na versão instalada

#### Scenario: API do opencode sem um gancho
- **WHEN** a versão do opencode não oferece o gancho de compactação
- **THEN** o doutor informa que o briefing não será reaplicado na compactação e o restante da integração continua funcionando

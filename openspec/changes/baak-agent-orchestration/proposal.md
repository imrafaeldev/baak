## Why

Usar modelos de capacidade máxima para qualquer tarefa aumenta custo e não garante qualidade. O Baak deve manter metodologia e contratos comuns enquanto cada harness executa tarefas no nível configurado, sem se transformar em um novo harness.

## What Changes

- Disponibilizar /baak:explore, /baak:propose, /baak:apply, /baak:verify e /baak:archive via prompts, skills e comandos nativos.
- Classificar cada tarefa como simples, medio, alto ou complexo, com justificativa; orquestrador coordena, não é um quinto nível.
- Delegar pelo harness ativo para os quatro agentes configurados, respeitando dependências, contexto, isolamento e resultados.
- Permitir revisão humana de classificação, escalonamento limitado e auditável e retomada sem duplicar efeitos.

## Capabilities

### New Capabilities

- `baak-agent-orchestration`: Disponibilizar /baak:explore, /baak:propose, /baak:apply, /baak:verify e /baak:archive via prompts, skills e comandos nativos.

### Modified Capabilities

(nenhuma alteração normativa direta nas capacidades antigas; integração aditiva)

## Impact

- Dependências: baak-specifications-changes, baak-dual-representation, baak-impact-conformance, baak-harness-configuration.
- Fase 0: obrigatória; não é uma evolução pós-MVP.
- Preservar a stack atual do repositório (Python, CLI/MCP e viewer estático), salvo decisão explicitamente aprovada em Change própria.
- Alterações propostas apenas; nenhuma implementação neste artefato.

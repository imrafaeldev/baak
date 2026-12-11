## Why

O baak não sabe quais de seus 620 itens são úteis. Um nó consultado em toda tarefa e um nó que ninguém leu desde que foi criado têm o mesmo peso na busca e a mesma prioridade de revisão. Por isso o esforço de manutenção dos agentes não vai para o que mais importa, e o andaime morto nunca é podado. Também não há registro do que os agentes procuram e não acham, que é o melhor indicador do que falta documentar.

## What Changes

- **Uso registrado localmente:** o servidor MCP e a CLI contam, por item, quantas vezes ele foi **devolvido** (busca, contexto, vizinhança), **lido** (mostrar, obter canvas ou seção) e **usado** (citado numa escrita posterior da mesma sessão: aresta para ele, canvas que o cita, revalidação). Os contadores ficam agregados por dia num arquivo local fora do versionamento.
- **Avaliação explícita:** `baak_util` (CLI `baak util`) permite ao agente marcar um item como `util`, `inutil` ou `enganoso`, com motivo. `enganoso` não muda o item: a resposta orienta revalidá-lo na fonte (`baak_revalidar`), porque quem corrige é o agente.
- **Lacunas de busca:** termos que voltaram em `termosAusentes` ou buscas sem resultado são contados (só os termos normalizados, nunca a consulta inteira).
- **Uso a serviço da manutenção:**
  - `baak_pendentes` passa a ordenar, dentro de cada faixa de prioridade, pelos itens mais usados;
  - `baak saude` ganha `maisUsados`, `nuncaConsultados` (sem leitura há 90 dias), `candidatosObsolescencia` (vencidos há mais de 90 dias, nunca consultados no período e com no máximo uma aresta) e `lacunasFrequentes` (os termos mais buscados sem resultado).
- **Reforço opcional no ranking:** com `busca.reforcoUso` no schema (padrão desligado), a busca dos agentes soma um pequeno bônus pelos usos recentes. O visualizador e a fixture de paridade continuam sem reforço.
- `BAAK_TELEMETRIA=0` desliga o registro.

## Capabilities

### New Capabilities

- `grafo-conhecimento/telemetria-uso`: registro local de consultas, usos, avaliações e lacunas, e seu uso para priorizar manutenção e ranking.

### Modified Capabilities

(nenhuma)

## Impact

- Novo `scripts/baaklib/uso.py` (contadores diários, sessão, lacunas, consultas agregadas); ganchos em `scripts/baaklib/servico.py` (leituras e escritas) e `scripts/baaklib/mcp.py` (sessão); `scripts/baaklib/busca.py` (`pendentes`, `saude`, reforço opcional); `scripts/baak.py`.
- Arquivo local `data/<projeto>/.uso/uso.json`, ignorado no `.gitignore`.
- Testes: novo `tests/test_baak_uso.py`; `tests/test_baak_busca.py` confirma ranking inalterado com o reforço desligado.

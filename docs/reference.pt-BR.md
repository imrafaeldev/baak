# Comandos e ferramentas MCP

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](reference.en.md)

Gerado do `baak 0.14.0` por `scripts/gen_reference.py`. Não edite à mão.

`baak <comando> --help` mostra todas as opções. A saída é JSON, a não ser quando o produto do comando é texto.

- [Comandos](#comandos)
- [Ferramentas MCP](#ferramentas-mcp)

## Comandos

| Comando | O que faz |
| --- | --- |
| `serve` | Serve a API HTTP e, quando compilado, o PWA |
| `mcp` | Servidor MCP via stdio (configure-o no harness do agente) |
| `migrate` | Aplica as migrações pendentes e mostra o backend |
| `project` | Projetos |
| `import` | Importa dados JSON legados: um diretório de projeto (data/&lt;p>, nomeado por --project, padrão o nome do diretório) ou o diretório data/ com todos eles |
| `export` | Exporta o projeto atual como JSON legado num diretório novo (nunca sobrescreve) |
| `search` | Busca nós e canvases (radicais, tolerância a erros de digitação, sinônimos, apelidos, trecho destacado) |
| `show` | Um nó ou uma aresta (`from\|type\|to`) por inteiro: fontes, ciclo, procedência e relações |
| `neighbors` | Nós e arestas a poucos saltos de um nó |
| `references` | Quem cita um nó, canvas, Change, capacidade ou capacidade#requisito (canvases, requisitos, Changes, Trabalhos, evidências) |
| `context` | Briefing para começar uma tarefa numa chamada: nós, relações, atenção e lacunas |
| `pending` | Itens vencidos e suspeitos (suspeitos primeiro) |
| `health` | Saúde do grafo: autoria, fila de revisão, itens nunca revisados, hubs e uso |
| `validate` | Confere a integridade do grafo (sai com 1 se houver erros) |
| `useful` | Avalia um item que você leu: útil, inútil ou enganoso |
| `session` | O que uma sessão gravou (ou declarou como nada a registrar) |
| `changes` | O que mudou num período: contagens por operação, tipo e domínio, e os itens tocados |
| `measurements` | Série de uma métrica pelo grafo, por alvo |
| `semantics` | Inspeciona ou pré-calcula o cache opcional de embeddings |
| `stats` | Contagens por tipo, estado e domínio |
| `query` | Consultas salvas: uma busca com seus filtros, reaberta pelo id e calculada na hora |
| `what-if` | O que a remoção ou a alteração de um nó alcançaria, sem gravar nada |
| `add-node` | Cria um nó (exige título, resumo e pelo menos uma fonte) |
| `update-node` | Atualiza um nó: mudanças de conteúdo contam como revisão e deixam dependentes suspeitos |
| `link` | Cria ou atualiza uma aresta de → para |
| `retype` | Muda o tipo de uma aresta |
| `revalidate` | Registra uma revisão de um nó ou aresta |
| `record` | Lote atômico de escritas a partir de um arquivo JSON (tudo ou nada; até 100 operações) |
| `merge` | Funde um nó duplicado em outro (a duplicata fica obsoleta, apontando para o mantido) |
| `synonyms` | Grupos de sinônimos do projeto: listar, adicionar ou remover |
| `measure` | Registra uma medição num nó |
| `metrics` | Catálogo de métricas de onde toda medição sai |
| `canvas` | Canvases: explicações visuais ligadas ao grafo |
| `spec` | Especificações vigentes (o que o produto DEVE fazer) |
| `change` | Changes: três estados (proposta → em-implementacao → concluida); aprovação e verificação são registros |
| `orchestrate` | Delegação das tarefas de uma Change aos agentes de um harness |
| `config` | Modelos e esforços por harness (locais à máquina) |
| `task` | Tarefas (tag task-&lt;id>): dossiê, vínculos, relatório e fechamento com consolidação |
| `ui` | Ciclo opcional GLM e depois Muse para tarefas visuais (estado em $BAAK_UI_DIR) |
| `verify-sources` | Marca como suspeito o que tem fonte alterada, reposiciona linhas movidas e propaga a suspeita |
| `maintenance` | Manutenção: itens vencidos, fontes e validação (sai com 1 se houver erros de validação) |
| `extract` | Executa a extração estrutural configurada no schema (endpoints, tabelas e eventos) |
| `suggest` | Sugere os primeiros fatos a partir dos registros de decisão do repositório, como um lote para `baak record`. Não grava nada |
| `seed` | Cria os nós âncora dos serviços e da documentação (idempotente) |
| `hook` | Evento de sessão de um host de agentes (JSON no stdin; chamado pelos hooks e pelo plugin do opencode). Nunca falha: diante de qualquer problema, mostra a saída neutra |
| `about` | Conhecimento que cita um arquivo; com --hook, lê um evento de ferramenta do Claude Code no stdin e injeta contexto |
| `nothing-to-record` | Declara que a sessão não deixou conhecimento novo (satisfaz a verificação de parada) |
| `review` | Revisão periódica do conhecimento vencido e suspeito por um agente, sem sessão |
| `engineering-review` | Captura, investiga e revisita alterações locais do Git com o contexto do projeto |
| `install` | Registra o servidor MCP, a skill, os hooks de sessão e o plugin do opencode nos hosts de agentes (com backups) |
| `uninstall` | Remove o que `baak install` adicionou, mantendo entradas do usuário e de terceiros |
| `doctor` | Confere a instalação em cada host e se o núcleo responde |
| `wizard` | Configura o banco e os perfis de agentes sem abrir um armazenamento existente |
| `accounts` | Pessoas que podem entrar no visualizador: leitores, escritores e administradores |

### Dentro de `baak project`

| Comando | O que faz |
| --- | --- |
| `project list` | — |
| `project create` | — |
| `project add` | Cadastra uma pasta como projeto com o nome dela |
| `project set-root` | — |
| `project set-layout` | Diz onde ficam os repositórios e a documentação de um projeto dentro da raiz. Substitui o layout anterior |

### Dentro de `baak semantics`

| Comando | O que faz |
| --- | --- |
| `semantics status` | Situação da camada semântica |
| `semantics warm` | Pré-calcula os vetores dos documentos |

### Dentro de `baak query`

| Comando | O que faz |
| --- | --- |
| `query list` | Consultas salvas do projeto |
| `query show` | Uma consulta salva |
| `query save` | Salva uma consulta (o mesmo id a substitui, mantendo quem a criou) |
| `query run` | Calcula uma consulta salva sobre o grafo atual |
| `query remove` | Remove uma consulta salva |

### Dentro de `baak metrics`

| Comando | O que faz |
| --- | --- |
| `metrics list` | Lista o catálogo |
| `metrics add` | Declara uma métrica |

### Dentro de `baak canvas`

| Comando | O que faz |
| --- | --- |
| `canvas create` | Cria um canvas a partir de um documento DSL (JSON, nunca HTML) |
| `canvas update` | Aplica um patch a um canvas que ainda está na revisão esperada |
| `canvas show` | Um canvas, inteiro ou por seção; --revision lê uma revisão anterior |
| `canvas list` | Os canvases (por nó citado ou tag), com o resumo do índice do snapshot |
| `canvas texts` | Texto pesquisável de todo canvas (o corpus da busca do snapshot) |
| `canvas diff` | Diferença estrutural entre duas revisões de um canvas |
| `canvas search` | Busca léxica nos canvases |
| `canvas remove` | Remove um canvas (e os snapshots das revisões dele) que ainda está na revisão esperada |
| `canvas validate` | Valida um documento ou os canvases gravados (sai com 1 quando algum é inválido) |
| `canvas generate` | Gera blocos de canvas validados sem gravar |
| `canvas deep` | Progresso de uma coleta de documentação profunda |
| `canvas export` | Exporta um canvas ou uma seção como Markdown |
| `canvas verify` | Marca como desatualizados os canvases com fonte ou nó alterado e reposiciona blocos movidos |

### Dentro de `baak spec`

| Comando | O que faz |
| --- | --- |
| `spec list` | Lista as capacidades e os requisitos vigentes |
| `spec show` | A spec de uma capacidade, ou um requisito com rastreabilidade e histórico |

### Dentro de `baak change`

| Comando | O que faz |
| --- | --- |
| `change list` | Lista as Changes (revisão, progresso, apresentação, fase, conflitos bloqueantes) |
| `change create` | Cria uma Change (estado proposta) e o canvas dela a partir de um change.toon ou JSON |
| `change revise` | Publica uma nova revisão do contrato |
| `change show` | Lê a Change inteira, por seção ou por item |
| `change canvas` | O canvas publicado ou, com --resolved, o montado a partir do contrato, do estado e das specs |
| `change publish-canvas` | Publica ou regenera a apresentação da revisão |
| `change diff` | Diferenças semânticas entre revisões do contrato |
| `change validate` | O que falta para propor (sai com 1 quando não está pronta) |
| `change simulate` | Como as specs ficariam se a Change fosse concluída agora |
| `change conflicts` | Conflitos com a baseline e entre Changes ativas |
| `change conformance` | Matriz de rastreabilidade e conformidade: cenário para evidência |
| `change impact` | Relatório de impacto da revisão |
| `change drift` | Divergências entre as specs vigentes e as fontes delas (as specs nunca mudam) |
| `change propose` | Confere se contrato, classificação e canvas estão completos (toda Change aberta já está 'proposta') |
| `change approve` | Registra a aprovação HUMANA da revisão (só depois de um sim claro da pessoa); um registro, não um portão |
| `change confirm` | Registra que uma PESSOA confirmou uma suposição (decisão de origem suposicao); mantém a revisão e as provas |
| `change start` | Inicia a implementação: proposta → em-implementacao (dependências concluídas, nenhum conflito bloqueante) |
| `change task` | Progresso de uma tarefa |
| `change phase` | Define a fase de planejamento (não muda a revisão) |
| `change classify` | Muda o nível de uma tarefa antes da execução |
| `change evidence` | Registra a evidência de um cenário; --run executa o teste e registra o resultado |
| `change verify` | Registra a verificação de conformidade (aprovada só com toda tarefa feita e todo cenário comprovado); um registro, não um portão |
| `change archive` | Conclui a Change: em-implementacao → concluida, consolidando os deltas nas specs (uma transação; repetir não muda nada) |
| `change cancel` | Cancela a Change mantendo o histórico |
| `change rebase` | Move a Change para a baseline atual com resoluções explícitas |
| `change resolve` | Resolve um conflito entre Changes dizendo qual vem primeiro |
| `change open` | O endereço da Change (ou da lista) no app |

### Dentro de `baak orchestrate`

| Comando | O que faz |
| --- | --- |
| `orchestrate plan` | O que pode ser delegado agora neste harness |
| `orchestrate dispatch` | Abre a reserva de uma tarefa pronta e devolve o pacote de contexto |
| `orchestrate result` | Fim de uma tentativa |
| `orchestrate resume` | Marca os despachos vencidos para reconciliação; nada é redespachado |
| `orchestrate reconcile` | Fecha um despacho interrompido com o que foi observado no workspace |

### Dentro de `baak config`

| Comando | O que faz |
| --- | --- |
| `config open` | Abre o painel local no navegador (reaproveita o que responde, senão inicia um) |
| `config panel` | Serve o painel em loopback até ficar ocioso |
| `config show` | Perfis, política de escalonamento, paralelismo e ajustes por projeto |
| `config capabilities` | O que cada harness instalado suporta (provedores, modelos, esforços, delegação) |
| `config set` | Define o perfil de um papel |
| `config remove` | Remove o perfil de um papel |
| `config policy` | Política de escalonamento e paralelismo da orquestração |
| `config preview` | Mostra o que `apply` mudaria, arquivo por arquivo, sem gravar |
| `config apply` | Grava os agentes e comandos do harness (com backup) |
| `config revert` | Desfaz a última aplicação |
| `config recover` | Restaura uma aplicação interrompida |
| `config doctor` | Situação da configuração aplicada (sai com 1 se houver divergência) |

### Dentro de `baak task`

| Comando | O que faz |
| --- | --- |
| `task dossier` | Material para consolidar a tarefa: nós por tipo, candidatos a absorção, canvases e fontes (só leitura) |
| `task report` | Markdown pronto para um PR ou ticket (só leitura) |
| `task link` | Vincula ou desvincula nós, canvases e specs à tarefa (idempotente; todos os erros de uma vez) |
| `task close` | Fecha a tarefa: cria as sínteses e absorve os nós pedidos, de forma atômica |

### Dentro de `baak ui`

| Comando | O que faz |
| --- | --- |
| `ui detect` | Diz se a tarefa muda a apresentação visual (auditoria exigida ou não) |
| `ui open` | Abre o ciclo de uma tarefa visual |
| `ui audit` | Registra o relatório do Muse (aprovado, reprovado ou bloqueado) |
| `ui tests` | Marca o resultado dos testes técnicos |
| `ui close` | O portão: sai com 0 só com auditoria aprovada e testes passando |
| `ui show` | O estado do ciclo |
| `ui summary` | Payload para gravar o resultado no grafo (nós e canvas) |

### Dentro de `baak review`

| Comando | O que faz |
| --- | --- |
| `review configure` | Define o executor e os limites; só muda o que for informado |
| `review run` | Investiga uma rodada de cada projeto registrado |
| `review report` | Presta contas de cada item do passivo anotado quando a recuperação começou |
| `review status` | Mostra a configuração e a última rodada de cada projeto |
| `review pause` | Interrompe novas investigações até o `resume` |
| `review resume` | Volta a permitir investigações |
| `review schedule` | Instala o timer que executa `baak review run` (systemd, launchd ou o Agendador de Tarefas do Windows) |

### Dentro de `baak engineering-review`

| Comando | O que faz |
| --- | --- |
| `engineering-review create` | Cria uma revisão e captura o primeiro estado do Git |
| `engineering-review impact` | Mostra os fatos, requisitos e Changes que um diff toca, sem gravar uma revisão |
| `engineering-review list` | Lista revisões salvas e permite filtrar por Change, Spec ou nó do grafo |
| `engineering-review get` | Lê uma revisão salva e seus achados |
| `engineering-review context` | Lê as alterações capturadas e seu contexto no projeto |
| `engineering-review submit` | Registra observações como hipóteses ou informa uma tentativa interrompida |
| `engineering-review validate` | Registra a validação de um achado com evidências e uma tentativa de refutação |
| `engineering-review finish` | Encerra a revisão com um resumo opcional |
| `engineering-review rerun` | Captura uma nova execução da mesma revisão |
| `engineering-review propose` | Cria uma proposta de Change corretiva com os achados confirmados selecionados |

### Dentro de `baak accounts`

| Comando | O que faz |
| --- | --- |
| `accounts list` | Lista as contas e os papéis delas |
| `accounts add` | Adiciona uma pessoa e mostra uma senha gerada, exibida uma única vez |
| `accounts role` | Muda o que uma pessoa pode fazer. Vale na hora |
| `accounts password` | Define outra senha e encerra as sessões abertas da conta |
| `accounts remove` | Remove uma pessoa, que perde o acesso na hora |

## Ferramentas MCP

`baak mcp` oferece estas 92 ferramentas por stdio. Os agentes veem a descrição completa de cada uma, com os parâmetros.

### Conhecimento

| Ferramenta | O que faz |
| --- | --- |
| `baak_projects` | Projetos e padrão da sessão. linkedOnly retorna nomes e revisões do projeto padrão e de projetos relacionados autorizados. |
| `baak_context` | Fatos e relações ativos, alertas de quarentena e lacunas. failedAttempts traz o que já falhou em torno do pedido: leia antes de repetir. |
| `baak_review_queue` | Consulte a fila de revisão do projeto com causas, fontes, dependências e revisões. |
| `baak_review_acquire` | Adquira uma investigação para o id e a revisão retornados por baak_context ou baak_review_queue. |
| `baak_search` | Ordena nós e canvases (e, quando natures os lista, Trabalhos, Changes, requisitos e evidências; um id exato vem primeiro). |
| `baak_show` | Nó ou aresta (id from\|type\|to) completo: fontes, ciclo, proveniência e, no nó, relações. |
| `baak_neighbors` | Caminhos ativos até a profundidade 3. |
| `baak_references` | Quem cita um nó, canvas, Change, capacidade ou capacidade#requisito: canvases, requisitos, Changes, Trabalhos e evidências, cada um com o campo que cita (via). |
| `baak_pending` | Itens a revisar (vencidos) ou suspeitos, suspeitos primeiro; sem filtros, inclui no fim o que Changes concluídas deixaram para revisar (nature review, origin.change, reason, file). |
| `baak_stats` | Contagens por tipo, estado e domínio. |
| `baak_journal` | Escritas mais recentes. |
| `baak_about_file` | Nós, arestas e canvases que citam um arquivo ou diretório, com o estado atual de cada fonte (ok, moved, changed, removed, unavailable). |
| `baak_measurements` | Série de uma métrica por alvo. |
| `baak_changes` | O que mudou num período (padrão: últimos 7 dias): contagens por operação/tipo/domínio e os itens tocados. |
| `baak_session` | Auditoria do que uma sessão de agente escreveu (ou declarou como nada a registrar). |
| `baak_health` | Saúde, evidências, contradições, grupos emergentes e fila de revisão. |
| `baak_add_node` | Cria um nó. |
| `baak_update_node` | Atualiza um nó. |
| `baak_link` | Cria ou atualiza uma aresta de → para. |
| `baak_revalidate` | Registra uma revisão de um nó ou aresta: unchanged (consolida), changed (rebaixa; dependentes ficam suspeitos) ou invalid (obsoleto). |
| `baak_record` | Lote atômico, tudo ou nada: valida todas as operações e grava uma vez, ou retorna TODOS os erros com o caminho (operations[3].sources[0]). ops aceita create_node (com ref opcional '$name'), update_node, link, revalidate e os campos das ferramentas individuais; ids aceitam referências '$name'. |
| `baak_nothing_to_record` | Declara que esta sessão não deixou conhecimento novo (o grafo não muda). |
| `baak_metrics` | Catálogo de métricas de onde toda medição sai: 'list', ou 'add' para declarar uma (id em kebab-case, nome, unidade, direção). |
| `baak_measure` | Registra uma medição num nó: um número com uma métrica do catálogo, o nó medido ('target', padrão o próprio nó), a data ISO 'at', o ambiente e uma fonte. |
| `baak_merge` | Funde uma duplicata no nó mantido: as relações mudam de dono (duplicatas se fundem), apelidos, tags e fontes se unem, e o nó absorvido fica obsoleto com uma aresta 'replaces'. |
| `baak_retype` | Muda o tipo de uma relação mantendo o ciclo de vida e o histórico (o id da aresta segue o novo tipo). |
| `baak_synonyms` | Grupos de sinônimos usados pela busca: list, add (2 a 12 termos de uma palavra) ou remove (o grupo que contém group[0]). |
| `baak_maintenance` | Manutenção mecânica: renova o prazo do que venceu e só cita fontes locais intactas (não é revisão: até 90 dias depois da última), grava os estados vencidos, verifica as fontes locais (alteradas/removidas → suspeito, linhas movidas atualizadas), valida e marca como desatualizados os canvases (fonte ou nó alterado, nó removido ou fundido). |
| `baak_drift` | Divergências entre as specs vigentes e as fontes ligadas a elas (só relata; as specs nunca mudam). |
| `baak_useful` | Avalia um item (nó, aresta ou canvas) que você leu: 'useful', 'useless' ou 'misleading', com o motivo (até 280 caracteres). |
| `baak_extract` | Roda a extração estrutural configurada no schema (`extraction`): lê o código dos repositórios e cria ou atualiza os nós de endpoints, tabelas e eventos, liga o serviço dono, relocaliza fontes que se moveram e marca como obsoleto (ou suspeito, se houver incerteza) o que sumiu. |

### Canvas

| Ferramenta | O que faz |
| --- | --- |
| `canvas_list` | Canvases filtrados por nó citado e tags. |
| `canvas_get` | Um canvas ou só as seções pedidas; 'revision' lê uma revisão anterior. |
| `canvas_validate` | Valida um documento de canvas sem gravar: os erros trazem code, path e hint; os avisos voltam junto. |
| `canvas_create` | Cria um canvas a partir da DSL JSON (nunca HTML/CSS/JS), ligado aos nós do grafo em 'nodes'. |
| `canvas_update` | Aplica um patch aos campos de topo de um canvas (cada um substituído inteiro; null remove) se ele ainda estiver em 'revision'. |
| `canvas_remove` | Remove um canvas (e os snapshots das revisões dele) se ele ainda estiver em 'revision'. |
| `canvas_diff` | Diferença estrutural entre duas revisões de um canvas (padrão: anterior → atual). |
| `canvas_open` | URL do canvas no visualizador local, já na seção ('section') ou em foco ('focus', uma seção por vez). |
| `canvas_search` | Busca léxica nos canvases. |
| `canvas_generate` | Gera blocos de canvas validados sem gravar. |
| `canvas_deep` | Andamento de uma coleção de documentação profunda: páginas, etapas, cobertura, achados em aberto e o que bloqueia a revisão. |
| `canvas_export` | Exporta um canvas ou uma seção como Markdown. |

### Changes

| Ferramenta | O que faz |
| --- | --- |
| `baak_change_list` | Changes com revisão, progresso, apresentação, fase e conflitos bloqueantes; 'state' (um estado ou uma lista) filtra. |
| `baak_change_get` | Lê uma Change inteira (compacta), por 'sections' (motivacao, objetivo, escopo, naoObjetivos, design, dependencias, decisoes, deltas, tarefas, estado, progresso, aprovacao, verificacao, consolidacao, evidencias, efeitos, historico) ou por 'items' (delta:&lt;id>, requisito:&lt;cap>#&lt;req>, cenario:&lt;cap>#&lt;req>#&lt;scn>, tarefa:&lt;id>, decisao:&lt;id>); 'revision' lê o histórico; 'format' toon devolve TOON. |
| `baak_change_create` | Cria uma Change (estado proposta) e o canvas dela. |
| `baak_change_revise` | Publica uma nova revisão do contrato a partir da atual (uma revisão vencida devolve a diferença). |
| `baak_change_canvas` | Canvas publicado (referências) ou, com resolved=true, o conteúdo vindo do contrato, do estado e das specs. |
| `baak_change_publish_canvas` | Publica a apresentação da revisão atual: uma 'narrative' (blocos explicativos), um 'canvas' próprio ou nada, para regenerar. |
| `baak_change_diff` | Diferenças semânticas entre revisões de uma Change (padrão: anterior → atual). |
| `baak_change_validate` | O que falta no contrato e na apresentação: problemas com caminhos, conflitos e canvas. |
| `baak_change_simulate` | Como as specs ficariam se a Change fosse concluída agora (não grava nada). |
| `baak_change_impact` | Impacto da revisão: entidades com caminho e grau (direto, transitivo, inferido, desconhecido), arquivos e lacunas. |
| `baak_change_conflicts` | Conflitos com a baseline e entre Changes ativas; 'bloqueia' impede de seguir. |
| `baak_change_resolve` | Resolve um conflito entre Changes dizendo qual vem primeiro (com justificativa e responsável). |
| `baak_change_rebase` | Rebase explícito: resolutions = {delta: {acao: manter\|substituir\|descartar, justificativa, delta?}} para cada delta divergente. |
| `baak_change_propose` | Confere se contrato, classificação e canvas estão completos. |
| `baak_change_approve` | Registra a aprovação HUMANA da revisão, obtida na conversa. |
| `baak_change_confirm` | Registra que uma PESSOA confirmou uma decisão de origem suposicao, obtida na conversa; o agente não confirma. |
| `baak_change_start` | Inicia a implementação (apply): proposta → em-implementacao. |
| `baak_change_task` | Progresso de uma tarefa (mantém a revisão). |
| `baak_change_classify` | Muda o nível de uma tarefa antes da execução, com um motivo; um nível escolhido pelo usuário só muda com approvedBy e confirmation. |
| `baak_change_evidence` | Registra a evidência de um cenário para a revisão atual. |
| `baak_change_verify` | Avalia a matriz de conformidade e registra a verificação (aprovada só com toda tarefa feita e todo cenário comprovado). |
| `baak_change_archive` | Conclui a Change: em-implementacao → concluida, consolidando os deltas nas specs (uma transação); repetir não muda nada. |
| `baak_change_cancel` | Cancela a Change mantendo o histórico (motivo obrigatório). |
| `baak_change_phase` | Define (ou remove, com null) a fase de planejamento {id: F&lt;n>, nome?}; mantém a revisão e a aprovação. |
| `baak_change_conformance` | Matriz de rastreabilidade e conformidade da revisão atual. |
| `baak_change_open` | Garante o visualizador local e devolve a URL da Change (antes/depois, cenários, tarefas, impacto e evidências); sem 'id', a da lista de Changes. |

### Specs

| Ferramenta | O que faz |
| --- | --- |
| `baak_spec_list` | Capacidades vigentes (specs) com propósito, requisitos e quem detém a autoridade. |
| `baak_spec_get` | A spec de uma capacidade ou, com 'requirement', um requisito com rastreabilidade e histórico; 'format' toon devolve o texto TOON. |

### Revisão de engenharia

| Ferramenta | O que faz |
| --- | --- |
| `baak_engineering_review_create` | Captura alterações locais do Git e contexto do projeto em uma revisão de engenharia persistente. |
| `baak_engineering_review_list` | Lista revisões de engenharia salvas. |
| `baak_engineering_review_get` | Lê uma revisão de engenharia salva com seus achados, decisões e histórico de execuções. |
| `baak_engineering_review_context` | Lê o diff do Git capturado e o contexto do grafo, das Specs e das Changes. |
| `baak_engineering_review_submit` | Registra achados como hipóteses, um resultado sem achados ou o motivo da falha da execução. |
| `baak_engineering_review_validate` | Registra uma validação com evidências e uma tentativa de refutar o achado. |
| `baak_engineering_review_finish` | Encerra a revisão com um resumo opcional e preserva seu histórico. |
| `baak_engineering_review_rerun` | Captura uma nova execução da revisão salva e preserva as execuções anteriores. |
| `baak_engineering_review_propose` | Cria uma proposta de Change corretiva para os achados confirmados escolhidos pela pessoa. |

### Orquestração

| Ferramenta | O que faz |
| --- | --- |
| `baak_orchestrate_plan` | Tarefas prontas para delegar neste harness (DAG, escopo, paralelismo e perfil) e por que as outras estão bloqueadas. |
| `baak_orchestrate_dispatch` | Abre a reserva de uma tarefa pronta e devolve o pacote de contexto e como delegar. |
| `baak_orchestrate_result` | Fim de uma tentativa: result, cause, evidence, summary e effectiveConfiguration {modelo, esforco, fonte} SÓ a partir de metadados que o harness mostrou (sessão, uso por modelo); o perfil pedido ou o autorrelato do agente não valem: envie null nesse caso. |
| `baak_orchestrate_resume` | Retomada: marca os despachos vencidos (ou, com assume=true, os de outras sessões) para reconciliação. |
| `baak_orchestrate_reconcile` | Fecha um despacho interrompido com o que você observou no workspace. |

### Trabalhos

| Ferramenta | O que faz |
| --- | --- |
| `baak_task_dossier` | Tudo o que uma tarefa reuniu: nós, relações, canvases, specs, fechamento. |
| `baak_task_link` | Vincula nós, canvases, specs e Changes existentes a uma tarefa (mostrada como Trabalho) e desvincula os que estão em remove. |
| `baak_task_report` | Dados e Markdown da tarefa nos projetos selecionados. |
| `baak_task_close` | Fecha uma tarefa: cria sínteses (decisão/fluxo/conceito) e absorve nelas os nós de pesquisa/conceito (consolidatedInto), marcando-os como extraídos. |
| `baak_tasks` | Índice de tarefas nos projetos selecionados. |

### Configuração

| Ferramenta | O que faz |
| --- | --- |
| `baak_config_show` | Perfis por harness (com origem global ou do projeto), política de escalonamento e paralelismo. |
| `baak_config_open` | baak:config — abre o painel local (loopback) de modelos e esforços por harness e devolve a URL. |

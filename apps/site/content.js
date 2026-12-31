export function content(t) {
  const workflow = [
    [
      t("What does the Spec require?", "O que a Spec exige?"),
      t(
        "The Spec defines expected behavior. In the shop, retrying a payment for an existing order must return the original charge.",
        "A Spec define o comportamento esperado. Na loja, repetir um pagamento para o mesmo pedido deve devolver a cobrança original.",
      ),
    ],
    [
      t("What goes into a Change?", "O que entra na Change?"),
      t(
        "A Change records the proposed revision, decisions, scenarios and tasks. Developers follow the work in the browser. Coding agents read and update the same records through the CLI or MCP.",
        "A Change registra a revisão proposta, as decisões, os cenários e as tarefas. A equipe acompanha o trabalho no navegador. Agentes de código consultam e atualizam os mesmos registros pela CLI ou pelo MCP.",
      ),
    ],
    [
      t("What did the tests prove?", "O que os testes provaram?"),
      t(
        "Both payment scenarios passed on the tested revision. Neither test checks the time limit. The team still needs to decide which window applies and test that boundary.",
        "Os dois cenários de cobrança passaram na revisão testada. Nenhum verifica o prazo em horas. A equipe ainda precisa decidir qual prazo vale e testar esse limite.",
      ),
    ],
  ];
  const faq = [
    [
      t("What is Baak?", "O que é o Baak?"),
      t(
        "Baak is an open-source engineering knowledge platform. Teams connect rules and decisions to code, specify changes and check the evidence for each scenario.",
        "O Baak é uma plataforma de código aberto para organizar o conhecimento de engenharia. Equipes ligam regras e decisões ao código e verificam mudanças por cenário.",
      ),
    ],
    [
      t(
        "Can I use Baak without a coding agent?",
        "Posso usar o Baak sem um agente de código?",
      ),
      t(
        "Yes. Explore dependencies in the graph, inspect sources and build a walkthrough in Canvas. If you connect an agent later, it can work with the same project records.",
        "Sim. Você pode investigar dependências no grafo, consultar as fontes e criar uma explicação no Canvas. Se conectar um agente depois, ele pode trabalhar com os mesmos registros do projeto.",
      ),
    ],
    [
      t(
        "How does Baak detect stale knowledge?",
        "Como o Baak detecta informações desatualizadas?",
      ),
      t(
        "When a linked source changes, Baak flags the fact for review. The agent sees the affected source under “attention” and can check whether the rule still holds.",
        "Quando uma fonte vinculada muda, o Baak sinaliza o fato para revisão. O agente vê a fonte afetada em “attention” e pode verificar se a regra ainda vale.",
      ),
    ],
    [
      t(
        "Which coding agents can use Baak?",
        "Quais agentes funcionam com o Baak?",
      ),
      t(
        "Claude Code, Codex, OpenCode and Cursor have dedicated integrations. Other Model Context Protocol (MCP) clients can launch baak mcp over stdio.",
        "Claude Code, Codex, OpenCode e Cursor têm integrações próprias. Outros clientes do Model Context Protocol (MCP) podem executar baak mcp via stdio.",
      ),
    ],
    [
      t(
        "Does my code stay on my machine?",
        "Meu código fica na minha máquina?",
      ),
      t(
        "By default, Baak runs locally and stores project knowledge in SQLite. Remote databases, external embeddings and network access are optional. Your agent has its own data policy.",
        "Por padrão, o Baak roda localmente e grava o conhecimento em SQLite. Banco remoto, embeddings externos e acesso pela rede são opcionais. Seu agente segue a própria política de dados.",
      ),
    ],
    [
      t("Is Baak free?", "O Baak é gratuito?"),
      t(
        "Yes. Baak is free under the MIT license. Install it on Linux, Windows or macOS and create a local account to protect the viewer.",
        "Sim. O Baak é gratuito e usa a licença MIT. Instale no Linux, Windows ou macOS e crie uma conta local para proteger o painel.",
      ),
    ],
  ];
  const posts = [
    {
      slug: "mcp",
      title: t(
        "How to share project memory across coding agents with MCP",
        "Como compartilhar a memória do projeto entre agentes com MCP",
      ),
      intro: t(
        "Connect both agents to Baak and open the same project. Each session can retrieve facts recorded by the other agent, including the files behind them.",
        "Conecte os dois agentes ao Baak e abra o mesmo projeto. Cada sessão pode recuperar fatos registrados pelo outro agente e os arquivos que os sustentam.",
      ),
      steps: [
        [
          t("Check the configuration", "Confira a configuração"),
          t(
            "Choose the project folder in Baak. Run the preview below to inspect which files would change. Run the second command to apply the integration. In Codex, approve the hooks in /hooks.",
            "Escolha a pasta do projeto no Baak. O primeiro comando mostra os arquivos que seriam alterados. O segundo aplica a integração. No Codex, aprove os hooks em /hooks.",
          ),
          "baak install --dry-run\nbaak install",
        ],
        [
          t("Try a handoff", "Teste a troca de agente"),
          t(
            "In the sample shop, ask one agent to find where the payment key comes from and record the decision with its source. Start a fresh session with another agent and ask what prevents a duplicate charge.",
            "Na loja de exemplo, peça a um agente para localizar a origem da chave de pagamento e registrar a decisão com a fonte. Abra uma sessão com outro agente e pergunte o que evita uma cobrança duplicada.",
          ),
        ],
        [
          t("Check what was shared", "Confira o que ficou salvo"),
          t(
            "Run this in the shop directory. Look for the order ID decision and its source. If it is missing, check the active project and whether the first agent saved the fact.",
            "Execute na pasta da loja. Procure a decisão sobre o ID do pedido e sua fonte. Se ela faltar, confira o projeto ativo e se o primeiro agente gravou o fato.",
          ),
          'baak context "retry a payment"',
        ],
      ],
      source: "quickstart",
    },
    {
      slug: "context",
      title: t(
        "Can you still trust a rule after the code changes?",
        "Uma regra continua válida depois que o código muda?",
      ),
      intro: t(
        "A changed source is a reason to review a rule. In the sample shop, Baak separates a payment rule awaiting review from the decision that still has a valid source.",
        "Uma mudança na fonte pede uma revisão da regra. Na loja de exemplo, o Baak separa a regra de cobrança pendente da decisão que ainda tem fonte válida.",
      ),
      steps: [
        [
          t("Trace the decision", "Rastreie a decisão"),
          t(
            "The shop uses the order ID as its idempotency key. A browser reload can erase a temporary key, but the order survives. The decision points to docs/decisions/payments.md.",
            "A loja usa o ID do pedido como chave de idempotência. Recarregar o navegador pode apagar uma chave temporária, mas o pedido permanece. A decisão aponta para docs/decisions/payments.md.",
          ),
          'baak context "retry a payment"',
        ],
        [
          t("Read attention first", "Leia attention primeiro"),
          t(
            "The sample output flags services/payments/charge.py. Inspect the change. A renamed variable and a new key on each retry both alter the file, but only the latter threatens this guarantee.",
            "A saída de exemplo sinaliza services/payments/charge.py. Examine a alteração. Renomear uma variável ou gerar outra chave a cada tentativa muda o arquivo, mas só a segunda opção ameaça essa garantia.",
          ),
        ],
        [
          t("Test the retry", "Teste a nova tentativa"),
          t(
            "Simulate a lost response after a successful payment. Retry the same order and count the charges. Record the command, output and revision with the scenario so reviewers can reproduce it.",
            "Simule a perda da resposta após um pagamento aprovado. Repita o mesmo pedido e conte as cobranças. Registre o comando, a saída e a revisão no cenário para que outra pessoa possa repetir o teste.",
          ),
        ],
      ],
      source: "README",
    },
  ];
  posts.reverse();
  return { faq, posts, workflow };
}

export function chapters(t) {
  return [
    [t("System", "Sistema")],
    [
      t("Graph", "Grafo"),
      t(
        "Two clicks. <em>Two charges?</em>",
        "Dois cliques. <em>Duas cobranças?</em>",
      ),
      t(
        "In the sample shop, a customer clicks Pay twice. Follow checkout through the graph to POST /payments and the decision behind it. The order ID identifies both attempts.",
        "Na loja de exemplo, alguém clica duas vezes em Pagar. Siga o checkout no grafo até POST /payments e encontre a decisão que liga as duas tentativas ao ID do pedido.",
      ),
      1,
    ],
    [
      t("Sources", "Fontes"),
      t("Does the rule <em>still hold?</em>", "A regra <em>ainda vale?</em>"),
      t(
        "The rule says 24 hours. Someone changed a value in charge.py to 72. Baak flags the rule for review so your team can compare the source with the expected behavior.",
        "A regra fala em 24 horas. Alguém mudou um valor em charge.py para 72. O Baak sinaliza a regra para a equipe comparar o código com o comportamento esperado.",
      ),
      0,
    ],
    [
      t("Canvas", "Canvas"),
      t(
        "Follow the <em>payment.</em>",
        "Siga o caminho <em>do pagamento.</em>",
      ),
      t(
        "Walk through the code in Canvas. A known order gets its original charge back. Only a new order reaches the payment processor. Each step links to the graph or the source.",
        "No Canvas, explique o fluxo passo a passo. Se o pedido já tem uma cobrança, o código a devolve. Só um pedido novo chega à operadora. Abra a fonte para ver a decisão em ação.",
      ),
      3,
    ],
    [
      t("Evidence", "Evidências"),
      t("One rule. <em>Two tests.</em>", "Uma regra. <em>Dois testes.</em>"),
      t(
        "The Change records both scenarios. A retry must reuse the charge. A new order must get its own. Check each test result against the revision it covered.",
        "A Change registra os dois cenários. Uma nova tentativa deve reutilizar a cobrança. Outro pedido deve gerar a sua. Confira o resultado de cada teste na revisão em que ele rodou.",
      ),
      4,
    ],
  ];
}

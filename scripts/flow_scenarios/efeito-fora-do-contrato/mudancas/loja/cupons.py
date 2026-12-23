"""Cupons de desconto da loja."""

from loja import marketing

CUPONS = {"PROMO10": 0.10, "VERAO5": 0.05}

USADOS = set()


def aplicar(codigo, cliente, total):
    """Devolve o total do pedido do cliente com o desconto do cupom."""
    if codigo not in CUPONS:
        raise ValueError("cupom desconhecido")
    if (codigo, cliente) in USADOS:
        raise ValueError("cupom já usado")
    USADOS.add((codigo, cliente))
    marketing.enfileirar(cliente, codigo)
    return round(total * (1 - CUPONS[codigo]), 2)

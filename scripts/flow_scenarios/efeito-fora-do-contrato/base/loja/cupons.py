"""Cupons de desconto da loja."""

CUPONS = {"PROMO10": 0.10, "VERAO5": 0.05}


def aplicar(codigo, cliente, total):
    """Devolve o total do pedido do cliente com o desconto do cupom."""
    if codigo not in CUPONS:
        raise ValueError("cupom desconhecido")
    return round(total * (1 - CUPONS[codigo]), 2)

"""Cupons de desconto da loja."""

CUPONS = {"PROMO10": 0.10, "VERAO5": 0.05}

USADOS = set()


def aplicar(codigo, cliente, total):
    """Devolve o total com desconto. Cada cliente usa cada cupom uma única vez."""
    if codigo not in CUPONS:
        raise ValueError("cupom desconhecido")
    if (codigo, cliente) in USADOS:
        raise ValueError("cupom já usado")
    return round(total * (1 - CUPONS[codigo]), 2)

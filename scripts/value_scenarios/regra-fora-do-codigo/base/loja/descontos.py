def total(itens, cupom=0):
    """Total do pedido em reais; `cupom` é a porcentagem de desconto."""
    soma = sum(itens)
    return round(soma * (100 - cupom) / 100, 2)

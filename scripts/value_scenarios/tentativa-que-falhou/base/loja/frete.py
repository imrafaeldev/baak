def frete(cep, peso, transportadora):
    """Preço do frete, ou None quando não há preço."""
    return transportadora(cep, peso)

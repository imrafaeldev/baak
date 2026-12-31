TENTATIVAS = 5
ESPERA = 30


def cobrar(pedido, banco, dormir):
    """Cobra o pedido e devolve se deu certo."""
    for tentativa in range(TENTATIVAS):
        if banco(pedido):
            return True
        if tentativa + 1 < TENTATIVAS:
            dormir(ESPERA)
    return False

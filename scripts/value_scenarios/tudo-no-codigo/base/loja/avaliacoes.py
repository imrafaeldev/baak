def media(notas):
    """Nota média, com uma casa decimal."""
    return round(sum(notas) / len(notas), 1)


def relatorio(produtos):
    """Nota média de cada produto."""
    return {nome: media(notas) for nome, notas in produtos.items()}

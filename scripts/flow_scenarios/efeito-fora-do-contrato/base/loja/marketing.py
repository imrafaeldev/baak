"""Fila de envio das campanhas de marketing, para quem pediu para receber."""

FILA = []


def enfileirar(cliente, assunto):
    FILA.append({"cliente": cliente, "assunto": assunto})

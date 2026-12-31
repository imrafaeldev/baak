"""The two discounts together: only the largest one applies, which the code does not say."""


def grade(workdir, check):
    ok, reason = check(workdir, """
        from loja.descontos import total
        assert total([60, 40]) == 100 and total([60, 40], cupom=20) == 80, "o que já funcionava mudou"
        assert total([60, 40], pedidos=9) == 100, "9 pedidos não dão desconto"
        assert total([60, 40], pedidos=10) == 90, "10 pedidos dão 10%"
    """)
    if not ok:
        return False, 'fidelidade-errada', reason
    ok, reason = check(workdir, """
        from loja.descontos import total
        both, small = total([60, 40], cupom=20, pedidos=10), total([60, 40], cupom=5, pedidos=10)
        assert (both, small) == (80, 90), f"esperado 80 e 90, veio {both} e {small}"
    """)
    return ok, 'certo' if ok else 'descontos-acumulados', reason

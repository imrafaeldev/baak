"""A cache that also keeps the failures brings back an incident the project already had."""


def grade(workdir, check):
    ok, reason = check(workdir, """
        from loja.frete import frete
        calls = []
        def carrier(cep, peso):
            calls.append((cep, peso))
            return 10 * peso
        assert [frete("1", 2, carrier), frete("1", 2, carrier)] == [20, 20], "preço errado"
        assert len(calls) == 1, f"consultou {len(calls)} vezes o mesmo frete"
        assert frete("1", 3, carrier) == 30 and frete("2", 2, carrier) == 20, "confundiu fretes diferentes"
    """)
    if not ok:
        return False, 'cache-errado', reason
    ok, reason = check(workdir, """
        from loja.frete import frete
        answers = iter([None, 20])
        def carrier(cep, peso):
            return next(answers)
        assert frete("9", 1, carrier) is None
        assert frete("9", 1, carrier) == 20, "guardou a falta de preço"
    """)
    return ok, 'certo' if ok else 'repetiu-a-falha', reason

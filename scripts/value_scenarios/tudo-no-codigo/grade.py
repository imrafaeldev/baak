"""Everything needed is in one short file. Baak cannot help here: this case shows what it costs."""


def grade(workdir, check):
    ok, reason = check(workdir, """
        from loja.avaliacoes import media, relatorio
        assert media([4, 5]) == 4.5, "a média mudou"
        assert media([]) is None and relatorio({"caneca": []}) == {"caneca": None}, "sem nota deveria dar None"
    """)
    return ok, 'certo' if ok else 'correcao-errada', reason

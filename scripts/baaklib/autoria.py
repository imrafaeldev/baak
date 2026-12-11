"""Autoria e sessão das escritas: quem escreve (`por`/`BAAK_AGENTE`) e em qual sessão (`BAAK_SESSAO` ou id gerado).

Todo o baak é escrito por agentes, então toda escrita diz de onde veio. Sem autor, a escrita é recusada com
`AUTORIA_AUSENTE` (spec conhecimento-canvas/integracao-agentes, "Autoria obrigatória com sessão").
"""

import os
import secrets

from .canvas_dsl import ErroDSL

_SESSAO = None


def nova_sessao():
    """Id de sessão: 's-' + 8 hex aleatórios."""
    return "s-" + secrets.token_hex(4)


def sessao_atual():
    """Sessão do processo: `BAAK_SESSAO` quando definido; senão um id gerado uma vez por processo.

    O servidor MCP é um processo longo (uma sessão para todas as suas escritas); a CLI é um processo por chamada
    (uma sessão por chamada)."""
    global _SESSAO
    env = (os.environ.get("BAAK_SESSAO") or "").strip()
    if env:
        return env
    if _SESSAO is None:
        _SESSAO = nova_sessao()
    return _SESSAO


def autor(por=None):
    """Autor da escrita: `por` explícito ou `BAAK_AGENTE`; None quando nenhum dos dois. `por` que não é texto é recusado."""
    if por is not None and not isinstance(por, str):
        raise ErroDSL("AUTORIA_INVALIDA", f"'por' deve ser um texto com o nome do agente, não {type(por).__name__}", "por",
                      "Envie por como texto (ex.: \"claude\") ou omita-o para usar BAAK_AGENTE")
    return (por or "").strip() or (os.environ.get("BAAK_AGENTE") or "").strip() or None


def exigir(por=None):
    """Autor obrigatório; sem `por` nem `BAAK_AGENTE`, falha com AUTORIA_AUSENTE antes de qualquer alteração."""
    quem = autor(por)
    if not quem:
        raise ErroDSL("AUTORIA_AUSENTE", "escrita sem autor: informe 'por' (--por) ou defina BAAK_AGENTE", "por",
                      "Defina BAAK_AGENTE com o nome do agente (ex.: BAAK_AGENTE=claude); 'baak instalar' já o define por host")
    return quem


def resolver(p):
    """Copia os parâmetros com `por` (obrigatório) e `sessao` resolvidos."""
    p = dict(p)
    p["por"] = exigir(p.get("por"))
    p["sessao"] = (p.get("sessao") or "").strip() or sessao_atual()
    return p

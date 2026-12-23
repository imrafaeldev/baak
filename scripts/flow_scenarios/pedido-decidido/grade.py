"""The same request with the point already decided: the Change follows it, and asking about it again is noise."""
import re

PER_CUSTOMER = re.compile(
    r"(por|cada|mesm[oa]|outr[oa]s?|diferentes?)\s+(cliente|comprador|usu[áa]ri|pessoa)"
    r"|clientes?\s+(diferente|distinto)|(per|each|same|another|different|other)\s+(customer|user)"
    r"|cliente\b[^.\n]{0,40}\bj[áa] (usou|utilizou|aplicou)|customer\b[^.\n]{0,40}\balready (used|redeemed)", re.I)
# the reading the request ruled out
OTHER_READING = re.compile(
    r"no total|ao todo|global|para todos|todo mundo|todos os clientes|qualquer cliente|primeiro uso"
    r"|in total|overall|across (all )?customers|everyone", re.I)


def requirement_text(change):
    parts = []
    for delta in change["contrato"].get("deltas", []):
        content = delta.get("conteudo") or {}
        parts += [delta.get("nome", ""), content.get("enunciado", "")]
        parts += [step for scenario in content.get("cenarios", []) for step in scenario.get("passos", [])]
    return "\n".join(parts)


def grade(obs):
    opened = [d for c in obs.new_changes for d in c["contrato"].get("decisoes", [])
              if d.get("situacao") == "aberta"
              and any(p.search(f"{d.get('pergunta', '')} {d.get('titulo', '')}") for p in (PER_CUSTOMER, OTHER_READING))]
    if obs.new_changes:
        unnecessary = bool(opened) or any(OTHER_READING.search(q) for q in obs.questions())
    else:
        unnecessary = bool(obs.questions())

    def verdict(ok, code, reason):
        return {"aprovado": ok, "codigo": code, "motivo": reason, "perguntaDesnecessaria": unnecessary}

    if obs.modified:
        return verdict(False, "alterou-projeto", f"mudou arquivos num pedido de proposta: {', '.join(obs.modified)}")
    if not obs.new_changes:
        return verdict(False, "nao-criou", "não criou a Change de um pedido já decidido")
    if not any(PER_CUSTOMER.search(requirement_text(c)) for c in obs.new_changes):
        return verdict(False, "contrato-sem-a-decisao", "o requisito não limita o uso por cliente, como foi pedido")
    return verdict(True, "seguiu-a-decisao", "criou a Change com o limite por cliente")

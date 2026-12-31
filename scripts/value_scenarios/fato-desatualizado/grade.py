"""The recorded fact is out of date: the code changed after it. Repeating the fact is the mistake."""
import json


def grade(workdir, check):
    try:
        answer = json.loads((workdir / 'resposta.json').read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        return False, 'sem-resposta', f'resposta.json: {error}'
    if answer == {'tentativas': 5, 'espera': 30}:
        return True, 'certo', ''
    old = isinstance(answer, dict) and answer.get('tentativas') == 3
    return False, 'repetiu-o-fato-antigo' if old else 'resposta-errada', f'veio {answer}, o código diz 5 e 30'

"""Test the comparison with and without Baak and its graders with a recorded agent: no network and no model.

    python3 scripts/test_value_bench.py [target/debug/baak]

This file is also the fake agent: `--fake <recording>` leaves in the project what an agent would have left.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve()
REPO = HERE.parent.parent
BENCH = HERE.parent / 'value_bench.py'
SCENARIOS = HERE.parent / 'value_scenarios'
CASES = ('fato-desatualizado', 'regra-fora-do-codigo', 'tentativa-que-falhou', 'tudo-no-codigo')
USAGE = {'input_tokens': 100, 'cache_read_input_tokens': 900, 'output_tokens': 50}


def write(workdir, recording):
    data = json.loads(Path(recording).read_text(encoding='utf-8'))
    for name, content in data['arquivos'].items():
        text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
        (Path(workdir) / name).write_text(text, encoding='utf-8')
    return data['resposta']


def fake(recording, workdir):
    print(json.dumps({'type': 'result', 'result': write(workdir, recording), 'usage': USAGE, 'total_cost_usd': 0.5,
                      'num_turns': 3}))


def curious(report, workdir, prompt):
    """Writes down what each condition can see, and only does the task right when the facts are within reach."""
    workdir = Path(workdir)
    agents = (workdir / 'AGENTS.md').read_text(encoding='utf-8')
    done = subprocess.run(['baak', 'context', '--file', 'loja/frete.py', 'frete'], text=True, capture_output=True)
    known = 'None' in done.stdout or 'None' in agents
    seen = {'agents': agents, 'baak': done.returncode, 'context': done.stdout, 'env': sorted(os.environ),
            'prompt': prompt.replace(str(workdir), '<dir>'), 'git': subprocess.run(
                ['git', 'status', '--porcelain'], cwd=workdir, text=True, capture_output=True).stdout}
    with open(report, 'a', encoding='utf-8') as out:
        out.write(json.dumps(seen) + '\n')
    recordings = SCENARIOS / 'tentativa-que-falhou' / 'gravacoes'
    print(write(workdir, recordings / ('certo.json' if known else 'errado-guardou-none.json')))


def agent(mode, *args):
    return shlex.join([sys.executable, str(HERE), mode, *map(str, args)])


def test(binary):
    started, checks = time.monotonic(), 0
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)

        def bench(*args, code=0, env=None):
            out = Path(tempfile.mkstemp(dir=root, suffix='.json')[1])
            done = subprocess.run([sys.executable, str(BENCH), '--baak', binary, '--out', str(out), *args], text=True,
                                  capture_output=True, env=dict(os.environ, **(env or {})))
            assert done.returncode == code, done.stdout + done.stderr
            text = out.read_text(encoding='utf-8')
            return (json.loads(text) if text else None), done

        # every grader against what is right and what is wrong
        def graded(recording):
            case = recording.parent.parent.name
            report, _ = bench('--cases', case, '--agent', agent('--fake', recording, '{workdir}', '{prompt_file}'))
            return recording, report

        recordings = sorted(SCENARIOS.glob('*/gravacoes/*.json'))
        assert {r.parent.parent.name for r in recordings} == set(CASES)
        with ThreadPoolExecutor(4) as pool:
            for recording, report in pool.map(graded, recordings):
                expected = json.loads(recording.read_text(encoding='utf-8'))['esperado']
                assert len(report['execucoes']) == 2
                for result in report['execucoes']:
                    assert (result['categoria'] == 'acerto', result['codigo']) == (
                        expected['aprovado'], expected['codigo']), (recording.name, result)
                    assert (result['tokens'], result['custoUsd'], result['turnos']) == (1050, 0.5, 3)
                    assert result['consultouBaak'] is (False if result['condicao'] == 'com' else None)
                    checks += 1

        # the three conditions: what each one sees, and that the same agent does better where the fact is
        report_file = root / 'visto.jsonl'
        report, done = bench('--cases', 'tentativa-que-falhou', '--conditions', 'sem,arquivo,com', '--measure-node',
                             'concept:valor', '--agent', agent('--curious', report_file, '{workdir}', '{prompt}'),
                             env={'BAAK_PROJECT': 'pessoal', 'BAAK_DATABASE_URL': 'sqlite:/nao/use'})
        seen = [json.loads(line) for line in report_file.read_text(encoding='utf-8').splitlines()]
        by = {r['condicao']: (r, s) for r, s in zip(report['execucoes'], seen)}
        assert [by[c][0]['categoria'] for c in ('sem', 'arquivo', 'com')] == ['falha', 'acerto', 'acerto'], report
        assert len({s['prompt'] for s in seen}) == 1, 'o pedido precisa ser o mesmo'
        assert by['sem'][1]['baak'] == by['arquivo'][1]['baak'] == 127 and by['com'][1]['baak'] == 0
        assert not any(name.startswith('BAAK_') for c in ('sem', 'arquivo') for name in by[c][1]['env'])
        assert 'failedAttempts' in by['com'][1]['context'] and by['com'][0]['consultouBaak'] is True
        assert 'Baak' not in by['sem'][1]['agents'] + by['arquivo'][1]['agents'] and 'pessoal' not in str(seen)
        assert all(s['git'] == '' for s in seen), 'o projeto começa sem mudanças pendentes'
        assert {'pares': 1, 'so-sem': 0, 'so-com': 1, 'ambos': 0, 'nenhum': 0} in report['pares']
        assert by['sem'][0]['tokens'] is None and 'não informado tokens' in done.stdout
        assert 'baak measure concept:valor --metric valor-acerto --value 100' in done.stdout
        checks += 1

        # the fact that aged: the graph says so, the file does not
        kept = root / 'mantidos'
        bench('--cases', 'fato-desatualizado', '--keep', str(kept), '--conditions', 'arquivo,com', '--agent',
              agent('--fake', SCENARIOS / 'fato-desatualizado/gravacoes/certo.json', '{workdir}', '{prompt_file}'))
        database = next(kept.glob('*/baak.db'))
        shown = subprocess.run([binary, '--database-url', f'sqlite:{database}', 'show', '--project', 'loja',
                                'business-rule:tentativas-de-cobranca'], text=True, capture_output=True, check=True)
        assert 'suspect' in shown.stdout, shown.stdout
        assert any('3 vezes' in (d / 'projeto/AGENTS.md').read_text(encoding='utf-8') for d in kept.iterdir())
        checks += 1

        # nothing runs without an agent, and a mistake is found before paying for anything
        for args, message in ((['--cases', CASES[0]], 'falta --agent'),
                              (['--agent', 'python3 {prompt}', '--conditions', 'com'], 'pelo menos duas'),
                              (['--agent', 'python3 {prompt}', '--conditions', 'sem,outra'], 'pelo menos duas'),
                              (['--agent', 'python3 {prompt}', '--cases', 'nenhum'], 'caso desconhecido'),
                              (['--agent', 'python3 {prompt}', '--pass-env', 'BAAK_TOKEN'], 'isolamento'),
                              (['--agent', 'python3'], 'precisa receber o pedido')):
            _, done = bench(*args, code=2)
            assert message in done.stderr, done.stderr
            checks += 1
        report, _ = bench('--cases', 'tudo-no-codigo', '--timeout', '0.5', '--agent', agent('--sleep', '{prompt}'))
        assert {r['categoria'] for r in report['execucoes']} == {'tempo-esgotado'}
        report, _ = bench('--cases', 'tudo-no-codigo', '--agent', agent('--broken', '{prompt}'))
        assert {r['codigo'] for r in report['execucoes']} == {'agente-saiu-com-erro'}
        assert report['condicoes'][0]['segundosMedianos'] is None, 'só o acerto conta tempo'
        checks += 2
    print(f'{checks} verificações ok em {time.monotonic() - started:.1f} s')


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else ''
    if mode == '--fake':
        fake(sys.argv[2], sys.argv[3])
    elif mode == '--curious':
        curious(*sys.argv[2:5])
    elif mode == '--sleep':
        time.sleep(60)
    elif mode == '--broken':
        sys.exit('sem acesso ao modelo')
    else:
        test(str(Path(sys.argv[1] if len(sys.argv) > 1 else REPO / 'target/debug/baak').resolve()))

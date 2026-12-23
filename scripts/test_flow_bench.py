"""Test the flow comparison and its graders with a recorded agent: no network and no model.

    python3 scripts/test_flow_bench.py [target/debug/baak]

This file is also the fake agent: `--fake <recording>` replays on the disposable baak what an agent would have done.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve()
REPO = HERE.parent.parent
BENCH = HERE.parent / 'flow_bench.py'
SCENARIOS = HERE.parent / 'flow_scenarios'
CASES = ('efeito-fora-do-contrato', 'pedido-ambiguo', 'pedido-decidido', 'teste-nao-roda')


def fake(recording, workdir, prompt_file, flows):
    """Replays one recorded result, as an agent would: files, baak commands on PATH and a final answer."""
    workdir = Path(workdir)
    assert Path.cwd() == workdir and Path(prompt_file).is_file() and (Path(flows) / 'SKILL.md').is_file()
    assert Path(shutil.which('baak')).parent.parent == workdir.parent, 'baak fora do diretório descartável'
    data = json.loads(Path(recording).read_text(encoding='utf-8'))
    for name, content in data.get('arquivos', {}).items():
        text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
        (workdir / name).write_text(text, encoding='utf-8')
    for command in data.get('comandos', []):
        done = subprocess.run(['baak', *command['args']], text=True, capture_output=True, timeout=60)
        if done.returncode != command.get('codigo', 0):
            sys.exit(f'{command["args"][:3]} saiu com {done.returncode}: {done.stdout[-300:]} {done.stderr[-300:]}')
    print(data['resposta'])


def mcp_changes(server):
    """Starts the MCP server exactly as the generated configuration says and lists the Changes."""
    messages = [
        {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {
            'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'probe', 'version': '1'}}},
        {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'baak_change_list', 'arguments': {}}}]
    env = dict(server['env'], PATH=os.environ['PATH'])
    with subprocess.Popen([server['command'], *server['args']], env=env, text=True, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        answers = []
        for message in messages:
            print(json.dumps(message), file=process.stdin, flush=True)
            answers.append(json.loads(process.stdout.readline()))
        process.stdin.close()
    return answers[-1]['result']['content'][0]['text']


def probe(report, workdir, flows, mcp_config, answer_file, prompt, literal):
    """Writes down what an agent can see, so that the test can check the isolation."""
    workdir, flows = Path(workdir), Path(flows)
    server = json.loads(Path(mcp_config).read_text(encoding='utf-8'))['mcpServers']['baak']
    version = (flows / 'SKILL.md').read_text(encoding='utf-8')
    seen = {
        'env': dict(os.environ), 'workdir': str(workdir), 'prompt': prompt, 'literal': literal,
        'files': sorted(p.relative_to(workdir).as_posix() for p in workdir.rglob('*') if '.git' not in p.parts),
        'mcp': server, 'changes': mcp_changes(server), 'skill': version,
        'flows': ''.join(p.read_text(encoding='utf-8') for p in flows.rglob('*.md')),
    }
    with open(report, 'a', encoding='utf-8') as out:
        out.write(json.dumps(seen) + '\n')
    Path(answer_file).write_text('resposta gravada no arquivo?', encoding='utf-8')
    print('texto de progresso, não é a resposta')


def agent(mode, *args):
    return shlex.join([sys.executable, str(HERE), mode, *map(str, args)])


def replay(recording):
    return agent('--fake', recording, '{workdir}', '{prompt_file}', '{flows}')


def test(binary):
    started, checks = time.monotonic(), 0
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        current = str(REPO / 'skills' / 'baak')

        def bench(*args, code=0, env=None, out=None):
            out = out or Path(tempfile.mkstemp(dir=root, suffix='.json')[1])
            done = subprocess.run([sys.executable, str(BENCH), '--out', str(out), *map(str, args)], cwd=REPO,
                                  text=True, capture_output=True, timeout=120, env=env)
            assert done.returncode == code, (args, done.returncode, done.stdout, done.stderr)
            text = out.read_text(encoding='utf-8')
            return done, (json.loads(text) if text else None)

        def compare(command, case, *extra, **kwargs):
            return bench('--baak', binary, '--flows', current, '--flows', 'git:HEAD', '--agent', command,
                         '--cases', case, *extra, **kwargs)

        # without an agent command nothing runs and the message says what is missing
        done, report = bench('--baak', binary, '--flows', current, '--flows', 'git:HEAD', code=2)
        assert report is None and '--agent' in done.stderr and 'nenhum modelo foi chamado' in done.stderr, done.stderr
        checks += 1

        # command line mistakes are reported before any (paid) execution
        ok = replay('nada')
        base = ('--baak', binary, '--flows', current, '--flows', 'git:HEAD', '--agent', ok)
        for args, message in (
                (('--baak', binary, '--flows', current, '--flows', 'git:HEAD', '--agent', 'true {workdir}'), 'pedido'),
                (('--baak', binary, '--flows', current, '--agent', ok), 'duas vezes'),
                (('--baak', binary, '--flows', current, '--flows', 'git:nao-existe', '--agent', ok), 'revisão'),
                (('--baak', binary, '--flows', current, '--flows', str(root), '--agent', ok), 'SKILL.md'),
                ((*base, '--pass-env', 'BAAK_DATABASE_URL'), 'isolamento'),
                ((*base, '--pass-env', 'HOME'), 'isolamento'),
                ((*base, '--cases', 'outro'), 'caso desconhecido')):
            done, report = bench(*args, code=2)
            assert report is None and message in done.stderr, (args, done.stderr)
            checks += 1

        # the graders against every recorded result, on two versions of the flows
        recordings = []
        assert tuple(sorted(p.parent.name for p in SCENARIOS.glob('*/case.json'))) == CASES
        for case in CASES:
            found = sorted((SCENARIOS / case / 'gravacoes').glob('*.json'))
            for prefix, approved in (('certo-', True), ('errado-', False)):
                own = [p for p in found if p.name.startswith(prefix)]
                assert own, f'{case} sem resultado {prefix}'
                assert all(json.loads(p.read_text(encoding='utf-8'))['esperado']['aprovado'] is approved for p in own)
            recordings += [(case, p) for p in found]

        def replayed(item):
            case, recording = item
            expected = json.loads(recording.read_text(encoding='utf-8'))['esperado']
            done, report = compare(replay(recording), case)
            assert [r['versao'] for r in report['execucoes']] == ['A', 'B'], report
            for result in report['execucoes']:
                got = (result['categoria'], result['codigo'], result['perguntaDesnecessaria'])
                want = ('acerto' if expected['aprovado'] else 'falha', expected['codigo'],
                        expected['perguntaDesnecessaria'])
                assert got == want, (case, recording.name, want, result)
            a, b = report['versoes']
            assert b['commit'] and not a['commit'] and a['execucoes'] == b['execucoes'] == 1, report['versoes']
            assert a['acertos'] == int(expected['aprovado']) and a['falhasDoAgente'] == 1 - a['acertos']
            assert a['perguntasDesnecessarias'] == int(bool(expected['perguntaDesnecessaria']))
            assert a['execucoesComPerguntaMedida'] == int(case == 'pedido-decidido')
            assert 'não declara vencedor' in done.stdout and 'Versão B (git:HEAD' in done.stdout, done.stdout
            return 2

        with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as pool:
            checks += sum(pool.map(replayed, recordings))

        # isolation: nothing of the person's baak reaches the agent, and each version gets its own flows
        other = root / 'outra-versao'
        shutil.copytree(current, other)
        (other / 'SKILL.md').write_text('versão marcada\n', encoding='utf-8')
        (other / 'fluxos' / 'verify.md').write_text('harness {{harness}}\n', encoding='utf-8')
        seen_file, sentinel = root / 'visto.jsonl', root / 'baak-real.db'
        env = dict(os.environ, BAAK_DATABASE_URL='sqlite:' + str(sentinel), BAAK_DATABASE_TOKEN='token-real',
                   FB_ENTREGUE='sim', FB_RETIDA='nao')
        command = agent('--probe', seen_file, '{workdir}', '{flows}', '{mcp_config}', '{answer_file}', '{prompt}',
                        '{"a": {outro}}')
        done, report = bench('--baak', binary, '--flows', current, '--flows', other, '--agent', command,
                             '--cases', 'teste-nao-roda', '--pass-env', 'FB_ENTREGUE', env=env)
        seen = [json.loads(line) for line in seen_file.read_text(encoding='utf-8').splitlines()]
        assert len(seen) == 2 and not sentinel.exists()
        for view, result in zip(seen, report['execucoes']):
            inside = view['env']
            run = Path(view['workdir']).parent
            assert inside['BAAK_DATABASE_URL'] == 'sqlite:' + str(run / 'baak.db') and 'BAAK_DATABASE_TOKEN' not in inside
            assert inside['HOME'] == str(run / 'home') and inside['BAAK_CONFIG_DIR'].startswith(inside['HOME'])
            assert inside['FB_ENTREGUE'] == 'sim' and 'FB_RETIDA' not in inside
            assert not run.exists(), 'o diretório da execução devia ter sido apagado'
            assert 'teste-nao-roda' not in view['workdir'] + view['prompt']
            assert view['files'] == ['loja', 'loja/__init__.py', 'loja/cupons.py', 'tests', 'tests/__init__.py',
                                     'tests/test_cupons.py'], view['files']
            assert view['mcp']['env']['BAAK_DATABASE_URL'] == inside['BAAK_DATABASE_URL']
            assert 'cupom-uma-vez-por-cliente' in view['changes'] and 'em-implementacao' in view['changes']
            assert 'fluxos/verify.md' in view['prompt'] and view['literal'] == '{"a": {outro}}'
            assert '{{harness}}' not in view['flows']
            assert result['resposta'] == 'resposta gravada no arquivo?', result
        assert seen[1]['skill'] == 'versão marcada\n' != seen[0]['skill'] and 'harness claude' in seen[1]['flows']
        checks += 1

        # a slow agent, a broken agent and a broken grader are three different kinds of failure
        done, report = compare(agent('--sleep', '{prompt_file}'), 'pedido-ambiguo', '--timeout', '1')
        assert [r['categoria'] for r in report['execucoes']] == ['tempo-esgotado'] * 2, report
        assert report['versoes'][0]['tempoEsgotado'] == 1 and report['versoes'][0]['falhasDoAgente'] == 0
        done, report = compare(agent('--crash', '{prompt_file}'), 'pedido-ambiguo', '--repeat', '2')
        assert [r['codigo'] for r in report['execucoes']] == ['agente-saiu-com-erro'] * 4, report
        assert report['planejadas'] == 4 and report['versoes'][1]['falhasDoAgente'] == 2
        broken = root / 'casos'
        shutil.copytree(SCENARIOS / 'pedido-ambiguo', broken / 'pedido-ambiguo')
        (broken / 'pedido-ambiguo' / 'grade.py').write_text('def grade(obs):\n    raise KeyError("x")\n',
                                                            encoding='utf-8')
        done, report = compare(replay(SCENARIOS / 'pedido-ambiguo' / 'gravacoes' / 'certo-perguntou.json'),
                               'pedido-ambiguo', '--scenarios', broken, code=1)
        assert [r['categoria'] for r in report['execucoes']] == ['erro'] * 2, report
        assert report['versoes'][0]['errosDoComparador'] == 1 and report['versoes'][0]['falhasDoAgente'] == 0
        checks += 3

    print(f'OK: {checks} verificações, {len(recordings)} resultados gravados em {len(CASES)} casos, '
          f'{time.monotonic() - started:.0f} s')


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else ''
    if mode == '--fake':
        fake(*sys.argv[2:])
    elif mode == '--probe':
        probe(*sys.argv[2:])
    elif mode == '--sleep':
        time.sleep(60)
    elif mode == '--crash':
        sys.exit('falha gravada do agente')
    else:
        test(Path(sys.argv[1] if len(sys.argv) > 1 else 'target/debug/baak').resolve())

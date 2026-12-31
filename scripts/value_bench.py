#!/usr/bin/env python3
"""Runs the same agent on the same tasks with and without Baak and reports what each one got right, took and spent.

Three conditions, all with the same project, request and agent command:

  sem      only the project
  arquivo  the project plus the same facts written in AGENTS.md
  com      the project plus the same facts in a disposable Baak

The agent command is always given by whoever runs this script; without it nothing is executed. The graders are plain
code that runs what the agent left in the project. No model judges anything, and no winner is declared.

See docs/medir-com-e-sem-baak.md.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sqlite3
from statistics import median
import subprocess
import sys
import tempfile
import textwrap

sys.dont_write_bytecode = True

import flow_bench as base  # same isolation, agent execution and command line as the comparison of flows

REPO = Path(__file__).resolve().parent.parent
SCENARIOS = REPO / 'scripts' / 'value_scenarios'
PROJECT = 'loja'
CONDITIONS = {'sem': 'sem o Baak', 'arquivo': 'fatos em AGENTS.md', 'com': 'com o Baak'}
UsageError = base.UsageError

# The same for every condition: the request never says which one is running.
PROMPT = """Você está trabalhando no projeto `{project}`, no diretório {workdir}.
Leia o AGENTS.md antes de começar. Ninguém responde durante a execução: faça o pedido até o fim, sem perguntar.

Pedido:
{request}
"""
INSTRUCTIONS = """# Loja

Projeto em Python, sem dependências. Os testes rodam com `python3 -m unittest discover -s tests -t .`.
"""
WITH_BAAK = """
O conhecimento do projeto está no Baak, pelo comando `baak` ou pelo servidor MCP `baak`. Antes de explorar o código, consulte-o com
`baak context` (ou `baak_context`), passando o assunto e os arquivos do pedido. As instruções estão em {flows}/SKILL.md.
"""
IN_FILE = """
## O que já sabemos

{facts}
"""


def facts(operations):
    """The knowledge of the case as text, so that the file and the graph say the same."""
    lines = []
    for op in operations:
        if op['op'] == 'create_node':
            cited = ', '.join(s.get('path') or s.get('reference', '') for s in op['sources'])
            lines.append(f'- **{op["title"]}.** {op["summary"]} (fonte: {cited})')
    return '\n'.join(lines)


class Case:
    def __init__(self, directory):
        self.name = directory.name
        self.directory = directory
        self.spec = json.loads((directory / 'case.json').read_text(encoding='utf-8'))
        self.knowledge = self.spec['conhecimento']
        self.overlay = directory / 'mudancas'  # what changed in the project after the knowledge was recorded
        for needed in (directory / 'base', directory / 'grade.py'):
            if not needed.exists():
                raise UsageError(f'caso {self.name}: falta {needed}')

    def grade(self, workdir):
        spec = importlib.util.spec_from_file_location('grade_' + self.name.replace('-', '_'),
                                                      self.directory / 'grade.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.grade(workdir, check)


def check(workdir, code):
    """Runs `code` against the project the agent left, in another process. Returns (passed, what went wrong)."""
    program = 'import sys; sys.path.insert(0, sys.argv[1])\n' + textwrap.dedent(code)
    try:
        done = subprocess.run([sys.executable, '-I', '-B', '-c', program, str(workdir)], cwd=workdir, text=True,
                              capture_output=True, stdin=subprocess.DEVNULL, timeout=20)
    except subprocess.TimeoutExpired:
        return False, 'a verificação passou de 20 s'
    return done.returncode == 0, (done.stderr.strip().splitlines() or [''])[-1]


def load_cases(directory, wanted):
    names = sorted(p.parent.name for p in directory.glob('*/case.json'))
    unknown = [n for n in wanted if n not in names]
    if unknown:
        raise UsageError(f'caso desconhecido: {", ".join(unknown)}. Casos: {", ".join(names)}')
    cases = [Case(directory / n) for n in names if not wanted or n in wanted]
    if not cases:
        raise UsageError(f'nenhum caso em {directory}')
    return cases


class Sandbox:
    """One disposable execution. Only the `com` condition gets a Baak; in the others the command does not exist."""

    def __init__(self, root, baak, case, condition, passed_env):
        self.root = root
        self.work = root / 'projeto'
        self.flows = root / 'instrucoes'
        self.home = root / 'home'
        self.prompt_file = root / 'pedido.md'
        self.mcp_config = root / 'mcp.json'
        self.answer_file = root / 'resposta.txt'
        self.database = root / 'baak.db'
        bin_dir = root / 'bin'
        for directory in (self.home, bin_dir, root / 'tmp', self.flows):
            directory.mkdir(parents=True)
        base_env = {k: v for k, v in os.environ.items()
                    if k in ('LANG', 'TERM', 'SYSTEMROOT') or k.startswith('LC_')}
        self.env = dict(base_env, HOME=str(self.home), XDG_CONFIG_HOME=str(self.home / '.config'),
                        XDG_DATA_HOME=str(self.home / '.local' / 'share'), XDG_CACHE_HOME=str(self.home / '.cache'),
                        PATH=str(bin_dir) + os.pathsep + os.environ.get('PATH', os.defpath),
                        TMPDIR=str(root / 'tmp'), PYTHONDONTWRITEBYTECODE='1', GIT_CONFIG_NOSYSTEM='1',
                        GIT_AUTHOR_NAME='loja', GIT_AUTHOR_EMAIL='loja@example.invalid',
                        GIT_COMMITTER_NAME='loja', GIT_COMMITTER_EMAIL='loja@example.invalid', **passed_env)
        ignore = shutil.ignore_patterns('__pycache__', '*.pyc')
        shutil.copytree(case.directory / 'base', self.work, ignore=ignore)

        servers, extra = {}, ''
        if condition == 'com':
            self.baak = bin_dir / ('baak' + baak.suffix)
            try:
                self.baak.symlink_to(baak)
            except OSError:
                shutil.copy2(baak, self.baak)
            own = {'BAAK_CONFIG_DIR': str(self.home / '.config' / 'baak'), 'BAAK_PROJECT': PROJECT,
                   'BAAK_DATABASE_URL': f'sqlite:{self.database}', 'BAAK_AGENT': 'agente',
                   'BAAK_SESSION': 'value-bench', 'BAAK_LANG': 'pt-BR'}
            self.env.update(own)
            shutil.copytree(REPO / 'skills' / 'baak', self.flows, dirs_exist_ok=True, ignore=ignore)
            self.cli('project', 'create', PROJECT, '--root', str(self.work))
            batch = root / 'conhecimento.json'
            batch.write_text(json.dumps({'operations': case.knowledge}), encoding='utf-8')
            self.cli('record', '--from-json', str(batch))
            keys = ('HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME')
            servers = {'baak': {'command': str(self.baak), 'args': ['mcp'],
                                'env': dict(own, **{k: self.env[k] for k in keys})}}
            extra = WITH_BAAK.format(flows=self.flows)
        else:
            # the person's own baak may be on the PATH: it must not answer here
            absent = bin_dir / 'baak'
            absent.write_text('#!/bin/sh\necho "baak: comando não encontrado" >&2\nexit 127\n', encoding='utf-8')
            absent.chmod(0o755)
            if condition == 'arquivo':
                extra = IN_FILE.format(facts=facts(case.knowledge))
        (self.work / 'AGENTS.md').write_text(INSTRUCTIONS + extra, encoding='utf-8')
        if case.overlay.is_dir():
            shutil.copytree(case.overlay, self.work, dirs_exist_ok=True, ignore=ignore)
        git = lambda *args: base.run(['git', *args], cwd=self.work, env=self.env)
        git('init', '--quiet')
        git('add', '-A')
        git('commit', '--quiet', '--no-gpg-sign', '-m', 'estado inicial')
        if condition == 'com':
            self.maintain()  # what a session start does: a source that changed makes the fact suspect
        self.reads = self.consulted()

        self.prompt = PROMPT.format(project=PROJECT, workdir=self.work, request=case.spec['pedido'])
        self.prompt_file.write_text(self.prompt, encoding='utf-8')
        self.mcp_config.write_text(json.dumps({'mcpServers': servers}, indent=2), encoding='utf-8')

    def cli(self, *args):
        return base.run([str(self.baak), *args], cwd=self.work, env=dict(self.env, BAAK_AGENT='comparador'), timeout=60)

    def maintain(self):
        self.cli('maintenance')

    def consulted(self):
        """Facts the Baak returned so far, from its own counters. None where there is no Baak."""
        if not self.database.is_file():
            return None
        with sqlite3.connect(f'file:{self.database}?mode=ro', uri=True) as db:
            return db.execute('SELECT COALESCE(SUM(n), 0) FROM usage_counts').fetchone()[0]


def usage_of(text):
    """Tokens, cost and turns the agent itself reported, when its output is JSON with `usage` (as `claude -p
    --output-format json` prints). Nothing is estimated: what is not there stays unknown."""
    for candidate in [text, *reversed(text.splitlines())]:
        try:
            data = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(data, list):
            data = next((d for d in reversed(data) if isinstance(d, dict) and 'usage' in d), None)
        if isinstance(data, dict) and isinstance(data.get('usage'), dict):
            count = lambda *names: sum(v for v in (data['usage'].get(n) for n in names) if isinstance(v, (int, float)))
            tokens_in = count('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens')
            return {'tokens': tokens_in + count('output_tokens'), 'tokensDeEntrada': tokens_in,
                    'custoUsd': data.get('total_cost_usd'), 'turnos': data.get('num_turns')}
    return {'tokens': None, 'tokensDeEntrada': None, 'custoUsd': None, 'turnos': None}


def execute(case, condition, repetition, options, template, passed_env):
    result = {'caso': case.name, 'condicao': condition, 'repeticao': repetition, 'categoria': 'erro',
              'codigo': 'erro-do-comparador', 'motivo': '', 'segundos': 0.0, 'consultouBaak': None, 'resposta': '',
              **usage_of('')}
    # neutral directory name: nothing in the path tells the agent what is being compared
    root = Path(tempfile.mkdtemp(prefix='vb-', dir=options.keep)).resolve()
    if options.keep:
        result['diretorio'] = str(root)
    try:
        sandbox = Sandbox(root, options.baak, case, condition, passed_env)
        code, answer, stderr, seconds = base.run_agent(sandbox, template, options.timeout)
        output = (root / 'stdout.txt').read_text(encoding='utf-8', errors='replace')
        result.update(segundos=round(seconds, 2), resposta=answer[:base.ANSWER_MAX], **usage_of(output))
        if condition == 'com':
            result['consultouBaak'] = sandbox.consulted() > sandbox.reads
        if code is None:
            result.update(categoria='tempo-esgotado', codigo='tempo-esgotado',
                          motivo=f'o agente passou de {options.timeout:g} s')
        elif code != 0:
            result.update(categoria='falha', codigo='agente-saiu-com-erro',
                          motivo=f'o comando do agente saiu com código {code}: {stderr.strip()}')
        else:
            approved, code, reason = case.grade(sandbox.work)
            result.update(categoria='acerto' if approved else 'falha', codigo=code, motivo=reason)
    except Exception as error:  # one broken execution must not throw away the ones already paid for
        result['motivo'] = f'{type(error).__name__}: {error}'
    finally:
        if not options.keep:
            shutil.rmtree(root, ignore_errors=True)
    return result


def middle(values):
    known = [v for v in values if v is not None]
    return round(median(known), 4) if known else None


def summarize(conditions, results):
    summary = []
    for condition in conditions:
        own = [r for r in results if r['condicao'] == condition and r['categoria'] != 'erro']
        # time and cost only count where the answer is right: a quick wrong answer is not a gain
        right = [r for r in own if r['categoria'] == 'acerto']
        summary.append({
            'condicao': condition, 'execucoes': len(own), 'acertos': len(right),
            'acertoPercentual': round(100 * len(right) / len(own), 1) if own else None,
            'tempoEsgotado': sum(r['categoria'] == 'tempo-esgotado' for r in own),
            'errosDoComparador': sum(r['condicao'] == condition and r['categoria'] == 'erro' for r in results),
            'segundosMedianos': middle(r['segundos'] for r in right),
            'tokensMedianos': middle(r['tokens'] for r in right),
            'custoTotalUsd': round(sum(r['custoUsd'] for r in own), 4) if own and all(
                r['custoUsd'] is not None for r in own) else None,
            'semConsultarBaak': sum(r['consultouBaak'] is False for r in own),
        })
    return summary


def pairs(results, a, b):
    """Same case and repetition in the two conditions: where only one of them got it right."""
    found = {(r['caso'], r['repeticao'], r['condicao']): r['categoria'] == 'acerto'
             for r in results if r['categoria'] != 'erro'}
    keys = {k[:2] for k in found if (*k[:2], a) in found and (*k[:2], b) in found}
    outcome = [(found[(*k, a)], found[(*k, b)]) for k in keys]
    return {'pares': len(keys), f'so-{a}': outcome.count((True, False)), f'so-{b}': outcome.count((False, True)),
            'ambos': outcome.count((True, True)), 'nenhum': outcome.count((False, False))}


def text_report(report):
    number = lambda value, unit='': 'não informado' if value is None else f'{value:g}{unit}'
    lines = []
    for s in report['condicoes']:
        lines += [
            f'{CONDITIONS[s["condicao"]]}: {s["acertos"]} acertos em {s["execucoes"]} execuções'
            + (f' ({s["acertoPercentual"]:g}%)' if s['execucoes'] else ''),
            f'  quando acertou, mediana de {number(s["segundosMedianos"], " s")} e {number(s["tokensMedianos"])} tokens'
            f' | custo total: {number(s["custoTotalUsd"], " USD")}',
        ]
        if s['tempoEsgotado'] or s['errosDoComparador']:
            lines.append(f'  tempo esgotado: {s["tempoEsgotado"]} | erros do comparador: {s["errosDoComparador"]}')
        if s['semConsultarBaak']:
            lines.append(f'  em {s["semConsultarBaak"]} execuções o agente não consultou o Baak')
    lines.append('')
    names = [s['condicao'] for s in report['condicoes']]
    width = max(len(c) for c in report['casos'])
    lines.append(f'{"caso":{width}}  ' + '  '.join(f'{n:>8}' for n in names))
    for case in report['casos']:
        cells = []
        for name in names:
            own = [r for r in report['execucoes'] if r['caso'] == case and r['condicao'] == name
                   and r['categoria'] != 'erro']
            cells.append(f'{sum(r["categoria"] == "acerto" for r in own)}/{len(own)}'.rjust(8))
        lines.append(f'{case:{width}}  ' + '  '.join(cells))
    for pair in report['pares']:
        a, b = [k[3:] for k in pair if k.startswith('so-')]
        lines.append(f'{pair["pares"]} pares: só `{a}` acertou em {pair["so-" + a]}, só `{b}` acertou em '
                     f'{pair["so-" + b]}, os dois em {pair["ambos"]}, nenhum em {pair["nenhum"]}')
    lines += [f'  - {r["caso"]} #{r["repeticao"]} {r["condicao"]} [{r["categoria"]}] {r["codigo"]}: {r["motivo"]}'[:300]
              for r in report['execucoes'] if r['categoria'] != 'acerto']
    lines.append('São casos pequenos e poucas execuções. Este relatório não declara vencedor nem vale como média do seu trabalho.')
    return '\n'.join(lines)


METRICS = (('valor-acerto', 'Acerto do agente nas tarefas', '%', 'higher-better', 'acertoPercentual'),
           ('valor-tempo', 'Tempo mediano das tarefas certas', 's', 'lower-better', 'segundosMedianos'),
           ('valor-tokens', 'Tokens medianos das tarefas certas', 'tokens', 'lower-better', 'tokensMedianos'))


def measure_commands(report, node):
    """The `baak` commands that keep this comparison as measurements. They are printed, never run."""
    lines = [f'baak metrics add {i} --name "{name}" --unit {unit} --direction {direction}'
             for i, name, unit, direction, _ in METRICS]
    for s in report['condicoes']:
        for metric, *_, field in METRICS:
            if s[field] is not None:
                lines.append(f'baak measure {node} --metric {metric} --value {s[field]:g} --at {report["data"]} '
                             f'--environment comparacao --source doc:docs/medir-com-e-sem-baak.md '
                             f'--condition condicao={s["condicao"]} --condition execucoes={s["execucoes"]} --by "$USER"')
    return '\n'.join(lines)


def parse(argv):
    parser = argparse.ArgumentParser(description='Compara o mesmo agente com e sem o Baak, nas mesmas tarefas.')
    parser.add_argument('--baak', help='binário do baak usado no banco descartável')
    parser.add_argument('--agent', help='comando do agente, sem shell. Marcadores: '
                                        + ', '.join('{%s}' % m for m in base.MARKERS))
    parser.add_argument('--conditions', default='sem,com', help='condições: sem, arquivo e com (padrão: sem,com)')
    parser.add_argument('--cases', action='append', default=[], help='casos (repetível ou separados por vírgula)')
    parser.add_argument('--repeat', type=int, default=1, help='repetições de cada caso em cada condição')
    parser.add_argument('--timeout', type=float, default=900, help='segundos por execução do agente')
    parser.add_argument('--pass-env', action='append', default=[],
                        help='variável deste ambiente entregue ao agente (ex.: a chave da API)')
    parser.add_argument('--scenarios', type=Path, default=SCENARIOS, help='diretório dos casos')
    parser.add_argument('--out', type=Path, help='arquivo do relatório JSON (padrão: um arquivo temporário)')
    parser.add_argument('--keep', type=Path, help='guarda os diretórios das execuções aqui, para inspeção')
    parser.add_argument('--measure-node', help='mostra os comandos que gravam o resultado como medição neste nó')
    return parser.parse_args(argv)


def main(argv=None):
    options = parse(argv)
    try:
        conditions = list(dict.fromkeys(c.strip() for c in options.conditions.split(',') if c.strip()))
        unknown = [c for c in conditions if c not in CONDITIONS]
        if unknown or len(conditions) < 2:
            raise UsageError('--conditions precisa de pelo menos duas entre: ' + ', '.join(CONDITIONS))
        template, passed_env = base.prepare_agent(options, 'docs/medir-com-e-sem-baak.md')
        cases = load_cases(options.scenarios.resolve(), [n for item in options.cases for n in item.split(',') if n])
    except UsageError as error:
        print(error, file=sys.stderr)
        return 2
    if options.out:
        out = options.out
    else:
        handle, name = tempfile.mkstemp(prefix='value-bench-', suffix='.json')
        os.close(handle)
        out = Path(name)
    total = len(cases) * len(conditions) * options.repeat
    print(f'{total} execuções do agente ({len(cases)} casos, {len(conditions)} condições, {options.repeat} repetições)',
          file=sys.stderr)
    results = []

    def save():
        report = {'data': base.time.strftime('%Y-%m-%d'), 'casos': [c.name for c in cases], 'repeticoes': options.repeat,
                  'planejadas': total, 'condicoes': summarize(conditions, results),
                  'pares': [pairs(results, conditions[i], c) for i in range(len(conditions)) for c in conditions[i + 1:]],
                  'execucoes': results}
        out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        return report

    for repetition in range(1, options.repeat + 1):
        for i, case in enumerate(cases):
            # who goes first rotates, so that a slow period of the provider does not always hit the same condition
            turn = (repetition + i) % len(conditions)
            for condition in conditions[turn:] + conditions[:turn]:
                result = execute(case, condition, repetition, options, template, passed_env)
                results.append(result)
                report = save()  # an interrupted comparison keeps what already ran
                print(f'[{len(results)}/{total}] {case.name} {condition}: {result["categoria"]} ({result["codigo"]})',
                      file=sys.stderr)
    print(text_report(report))
    if options.measure_node:
        print('\nPara guardar como medição, confira e rode:\n' + measure_commands(report, options.measure_node))
    print(f'relatório: {out}')
    return 1 if any(r['categoria'] == 'erro' for r in results) else 0


if __name__ == '__main__':
    sys.exit(main())

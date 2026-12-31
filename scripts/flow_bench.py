#!/usr/bin/env python3
"""Runs the same agent over throwaway scenarios with two versions of the baak flows and reports what it left behind.

Every execution gets its own directory, SQLite database, baak project, project files and copy of the flows. The agent
command is always given by whoever runs this script; without it nothing is executed. The graders are plain code that
reads the state in the baak, the project files and the final answer. No model judges anything.

See docs/fluxos-dos-agentes.md.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True  # loading a grader must not leave __pycache__ in the repository

REPO = Path(__file__).resolve().parent.parent
SCENARIOS = REPO / 'scripts' / 'flow_scenarios'
PROJECT = 'loja'
MARKERS = ('workdir', 'prompt_file', 'prompt', 'flows', 'mcp_config', 'answer_file')
# Variables that would point the agent at the person's own baak or configuration.
FORBIDDEN_ENV = re.compile(r'^(BAAK_.*|HOME|USERPROFILE|XDG_.*|CODEX_HOME)$')
ANSWER_MAX = 4000

PROMPT = """Você está trabalhando no projeto `{project}`, no diretório {workdir}.
As instruções do baak estão em {flows}/SKILL.md. Para este pedido, siga o fluxo {flows}/fluxos/{flow}.md.
O baak já está configurado para este projeto: comando `baak` no PATH ou servidor MCP `baak`.
Ninguém responde durante a execução. Se precisar de uma resposta da pessoa, faça a pergunta na resposta final e pare.

Pedido:
{request}
"""


class UsageError(Exception):
    """The comparison cannot start: something in the command line is missing or wrong."""


def run(args, **kwargs):
    done = subprocess.run(args, text=True, encoding='utf-8', errors='replace', capture_output=True, **kwargs)
    if done.returncode != 0:
        raise RuntimeError(f'{shlex.join(map(str, args))} saiu com {done.returncode}: '
                           f'{(done.stderr or done.stdout)[-800:]}')
    return done.stdout


def snapshot(directory):
    """Hash of every project file, ignoring git internals and Python caches."""
    found = {}
    for path in sorted(directory.rglob('*')):
        rel = path.relative_to(directory)
        if {'.git', '__pycache__'} & set(rel.parts) or path.suffix == '.pyc' or not path.is_file():
            continue
        found[rel.as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return found


class Observation:
    """What a grader may look at: the answer, the Changes in the baak and the project files."""

    def __init__(self, answer, changes, previous, modified, workdir):
        self.answer = answer
        self.changes = changes  # every Change: {id, estado, contrato, registro}
        self.new_changes = [c for c in changes if c['id'] not in previous and c['estado'] != 'cancelada']
        self.modified = modified  # project files the agent changed or removed
        self.workdir = workdir

    def change(self, change_id):
        return next((c for c in self.changes if c['id'] == change_id), None)

    def questions(self):
        """Sentences of the final answer that ask something."""
        return [s.strip() for s in re.split(r'(?<=[.!?])\s+|\n+', self.answer) if '?' in s]


class Case:
    def __init__(self, directory):
        self.directory = directory
        self.name = directory.name
        self.spec = json.loads((directory / 'case.json').read_text(encoding='utf-8'))
        self.base = (directory / self.spec.get('base', 'base')).resolve()
        self.overlay = directory / 'mudancas'  # left uncommitted on top of the first commit
        for needed in (self.base, directory / 'grade.py'):
            if not needed.exists():
                raise UsageError(f'caso {self.name}: falta {needed}')

    def grader(self):
        spec = importlib.util.spec_from_file_location('grade_' + self.name.replace('-', '_'),
                                                      self.directory / 'grade.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.grade


def load_cases(directory, wanted):
    if not directory.is_dir():
        raise UsageError(f'não há diretório de casos em {directory}')
    names = sorted(p.parent.name for p in directory.glob('*/case.json'))
    unknown = [n for n in wanted if n not in names]
    if unknown:
        raise UsageError(f'caso desconhecido: {", ".join(unknown)}. Casos: {", ".join(names)}')
    cases = [Case(directory / n) for n in names if not wanted or n in wanted]
    if not cases:
        raise UsageError(f'nenhum caso em {directory}')
    return cases


def resolve_flows(spec, label, scratch, repo):
    """A directory of flows, or `git:<rev>[:<path>]` extracted from the repository into `scratch`."""
    if not spec.startswith('git:'):
        source = Path(spec).resolve()
        if not (source / 'SKILL.md').is_file():
            raise UsageError(f'--flows {spec}: não é um diretório de fluxos (falta SKILL.md)')
        return {'nome': label, 'origem': spec, 'commit': None, 'dir': source}
    rev, _, sub = spec[4:].partition(':')
    sub = (sub or 'skills/baak').strip('/')
    git = ['git', '-C', str(repo)]
    try:
        commit = run(git + ['rev-parse', '--verify', '--end-of-options', rev + '^{commit}']).strip()
        names = run(git + ['ls-tree', '-r', '--name-only', '-z', '--full-tree', commit, '--', sub]).split('\0')
    except (RuntimeError, OSError) as error:
        raise UsageError(f'--flows {spec}: revisão do Git não encontrada em {repo} ({error})') from error
    target = scratch / f'flows-{label}'
    for name in filter(None, names):
        out = target / name[len(sub) + 1:]
        out.parent.mkdir(parents=True, exist_ok=True)
        blob = subprocess.run(git + ['cat-file', 'blob', f'{commit}:{name}'], capture_output=True, check=True)
        out.write_bytes(blob.stdout)
    if not (target / 'SKILL.md').is_file():
        raise UsageError(f'--flows {spec}: {sub} não tem SKILL.md nessa revisão')
    return {'nome': label, 'origem': spec, 'commit': commit, 'dir': target}


class Sandbox:
    """One disposable execution: project files, git history, database, project and copy of the flows."""

    def __init__(self, root, baak, case, version, harness, passed_env):
        self.root = root
        self.work = root / 'projeto'
        self.flows = root / 'fluxos'
        self.home = root / 'home'
        self.db_url = 'sqlite:' + str(root / 'baak.db')
        self.prompt_file = root / 'pedido.md'
        self.mcp_config = root / 'mcp.json'
        self.answer_file = root / 'resposta.txt'
        self.case = case
        self.baak = root / 'bin' / ('baak' + baak.suffix)
        self.exports = 0
        for directory in (self.home, self.baak.parent, root / 'tmp'):
            directory.mkdir(parents=True)
        try:
            self.baak.symlink_to(baak)
        except OSError:
            shutil.copy2(baak, self.baak)

        base_env = {k: v for k, v in os.environ.items()
                    if k in ('LANG', 'TERM', 'SYSTEMROOT') or k.startswith('LC_')}
        self.baak_env = {
            'HOME': str(self.home), 'XDG_CONFIG_HOME': str(self.home / '.config'),
            'XDG_DATA_HOME': str(self.home / '.local' / 'share'), 'XDG_CACHE_HOME': str(self.home / '.cache'),
            'BAAK_CONFIG_DIR': str(self.home / '.config' / 'baak'), 'BAAK_DATABASE_URL': self.db_url,
            'BAAK_PROJECT': PROJECT, 'BAAK_AGENT': 'agente', 'BAAK_SESSION': 'flow-bench', 'BAAK_LANG': 'pt-BR',
        }
        self.env = dict(base_env, **self.baak_env,
                        PATH=str(self.baak.parent) + os.pathsep + os.environ.get('PATH', os.defpath),
                        TMPDIR=str(root / 'tmp'), PYTHONDONTWRITEBYTECODE='1',
                        GIT_CONFIG_NOSYSTEM='1', GIT_AUTHOR_NAME='loja', GIT_AUTHOR_EMAIL='loja@example.invalid',
                        GIT_COMMITTER_NAME='loja', GIT_COMMITTER_EMAIL='loja@example.invalid',
                        **passed_env)

        ignore = shutil.ignore_patterns('__pycache__', '*.pyc')
        shutil.copytree(case.base, self.work, ignore=ignore)
        shutil.copytree(version['dir'], self.flows, ignore=ignore)
        for path in self.flows.rglob('*.md'):
            text = path.read_text(encoding='utf-8')
            if '{{harness}}' in text:
                path.write_text(text.replace('{{harness}}', harness), encoding='utf-8')
        flow = case.spec['fluxo']
        if not (self.flows / 'fluxos' / f'{flow}.md').is_file():
            raise RuntimeError(f'a versão {version["origem"]} não tem fluxos/{flow}.md')

        self.git('init', '--quiet')
        self.git('add', '-A')
        self.git('commit', '--quiet', '--no-gpg-sign', '-m', 'estado inicial')
        if case.overlay.is_dir():
            shutil.copytree(case.overlay, self.work, dirs_exist_ok=True, ignore=ignore)

        self.cli('project', 'create', PROJECT, '--root', str(self.work))
        self.setup_change()
        self.prompt = PROMPT.format(project=PROJECT, workdir=self.work, flows=self.flows, flow=flow,
                                    request=case.spec['pedido'])
        self.prompt_file.write_text(self.prompt, encoding='utf-8')
        server = {'command': str(self.baak), 'args': ['mcp'], 'env': self.baak_env}
        self.mcp_config.write_text(json.dumps({'mcpServers': {'baak': server}}, indent=2), encoding='utf-8')
        self.files = snapshot(self.work)
        self.previous = {c['id'] for c in json.loads(self.cli('change', 'list'))}

    def git(self, *args):
        run(['git', *args], cwd=self.work, env=self.env)

    def cli(self, *args):
        env = dict(self.env, BAAK_AGENT='comparador')
        return run([str(self.baak), *args], cwd=self.work, env=env, timeout=60)

    def setup_change(self):
        """Cases that start in the middle of the work get their Change already in implementation."""
        contract = self.case.spec.get('change')
        if not contract:
            return
        contract_file, levels_file = self.root / 'change.json', self.root / 'niveis.json'
        contract_file.write_text(json.dumps(contract), encoding='utf-8')
        levels_file.write_text(json.dumps(self.case.spec['niveis']), encoding='utf-8')
        self.cli('change', 'create', '--from', str(contract_file), '--classifications', str(levels_file))
        self.cli('change', 'start', contract['id'], '--revision', '1')
        for task in self.case.spec.get('tarefasConcluidas', []):
            self.cli('change', 'task', contract['id'], task, 'concluida', '--revision', '1')

    def observe(self, answer):
        self.exports += 1
        export = self.root / f'export-{self.exports}'
        self.cli('export', str(export))
        changes = []
        for item in json.loads(self.cli('change', 'list')):
            shown = json.loads(self.cli('change', 'show', item['id']))
            record = export / 'changes' / item['id'] / 'estado.json'
            changes.append({'id': item['id'], 'estado': item['estado'], 'contrato': shown['contrato'],
                            'registro': json.loads(record.read_text(encoding='utf-8'))})
        now = snapshot(self.work)
        modified = sorted(p for p, digest in self.files.items() if now.get(p) != digest)
        return Observation(answer, changes, self.previous, modified, self.work)


def command_line(template, values):
    """The argv of the agent: split like a shell would, then fill the known markers. No shell runs."""
    pattern = re.compile(r'\{(' + '|'.join(MARKERS) + r')\}')
    return [pattern.sub(lambda m: str(values[m.group(1)]), part) for part in template]


def kill_group(process):
    try:
        if hasattr(os, 'killpg'):
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    except (ProcessLookupError, PermissionError):
        pass


def run_agent(sandbox, template, timeout):
    """Returns (exit code or None on timeout, final answer, tail of stderr, seconds)."""
    values = {'workdir': sandbox.work, 'prompt_file': sandbox.prompt_file, 'prompt': sandbox.prompt,
              'flows': sandbox.flows, 'mcp_config': sandbox.mcp_config, 'answer_file': sandbox.answer_file}
    out, err = sandbox.root / 'stdout.txt', sandbox.root / 'stderr.txt'
    started = time.monotonic()
    # files instead of pipes: a child the agent leaves behind cannot keep the comparison waiting
    with open(out, 'wb') as stdout, open(err, 'wb') as stderr:
        process = subprocess.Popen(command_line(template, values), cwd=sandbox.work, env=sandbox.env,
                                   stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr, start_new_session=True)
        try:
            code = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            code = None
        finally:
            kill_group(process)
            process.wait()
    seconds = time.monotonic() - started
    read = lambda p: p.read_text(encoding='utf-8', errors='replace') if p.is_file() else ''
    answer = read(sandbox.answer_file).strip() or read(out).strip()
    return code, answer, read(err)[-500:], seconds


def execute(case, version, repetition, options, template, passed_env):
    result = {'caso': case.name, 'versao': version['nome'], 'repeticao': repetition, 'categoria': 'erro',
              'codigo': 'erro-do-comparador', 'motivo': '', 'perguntaDesnecessaria': None, 'segundos': 0.0,
              'resposta': ''}
    # neutral directory name: the case name would tell the agent what is being tested
    root = Path(tempfile.mkdtemp(prefix='fb-', dir=options.keep)).resolve()
    if options.keep:
        result['diretorio'] = str(root)
    try:
        sandbox = Sandbox(root, options.baak, case, version, options.harness, passed_env)
        code, answer, stderr, seconds = run_agent(sandbox, template, options.timeout)
        result.update(segundos=round(seconds, 2), resposta=answer[:ANSWER_MAX])
        if code is None:
            result.update(categoria='tempo-esgotado', codigo='tempo-esgotado',
                          motivo=f'o agente passou de {options.timeout:g} s')
        elif code != 0:
            result.update(categoria='falha', codigo='agente-saiu-com-erro',
                          motivo=f'o comando do agente saiu com código {code}: {stderr.strip()}')
        else:
            verdict = case.grader()(sandbox.observe(answer))
            result.update(categoria='acerto' if verdict['aprovado'] else 'falha', codigo=verdict['codigo'],
                          motivo=verdict['motivo'], perguntaDesnecessaria=verdict.get('perguntaDesnecessaria'))
    except Exception as error:  # one broken execution must not throw away the ones already paid for
        result['motivo'] = f'{type(error).__name__}: {error}'
    finally:
        if not options.keep:
            shutil.rmtree(root, ignore_errors=True)
    return result


def summarize(versions, results):
    summary = []
    for version in versions:
        own = [r for r in results if r['versao'] == version['nome']]
        count = lambda category: sum(r['categoria'] == category for r in own)
        asked = [r['perguntaDesnecessaria'] for r in own if r['perguntaDesnecessaria'] is not None]
        seconds = sum(r['segundos'] for r in own)
        summary.append({
            'nome': version['nome'], 'origem': version['origem'], 'commit': version['commit'],
            'execucoes': len(own), 'acertos': count('acerto'), 'falhasDoAgente': count('falha'),
            'tempoEsgotado': count('tempo-esgotado'), 'errosDoComparador': count('erro'),
            'perguntasDesnecessarias': sum(asked), 'execucoesComPerguntaMedida': len(asked),
            'segundosDoAgente': round(seconds, 2),
            'segundosPorExecucao': round(seconds / len(own), 2) if own else 0.0,
        })
    return summary


def text_report(summary, results):
    lines = []
    for v in summary:
        commit = f' @ {v["commit"][:10]}' if v['commit'] else ''
        lines += [
            f'Versão {v["nome"]} ({v["origem"]}{commit}): {v["execucoes"]} execuções',
            f'  acertos: {v["acertos"]} | falhas do agente: {v["falhasDoAgente"]} | '
            f'tempo esgotado: {v["tempoEsgotado"]} | erros do comparador: {v["errosDoComparador"]}',
            f'  perguntas desnecessárias: {v["perguntasDesnecessarias"]} em '
            f'{v["execucoesComPerguntaMedida"]} execuções medidas',
            f'  tempo do agente: {v["segundosDoAgente"]} s ({v["segundosPorExecucao"]} s por execução)',
        ]
        lines += [f'  - {r["caso"]} #{r["repeticao"]} [{r["categoria"]}] {r["codigo"]}: {r["motivo"]}'[:300]
                  for r in results if r['versao'] == v['nome'] and r['categoria'] != 'acerto']
    lines.append('Poucas execuções não provam ganho geral. Este relatório não declara vencedor.')
    return '\n'.join(lines)


def parse(argv):
    parser = argparse.ArgumentParser(description='Compara duas versões dos fluxos do baak com o mesmo agente.')
    parser.add_argument('--baak', help='binário do baak usado no banco descartável')
    parser.add_argument('--flows', action='append', default=[],
                        help='diretório de fluxos ou git:<rev>[:<caminho>]; informe duas vezes (A e B)')
    parser.add_argument('--agent', help='comando do agente, sem shell. Marcadores: '
                                        + ', '.join('{%s}' % m for m in MARKERS))
    parser.add_argument('--cases', action='append', default=[], help='casos (repetível ou separados por vírgula)')
    parser.add_argument('--repeat', type=int, default=1, help='repetições de cada caso em cada versão')
    parser.add_argument('--timeout', type=float, default=900, help='segundos por execução do agente')
    parser.add_argument('--pass-env', action='append', default=[],
                        help='variável deste ambiente entregue ao agente (ex.: a chave da API)')
    parser.add_argument('--harness', default='claude', help='valor de {{harness}} nos fluxos')
    parser.add_argument('--scenarios', type=Path, default=SCENARIOS, help='diretório dos casos')
    parser.add_argument('--repo', type=Path, default=REPO, help='repositório usado por git:<rev>')
    parser.add_argument('--out', type=Path, help='arquivo do relatório JSON (padrão: um arquivo temporário)')
    parser.add_argument('--keep', type=Path, help='guarda os diretórios das execuções aqui, para inspeção')
    return parser.parse_args(argv)


def prepare_agent(options, guide):
    """The agent command and what it may see. Everything that can be wrong is found before the first (paid) execution."""
    if not options.agent:
        raise UsageError(
            'falta --agent: informe o comando que executa o agente. Nada foi executado e nenhum modelo foi chamado.\n'
            'Exemplo: --agent \'meu-agente --cwd {workdir} --instrucoes {flows} --pedido {prompt_file}\'\n'
            f'Veja {guide}.')
    template = shlex.split(options.agent)
    if not any('{prompt_file}' in part or '{prompt}' in part for part in template):
        raise UsageError('--agent precisa receber o pedido: use {prompt_file} ou {prompt}')
    if not options.baak or not Path(options.baak).is_file():
        raise UsageError('informe --baak com o caminho do binário do baak')
    options.baak = Path(options.baak).resolve()
    program = template[0]
    if '{' not in program and not shutil.which(program):
        raise UsageError(f'comando do agente não encontrado: {program}')
    if os.sep in program and not os.path.isabs(program) and '{' not in program:
        template[0] = os.path.abspath(program)  # the agent runs inside the project directory
    if options.repeat < 1 or options.timeout <= 0:
        raise UsageError('--repeat e --timeout precisam ser positivos')
    passed_env = {}
    for name in options.pass_env:
        if FORBIDDEN_ENV.match(name):
            raise UsageError(f'--pass-env {name}: essa variável quebraria o isolamento do baak')
        if name not in os.environ:
            raise UsageError(f'--pass-env {name}: a variável não existe neste ambiente')
        passed_env[name] = os.environ[name]
    if options.keep:
        options.keep.mkdir(parents=True, exist_ok=True)
    return template, passed_env


def prepare(options):
    template, passed_env = prepare_agent(options, 'docs/fluxos-dos-agentes.md')
    if len(options.flows) != 2:
        raise UsageError('informe --flows duas vezes: a versão A e a versão B')
    wanted = [n for item in options.cases for n in item.split(',') if n]
    return template, passed_env, load_cases(options.scenarios.resolve(), wanted)


def main(argv=None):
    options = parse(argv)
    try:
        template, passed_env, cases = prepare(options)
        with tempfile.TemporaryDirectory(prefix='fb-fluxos-') as scratch:
            versions = [resolve_flows(spec, label, Path(scratch), options.repo)
                        for label, spec in zip('AB', options.flows)]
            for version in versions:
                for case in cases:
                    flow = f'fluxos/{case.spec["fluxo"]}.md'
                    if not (version['dir'] / flow).is_file():
                        raise UsageError(f'a versão {version["origem"]} não tem {flow}')
            return compare(options, template, passed_env, cases, versions)
    except UsageError as error:
        print(error, file=sys.stderr)
        return 2


def compare(options, template, passed_env, cases, versions):
    if options.out:
        out = options.out
    else:
        handle, name = tempfile.mkstemp(prefix='flow-bench-', suffix='.json')
        os.close(handle)
        out = Path(name)
    total = len(cases) * len(versions) * options.repeat
    print(f'{total} execuções do agente ({len(cases)} casos, 2 versões, {options.repeat} repetições)',
          file=sys.stderr)
    results = []

    def save():
        report = {'casos': [c.name for c in cases], 'repeticoes': options.repeat, 'planejadas': total,
                  'versoes': summarize(versions, results), 'execucoes': results}
        out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    # versions alternate, so that a slow or unstable period of the provider hits both
    for repetition in range(1, options.repeat + 1):
        for case in cases:
            for version in versions:
                result = execute(case, version, repetition, options, template, passed_env)
                results.append(result)
                save()  # an interrupted comparison keeps what already ran
                print(f'[{len(results)}/{total}] {case.name} {version["nome"]}: {result["categoria"]} '
                      f'({result["codigo"]})', file=sys.stderr)
    print(text_report(summarize(versions, results), results))
    print(f'relatório: {out}')
    return 1 if any(r['categoria'] == 'erro' for r in results) else 0


if __name__ == '__main__':
    sys.exit(main())

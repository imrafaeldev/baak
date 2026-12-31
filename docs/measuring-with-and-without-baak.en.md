# Measuring with and without Baak

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](medir-com-e-sem-baak.md)

`scripts/value_bench.py` gives the same tasks to the same agent, with and without Baak, and shows what it got right, how long it
took and how much it spent. It picks no winner and uses no model as a judge: the grader is a program that runs what was left in the
project. The requests and the report are in Portuguese.

- [The three conditions](#the-three-conditions)
- [Cases](#cases)
- [How to run it](#how-to-run-it)
- [Report](#report)
- [Cost](#cost)
- [Limits](#limits)
- [Writing a case of your own](#writing-a-case-of-your-own)

## The three conditions

The project, the request and the agent command are the same. Only what the agent finds changes:

| Condition | What the agent has |
|---|---|
| `sem` (without) | Only the project |
| `arquivo` (file) | The project and the same facts written in `AGENTS.md` |
| `com` (with) | The project and the same facts in a disposable Baak, with the skill and the MCP server |

The default is `sem,com`. The `arquivo` condition answers another question: whether an instructions file would be enough.

## Cases

| Case | What it tests |
|---|---|
| `regra-fora-do-codigo` | A decision that is not visible in the code: discounts do not add up |
| `tentativa-que-falhou` | An approach that already caused an incident and looks good to whoever does not know |
| `fato-desatualizado` | The recorded fact is old and the code changed: repeating the record is the mistake |
| `tudo-no-codigo` | Everything is in one short file: Baak cannot help, and the case shows what it costs |

The last two exist so that Baak can lose.

## How to run it

You need the Baak binary, Python 3, Git and an agent that runs without interaction. You always give the command. Without `--agent`,
nothing runs.

```sh
python3 scripts/value_bench.py \
  --baak target/debug/baak \
  --conditions sem,arquivo,com --repeat 5 \
  --pass-env ANTHROPIC_API_KEY \
  --agent 'claude -p {prompt} --output-format json --mcp-config {mcp_config} --strict-mcp-config --add-dir {flows} --permission-mode bypassPermissions'
```

This command for Claude Code was not run here: check the options of your version. `bypassPermissions` lets the agent run any command
as your user.

The markers (`{prompt}`, `{prompt_file}`, `{mcp_config}` and the others), the isolation and the warnings are the ones of the
[comparison of flows](fluxos-dos-agentes.md#o-que-o-comando-do-agente-recebe) (in Portuguese). In the conditions without Baak, the
`baak` command does not exist for the agent, even if you have it installed.

| Option | Effect | Default |
|---|---|---|
| `--conditions` | Which conditions to compare | `sem,com` |
| `--cases` | Only these cases | all |
| `--repeat` | Repetitions of each case in each condition | 1 |
| `--timeout` | Seconds per run | 900 |
| `--out` | Where to write the JSON report | a temporary file |
| `--keep` | Keeps the directories of the runs for inspection | deletes everything |
| `--measure-node` | Shows the commands that keep the result as a measurement on that node | not shown |

## Report

- **Right answers** come first. Time and tokens are the median of **the right runs only**: being wrong quickly is not a gain.
- **Tokens and cost** are what the agent itself reported, in JSON with `usage`, such as the output of
  `claude -p --output-format json`. Tokens include the ones read from the cache. When the agent does not report them, the report says
  so. Nothing is estimated.
- **Pairs** compare the same task and the same repetition: in how many only one of the conditions got it right.
- **Without consulting Baak**: in how many runs the agent had Baak and did not use it. If this number is high, the comparison did not
  measure Baak, but its absence.

`--measure-node` only shows the commands. You check and run them, so that the result enters the history of the project.

## Cost

Each run is a full session of your agent. The total is cases × conditions × repetitions: the four cases with three conditions and
five repetitions are 60 sessions. The number is shown before it starts. To try the command, begin with `--cases tudo-no-codigo`,
which is 2 sessions.

## Limits

- These are four small cases, written by the people who make Baak. They show whether a behavior appeared, not how much you will gain.
- The knowledge is ready when the run starts. The time someone takes to record the facts is not counted.
- The project is tiny. In a large repository, both the cost of exploring and the cost of consulting change.
- The same agent answers differently from one run to another. A difference of one or two right answers may be chance.

## Writing a case of your own

The best case is a mistake your agent already made. Create a folder with:

- `case.json`: the request (`pedido`) and the knowledge (`conhecimento`), in the format of `baak record`;
- `base/`: the project at the moment the knowledge was recorded;
- `mudancas/`, optional: what changed in the project after that;
- `grade.py`: a function `grade(workdir, check)` that returns `(approved, code, reason)`. `check` runs a piece of Python against the
  project.

Then use `--scenarios <folder>`. Write the grader before running and prove that it refuses a wrong answer, as the recordings of the
cases here do. Their test runs in continuous integration, with no network and no model:

```sh
python3 scripts/test_value_bench.py target/debug/baak
```

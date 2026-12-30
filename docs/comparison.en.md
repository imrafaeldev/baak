# Baak and nearby projects

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](comparison.pt-BR.md)

This page helps you choose. It uses what each project says in its own README, read on **December 30, 2026**. These projects
change fast, so check them before deciding. If something here is wrong or old,
[open an issue](https://github.com/imrafaeldev/baak/issues).

## What Baak is about

Baak links three things that usually live apart: facts about the system, the requirements of the product and the evidence of
each change. The knowledge is written on purpose by you and your agents, each fact with a source. When the source changes, the
fact asks for a review.

The cost of that choice: a new project starts empty, and someone has to record what matters.

## OpenSpec

[OpenSpec](https://github.com/Fission-AI/OpenSpec) keeps specs and change proposals as Markdown in the repository, with commands
to explore, propose, apply and archive. It has its own dashboard, and a beta of stores to share specs across repositories.

- **Choose it** if you want specs as plain files, reviewed in the same pull request as the code.
- **Choose Baak** if you also want facts about the current system linked to those specs, with an alert when the code behind
  them changes, and evidence recorded for each scenario.

## Graphicle

[Graphicle](https://github.com/Graphicle-AI/graphicle) builds a graph of functions, classes, calls and imports by parsing the code,
and keeps it current with Git hooks. It also has project memory: a memory goes stale when the code it is about changes, and
the ones an agent proposes wait for approval.

- **Choose it** if you want the structure of the code mapped with no manual work, such as who calls a function.
- **Choose Baak** if what you miss is not in the syntax: business rules, decisions, requirements and what proves a change.

## projectmem

[projectmem](https://github.com/riponcm/projectmem) records issues, attempts, fixes and decisions in the repository, and warns the
agent before it repeats an approach that failed. It checks memories against the Git history and has a local dashboard.

- **Choose it** if your main problem is an agent that tries again what already failed.
- **Choose Baak** if you want a map of the system and its requirements, and not only the history of the work.

## claude-mem

[claude-mem](https://github.com/thedotmack/claude-mem) runs a second agent that takes notes while the first one works, and opens the
next session with an index of them. It supports many agents, and has optional cloud sync.

- **Choose it** if you want sessions remembered without recording anything.
- **Choose Baak** if you prefer fewer facts, written on purpose, with a source you can open and a state that says whether they
  still hold.

## Using them together

Baak talks to agents over MCP and does not take the place of files in your repository. You can keep a code graph or a session
memory next to it. Watch the size of the context: each tool adds its own instructions to the session.

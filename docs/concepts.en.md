# Concepts

[Back to the README](../README.md) · [All documents](README.md) · [Português (Brasil)](concepts.pt-BR.md)

Baak answers three questions about a system: **what it does today**, **what it should do** and **what proves a change**. Each
question has its own piece, and the pieces link to each other.

```mermaid
flowchart LR
    sources["Sources<br/>code, tests, docs, Git"] --> graph_["Knowledge graph<br/>what the system does"]
    graph_ --> change["Change<br/>how it will evolve"]
    spec["Spec<br/>what it should do"] --> change
    change -->|when it concludes| spec
    graph_ --> canvas["Canvas<br/>a visual explanation"]
```

- [The pieces](#the-pieces)
- [How a fact stays reliable](#how-a-fact-stays-reliable)
- [How a change is proved](#how-a-change-is-proved)
- [Why not just a CLAUDE.md?](#why-not-just-a-claudemd)
- [What Baak does not do](#what-baak-does-not-do)
- [Glossary](#glossary)

## The pieces

**Knowledge graph.** Facts about the system and the relations between them. A fact is a *node*: a service, a table, a business
rule, a decision. A relation is an *edge* with a reason: Checkout *calls* Payments because it charges the order.

**Failed attempt.** A type of fact for what was tried and did not work: what was done, why it failed and when it is worth trying
again. When an agent is about to touch the same subject or file, Baak shows the attempt before the other facts, so nobody
repeats the mistake. If it works one day, the fact becomes obsolete and the warning goes away.

**Spec.** What a part of the product must do today, as requirements with scenarios.

**Change.** A proposal to alter that behavior. It holds the requirement before and after, the tasks, the decisions and the
evidence. When it concludes, the Specs are updated.

**Canvas.** An explanation for people: diagrams, sequences, code with notes and a script that plays step by step. It links to
the facts it explains, so it also shows when they need a review.

## How a fact stays reliable

1. **It is recorded with a source.** For code, Baak keeps the file, the lines and a fingerprint of the content.
2. **The source is checked.** If the lines only moved, the fact follows them. If they changed or disappeared, the fact becomes
   **suspect**, and so does what depends on it.
3. **Someone reviews it.** A person or an agent compares the fact with the source and records the outcome: still valid, changed
   or no longer true.
4. **It expires if nobody looks.** Every fact has a review date. Confirmed facts get longer dates.
5. **Intact files postpone the date.** When a fact is due and every file it cites is unchanged, Baak moves the date by itself, for
   up to 90 days after the last review. This does not count as a review and does not raise the confidence. A fact that cites a
   web page, or only a conversation, still waits for someone. `sourceRenewalDays` in the schema changes the limit; 0 turns it off.

A matching source shows that the code is the same as when the fact was written. It does not show that the fact was right in the
first place. That is why every fact also keeps who wrote it and its history.

## How a change is proved

Each requirement has scenarios, written as WHEN and THEN. For each one, the Change records evidence: a test that ran, with the
command and the output, or an inspection. Baak can run the command itself and store the result.

Evidence belongs to one revision and to the files it covered. If the contract or the code changes, it shows as **outdated**.

Approval and verification are records, not locks: a Change can conclude without them, and Baak shows what was missing. Your
team decides whether to require them.

## Why not just a CLAUDE.md?

Keep your `CLAUDE.md` or `AGENTS.md`. They are the right place for short instructions that apply to every session. Knowledge
about the system has other needs:

| | Instruction file | Baak |
|---|---|---|
| **Loaded** | Whole, in every session | Only what matters to the task |
| **When the code changes** | Stays as it is | The fact becomes suspect |
| **Where it came from** | Whatever the author wrote | A source on every fact |
| **Shared between agents** | A file for each convention | The same project for all of them |
| **For people** | Text | Graph, Canvas, roadmap and search |

A small project with a stable set of instructions may not need more than the file.

## What Baak does not do

- It does not read your whole code base to build the graph. A new project starts empty. There is a structural extraction for
  some patterns (HTTP routes in Go, SQL migrations and Kafka topics), turned on by project.
- It does not write code. Your agent does, with what Baak knows.
- It does not decide whether a fact is true. It shows the source, the author and the history, and asks for a review.

## Glossary

| Term | Meaning |
|---|---|
| **Fact** or **node** | One verifiable statement about the system |
| **Relation** or **edge** | A typed link between two facts, with its reason |
| **Source** | Where a fact comes from: code, document, conversation or research |
| **Suspect** | The source, or something the fact depends on, has changed |
| **Expired** | The review date has passed |
| **Obsolete** | No longer true, kept for the history |
| **Spec** | The current requirements of a capability |
| **Scenario** | A WHEN and THEN check of a requirement |
| **Change** | A versioned proposal to alter behavior, with tasks and evidence |
| **Evidence** | The proof of one scenario: a test or an inspection |
| **Canvas** | A visual explanation linked to facts and code |
| **Work item** | A unit of work that gathers facts, Changes and sessions |
| **Harness** | The program that runs the agent, such as Claude Code or Codex |

The names used in the data and in the API are in [Languages](i18n.en.md#glossary).

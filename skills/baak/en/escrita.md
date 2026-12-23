## Writing: text that someone else can understand

Whoever reads a node, a canvas or a Change did not see your session. Write for that person without losing facts.

## Reader

- Start with the answer or the fact.
- Make the summary understandable on its own, without the title or the conversation.
- Say what a thing does before naming its identifier.
- Explain each acronym and task code the first time.
- Outside diagrams and notation, write the word instead of an arrow.

## What to protect

When you tighten a text, keep:

- numbers, dates and names;
- caveats and degree of certainty: "seems" does not become "is", and "usually" does not become "always";
- quotes, code and ids, exactly as they are;
- the terms in `semantica.termos`, which are literal.

## What to cut

- A first sentence that only repeats the title.
- Text that talks about the document itself.
- A contrast with something nobody said.
- A punchline at the end.
- List items added only to make three.
- Decorative bold.
- Leftovers from the conversation, such as "as requested" or "great question".

## Example: a node summary

Node title: "Skill installation by baak install".

Before:

> Skill installation by baak install: this node describes `install_skill` → copies the skill to Claude Code, Codex and Cursor, not to OpenCode; user's folder → kept, unless `--force`.

After:

> `baak install` copies the skill to Claude Code, Codex and Cursor, but not to OpenCode. If the skill folder belongs to the user, it is kept, except with `--force`. `install_skill` does the copy.

Both carry the same facts. The second drops the title and the arrows.

Based on ideas from [humanizer](https://github.com/blader/humanizer) and [humanizar-texto-ia](https://vverner.com/skills/humanizar-texto-ia/), both MIT.

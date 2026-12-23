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

## What the viewer recognizes

The text stays plain prose. Written this way, it also becomes a link, a block or a warning on screen:

- Start the sentence with its label and a colon when it has that role: `Cause:`, `Fix:`, `Discarded:`,
  `Known limits:`, `Evidence:`. One subject per label.
- Say what is not confirmed in the right words: "Assumption", "to be confirmed", "not tested". Those sentences are
  gathered at the top. Do not use them for what has been checked.
- Write one obligation per sentence, with a single force word across the project: `MUST` in English, `DEVE` in
  Portuguese.
- Three or more items go in a list, not in a paragraph full of semicolons.
- Give the scenario a name that says its case, different from the requirement's name. What holds for every scenario
  goes in the statement.
- Write the repository next to the pull request ("Commons #158"), the route with its method
  (`GET /api/v1/orders/{id}`) and the whole requirement reference (`capability#requirement`).
- Date what was observed, with the year: "observed on 2026-12-21".
- A business acronym deserves its own node, with the acronym first in the title: "GMV (gross merchandise value)". From
  then on it explains itself in any text.

## Example: a node summary

Node title: "Skill installation by baak install".

Before:

> Skill installation by baak install: this node describes `install_skill` → copies the skill to Claude Code, Codex, Cursor and OpenCode; user's folder → kept, unless `--force`.

After:

> `baak install` copies the skill to Claude Code, Codex, Cursor and OpenCode. If the skill folder belongs to the user, it is kept, except with `--force`. `install_skill` does the copy.

Both carry the same facts. The second drops the title and the arrows.

Based on ideas from [humanizer](https://github.com/blader/humanizer) and [humanizar-texto-ia](https://vverner.com/skills/humanizar-texto-ia/), both MIT.

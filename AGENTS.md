# Working on Baak

## Private names never enter this repository

This repository is public. The projects people keep in Baak are not. Never write the name of a real client, company,
project, repository, domain or task number of someone's workspace in code, tests, comments, docs, release notes,
screenshots, file names, branch names or commit messages. That includes data copied from a local Baak database.

- Use a neutral shop instead: `shop`, `shop-wallet`, `SHOP-123`, orders, payments.
- Anything specific to one workspace is configuration of that project (`baak project set-layout`, the schema), never a
  constant in the code.
- The names live only on each machine, in `<git dir>/info/private-names`, one regular expression per line. Never copy
  that list, or a name from it, into a tracked file.
- `python3 scripts/private_names.py --install` installs the hooks that block a commit, a message or a push with one of
  them. Run it in every new clone. Never bypass them with `--no-verify`: fix the text.
- `python3 scripts/private_names.py` checks every tracked file. Images are not read: look at each one before adding it.

# Contributing

This file is for the coding agent that prepares your issue or pull request. If you are a person, give it to your agent.

Hephaistos belongs to Trio Forge Studio. A small team builds it with its own agents, and review time is what limits the project. An agent can write a pull request in minutes. A person needs much longer to review it.

## What we accept

We accept a pull request that fixes a bug. These count as bugs:

- A trial or a scenario that passes when the game or the tool is broken.
- A trial or a scenario that fails when nothing is broken.
- A crash, or an error that the game logs.
- A script that leaves Roblox Studio, Rojo or an rbx-forge session running.
- A statement in a README that the code or a new run of the trial does not back.

We also accept a pull request that a maintainer asked for. Link the request.

We close these without review:

- New features in the game or in the trials.
- New trials, and changes to the plan of a phase.
- A new library in the game, or a library that replaces one.
- Refactors and cleanups that fix no bug.

Open an issue for an idea instead.

## Before you start

Search the open issues and pull requests. If one covers your bug, test it and comment with what you saw. A comment on an existing pull request helps more than a second pull request.

A small fix for an obvious bug needs no issue. For a larger fix, open an issue that shows the bug first.

## Rules for a pull request

Every pull request from outside the team follows these rules, drafts included. A pull request that follows them can still be closed. We owe no review and no merge.

### Fix one problem

Put every change that the fix needs in the pull request, in `game/`, `trials/` and the READMEs. Put a cleanup, a refactor or a second fix in a pull request of its own.

### Follow AGENTS.md

[AGENTS.md](AGENTS.md) lists the commands and the rules of the repository. Read all of it before you change code. The rules that agents break most often:

- Scenarios drive the game from outside. Put no scenario code and no test hook in `game/src/`.
- Only the adapters in `game/src/server/saves/` call a save library.
- Every dependency has an exact version.
- Only one Roblox Studio runs at a time. Never start Studio yourself. `play.ts` starts and stops it through rbx-forge.

### Show that it works

Name each command that you ran and what it printed. A gameplay change needs a scenario that passes, such as `node play.ts loop`. A build that compiles proves nothing about the game, and "tests pass" is not evidence.

The trials need Windows, Roblox Studio and about 6 GB of free memory. If you could not run a check, say which check and why.

For a change that a player sees, attach a screenshot of the playtest to the pull request. Cut the Roblox account name out of it. Do not commit screenshots.

### Keep private data out

Never commit `trials/results/`. Its screenshots show a real Roblox account. Never commit a secret, a token or personal data. The repository is public.

### Write the title and the body

Use a conventional commit title in plain language, such as `fix(trials): fail on a Studio that stays open`. Fill in every section of the [pull request template](.github/pull_request_template.md).

Add no co-author line and no "generated with" line to a commit. Name the model and the harness that did the work at the end of the pull request body instead.

## When we close a pull request

We close a pull request that breaks a rule, and we say which rule. Fix the problem and comment on the pull request, or open a new one that links the old one.

## License

Hephaistos uses the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Your contribution is published under the same license.

## Setup

[Install](README.md#install) in the README lists the requirements and the install commands. [AGENTS.md](AGENTS.md#commands) lists the commands that compile, test and play the game.

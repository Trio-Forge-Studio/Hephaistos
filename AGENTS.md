# Agent instructions

Hephaistos is a desktop hub where coding agents build Roblox games and check their own work. It is an Electron app. The project restarted on 11 December 2026, and the first milestone is not built yet.

Read [docs/spec.md](docs/spec.md) before you change anything. It holds the architecture and the roadmap. [docs/lessons.md](docs/lessons.md) holds what the first Hephaistos proved. Check it before you decide how to drive Studio, ree, the compiler or a playtest.

## Layout

```text
docs/
  spec.md         The product spec and the roadmap
  lessons.md      What the first Hephaistos proved
  vibestarter.md  What Vibestarter 4.6.0 does, the bar Hephaistos must clear
```

The code of the first Hephaistos is in the git history at commit `1cb4bae`. Read it with `git show 1cb4bae:<path>`, and do not restore it into the tree as it is.

## Rules

- Never start Studio by hand. The hub starts it through rbx-forge. One Studio uses 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, on a laptop with 15 GB.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.
- Fix the version of every dependency and every external tool.
- Prove a change with a check that ran, and name the command and what it printed. A build that compiles proves nothing about a game.
- Studio screenshots show a real Roblox account. Never commit them.
- This repository is public. Never commit a secret, a token or personal data.
- Add no co-author line and no "generated with" line to a commit.

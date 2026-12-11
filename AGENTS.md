# Agent instructions

Hephaistos is a desktop hub where coding agents build Roblox games and check their own work. It is an Electron app built on Effect 4. The project restarted on 11 December 2026. The app shell exists, and the first milestone, M0, is not finished.

Read [docs/spec.md](docs/spec.md) before you change anything. It holds the architecture and the roadmap. [docs/lessons.md](docs/lessons.md) holds what the first Hephaistos proved. Check it before you decide how to drive Studio, ree, the compiler or a playtest.

## Layout

```text
apps/
  desktop/          The hub, an Electron app
    src/shared/     The bridge contract: channel names and result schemas
    src/main/       The main process: Effect services and layers
    src/preload/    The bridge that the page sees
    src/renderer/   The React UI
    scripts/        The dev, start and smoke launchers
    drizzle/        SQL migrations, written by Drizzle Kit
docs/
  spec.md           The product spec, the stack and the roadmap
  lessons.md        What the first Hephaistos proved
  vibestarter.md    What Vibestarter 4.6.0 does, the bar Hephaistos must clear
```

The code of the first Hephaistos is in the git history at commit `1cb4bae`. Read it with `git show 1cb4bae:<path>`, and do not restore it into the tree as it is.

## Commands

Run them from the repository root. `vp` is [Vite+](https://viteplus.dev). It takes the Node version from `.node-version` and the pnpm version from `package.json`.

| Command        | What it does                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `vp install`   | Installs the dependencies                                                                          |
| `vp run check` | Checks the format, the lint rules and the types                                                    |
| `vp fmt`       | Fixes the format                                                                                   |
| `vp run test`  | Runs the unit tests                                                                                |
| `vp run build` | Builds the renderer, the main process and the preload                                              |
| `vp run smoke` | Starts the built app on an empty data folder, checks what its window shows, and saves a screenshot |
| `vp run dev`   | Starts the app with hot reload. Its data goes to `.hephaistos/`, never to the real data folder     |
| `vp run start` | Starts the built app on the real data folder, `%APPDATA%\Hephaistos`                               |

- `vp run check` must pass before a commit. A lint rule is an error or it is off.
- `vp run smoke` needs `vp run build` first. It is the proof for any change to the main process, the preload or the bridge.
- pnpm does not download Electron's binary. The launchers download it on their first run.
- To change the database, edit `apps/desktop/src/main/persistence/schema.ts`, then run `vp exec drizzle-kit generate --name <name>` in `apps/desktop`. Never edit a migration that is merged.

## Code

- **Effect 4, not Effect 3.** Many names changed. Read `apps/desktop/node_modules/effect/AGENTS.md` and the code next to yours before you write from memory. [t3code](https://github.com/pingdotgg/t3code) is the reference for an Electron app on Effect.
- **Services.** A service is a `Context.Service` class with a `static readonly layer`. `src/main/main.ts` is the only place that puts the layers together.
- **Errors.** An error is a `Schema.TaggedError`. Main-process code uses no `try`, no `throw` and no `async`, except inside a callback that Electron calls.
- **The bridge.** To add a call from the page to the main process, add the channel in `src/shared/channels.ts`, its result schema in `src/shared/contract.ts`, the handler in `src/main/app/Hub.ts`, and the function in `src/preload/preload.ts`. The preload imports nothing but `channels.ts` and Electron.
- **One Node version.** The main process runs on the Node inside Electron, and `.node-version` names the same version for the tooling and the tests. When you update Electron, update `.node-version` and `engines.node` in `package.json` with it. `vp run smoke` fails when they differ.

## Rules

- Never start Studio by hand. The hub starts it through rbx-forge. One Studio uses 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, on a laptop with 15 GB.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.
- Fix the version of every dependency and every external tool.
- Prove a change with a check that ran, and name the command and what it printed. A build that compiles proves nothing about a game.
- Studio screenshots show a real Roblox account. Never commit them.
- This repository is public. Never commit a secret, a token or personal data.
- Add no co-author line and no "generated with" line to a commit.

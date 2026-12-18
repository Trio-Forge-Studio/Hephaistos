# Agent instructions

Rofoundry is a desktop hub where coding agents build Roblox games and check their own work. It is an Electron app built on Effect 4. The project restarted on 11 December 2026. Until 16 December 2026 the product was named Hephaistos, and the engine that came before the restart keeps that name in these docs. The top of docs/spec.md records which milestones are complete.

## Docs

Read the part that covers the area you change, not the whole file.

| File                                         | What it holds                                                                                                     |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [docs/spec.md](docs/spec.md)                 | The architecture, the stack and the roadmap                                                                       |
| [docs/lessons.md](docs/lessons.md)           | What the first Hephaistos proved. Check it before you decide how to drive Studio, ree, the compiler or a playtest |
| [docs/vibestarter.md](docs/vibestarter.md)   | What Vibestarter 4.6.0 does, the bar Rofoundry must clear                                                         |
| [docs/cloud.md](docs/cloud.md)               | Pricing decisions, what the cloud Worker does, the backend sketch and addon ideas                                 |
| [docs/cloud-deploy.md](docs/cloud-deploy.md) | How the Worker and the website deploy: staging, production and CI                                                 |

`apps/desktop` is the Electron shell and React UI, `apps/server` the local Effect RPC server, `apps/cloud` the Cloudflare Worker for accounts and sign-in, and `apps/web` the static site. `packages/contracts` holds the schemas and RPC definitions, and `packages/game-template` the locked Roblox game starter.

The code of the first Hephaistos is in the git history at commit `1cb4bae`. Read it with `git show 1cb4bae:<path>`, and do not restore it into the tree as it is.

## Commands

Run them from the repository root. `vp` is [Vite+](https://viteplus.dev). It takes the Node version from `.node-version` and the pnpm version from `package.json`.

| Command             | What it does                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `vp install`        | Installs the dependencies                                                                                           |
| `vp run check`      | Checks the format, the lint rules and the types                                                                     |
| `vp fmt`            | Fixes the format                                                                                                    |
| `vp run test`       | Runs the unit tests                                                                                                 |
| `vp run build`      | Builds the local server, Electron main process, preload and renderer                                                |
| `vp run smoke`      | Starts the built app on a seeded database from an older build, checks what its window shows, and saves a screenshot |
| `vp run smoke:auth` | Checks account and device flows in Chromium against a local Worker and saves screenshots                            |
| `vp run headless`   | Runs the built app offscreen on a throwaway profile, and drives and screenshots it                                  |
| `vp run dev`        | Starts the app with hot reload in a visible window. Its data goes to `.rofoundry/`                                  |
| `vp run start`      | Starts the built app in a visible window on the real data folder, `%APPDATA%\Rofoundry`                             |

- [.claude/skills/verify/SKILL.md](.claude/skills/verify/SKILL.md) says which check proves which change and how to drive the app headless. A visible window takes over the user's desktop, so open one only when the user asks.
- A lint rule is an error or it is off.
- pnpm does not download Electron's binary. The launchers download it on their first run.
- To change the database, edit `apps/server/src/persistence/schema.ts`, then run `vp exec drizzle-kit generate --name <name>` in `apps/server`. A merged migration has already run on someone's database, so add a new one instead of editing it.

## Code

- **Effect 4, not Effect 3.** Many names changed. Read `apps/desktop/node_modules/effect/AGENTS.md` and the code next to yours before you write from memory. [t3code](https://github.com/pingdotgg/t3code) is the reference for an Electron app on Effect.
- **Services.** A service is a `Context.Service` class with a `static readonly layer`. Compose desktop layers in `apps/desktop/src/main/main.ts` and server layers in `apps/server/src/main.ts` and `apps/server/src/Server.ts`.
- **Errors.** An error is a `Schema.TaggedError`. Main-process code uses no `try`, no `throw` and no `async`, except inside a callback that Electron calls.
- **RPC.** Add each product operation to `packages/contracts/src/index.ts`, implement its handler in `apps/server/src/Server.ts`, and call it in `apps/desktop/src/renderer`. Server services have no Electron dependencies. Reserve desktop IPC for bootstrap and native actions. The preload imports only `channels.ts` and Electron.
- **Tests run on Linux.** The release runs `vp run test` on Ubuntu. Gate a test that needs Windows with `it.runIf(process.platform === "win32")`. The release runs every test file that contains that call on Windows.
- **One Node version.** The desktop and its server run on the Node inside Electron, and `.node-version` names the same version for the tooling and the tests. When you update Electron, update `.node-version` and `engines.node` in `package.json` with it. `vp run smoke` fails when they differ.

## Rules

- The hub starts Studio through rbx-forge, so do not start it yourself. One Studio uses 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, on a laptop with 15 GB.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.
- Fix the version of every dependency and every external tool.
- Prove a change with a check that ran, and name the command and what it printed. A build that compiles proves nothing about a game.
- A pull request that changes desktop UI includes light and dark screenshots of the built app. The verify skill says how to take them.
- This repository is public, so a commit carries no secret, token, personal data or Studio screenshot. A Studio screenshot shows a real Roblox account.

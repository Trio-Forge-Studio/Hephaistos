# Agent instructions

This game comes from the Hephaistos game template. The template fixes one library for each job. Do not add a second library for a job in the table below.

## Commands

- `bun run compile` compiles the game once and prints the errors of roblox-ts as JSON.
- `bun run lint` runs oxlint with the rules of `.oxlintrc.json`. It exits with 1 on a finding.
- `bun run test` runs the compiled Jest specs inside ree. Compile first. It exits with 1 when a test fails or when no test ran.

## Layout

```text
src/shared/     Code for the server and the client
src/server/     Server code
src/client/     Client code
test/           The Jest harness that ree runs
lint/           The lint rule that oxlint does not have
```

## Libraries

| Job | Library |
|---|---|
| Framework | Flamework |
| Networking | Tether |
| State | Charm, with charm-sync |
| UI | Vide, with vide-charm |
| Motion | Ripple, with vide-ripple |
| Cleanup | Janitor |
| Logs | rbx-log |

## Rules

- Keep the rules of the game in pure modules under `src/shared/`. A rule takes a state and a command and returns the next state. It touches no Instance and no clock.
- Let one Flamework service own each piece of state as a Charm atom. Clients read the state through charm-sync.
- Send every text that a player sees through `text()` of `src/shared/text.ts`. Add the text to the table in that file. Lint rejects a text written directly in a `Text` property.
- Write a spec next to the module that it tests, as `<module>.spec.ts`. Only spec files import Jest or another spec, because the place of the game holds no spec. Lint rejects the import elsewhere.
- Client code and shared code cannot import server code. Server code and shared code cannot import client code. The compiler rejects these imports.
- The sync message declares its payload as `unknown`, because the Tether serializer rejects some types of state. Read the payload with `syncPayloads` of `src/shared/network.ts`.
- Write logs with `Log` from `@rbxts/log`. `startLog` prints each event as one line that starts with `@log`.
- Do not change the protected files. They are `default.project.json`, `test.project.json`, `tsconfig.json`, `.oxlintrc.json` and `lint/`.
- Fix the version of every dependency. `bunfig.toml` sets `exact = true`.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.

# The engine

The engine is a Rust command named `heph`. It has no UI. An agent calls it to replay a scenario of a game and to get a verdict. Run every command below from the root of the repository.

```sh
cd engine
cargo build --locked --bins
./target/debug/heph check scenarios/boot.toml scenarios/loop.toml
```

`heph check` reads scenario files and names every mistake in them in one pass. It needs no Studio. It exits with 0 when every file is valid, and with 2 otherwise. With `--json` it prints one JSON report.

## Scenarios

A scenario is a TOML file with a list of steps. A step does at most one action, then waits for expected results that the engine reads from the running game. The engine owns the control flow, which is the polls, the timeouts and the verdict. The file owns what only the game knows, which is the Luau expressions that read its state.

| Document | Content |
|---|---|
| [`docs/scenario-format.md`](docs/scenario-format.md) | The reference of the format, with every key, every action and the rule that gives the verdict. |
| [`docs/scenario-format-decision.md`](docs/scenario-format-decision.md) | What the format had to do, what was chosen, and the nine options that were rejected. |

`engine/scenarios/` holds the scenarios `boot` and `loop` of Nest Raid in this format. They state the same checks as the two files in `trials/scenarios/`. They stay in `engine/` until `heph` replaces `trials/play.ts`, and then move into the game project.

# Counter

Use Bun 1.4.5. Run `bun install --frozen-lockfile` and `rokit install` in a fresh checkout. Run `bun run lint` and `bun run compile` after edits. Run `bun run build` for a local game.rbxl. Use `bun x forge` for Forge.

The hub manages Studio. Use its build, studio_query, studio_run, studio_logs and studio_screenshot tools when available. Run scenarios/boot.toml through the hub when playtests are available. Leave publishing to the human.

Keep rules pure. The server owns counts and grants purchases. Only src/server/saves.ts accesses ProfileStore. Studio uses mock saves. Never replace a failed load with defaults. Configure starting count, increments and developer product IDs with their rewards in src/shared/config.ts. Leave products empty until real IDs exist. Keep player text in src/shared/text.ts and use text() in the HUD.

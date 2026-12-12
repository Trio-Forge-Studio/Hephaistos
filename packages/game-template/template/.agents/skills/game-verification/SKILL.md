---
name: game-verification
description: Verify game changes, write scenarios and interpret hub evidence.
---

Run `bun run lint` and `bun run compile`. Use the hub's build tool when available. To prove sync, read the changed instance or script through studio_query or a read-only studio_run in this thread's paired edit place. Record the observed value. Check studio_logs for errors.

Use `scenarios/boot.toml` as the starting point for a player check. Wait for readiness with wait_for, then use expect for values that must already hold at that poll. Capture the relevant state after the action. Keep scenarios outside src/.

Report the playtest tool's verdict and evidence. PASS requires matching script hashes for the current build, both console markers with no script errors, completed steps and true expectations. A false expectation on a valid run is FAIL. A stale place or incomplete observation is INCONCLUSIVE even if a check failed. Preserve the tool's reason. If playtest is absent, describe what remains untested.

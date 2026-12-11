---
name: roblox-principle-protect-player-saves
description: Change ProfileStore sessions, migrations or persisted player data safely.
---

Keep ProfileStore access in `src/server/saves.ts` and use the mock store in Studio. Preserve the store name and user key. Never reset live data, force a session takeover or substitute defaults after an invalid or failed load. End unusable sessions and block writes after session loss.

Test migrations on synthetic old, current and malformed records. Preserve unknown fields and receipts. Check that running the migration twice yields the same result and that failure leaves the original intact. Verify leave during load and rejoin without touching live saves.

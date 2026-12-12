---
name: luau-best-practices
description: Write Luau scenario expressions or inspect a synced place through the hub.
---

Choose the side that owns the observation. Read a player's GUI on the client and authoritative state on the server. Return a boolean for an expectation. Check for missing children before reading properties.

Keep reads free of writes, sleeps and polling loops. Let the scenario step set the timeout. A missing instance should produce a useful unmet condition instead of an indexing error.

For a compiler issue, compare emitted Luau with its TypeScript source. Fix the source and recompile. Leave generated files and vendored ProfileStore intact.

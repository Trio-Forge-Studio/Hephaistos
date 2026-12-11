---
name: game-engineering
description: Plan a game feature or refactor across the client, server and shared rules.
---

Start with one player action and its visible result. Trace it from the HUD through the message, authoritative state change and returned signal. Identify which part owns the change before adding a service.

Keep calculations independent of instances, time and storage. Pass in the values they need. For example, a counter rule can take a count and increment, while the service decides whether a press is allowed. Check the boundary case and the ordinary action through the same path.

When replacing a message or state shape, update senders and receivers together. Treat saved data separately because older records survive a code change.

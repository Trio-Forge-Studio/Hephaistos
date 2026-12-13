import { type AgentModelSettings } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { expect, it, vi } from "vitest";
import { change, setScriptModel, syncAgentModels } from "./providerSettings.ts";

it("syncs a separate 3D default and clears it when hidden", async () => {
  vi.stubGlobal("localStorage", { setItem: vi.fn() });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* Queue.unbounded<AgentModelSettings>();
          yield* syncAgentModels((input) => Queue.offer(updates, input).pipe(Effect.asVoid));
          expect((yield* Queue.take(updates)).scriptModel).toBeUndefined();
          change("codex", { custom: ["custom"] });
          yield* Queue.take(updates);
          const model = { provider: "codex", model: "custom" } as const;
          setScriptModel(model);
          const selected = yield* Queue.take(updates);
          expect(selected.scriptModel).toEqual(model);
          expect(selected.textModel).toBeUndefined();
          change("codex", { hidden: ["custom"] });
          expect((yield* Queue.take(updates)).scriptModel).toBeUndefined();
        }),
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

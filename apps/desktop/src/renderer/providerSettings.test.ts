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
          const model = { provider: "codex", model: "discovered" } as const;
          setScriptModel(model, [{ id: model.model, name: "Discovered" }]);
          const selected = yield* Queue.take(updates);
          expect(selected.scriptModel).toEqual(model);
          expect(selected.textModel).toBeUndefined();
          change("codex", { hidden: [model.model] });
          expect((yield* Queue.take(updates)).scriptModel).toBeUndefined();
        }),
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { agentCatalog, codexPage } from "./Providers.ts";

it.effect(
  "agents see connected models and custom IDs allowed by the current desktop settings",
  () =>
    Effect.gen(function* () {
      const catalog = agentCatalog((provider) =>
        Effect.succeed({
          status: provider === "claude" ? "connected" : "signedOut",
          version: "1",
          runtimePath: "private",
          plan: "",
          limits: [],
          models: [
            { id: "one", name: "One", fast: true },
            { id: "two", name: "Two" },
          ],
        }),
      );
      const enabled = { enabled: true, hidden: ["two"], custom: ["one", "extra"] };
      assert.deepStrictEqual(yield* catalog.models("claude"), []);
      assert.isFalse(catalog.allows("claude", "one"));
      yield* catalog.setAgentModels({ providers: { claude: enabled, codex: enabled } });
      assert.isTrue(catalog.allows("claude", "one"));
      assert.isFalse(catalog.allows("claude", "two"));
      assert.deepStrictEqual(yield* catalog.models("claude"), [
        { id: "one", name: "One", fast: true },
        { id: "extra", name: "extra" },
      ]);
      assert.deepStrictEqual(yield* catalog.models("codex"), []);
      yield* catalog.setAgentModels({
        providers: { claude: { ...enabled, enabled: false }, codex: enabled },
      });
      assert.deepStrictEqual(yield* catalog.models("claude"), []);
    }),
);

it("reads each model's advertised order, default and pagination without inventing custom levels", () => {
  const levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"] as const;
  const entry = (id: string, efforts: string[], defaultReasoningEffort: string) => ({
    id,
    displayName: id,
    defaultReasoningEffort,
    supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort })),
  });
  const result = codexPage({
    nextCursor: "more",
    data: [
      entry("astra", [...levels, "auto", "unknown", "low"], "max"),
      { ...entry("sol", levels.slice(0, -1), "persistent"), isDefault: true },
      { id: "other", displayName: "Other" },
    ],
  });
  assert.strictEqual(result?.nextCursor, "more");
  assert.deepStrictEqual(
    result?.models.map((m) => [m.id, m.efforts, m.defaultEffort, m.default]),
    [
      ["astra", levels, "max", false],
      ["sol", levels.slice(0, -1), "medium", true],
      ["other", [], undefined, false],
    ],
  );
});

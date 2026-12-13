import { assert, it } from "@effect/vitest";
import { readOverrides } from "./store.ts";

it("keeps explicit unassignments and valid bindings while discarding corrupt overrides", () => {
  for (const raw of [null, "{", "null", "42", "[]"]) assert.deepEqual(readOverrides(raw), {});
  assert.deepEqual(
    readOverrides(
      JSON.stringify({
        unknown: [{ key: "ctrl+k" }],
        "settings.open": {},
        "view.map": [
          null,
          { key: 4 },
          { key: "ctrl+" },
          { key: "x", when: "(" },
          { key: "y", when: 42 },
          { key: "ctrl+m", when: "projectOpen" },
        ],
        "tab.close": [],
        "usage.open": [{ key: "ctrl" }],
        "project.new": [{ key: "ctrl+b" }],
      }),
    ),
    {
      "view.map": [{ key: "ctrl+m", when: "projectOpen" }],
      "tab.close": [],
      "project.new": [{ key: "ctrl+b" }],
    },
  );
});

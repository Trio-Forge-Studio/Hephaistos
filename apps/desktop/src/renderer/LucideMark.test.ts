import { ProjectIcon } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { icons } from "lucide-react";
import { expect, it } from "vitest";

import { searchIcons } from "./LucideMark.tsx";

it("makes every installed Lucide icon searchable and storable", () => {
  const catalog = new Set(searchIcons(""));
  const valid = Schema.is(ProjectIcon);
  for (const name of Object.keys(icons)) {
    expect(catalog.has(name), name).toBe(true);
    expect(valid({ kind: "lucide", name }), name).toBe(true);
  }
});

it("finds Lucide names by words, partial names, aliases and exact matches", () => {
  expect(searchIcons("ferris wheel")[0]).toBe("FerrisWheel");
  expect(searchIcons("SQUARE-mouse_pointer")).toContain("SquareMousePointer");
  expect(searchIcons("fingerprint")[0]).toBe("Fingerprint");
  expect(searchIcons("arrow")).toContain("ArrowUp01");
  expect(searchIcons("zoom-in")[0]).toBe("ZoomIn");
  expect(searchIcons("no-such-icon")).toEqual([]);
});

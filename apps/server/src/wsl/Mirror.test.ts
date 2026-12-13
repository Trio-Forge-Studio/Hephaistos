import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { applyFiles, delta, mirrorProject, validPath } from "./Mirror.ts";

it("maps Rojo paths only into the managed Windows mirror", () => {
  const project = (path: unknown) => JSON.stringify({ tree: { Shared: { $path: path } } });
  expect(mirrorProject(project("out/shared"))).toBe(project("mirror/out/shared"));
  for (const path of [
    "../out",
    "map/../plugins",
    "C:/Users",
    "/etc",
    "out\\..\\secrets",
    "out//file",
    { optional: "map" },
  ])
    expect(() => mirrorProject(project(path))).toThrow();
  for (const path of [
    "map/../x.lua",
    "map/NUL.lua",
    "out/X.Project.JSON",
    "out/x.lua:alt.lua",
    "include/x.exe",
    "src/a.ts",
    "out/./x.lua",
  ])
    expect(validPath(path)).toBe(false);
});

it("applies binary edits and removals, rejecting invalid batches before writing", async () => {
  const root = await mkdtemp(join(tmpdir(), "hephaistos-mirror-"));
  const file = "map/Map.rbxm";
  const script = "out/shared/config.luau";
  const before = new Map([
    [file, "AAEA"],
    [script, "AQ=="],
  ]);
  const after = new Map([[script, "Aw=="]]);
  try {
    await applyFiles(root, delta(new Map(), before));
    expect(await readFile(join(root, file))).toEqual(Buffer.from([0, 1, 0]));
    await expect(
      applyFiles(root, [
        [file, null],
        ["map/../oops.lua", ""],
      ]),
    ).rejects.toThrow();
    expect(await readFile(join(root, file))).toHaveLength(3);
    await applyFiles(root, delta(before, after));
    await expect(readFile(join(root, file))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(root, script))).toEqual(Buffer.from([3]));
    expect(delta(after, after)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

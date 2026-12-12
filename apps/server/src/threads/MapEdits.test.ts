import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type MapAction, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { assert, expect, it, onTestFinished } from "vitest";
import type { StudioQuery } from "../studio/Companion.ts";
import { provision } from "../toolchain/Toolchain.ts";
import { make } from "./MapEdits.ts";

const execute = promisify(execFile);
const begin = { type: "begin", name: "Pier" } as const;
async function setup() {
  const home = await mkdtemp(join(tmpdir(), "hephaistos-map-"));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(home, "worktree");
  const owner = { id: ThreadId.make(randomUUID()), folder };
  const git = (...args: string[]) =>
    execute(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "core.hooksPath=",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: folder, windowsHide: true },
    );
  const map = join(folder, "map");
  const target = join(map, "Pier.model.json");
  const metadata = join(map, "init.meta.json");
  await mkdir(map, { recursive: true });
  await writeFile(metadata, '{"ignoreUnknownInstances":true}');
  await writeFile(
    join(folder, "default.project.json"),
    JSON.stringify({
      name: "Test",
      tree: {
        $className: "DataModel",
        Workspace: { $className: "Workspace", Map: { $path: "map" } },
      },
    }),
  );
  await git("init", "-q");
  await git("add", ".");
  await git("commit", "-qm", "Initial");
  const children: { name: string; className: string }[] = [];
  const part = {
    name: "Pier",
    className: "Part",
    children: [] as { name: string; className: string }[],
    properties: {
      Anchored: "true",
      Shape: "Enum.PartType.Block",
      CFrame: "4, 8, -2, 1, 0, 0, 0, 1, 0, 0, 0, 1",
      Size: "3, 4, 5",
      Color: "1, 0.5, 0",
      Material: "Enum.Material.Wood",
      CanCollide: "true",
      CanTouch: "true",
      CanQuery: "true",
      CastShadow: "false",
      Transparency: "0.2",
      Reflectance: "0",
      Name: "Pier",
    },
  };
  const studio = {
    sessionId: "session",
    async capturePart(name: string, _nonce: string, properties: readonly string[]) {
      expect(name).toBe("Pier");
      expect(properties).not.toContain("Source");
      return part;
    },
    async confirmPart(_nonce: string, _finish: boolean) {
      return true;
    },
    async query(input: StudioQuery) {
      expect(input.path.slice(0, 2)).toEqual(["Workspace", "Map"]);
      if (input.path.length === 2)
        return { name: "Map", className: "Folder", children, properties: { Name: "Map" } };
      expect(input.path[2]).toBe("Pier");
      expect(input.properties).not.toContain("Source");
      return part;
    },
  };
  const edit = make(home, (id, path) => (id === owner.id && path === folder ? studio : undefined));
  const run = async (action: MapAction) => {
    const value = await Effect.runPromise(edit(owner, action));
    if (value && "warning" in value) throw new Error(value.warning);
    return value;
  };
  const capture = async () => {
    const draft = await run(begin);
    expect(draft?.diff).toBeNull();
    children.push(part);
    const review = await run({ type: "capture", id: draft!.id });
    expect(review?.id).not.toBe(draft!.id);
    return review!;
  };
  return {
    home,
    folder,
    owner,
    map,
    target,
    metadata,
    git,
    children,
    part,
    studio,
    edit,
    run,
    capture,
  };
}

it("stages only the reviewed block and can apply it after restarting without Studio", async () => {
  const { home, owner, folder, target, map, capture, edit } = await setup();
  const review = await capture();
  expect(await readdir(map)).toEqual(["init.meta.json"]);
  expect(review.diff).toContain("+++ b/map/Pier.model.json");
  const other = { ...owner, id: ThreadId.make(randomUUID()) };
  expect(await Effect.runPromise(edit(other, { type: "read" }))).toBeNull();
  await expect(Effect.runPromise(edit(other, { type: "apply", id: review.id }))).rejects.toThrow(
    /review changed/,
  );
  const code = join(folder, "game.server.lua");
  await writeFile(code, "print(42)");
  const restart = make(home, () => undefined);
  const run = (action: MapAction) => Effect.runPromise(restart(owner, action));
  expect(await run({ type: "read" })).toEqual(review);
  await run({ type: "apply", id: review.id });
  expect(await readFile(code, "utf8")).toBe("print(42)");
  const text = await readFile(target, "utf8");
  expect(
    review.diff
      ?.split("\n")
      .slice(3)
      .map((line) => line.slice(1))
      .join("\n") + "\n",
  ).toBe(text);
  expect(JSON.parse(text)).toMatchObject({
    className: "Part",
    properties: {
      Anchored: true,
      Material: "Wood",
      Size: [3, 4, 5],
      Color: [1, 0.5, 0],
      CastShadow: false,
    },
  });
  expect(await run({ type: "read" })).toBeNull();
  await expect(run({ type: "apply", id: review.id })).rejects.toThrow(/review changed/);
});

it("requires a fresh review after a Studio change and never retries a completed write", async () => {
  const { capture, studio, part, target, edit, owner, run } = await setup();
  const first = await capture();
  studio.confirmPart = async () => false;
  await expect(run({ type: "apply", id: first.id })).rejects.toThrow(/Studio part changed/);
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await run({ type: "read" })).toEqual(first);
  part.properties.Size = "8, 2, 1";
  const updated = await run({ type: "capture", id: first.id });
  expect(updated?.id).not.toBe(first.id);
  await expect(run({ type: "apply", id: first.id })).rejects.toThrow(/review changed/);
  studio.confirmPart = async (_nonce, finish) => !finish;
  const result = await Effect.runPromise(edit(owner, { type: "apply", id: updated!.id }));
  expect(result).toMatchObject({ warning: expect.stringMatching(/File added/) });
  expect(JSON.parse(await readFile(target, "utf8")).properties.Size).toEqual([8, 2, 1]);
  expect(await run({ type: "read" })).toBeNull();
  await expect(run({ type: "apply", id: updated!.id })).rejects.toThrow(/review changed/);
});

it("checks file conflicts again after the Studio round trip", async () => {
  const { run, studio, capture, target, metadata } = await setup();
  const review = await capture();
  studio.confirmPart = async () => {
    await writeFile(metadata, "{}");
    return true;
  };
  await expect(run({ type: "apply", id: review.id })).rejects.toThrow(/Conflict/);
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await run({ type: "read" })).toEqual(review);
});

it.each(["file", "revision", "metadata", "missing", "config"])(
  "keeps the review on a %s conflict",
  async (reason) => {
    const { target, metadata, git, capture, run, folder } = await setup();
    const review = await capture();
    if (reason === "file") await writeFile(target, "my newer file");
    if (reason === "config") await writeFile(join(folder, "default.project.json"), "{}");
    if (reason === "metadata") await writeFile(metadata, "{}");
    if (reason === "missing") await rm(metadata);
    if (reason === "revision") await git("commit", "--allow-empty", "-qm", "Next");
    await expect(run({ type: "apply", id: review.id })).rejects.toThrow(/Conflict/);
    if (reason === "file") expect(await readFile(target, "utf8")).toBe("my newer file");
    else await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await run({ type: "read" })).toEqual(review);
    await run({ type: "discard", id: review.id });
    expect(await run({ type: "read" })).toBeNull();
  },
);

it("rejects unsafe names, ambiguous parts, scripts, invalid geometry and switched sessions", async () => {
  const { run, part, children, studio } = await setup();
  await Promise.all(
    ["../Game", "CON", "init", "x.server.lua"].map((name) =>
      expect(run({ type: "begin", name })).rejects.toThrow(/non-reserved/),
    ),
  );
  const draft = await run(begin);
  const capture = () => run({ type: "capture", id: draft!.id });
  await expect(run({ type: "apply", id: draft!.id })).rejects.toThrow(/Capture/);
  children.push(part, { name: "pier", className: "Part" });
  await expect(capture()).rejects.toThrow(/one Part/);
  children.pop();
  part.children.push({ name: "Code", className: "Script" });
  await expect(capture()).rejects.toThrow(/without children/);
  part.children.pop();
  part.properties.Anchored = "false";
  await expect(capture()).rejects.toThrow(/anchored/);
  part.properties.Anchored = "true";
  part.properties.Size = "1, NaN, 1";
  await expect(capture()).rejects.toThrow(/unsupported/);
  studio.sessionId = "other";
  await expect(capture()).rejects.toThrow(/session ended/);
  expect(await run({ type: "read" })).toEqual(draft);
});

it("serializes starts and invalidates actions after discard even for the same name", async () => {
  const { run } = await setup();
  const results = await Promise.allSettled([run(begin), run(begin)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const first = await run({ type: "read" });
  await run({ type: "discard", id: first!.id });
  const next = await run(begin);
  expect(next?.id).not.toBe(first?.id);
  await expect(run({ type: "discard", id: first!.id })).rejects.toThrow(/review changed/);
});

it("keeps simultaneous captures of the same name separate by thread and worktree", async () => {
  const [a, b] = await Promise.all([setup(), setup()]);
  b.part.properties.Size = "7, 2, 1";
  const sessions = [a, b];
  const edit = make(
    a.home,
    (id, folder) => sessions.find((x) => x.owner.id === id && x.folder === folder)?.studio,
  );
  const review = async ({ owner, children, part }: typeof a) => {
    const start = await Effect.runPromise(edit(owner, begin));
    assert(start && "id" in start);
    children.push(part);
    const draft = await Effect.runPromise(edit(owner, { type: "capture", id: start.id }));
    assert(draft && "id" in draft);
    return draft.id;
  };
  const [left, right] = await Promise.all([review(a), review(b)]);
  await expect(Effect.runPromise(edit(b.owner, { type: "apply", id: left }))).rejects.toThrow(
    /review changed/,
  );
  await Promise.all([
    Effect.runPromise(edit(a.owner, { type: "apply", id: left })),
    Effect.runPromise(edit(b.owner, { type: "apply", id: right })),
  ]);
  expect(JSON.parse(await readFile(a.target, "utf8")).properties.Size).toEqual([3, 4, 5]);
  expect(JSON.parse(await readFile(b.target, "utf8")).properties.Size).toEqual([7, 2, 1]);
});

it("requires a safe map mount and a new filename even on case-sensitive disks", async () => {
  const { metadata, run, map } = await setup();
  await writeFile(metadata, '{"ignoreUnknownInstances":false}');
  await expect(run(begin)).rejects.toThrow(/ignoreUnknownInstances/);
  await writeFile(metadata, '{"ignoreUnknownInstances":true}');
  await writeFile(join(map, "pIeR.server.lua"), "print(1)");
  await expect(run(begin)).rejects.toThrow(/Conflict/);
  expect(await run({ type: "read" })).toBeNull();
});

it.skipIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN !== "1")(
  "builds the accepted model with pinned Rojo",
  async () => {
    const { home, folder, capture, run } = await setup();
    const review = await capture();
    await run({ type: "apply", id: review.id });
    const { rojo, env } = await Effect.runPromise(provision(home));
    const file = join(home, "place.rbxlx");
    await execute(rojo, ["build", "default.project.json", "-o", file], {
      env,
      cwd: folder,
      windowsHide: true,
    });
    const place = await readFile(file, "utf8");
    expect(place).toMatch(/class="Folder"[^]*?>Map<[^]*?class="Part"[^]*?>Pier</);
    expect(place).toContain("<X>4</X>");
    expect(place).toContain("<Z>-2</Z>");
  },
  120000,
);

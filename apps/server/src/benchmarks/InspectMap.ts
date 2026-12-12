import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MapAction, Thread } from "@hephaistos/contracts";
import type { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import type { createStudio } from "../studio/Studio.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;

export async function inspectMap(
  client: Effect.Success<ReturnType<typeof connect>>,
  session: Session,
  owner: Thread,
  other: Thread,
  peer?: Session,
) {
  const request = async (action: MapAction, thread = owner) => {
    const result = await Effect.runPromise(client.mapReview({ threadId: thread.id, action }));
    if (result && "warning" in result) assert.fail(result.warning);
    return result;
  };
  const map = join(owner.folder, "map");
  const code = () =>
    Promise.all(
      ["src/shared/config.ts", "out/shared/config.luau"].map((file) =>
        readFile(join(owner.folder, file), "utf8"),
      ),
    );
  const before = await code();
  const original = await readdir(map);
  const scene = (studio: Session) => studio.query({ path: ["Workspace", "Map"] });
  const draft = await request({ type: "begin", name: "Pier" });
  assert(draft && draft.diff === null);
  const edited = await session.run(`
    local part = Instance.new("Part")
    part.Anchored = true
    part.Name = "Pier"
    part.Size = Vector3.new(6,1,3)
    part.CFrame = CFrame.new(12,34,8) * CFrame.Angles(0,math.rad(30),0)
    part.Material = Enum.Material.Wood
    part.Color = Color3.fromRGB(201,112,38)
    part.Parent = workspace.Map
    local config = game.ReplicatedStorage.TS.config
    config.Source = "return 'Studio only'"
    return config.Source
  `);
  assert.equal(edited.output, "return 'Studio only'");
  const first = await request({ type: "capture", id: draft.id });
  assert(first?.diff);
  await session.run("workspace.Map.Pier.Size = Vector3.new(8,1,3)");
  await assert.rejects(request({ type: "apply", id: first.id }), /Studio part changed/);
  assert.deepEqual(await readdir(map), original);
  assert.deepEqual(await request({ type: "read" }), first);
  const review = await request({ type: "capture", id: first.id });
  assert(review?.diff && review.path === "map/Pier.model.json");
  assert.deepEqual(await readdir(map), original);
  assert.equal(await request({ type: "read" }, other), null);
  await assert.rejects(request({ type: "apply", id: review.id }, other), /review changed/);
  assert.equal(await request({ type: "apply", id: review.id }), null);
  const file = await readFile(join(owner.folder, review.path), "utf8");
  assert.equal(
    file,
    review.diff
      .split("\n")
      .slice(3)
      .map((line) => line.slice(1))
      .join("\n") + "\n",
  );
  const model = JSON.parse(file);
  assert.equal(model.className, "Part");
  assert.deepEqual(model.properties.Size, [8, 1, 3]);
  assert.equal(model.properties.Material, "Wood");
  assert.deepEqual(model.properties.CFrame.slice(0, 3), [12, 34, 8]);
  assert.deepEqual(await code(), before);
  const changes = (thread: Thread) =>
    Effect.runPromise(client.threadChanges({ threadId: thread.id }));
  assert((await changes(owner)).includes(review.path));
  assert(!(await changes(other)).includes(review.path));
  if (peer) assert(!(await scene(peer)).children.some((child) => child.name === "Pier"));
  console.log(
    "Reviewed Studio part added only to its owner's worktree. Studio script edit excluded.",
  );
  const conflict = await request({ type: "begin", name: "Jetty" });
  assert(conflict);
  await session.run(`
    local part = Instance.new("Part")
    part.Anchored = true
    part.Name = "Jetty"
    part.Parent = workspace.Map
  `);
  const pending = await request({ type: "capture", id: conflict.id });
  assert(pending?.diff);
  const target = join(owner.folder, pending.path);
  const concurrent = JSON.stringify({
    className: "Part",
    properties: { Anchored: true, Size: [10, 1, 10] },
  });
  await writeFile(target, concurrent, { flag: "wx" });
  await assert.rejects(request({ type: "apply", id: pending.id }), /Conflict/);
  assert.equal(await readFile(target, "utf8"), concurrent);
  assert.deepEqual(await request({ type: "read" }), pending);
  assert.equal(await request({ type: "discard", id: pending.id }), null);
  assert.deepEqual(await code(), before);
  console.log(
    "Conflicting map file retained alongside pending review. Discard kept worktree intact.",
  );

  assert.equal(
    (await scene(session)).children.filter((child) => child.name === "Pier").length,
    1,
    "Expected a single Pier after Rojo synced the addition",
  );
  console.log("Newer Studio edit protected. Recaptured block synced once through Rojo.");
  await session.run(`game.ReplicatedStorage.TS.config.Source = ${JSON.stringify(before[1])}`);
}

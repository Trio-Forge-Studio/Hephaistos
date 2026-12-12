import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { freemem } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as Effect from "effect/Effect";
import type { connect } from "@hephaistos/contracts/client";
import { ThreadId, type Thread } from "@hephaistos/contracts";
import { launchWarning, type make } from "../threads/StudioHost.ts";
import { inspectMap } from "./InspectMap.ts";

type Host = Effect.Success<ReturnType<typeof make>>;
type Session = NonNullable<ReturnType<Host["connected"]>>;

export async function inspectBay(
  client: Effect.Success<ReturnType<typeof connect>>,
  host: Host,
  codex: Thread,
  claude: Thread,
  artifacts: string,
  { confirmLowMemory, sequential }: { confirmLowMemory: boolean; sequential: boolean },
) {
  const open = async (thread: Thread) => {
    await Effect.runPromise(client.openStudio({ threadId: thread.id, confirmLowMemory }));
    const session = host.connected(thread.id, thread.folder);
    assert(session && !host.connected(thread.id, thread === codex ? claude.folder : codex.folder));
    return session;
  };
  const close = async (session: Session) => {
    await Effect.runPromise(client.closeStudio({ threadId: ThreadId.make(session.threadId) }));
    assert(session.exited(), "The managed Studio did not exit.");
  };
  const first = await open(codex);
  try {
    const parallel = !sequential && (launchWarning(freemem()) === null || confirmLowMemory);
    if (!parallel) {
      await inspect(first, codex, artifacts);
      await inspectMap(client, first, codex, claude);
      await close(first);
    }
    const second = await open(claude);
    try {
      if (parallel) {
        assert.notEqual(first.studio.pid, second.studio.pid);
        assert.notEqual(first.rojo.port, second.rojo.port);
        assert.notEqual(first.rojoSessionId, second.rojoSessionId);
        const [pier, nest] = await Promise.all([
          inspect(first, codex, artifacts),
          inspect(second, claude, artifacts),
        ]);
        assert(pier !== nest, "Different Studio cameras returned identical viewports.");
        await inspectMap(client, first, codex, claude, second);
      } else {
        await inspect(second, claude, artifacts);
      }
    } finally {
      await close(second);
    }
    if (parallel) await checkSource(first, codex);
    return parallel ? "parallel" : "sequential";
  } finally {
    if (!first.exited()) await close(first);
  }
}

async function checkSource(session: Session, thread: Thread) {
  const source = await readFile(join(thread.folder, "out/shared/config.luau"), "utf8");
  const synced = await session.query({
    path: ["ReplicatedStorage", "TS", "config"],
    properties: ["Source"],
  });
  assert.equal(synced.properties.Source?.replaceAll("\r\n", "\n"), source.replaceAll("\r\n", "\n"));
}

async function inspect(session: Session, thread: Thread, artifacts: string) {
  await checkSource(session, thread);
  const scene = await session.run(`
 local rules=require(game.ReplicatedStorage.TS.rules)
 assert(rules.grade(4)=="${thread.provider === "codex" ? "Catch" : "Miss"}", "Wrong catch radius")
 local state=rules.start()
 for i=1,3 do
   state=rules.advance(rules.launch(state,i,"Perfect"),i+1,"home")
 end
 state=rules.advance(state,5,"nest")
 state=rules.advance(state,6,"bridge")
 state=rules.advance(state,7,"home")
 assert(state.eggs==1 and state.gain==${thread.provider === "claude" ? 13 : 6}, "Wrong egg reward")
 local world=require(game.ReplicatedStorage.TS.world)
 local bay=world.buildBay()
 world.lightBay()
 assert(bay==workspace.BrambleBay and bay.Pippin.Mouth and bay.Nest.Egg and bay.Home)
 assert(world.buildBay()==bay)
 local camera=workspace.CurrentCamera
 camera.CameraType=Enum.CameraType.Scriptable
 camera.FieldOfView=49
 local focus=${thread.provider === "codex" ? "Vector3.new(0,36,5)" : "Vector3.new(29,35,-3)"}
 local eye=${thread.provider === "codex" ? "Vector3.new(0,45,33)" : "Vector3.new(21,48,16)"}
 camera.CFrame=CFrame.lookAt(eye,focus)
 camera.Focus=CFrame.new(focus)
 return #bay:GetDescendants()
 `);
  const instances = Number(scene.output);
  assert(instances > 0);
  await delay(1200);
  const capture = await session.screenshot();
  assert(capture.width > 0 && capture.height > 0);
  await writeFile(
    join(artifacts, thread.provider + "-studio.png"),
    Buffer.from(capture.data, "base64"),
  );
  console.log("Studio synced", thread.provider, "and built", instances, "scene objects.");
  return capture.data;
}

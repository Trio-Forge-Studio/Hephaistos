import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { freemem } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Thread } from "@hephaistos/contracts";
import { createStudio } from "../studio/Studio.ts";
import { launchWarning } from "../threads/StudioHost.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;

export async function inspectBay(
  home: string,
  codex: Thread,
  claude: Thread,
  env: NodeJS.ProcessEnv,
  artifacts: string,
  confirmLowMemory: boolean,
) {
  const open = (thread: Thread) =>
    createStudio({
      dataDirectory: home,
      threadId: thread.id,
      worktree: thread.folder,
      env,
      pluginSource: resolve(import.meta.dirname, "../../../studio-plugin/Companion.lua"),
      desktop: "hidden",
    });
  const first = await open(codex);
  try {
    const parallel = launchWarning(freemem()) === null || confirmLowMemory;
    if (!parallel) {
      await inspect(first, codex, artifacts);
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
      } else {
        await inspect(second, claude, artifacts);
      }
    } finally {
      await close(second);
    }
    if (parallel) await checkSource(first, codex);
    return parallel ? "parallel" : "sequential";
  } finally {
    await close(first);
  }
}

async function close(session: Session) {
  await session.close();
  assert(session.exited(), "The managed Studio did not exit.");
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

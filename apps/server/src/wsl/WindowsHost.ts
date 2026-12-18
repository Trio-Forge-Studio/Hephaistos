import { freemem } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { StudioMemoryThresholdGiB } from "@rofoundry/contracts";
import { BlenderJob } from "../assets/Script.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { blenderModel } from "../assets/Models.ts";
import { prepare, provision } from "../toolchain/Toolchain.ts";
import { hasOwner } from "../studio/Ownership.ts";
import { createStudio, recoverStudio } from "../studio/Studio.ts";
import { installPlugin, studioPlugin, setOpenPanel } from "../studio/Plugin.ts";
import { workingSets, launchWarning } from "../threads/StudioHost.ts";
import { applyFiles, mirrorProject, roots } from "./Mirror.ts";
import type { HostRequest } from "./Channel.ts";
import { WslError } from "./Setup.ts";
import { openUrl } from "../account/Browser.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;
const failure = (message: string) => new WslError({ message });
const blenderInput = Schema.decodeUnknownSync(Schema.Tuple([BlenderJob]), {
  onExcessProperty: "error",
});

export async function windowsHost(home: string, root: string, desktopHome: string) {
  const pluginSource = join(root, "apps/studio-plugin/Companion.lua");
  const template = join(root, "packages/game-template/template");
  const sessions = new Map<string, Session>();
  const renders = new Map<string, AbortController>();
  const pending = new Set<Promise<unknown>>();
  await mkdir(home, { recursive: true });
  if (await hasOwner(home)) {
    const { env } = await Effect.runPromise(provision(desktopHome));
    await recoverStudio(home, env);
  }
  async function handle({ id, method, thread, session, args }: HostRequest) {
    switch (method) {
      case "cancelBlender":
        if (typeof args[0] === "string") renders.get(args[0])?.abort();
        return undefined;
      case "blender": {
        const [job] = blenderInput(args);
        const controller = new AbortController();
        renders.set(id, controller);
        try {
          const output = await blenderModel(job, controller.signal);
          return { ...output, bytes: output.bytes.toString("base64") };
        } finally {
          renders.delete(id);
        }
      }
      case "browse":
        return typeof args[0] === "string" && openUrl(args[0]);
      case "plugin":
        return studioPlugin(home, pluginSource, process.env);
      case "repair":
        return installPlugin(pluginSource, process.env);
      case "panel":
        return setOpenPanel(home, args[0] === true);
      case "state": {
        const sizes = await workingSets([...sessions.values()].map((s) => s.studio.pid)).catch(
          () => new Map<number, number>(),
        );
        return {
          available: freemem(),
          sessions: [...sessions.values()].map((s) => ({
            session: s.sessionId,
            exited: s.exited(),
            stalled: s.unresponsive(),
            memory: sizes.get(s.studio.pid) ?? 0,
          })),
        };
      }
    }
    if (!thread) throw failure("Missing Studio thread.");
    const worktree = join(home, "worktrees", thread);
    const mirror = join(worktree, "mirror");
    const current = sessions.get(thread);
    if (method === "open") {
      if (current) throw failure("This thread already owns a Studio.");
      const warning = launchWarning(
        freemem(),
        Schema.decodeUnknownSync(StudioMemoryThresholdGiB)(args[3]),
      );
      if (warning && args[2] !== true) throw failure(warning);
      const project = mirrorProject(args[0]);
      await mkdir(worktree, { recursive: true });
      await Promise.all(
        ["package.json", "bun.lock", "bunfig.toml"].map((file) =>
          copyFile(join(template, file), join(worktree, file)),
        ),
      );
      await writeFile(
        join(worktree, "rbx-forge.config.json"),
        JSON.stringify({ projectType: "luau" }),
      );
      await writeFile(join(worktree, "default.project.json"), project);
      await rm(mirror, { recursive: true, force: true });
      await Promise.all(roots.map((dir) => mkdir(join(mirror, dir), { recursive: true })));
      await applyFiles(mirror, args[1]);
      await promisify(execFile)("git", ["init", "--quiet"], { cwd: worktree, windowsHide: true });
      const { env } = await Effect.runPromise(prepare(desktopHome, worktree));
      const opened = await createStudio({
        threadId: thread,
        dataDirectory: home,
        env,
        worktree,
        pluginSource,
        desktop: process.env.ROFOUNDRY_STUDIO_HIDDEN === "1" ? "hidden" : "user",
      });
      sessions.set(thread, opened);
      const { threadId, sessionId, studio, rojo, rojoSessionId, companionVersion } = opened;
      return { threadId, sessionId, studio, rojo, rojoSessionId, companionVersion };
    }
    if (!current || session !== current.sessionId) throw failure("Studio ownership changed.");
    switch (method) {
      case "close":
        await current.close();
        sessions.delete(thread);
        return undefined;
      case "sync":
        return applyFiles(mirror, args[0]);
      default: {
        return Reflect.apply(current[method], current, args);
      }
    }
  }
  return {
    handle(request: HostRequest) {
      const task = handle(request);
      pending.add(task);
      const settled = () => pending.delete(task);
      void task.then(settled, settled);
      return task;
    },
    async close() {
      for (const controller of renders.values()) controller.abort();
      await Promise.allSettled(pending);
      await Promise.all([...sessions.values()].map((s) => s.close()));
    },
  };
}

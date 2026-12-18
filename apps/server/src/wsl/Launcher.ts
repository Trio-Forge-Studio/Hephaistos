import { createHash } from "node:crypto";
import { fork, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, dirname, posix } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Connection } from "@rofoundry/contracts";
import {
  AssetUploadReply,
  CloudSessionRequest,
  GenerationKeyRequest,
  PublishReply,
} from "@rofoundry/contracts/ipc";
import * as Schema from "effect/Schema";
import { toolDirectories } from "../toolchain/Toolchain.ts";
import { prepareLinux, profileId, wslExecutable, WslError } from "./Setup.ts";
import { HostRequest } from "./Channel.ts";
import { windowsHost } from "./WindowsHost.ts";
import { ciVariables } from "../telemetry/config.ts";

export function linuxLauncher(profile: string) {
  const child = fork(__filename, [], {
    cwd: profile,
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    env: {
      ...process.env,
      PATH: [
        dirname(process.execPath),
        ...toolDirectories(profile),
        ...(process.env.PATH ?? "")
          .split(":")
          .filter((p) => p.startsWith("/") && !p.startsWith("/mnt/")),
      ].join(":"),
      ROFOUNDRY_HOME: profile,
      ROFOUNDRY_WSL: "1",
    },
  });
  const reader = createInterface({ input: process.stdin });
  child.on("message", (msg) => process.stdout.write(JSON.stringify(msg) + "\n"));
  reader.on("line", (line) => {
    if (child.connected) child.send(JSON.parse(line), () => {});
  });
  reader.once("close", () => {
    if (child.connected) child.disconnect();
  });
  child.once("exit", (code) => {
    reader.close();
    process.stdin.destroy();
    process.exitCode = code ?? 1;
  });
}

const isHost = Schema.is(HostRequest);
const isConnection = Schema.is(Connection);
const isDesktopMessage = Schema.is(
  Schema.Union([GenerationKeyRequest, CloudSessionRequest, PublishReply, AssetUploadReply]),
);
async function waitForLoopback(
  connection: Connection,
  signal: AbortSignal,
  retries = 60,
): Promise<void> {
  if (retries > 0 && !signal.aborted) {
    const response = await fetch("http://127.0.0.1:" + connection.port + "/wsl-ready", {
      method: "HEAD",
      signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
      redirect: "error",
    }).catch(() => undefined);
    if (
      response?.status === 204 &&
      response.headers.get("x-rofoundry-server") ===
        createHash("sha256").update(connection.token).digest("hex")
    )
      return;
    await delay(200);
    return waitForLoopback(connection, signal, retries - 1);
  }
  throw new WslError({ message: "Windows could not reach WSL. Check localhost forwarding." });
}

export async function launchLinux(distro: string, home: string, root: string) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("disconnect", stop);
  if (!process.connected) stop();
  try {
    const { node, profile } = await prepareLinux(distro, root, home, controller.signal);
    controller.signal.throwIfAborted();
    const host = await windowsHost(join(home, "wsl", profileId(distro)), root, home);
    const child = spawn(
      wslExecutable(),
      [
        "-d",
        distro,
        "--cd",
        "~",
        "--exec",
        node,
        posix.join(profile, "app/apps/server/dist/server.cjs"),
        "--wsl-launch",
        profile,
      ],
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "inherit"],
        env: {
          ...process.env,
          WSL_UTF8: "1",
          ROFOUNDRY_TELEMETRY_HOME: home,
          // Stories draw with Studio's fonts. WSL translates this path to its Windows drive mount.
          ROFOUNDRY_STUDIO_VERSIONS: join(
            process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
            "Roblox",
            "Versions",
          ),
          WSLENV: [
            process.env.WSLENV,
            "ROFOUNDRY_STUDIO_VERSIONS/p",
            "ROFOUNDRY_SMOKE_CREATE",
            "ROFOUNDRY_SMOKE_DIR",
            "ROFOUNDRY_HEADLESS",
            "ROFOUNDRY_TELEMETRY_HOME/p",
            "ROFOUNDRY_TELEMETRY_ENABLED",
            "DO_NOT_TRACK",
            ...ciVariables,
          ]
            .filter(Boolean)
            .join(":"),
        },
      },
    );
    const write = (msg: unknown) => {
      if (child.stdin.writable) child.stdin.write(JSON.stringify(msg) + "\n");
    };
    const reader = createInterface({ input: child.stdout });
    const end = () => child.stdin.end();
    const closed = once(child, "close");
    child.stdin.on("error", end);
    controller.signal.addEventListener("abort", end);
    if (controller.signal.aborted) end();
    process.on("message", write);
    let started = false;
    try {
      for await (const line of reader) {
        const message: unknown = JSON.parse(line);
        if (isHost(message)) {
          const reply = (fields: object) => write({ type: "hostReply", id: message.id, ...fields });
          void host.handle(message).then(
            (value) => reply({ value }),
            (e: unknown) =>
              reply({ error: e instanceof Error ? e.message : "Windows operation failed." }),
          );
        } else if (!started && isConnection(message)) {
          await waitForLoopback(message, controller.signal);
          started = true;
          if (process.connected) process.send?.(message);
        } else if (started && isDesktopMessage(message) && process.connected)
          process.send?.(message);
      }
    } finally {
      process.off("message", write);
      end();
      await host.close();
      await closed;
    }
    if (!controller.signal.aborted)
      throw new WslError({
        message: "The Linux server stopped. Check the distribution and retry.",
      });
  } finally {
    process.off("disconnect", stop);
  }
}

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { inLinuxEngine } from "../wsl/Channel.ts";
import { cp, statfs } from "node:fs/promises";
import * as Path from "node:path";
import { promisify } from "node:util";

import { type NewProject, type Project, ProjectError, ProjectId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { ProjectStore } from "./ProjectStore.ts";

const execute = promisify(execFile);
const invalidName = /[<>:"/\\|?*]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const error = (reason: string) => new ProjectError({ reason });

export interface Starter {
  readonly template: string;
  readonly prepare: (folder: string) => Effect.Effect<unknown, ProjectError>;
}

const git = (cwd: string, args: string[]) =>
  Effect.tryPromise({
    try: (signal) => execute("git", args, { cwd, windowsHide: true, signal }),
    catch: () =>
      error(
        "Git could not initialize the game. Check your Git installation and folder permissions.",
      ),
  });

export const create = Effect.fn("Projects.create")(
  function* (starter: Starter, input: NewProject) {
    const fs = yield* FileSystem.FileSystem;
    const store = yield* ProjectStore;
    const name = input.name.trim();
    if (!name || invalidName.test(name) || name.split("").some((char) => char.charCodeAt(0) < 32)) {
      return yield* error("Use a valid folder name without slashes or reserved characters.");
    }
    if (!Path.isAbsolute(input.parentFolder))
      return yield* error("Choose an existing parent folder.");
    const parent = yield* fs.realPath(input.parentFolder);
    if (inLinuxEngine) {
      const disk = yield* Effect.tryPromise({
        try: () => statfs(parent),
        catch: () => error("Choose a Linux directory."),
      });
      if (/^\/mnt\/[a-z](?:\/|$)/i.test(parent) || disk.type === 0x01021997)
        return yield* error(
          "Choose a directory on the Linux filesystem. Windows mounts can miss edits.",
        );
    }
    const folder = Path.join(parent, name);
    if (yield* fs.exists(folder))
      return yield* error("That folder already exists. Choose another name.");
    if ((yield* store.list).some((game) => Path.relative(game.folder, folder) === "")) {
      return yield* error("This folder already belongs to a game in your project list.");
    }
    const staging = yield* fs.makeTempDirectoryScoped({
      directory: parent,
      prefix: ".hephaistos-",
    });
    const game = Path.join(staging, "game");
    yield* Effect.tryPromise({
      try: () =>
        cp(starter.template, game, {
          recursive: true,
          filter: (file) =>
            !/^(?:node_modules|out|include|flamework\.build|\.git|\.forge|\.env(?:\..*)?|.*\.(?:tsbuildinfo|rbxlx?(?:\.lock)?))$/i.test(
              Path.basename(file),
            ),
        }),
      catch: () =>
        error("Could not copy the game starter. Check the installation and folder permissions."),
    });
    yield* git(game, ["init", "--initial-branch=main"]);
    yield* starter.prepare(game);
    yield* git(game, ["add", "--all"]);
    yield* git(game, [
      "-c",
      "user.name=Hephaistos",
      "-c",
      "user.email=hephaistos@localhost",
      "commit",
      "--no-gpg-sign",
      "-m",
      "Create game from Hephaistos starter",
    ]);
    const project: Project = {
      id: ProjectId.make(randomUUID()),
      name,
      folder,
      icon: { kind: "automatic" as const },
      defaultModel: null,
      defaultProvider: null,
      defaultEffort: null,
      createdAt: new Date().toISOString(),
    };
    yield* Effect.gen(function* () {
      if (yield* fs.exists(folder))
        return yield* error("That folder already exists. Choose another name.");
      yield* fs.rename(game, folder);
      return yield* store.register(project);
    }).pipe(Effect.uninterruptible);
    return project;
  },
  Effect.scoped,
  Effect.mapError((cause) =>
    cause instanceof ProjectError
      ? cause
      : error(
          "Could not set up the game files. Choose a writable parent folder and check the starter installation.",
        ),
  ),
);

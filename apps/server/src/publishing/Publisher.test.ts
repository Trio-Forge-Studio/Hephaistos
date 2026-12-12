import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import * as Toolchain from "../toolchain/Toolchain.ts";
import * as OpenCloud from "./OpenCloud.ts";
import { publish, review } from "./Publisher.ts";

function game() {
  const dataDirectory = mkdtempSync(join(tmpdir(), "publish test "));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(dataDirectory, "game");
  mkdirSync(folder);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: folder,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-b", "main");
  const save = () => {
    git("add", "-f", ".");
    git(
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "--no-gpg-sign",
      "-m",
      "test",
    );
    return git("rev-parse", "HEAD");
  };
  return { folder, dataDirectory, save, git };
}

it(
  "reviews committed game changes from the starter or the last release and omits private files",
  { timeout: 30000 },
  async () => {
    const { folder, save } = game();
    const file = join(folder, "game.ts");
    writeFileSync(file, "starter");
    save();
    writeFileSync(file, "first");
    const previousCommit = save();
    writeFileSync(file, "second");
    mkdirSync(join(folder, ".forge"));
    writeFileSync(join(folder, ".forge", "private.txt"), "secret");
    writeFileSync(join(folder, ".env.local"), "secret");
    const commit = save();
    const initial = await Effect.runPromise(review({ folder }));
    expect(initial.commit).toBe(commit);
    expect(initial.diff).toContain("-starter");
    expect(initial.diff).not.toContain("secret");
    const next = await Effect.runPromise(review({ folder, previousCommit }));
    expect(next.diff).toContain("-first");
    expect(next.diff).toContain("+second");
    writeFileSync(join(folder, "untracked.ts"), "not committed");
    expect((await Effect.runPromise(Effect.flip(review({ folder })))).message).toContain(
      "Commit all",
    );
  },
);

it("reviews a clean Windows worktree after Git needs to recheck CRLF contents", async () => {
  const { folder, dataDirectory, save, git } = game();
  git("config", "core.autocrlf", "true");
  writeFileSync(join(folder, "game.ts"), "starter\n");
  const commit = save();
  const worktree = join(dataDirectory, "thread");
  git("worktree", "add", "--detach", worktree, commit);
  const file = join(worktree, "game.ts");
  writeFileSync(file, "starter\r\n");
  utimesSync(file, 1, 1);
  expect(await Effect.runPromise(review({ folder: worktree }))).toEqual({ commit, diff: "" });
  writeFileSync(file, "changed\r\n");
  const error = await Effect.runPromise(Effect.flip(review({ folder: worktree })));
  expect(error.message).toContain("Commit all");
});

it("rejects a subdirectory even when Git resolves HEAD and the index there", async () => {
  const { folder, save } = game();
  const nested = join(folder, "nested");
  mkdirSync(nested);
  writeFileSync(join(nested, "file"), "text");
  save();
  const error = await Effect.runPromise(Effect.flip(review({ folder: nested })));
  expect(error.message).toContain("repository root");
});

it("ignores inherited Git overrides and repository helpers when reviewing", async () => {
  const { folder, save, git } = game();
  writeFileSync(join(folder, "game.ts"), "starter");
  save();
  writeFileSync(join(folder, "game.ts"), "approved");
  const commit = save();
  git("config", "core.fsmonitor", "echo ran > monitor.txt #");
  vi.stubEnv("GIT_DIR", join(folder, "missing"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const result = await Effect.runPromise(review({ folder }));
  expect(result.commit).toBe(commit);
  expect(result.diff).toContain("+approved");
  expect(existsSync(join(folder, "monitor.txt"))).toBe(false);
});

const target = {
  target: "staging" as const,
  requestId: randomUUID(),
  universeId: "123",
  placeId: "456",
  apiKey: "synthetic-test-value",
};
it("keeps build failures retryable", async () => {
  const { folder, dataDirectory, save } = game();
  writeFileSync(join(folder, "package.json"), "broken");
  const error = await Effect.runPromise(
    Effect.flip(publish({ ...target, folder, dataDirectory, commit: save() })),
  );
  expect(error.uncertain).toBe(false);
  expect(error.message).toContain("toolchain");
});
it.each([
  { universeId: "0" },
  { placeId: "123/path" },
  { placeId: "9999999999999999999" },
  { apiKey: " " },
  { commit: "HEAD" },
])("rejects invalid approval inputs before building", async (change) => {
  const error = await Effect.runPromise(
    Effect.flip(
      publish({ ...target, folder: "", dataDirectory: "", commit: "a".repeat(40), ...change }),
    ),
  );
  expect(error.message).toMatch(/Invalid staging/);
  expect(error.uncertain).toBe(false);
  expect(JSON.stringify(error)).not.toContain(target.apiKey);
});

it("only promotes intact staged bytes and never rebuilds for live", async () => {
  const { folder, dataDirectory, save } = game();
  writeFileSync(join(folder, "x"), "");
  writeFileSync(
    join(folder, "build"),
    'require("node:fs").writeFileSync(process.argv.at(-1), "<roblox!fixture")',
  );
  const commit = save();
  const prepare = vi
    .spyOn(Toolchain, "prepare")
    .mockReturnValue(
      Effect.succeed({ bun: process.execPath, rojo: process.execPath, env: process.env }),
    );
  const upload = vi
    .spyOn(OpenCloud, "upload")
    .mockReturnValueOnce(
      Effect.fail(new OpenCloud.PublishError({ message: "Rejected key", uncertain: false })),
    )
    .mockReturnValue(Effect.succeed(12));
  onTestFinished(() => {
    prepare.mockRestore();
    upload.mockRestore();
  });
  const staging = { ...target, folder, dataDirectory, commit };
  const expected = Buffer.from("<roblox!fixture");
  const artifactSha256 = createHash("sha256").update(expected).digest("hex");
  const path = join(dataDirectory, "releases", target.requestId + ".rbxl");
  const rejected = await Effect.runPromise(
    Effect.flip(publish({ ...staging, apiKey: "rejected" })),
  );
  expect(rejected.uncertain).toBe(false);
  expect(existsSync(path)).toBe(false);
  expect(await Effect.runPromise(publish(staging))).toEqual({ version: 12, artifactSha256 });
  const live = {
    ...staging,
    target: "live" as const,
    placeId: "999",
    stagedId: target.requestId,
    artifactSha256,
  };
  expect(await Effect.runPromise(publish(live))).toEqual({ version: 12, artifactSha256 });
  writeFileSync(path, "<roblox!forged");
  expect((await Effect.runPromise(Effect.flip(publish(live)))).message).toContain("changed");
  rmSync(path);
  expect((await Effect.runPromise(Effect.flip(publish(live)))).message).toContain("missing");
  expect(upload).toHaveBeenCalledTimes(3);
  expect(upload).toHaveBeenNthCalledWith(2, staging, expected);
  expect(upload).toHaveBeenNthCalledWith(3, live, expected);
  expect(prepare).toHaveBeenCalledTimes(2);
});

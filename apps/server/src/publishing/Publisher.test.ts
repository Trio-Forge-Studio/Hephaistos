import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import * as Toolchain from "../toolchain/Toolchain.ts";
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

const target = { universeId: "123", placeId: "456", apiKey: "synthetic-test-value" };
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

it.each([
  [401, false],
  [403, false],
  [422, false],
  [503, true],
  [302, true],
  [200, true],
  [201, true],
  [0, true],
] as const)("classifies upload status %i with uncertain=%s", async (status, uncertain) => {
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
  const upload = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    if (status === 0) throw new Error(target.apiKey);
    if (status === 201) return Response.json({ versionNumber: 0 }, { status });
    return new Response(target.apiKey, { status });
  });
  onTestFinished(() => {
    prepare.mockRestore();
    upload.mockRestore();
  });
  const failure = await Effect.runPromise(
    Effect.flip(publish({ ...target, folder, dataDirectory, commit })),
  );
  expect(upload).toHaveBeenCalledOnce();
  expect(failure.uncertain).toBe(uncertain);
  if (status >= 300) expect(failure.message).toContain(`HTTP ${status}`);
  expect(JSON.stringify(failure)).not.toContain(target.apiKey);
});

it.runIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN === "1")(
  "builds the approved starter despite a later broken HEAD and posts only the binary to the staging endpoint",
  async () => {
    const { folder, dataDirectory, save, git } = game();
    cpSync(
      fileURLToPath(new URL("../../../../packages/game-template/template", import.meta.url)),
      folder,
      { recursive: true, filter: (path) => !path.endsWith("node_modules") },
    );
    mkdirSync(join(folder, "src", ".forge"));
    writeFileSync(
      join(folder, "src", ".forge", "pairing.ts"),
      "invalid syntax if private files are included",
    );
    writeFileSync(join(folder, ".gitattributes"), "package.json filter=corrupt\n");
    const commit = save();
    git("config", "filter.corrupt.smudge", "echo broken");
    writeFileSync(join(folder, "package.json"), "broken");
    save();
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "filter.corrupt.smudge");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "echo inherited");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const original = globalThis.fetch;
    const upload = vi.fn(() => Response.json({ versionNumber: 42 }));
    const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      if (typeof url === "string" && url.startsWith("https://github.com/"))
        return original(url, options);
      expect(url).toBe(
        "https://apis.roblox.com/universes/v1/123/places/456/versions?versionType=Published",
      );
      expect(options).toMatchObject({
        method: "POST",
        redirect: "error",
        headers: { "x-api-key": target.apiKey, "Content-Type": "application/octet-stream" },
      });
      expect(Buffer.isBuffer(options?.body) && options.body.subarray(0, 8).toString()).toBe(
        "<roblox!",
      );
      return upload();
    });
    onTestFinished(() => mock.mockRestore());
    expect(await Effect.runPromise(publish({ ...target, folder, dataDirectory, commit }))).toEqual({
      version: 42,
    });
    expect(upload).toHaveBeenCalledOnce();
  },
  300_000,
);

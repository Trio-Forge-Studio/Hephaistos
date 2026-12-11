import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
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
  return { folder, dataDirectory, save };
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

const target = { universeId: "123", placeId: "456", apiKey: "synthetic-test-value" };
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
  expect(JSON.stringify(error)).not.toContain(target.apiKey);
});

it.runIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN === "1")(
  "builds the approved starter despite a later broken HEAD and posts only the binary to the staging endpoint",
  async () => {
    const { folder, dataDirectory, save } = game();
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
    const commit = save();
    writeFileSync(join(folder, "package.json"), "broken");
    save();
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
    upload.mockImplementationOnce(() => new Response(target.apiKey, { status: 403 }));
    const failure = await Effect.runPromise(
      Effect.flip(publish({ ...target, folder, dataDirectory, commit })),
    );
    expect(failure.message).toContain("HTTP 403");
    expect(JSON.stringify(failure)).not.toContain(target.apiKey);
    expect(upload).toHaveBeenCalledTimes(2);
  },
  300_000,
);

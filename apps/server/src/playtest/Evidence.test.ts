import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished } from "vitest";
import { encodePng } from "../studio/Screenshot.ts";
import { archive, reviewCapture, reviewCommit, reviewEvidence, reviewFilm } from "./Evidence.ts";
import { playtestTool } from "./Playtest.ts";

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "play-reviews-"));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(home, "game");
  await mkdir(folder);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: folder,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--template=", "-b", "main");
  const save = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "--no-gpg-sign",
      "-m",
      "game",
    );
    return git("rev-parse", "HEAD");
  };
  const script = join(folder, "main.ts");
  await writeFile(script, "original");
  const commit = save();
  const thread = {
    folder,
    projectId: ProjectId.make(randomUUID()),
    id: ThreadId.make(randomUUID()),
  };
  const workspace = { folder, projectId: thread.projectId, threadId: thread.id };
  const image = await encodePng({ width: 1, height: 1, rgba: "AAAAAA==" });
  if (!image) throw new Error("Missing test PNG");
  const record = async (
    start: string | null,
    verdict: "PASS" | "FAIL" = "PASS",
    device?: "phone" | "tablet",
  ) => {
    const round = randomUUID();
    const reasons = verdict === "PASS" ? [] : [{ code: "expectation-false", message: "Failed" }];
    await Effect.runPromise(
      archive(home, workspace, start, {
        structuredContent: {
          scenario: "loop",
          round,
          verdict,
          reasons,
          ...(device ? { device, profile: { name: "Preset", width: 800, height: 600 } } : {}),
        },
        images: [{ name: "before", ...image }],
      }),
    );
    return round;
  };
  return { home, thread, workspace, commit, image, record, script, save };
}

it(
  "keeps the latest attempt and captures separately for each device",
  { timeout: 30000 },
  async () => {
    const { home, thread, commit, record, image } = await fixture();
    const desktop = await record(commit);
    const phone = await record(commit, "PASS", "phone");
    const tablet = await record(commit, "PASS", "tablet");
    const failed = await record(commit, "FAIL", "phone");
    const results = await reviewEvidence(home, thread, commit);
    expect(results).toHaveLength(3);
    expect(results.find((x) => x.device === "phone")).toMatchObject({
      round: failed,
      verdict: "FAIL",
      profile: { name: "Preset", width: 800, height: 600 },
    });
    expect(results.find((x) => x.device === "tablet")?.round).toBe(tablet);
    expect(results.find((x) => !x.device)?.round).toBe(desktop);
    await expect(reviewCapture(home, thread, commit, phone, "before")).rejects.toThrow(
      "unavailable",
    );
    expect(await reviewCapture(home, thread, commit, tablet, "before")).toBe(image.data);
  },
);

it(
  "keeps the latest verdict per scenario and isolates captures by project, thread and commit",
  { timeout: 30000 },
  async () => {
    const { home, thread, workspace, commit, image, record } = await fixture();
    const start = await Effect.runPromise(reviewCommit(workspace));
    expect(start).toBe(commit);
    const round = await record(start);
    expect(await reviewEvidence(home, thread, commit)).toMatchObject([
      { round, verdict: "PASS", screenshots: ["before"] },
    ]);
    expect(await reviewCapture(home, thread, commit, round, "before")).toBe(image.data);
    const others = [
      [{ ...thread, id: ThreadId.make(randomUUID()) }, commit],
      [{ ...thread, projectId: ProjectId.make(randomUUID()) }, commit],
      [thread, "0".repeat(40)],
    ] as const;
    await Promise.all(
      others.map(async ([owner, revision]) => {
        expect(await reviewEvidence(home, owner, revision)).toEqual([]);
        await expect(reviewCapture(home, owner, revision, round, "before")).rejects.toThrow(
          "unavailable",
        );
      }),
    );
    const failed = await record(start, "FAIL");
    expect(await reviewEvidence(home, thread, commit)).toMatchObject([
      { round: failed, verdict: "FAIL", reasons: [{ code: "expectation-false" }] },
    ]);
    await expect(reviewCapture(home, thread, commit, round, "before")).rejects.toThrow(
      "unavailable",
    );
    const tool = playtestTool(home, () => Effect.die("Unexpected Studio launch"));
    const result = await Effect.runPromise(tool.run(workspace, { scenario: "loop" }));
    expect(result.structuredContent.verdict).toBe("INCONCLUSIVE");
    expect(await reviewEvidence(home, thread, commit)).toMatchObject([
      {
        round: result.structuredContent.round,
        verdict: "INCONCLUSIVE",
        reasons: [{ code: "scenario-invalid" }],
      },
    ]);
  },
);

it(
  "keeps unbound reports for dirty starts, dirty finishes and commits changed during Play",
  { timeout: 30000 },
  async () => {
    const { home, thread, workspace, commit, record, script, save } = await fixture();
    await writeFile(script, "edited");
    const dirty = await Effect.runPromise(reviewCommit(workspace));
    expect(dirty).toBeNull();
    const changed = await record(commit);
    await writeFile(script, "original");
    const restored = await record(dirty);
    await writeFile(script, "different");
    const next = save();
    const moved = await record(commit);
    await Promise.all(
      [changed, restored, moved].map(async (round) => {
        const report = JSON.parse(
          await readFile(join(home, "playtests", round, "report.json"), "utf8"),
        );
        expect(report).toMatchObject({ round, commit: null, verdict: "PASS" });
      }),
    );
    expect(await reviewEvidence(home, thread, commit)).toEqual([]);
    expect(await reviewEvidence(home, thread, next)).toEqual([]);
  },
);

it(
  "keeps multiplayer takes separate and only serves the latest matching film",
  { timeout: 30000 },
  async () => {
    const { home, thread, workspace, commit, record } = await fixture();
    const single = await record(commit);
    const data = Buffer.from("0000ftypisom");
    const save = async () => {
      const round = randomUUID();
      const folder = join(home, "playtests", round);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "take.mp4"), data);
      await Effect.runPromise(
        archive(home, workspace, commit, {
          structuredContent: {
            round,
            scenario: "loop",
            players: 2,
            verdict: "PASS",
            reasons: [],
            film: {
              player: 2,
              frames: 10,
              durationMs: 2000,
              width: 64,
              height: 64,
              sha256: createHash("sha256").update(data).digest("hex"),
            },
          },
        }),
      );
      return round;
    };
    const stale = await save();
    const round = await save();
    const entries = await reviewEvidence(home, thread, commit);
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => !entry.players)?.round).toBe(single);
    expect(entries.find((entry) => entry.players === 2)).toMatchObject({
      round,
      film: { player: 2 },
    });
    expect(await reviewFilm(home, thread, commit, round)).toBe(data.toString("base64"));
    await expect(reviewFilm(home, thread, commit, stale)).rejects.toThrow("unavailable");
    await expect(
      reviewFilm(home, { ...thread, id: ThreadId.make(randomUUID()) }, commit, round),
    ).rejects.toThrow("unavailable");
    const file = join(home, "playtests", round, "take.mp4");
    await writeFile(file, Buffer.from("0000ftypfake"));
    await expect(reviewFilm(home, thread, commit, round)).rejects.toThrow("unavailable");
    await rm(file);
    await expect(reviewFilm(home, thread, commit, round)).rejects.toThrow("unavailable");
    const missing = (await reviewEvidence(home, thread, commit)).find(
      (entry) => entry.round === round,
    );
    expect(missing).toMatchObject({
      verdict: "INCONCLUSIVE",
      reasons: [{ code: "missing-evidence" }],
    });
    expect(missing?.film).toBeUndefined();
  },
);

it("rejects replaced, missing and out-of-scope screenshots", { timeout: 30000 }, async () => {
  const { home, thread, commit, record } = await fixture();
  const round = await record(commit);
  const screenshot = join(home, "playtests", round, "before.png");
  await writeFile(screenshot, Buffer.from("89504e470d0a1a0a", "hex"));
  const invalid = [
    [round, "before"],
    [round, "../before"],
    ["../other", "before"],
  ] as const;
  await Promise.all(
    invalid.map(([id, name]) =>
      expect(reviewCapture(home, thread, commit, id, name)).rejects.toThrow("unavailable"),
    ),
  );
  await rm(screenshot);
  expect(await reviewEvidence(home, thread, commit)).toMatchObject([
    { round, verdict: "INCONCLUSIVE", screenshots: [], reasons: [{ code: "missing-evidence" }] },
  ]);
});

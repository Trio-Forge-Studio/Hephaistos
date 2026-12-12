import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ReviewEvidence, type Thread } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Workspace } from "../mcp/Gateway.ts";
import { problem } from "../threads/Conversation.ts";
import { cleanCommit } from "../publishing/Publisher.ts";
import { isSlug } from "./Scenario.ts";

type Owner = Pick<Thread, "id" | "projectId" | "folder">;
type Result = Pick<ReviewEvidence, "round" | "scenario" | "verdict" | "reasons"> &
  Schema.JsonObject;
type Round = {
  structuredContent: Result;
  images?: readonly { name: string; data: string; mimeType: "image/png" }[];
  proof?: object;
};
class EvidenceError extends Schema.TaggedError<EvidenceError>()("EvidenceError", {
  message: Schema.String,
}) {}

const isRound = Schema.is(Schema.String.check(Schema.isUUID()));
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const key = (project: string, thread: string, commit: string) =>
  digest(JSON.stringify([project, thread, commit]));
const entry = Schema.Struct({
  projectId: Schema.String,
  threadId: Schema.String,
  commit: Schema.String,
  evidence: ReviewEvidence,
  digests: Schema.Array(Schema.String),
});

export const reviewCommit = (workspace: Workspace) =>
  workspace.projectId
    ? cleanCommit(workspace.folder).pipe(Effect.orElseSucceed(() => null))
    : Effect.succeed(null);

export const archive = Effect.fn("Playtest.archive")(function* (
  home: string,
  workspace: Workspace,
  start: string | null,
  { structuredContent, images, proof }: Round,
) {
  const { projectId, threadId } = workspace;
  const { round, scenario, verdict, reasons } = structuredContent;
  const commit = start && start === (yield* reviewCommit(workspace)) ? start : null;
  const recordedAt = new Date().toISOString();
  yield* Effect.tryPromise({
    try: async () => {
      const root = join(home, "playtests");
      const folder = join(root, round);
      await mkdir(folder, { recursive: true });
      const digests = await Promise.all(
        (images ?? []).map(async ({ name, data }) => {
          const bytes = Buffer.from(data, "base64");
          await writeFile(join(folder, name + ".png"), bytes, { flag: "wx" });
          return digest(bytes);
        }),
      );
      const report = Object.assign({}, structuredContent, proof, {
        projectId,
        threadId,
        commit,
        recordedAt,
      });
      await writeFile(join(folder, "report.json"), JSON.stringify(report, null, 2) + "\n", {
        flag: "wx",
      });
      if (!projectId || !commit || !isSlug(scenario)) return;
      const directory = join(root, "reviews", key(projectId, threadId, commit));
      await mkdir(directory, { recursive: true });
      const evidence = {
        round,
        scenario,
        recordedAt,
        verdict,
        reasons: reasons
          .slice(0, 16)
          .map(({ code, message }) => ({ code, message: message.slice(0, 1024) })),
        screenshots: (images ?? []).map(({ name }) => name),
      };
      const record = { projectId, threadId, commit, evidence, digests } satisfies typeof entry.Type;
      const temporary = join(directory, round + ".tmp");
      await writeFile(temporary, JSON.stringify(record), { flag: "wx" });
      await rename(temporary, join(directory, scenario + ".json"));
    },
    catch: () => new EvidenceError({ message: "Could not save this playtest report." }),
  });
  return { structuredContent, ...(images ? { images } : {}) };
});

const unavailable = () =>
  new EvidenceError({
    message: "This Play capture is unavailable. Refresh the review or rerun the scenario.",
  });

async function read(path: string, limit: number) {
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1 || file.size > limit) throw unavailable();
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (stat.dev !== file.dev || stat.ino !== file.ino || stat.size !== file.size)
      throw unavailable();
    const bytes = Buffer.alloc(file.size);
    if ((await handle.read(bytes)).bytesRead !== file.size) throw unavailable();
    return bytes;
  } finally {
    await handle.close();
  }
}

async function records(home: string, thread: Owner, commit: string) {
  const root = join(home, "playtests");
  const reviews = join(root, "reviews");
  const directory = join(reviews, key(thread.projectId, thread.id, commit));
  if (
    !(await isDirectory(root)) ||
    !(await isDirectory(reviews)) ||
    !(await isDirectory(directory))
  )
    return [];
  const results = await Array.fromAsync((await readdir(directory)).toSorted(), async (file) => {
    if (!file.endsWith(".json") || !isSlug(file.slice(0, -5))) return undefined;
    const record = await read(join(directory, file), 128 * 1024)
      .then((data) => Schema.decodeUnknownSync(entry)(JSON.parse(data.toString("utf8"))))
      .catch(() => undefined);
    if (
      !record ||
      record.projectId !== thread.projectId ||
      record.threadId !== thread.id ||
      record.commit !== commit
    )
      return undefined;
    const { round, scenario, screenshots } = record.evidence;
    if (
      !isRound(round) ||
      file !== scenario + ".json" ||
      !screenshots.every(isSlug) ||
      screenshots.length !== record.digests.length
    )
      return undefined;
    return record;
  });
  return results.filter((result) => result !== undefined);
}

async function isDirectory(path: string) {
  return (await lstat(path).catch(() => undefined))?.isDirectory();
}

async function present(path: string) {
  const stat = await lstat(path).catch(() => undefined);
  return stat?.isFile() && stat.nlink === 1;
}

async function available(home: string, evidence: ReviewEvidence): Promise<ReviewEvidence> {
  const folder = join(home, "playtests", evidence.round);
  const valid = (await isDirectory(folder)) && (await present(join(folder, "report.json")));
  const found = valid
    ? await Promise.all(evidence.screenshots.map((name) => present(join(folder, name + ".png"))))
    : [];
  if (valid && found.every(Boolean)) return evidence;
  return {
    ...evidence,
    screenshots: evidence.screenshots.filter((_, index) => found[index]),
    verdict: evidence.verdict === "FAIL" ? "FAIL" : "INCONCLUSIVE",
    reasons: [
      ...evidence.reasons,
      {
        code: "missing-evidence",
        message: "A local report or screenshot is missing. Rerun the scenario.",
      },
    ],
  };
}

export async function reviewEvidence(
  home: string,
  thread: Owner,
  commit: string,
): Promise<readonly ReviewEvidence[]> {
  const results = await records(home, thread, commit);
  return Array.fromAsync(results, ({ evidence }) => available(home, evidence));
}

export const snapshot = (home: string, thread: Owner, commit: string) =>
  Effect.tryPromise({
    try: () => reviewEvidence(home, thread, commit),
    catch: () => problem("Could not read the playtest evidence for this commit."),
  });

export async function reviewCapture(
  home: string,
  thread: Owner,
  commit: string,
  round: string,
  name: string,
) {
  if (!isRound(round) || !isSlug(name)) throw unavailable();
  const match = (await records(home, thread, commit)).find(
    ({ evidence }) => evidence.round === round,
  );
  const expected = match?.digests[match.evidence.screenshots.indexOf(name)];
  if (!expected) throw unavailable();
  const folder = join(home, "playtests", round);
  if (!(await isDirectory(folder)) || !(await present(join(folder, "report.json"))))
    throw unavailable();
  const bytes = await read(join(folder, name + ".png"), 65 * 1024 * 1024).catch(() => undefined);
  if (!bytes || bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a" || digest(bytes) !== expected)
    throw unavailable();
  return bytes.toString("base64");
}

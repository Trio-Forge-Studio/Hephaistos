import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { isDeepStrictEqual } from "node:util";

import {
  PublishCommand,
  type Review,
  type PublishTarget,
  type PublishInput,
  type PublishResult,
  Thread,
  ThreadId,
} from "@hephaistos/contracts";
import { desc, eq, sql } from "drizzle-orm";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { Tool } from "../mcp/Gateway.ts";
import { Database } from "../persistence/Database.ts";
import { publications, threads } from "../persistence/schema.ts";
import { problem } from "../threads/Conversation.ts";
import { snapshot } from "../playtest/Evidence.ts";
import * as Publisher from "./Publisher.ts";

const failed = (message: string): PublishResult => ({ ok: false, message });
const unavailable = () => problem("Could not read the publication history.");

export const make = Effect.fn("Approvals.make")(function* (
  dataDirectory: string,
  publish: typeof Publisher.publish = Publisher.publish,
) {
  const db = yield* Database;
  const gate = yield* Semaphore.make(1);
  const pending = yield* SubscriptionRef.make<ReadonlyMap<string, Review>>(new Map());
  const answers = new Map<string, Deferred.Deferred<PublishResult>>();
  const resolve = (id: string, result: PublishResult) => {
    const answer = answers.get(id);
    if (answer) Deferred.doneUnsafe(answer, Effect.succeed(result));
    answers.delete(id);
  };
  const settle = Effect.fnUntraced(function* (
    threadId: string,
    requestId: string,
    result: PublishResult,
  ) {
    const current = yield* SubscriptionRef.get(pending);
    if (current.get(threadId)?.requestId !== requestId) return yield* Effect.void;
    const next = new Map(current);
    next.delete(threadId);
    yield* SubscriptionRef.set(pending, next);
    resolve(requestId, result);
    return yield* Effect.void;
  });
  const decline = ({ threadId, requestId }: { threadId: string; requestId: string }) =>
    settle(threadId, requestId, failed("Publish request declined.")).pipe(gate.withPermits(1));
  const history = (projectId: string) =>
    db
      .select()
      .from(publications)
      .where(eq(publications.projectId, projectId))
      .orderBy(desc(sql`rowid`))
      .pipe(Effect.mapError(unavailable));

  const watch = (thread: Thread) =>
    SubscriptionRef.changes(pending).pipe(
      Stream.mapEffect((list) =>
        history(thread.projectId).pipe(
          Effect.map((rows) => ({
            pending: list.get(thread.id) ?? null,
            last: rows[0] ?? null,
            history: rows,
          })),
        ),
      ),
    );
  const request = Effect.fn("Approvals.request")(function* (
    thread: Thread,
    target: PublishTarget,
    answer?: Deferred.Deferred<PublishResult>,
  ) {
    const rows = yield* history(thread.projectId);
    const last = rows.find((row) => row.target === target);
    const stage = target === "live" ? rows[0] : undefined;
    if (target === "live") {
      if (stage?.target !== "staging" || !stage.artifactSha256)
        return yield* problem("Publish a new build to staging before going live.");
      if (stage.threadId !== thread.id)
        return yield* problem("Open the thread that published the latest staging build.");
    }
    const { commit, diff } = yield* Publisher.review({
      folder: thread.folder,
      previousCommit: last?.commit,
      stagedCommit: stage?.commit,
    }).pipe(Effect.mapError((error) => problem(error.message)));
    const evidence = yield* snapshot(dataDirectory, thread, commit);
    const review: Review = {
      projectId: thread.projectId,
      threadId: thread.id,
      requestId: randomUUID(),
      target,
      stagedId: stage?.id ?? null,
      stagingVersion: stage?.version ?? null,
      evidence,
      commit,
      diff,
      universeId: last?.universeId ?? "",
      placeId: last?.placeId ?? "",
    };
    const previous = (yield* SubscriptionRef.get(pending)).get(thread.id);
    if (previous) resolve(previous.requestId, failed("A newer publish review replaced this one."));
    if (answer) answers.set(review.requestId, answer);
    yield* SubscriptionRef.update(pending, (list) => new Map(list).set(thread.id, review));
    return review;
  }, gate.withPermits(1));

  const tool: Tool = {
    name: "publish_request",
    description:
      "Ask the human to review the current clean Git commit for staging. Only the desktop can authorize an upload.",
    parameters: {},
    run: ({ threadId, folder }) =>
      Effect.gen(function* () {
        const [row] = yield* db
          .select()
          .from(threads)
          .where(eq(threads.id, threadId))
          .pipe(Effect.mapError(unavailable));
        const thread = yield* Schema.decodeUnknownEffect(Thread)(row).pipe(
          Effect.mapError(unavailable),
        );
        if (thread.folder !== folder) return yield* problem("Thread ownership changed.");
        const answer = yield* Deferred.make<PublishResult>();
        const review = yield* request(thread, "staging", answer);
        const decision = yield* Deferred.await(answer).pipe(
          Effect.onInterrupt(() => decline(review)),
        );
        return { structuredContent: { commit: review.commit, ...decision } };
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed({ isError: true, structuredContent: { message: error.message } }),
        ),
      ),
  };

  const finish = Effect.fnUntraced(function* (input: PublishInput, thread: Thread) {
    const { projectId, threadId, commit, requestId, placeId, universeId, target } = input;
    const queue = yield* SubscriptionRef.get(pending);
    const review = queue.get(threadId);
    if (
      !review ||
      review.requestId !== requestId ||
      review.target !== target ||
      review.commit !== commit ||
      review.projectId !== projectId ||
      thread.id !== threadId ||
      thread.projectId !== projectId
    ) {
      return failed("This review expired. Request a new review before publishing.");
    }
    if (!isDeepStrictEqual(review.evidence, yield* snapshot(dataDirectory, thread, commit))) {
      const result = failed(
        "Playtest results changed. Review the latest evidence before publishing.",
      );
      yield* settle(threadId, requestId, result);
      return result;
    }
    const rows = yield* history(projectId);
    const destination = rows.find((row) => row.target === target);
    if (destination && (destination.placeId !== placeId || destination.universeId !== universeId))
      return failed(`This project already has a different ${target} destination.`);
    if (rows.some((row) => row.target !== target && row.placeId === placeId))
      return failed("Use different places for staging and live.");

    const stage = rows.find((row) => row.target === "staging");
    const approved = { ...input, folder: thread.folder, dataDirectory };
    const close = Effect.fnUntraced(function* (result: PublishResult) {
      const next = new Map(queue);
      for (const entry of queue.values()) {
        if (entry.projectId !== projectId) continue;
        next.delete(entry.threadId);
        resolve(
          entry.requestId,
          entry.requestId === requestId
            ? result
            : failed("Publication changed. Request a fresh review."),
        );
      }
      yield* SubscriptionRef.set(pending, next);
    });
    const record = {
      id: requestId,
      target,
      stagedId: review.stagedId,
      threadId,
      projectId,
      commit,
      placeId,
      universeId,
      acceptedBy: userInfo().username,
      acceptedAt: new Date().toISOString(),
    };
    const upload =
      target === "staging"
        ? publish({ ...approved, target })
        : stage?.artifactSha256 &&
            stage.id === rows[0]?.id &&
            stage.id === review.stagedId &&
            stage.commit === commit &&
            stage.threadId === threadId
          ? publish({
              ...approved,
              target,
              stagedId: stage.id,
              artifactSha256: stage.artifactSha256,
            })
          : undefined;
    if (!upload) {
      const result = failed("Staging changed. Request a new review before going live.");
      yield* settle(threadId, requestId, result);
      return result;
    }
    const receipt = yield* upload.pipe(
      Effect.tapError((error) => (error.uncertain ? close(failed(error.message)) : Effect.void)),
    );
    yield* db
      .insert(publications)
      .values({ ...record, ...receipt })
      .pipe(
        Effect.mapError(() =>
          problem(
            `Roblox received ${target} version ${receipt.version} but the local record could not be saved. Check Roblox before retrying.`,
          ),
        ),
        Effect.tapError((error) => close(failed(error.message))),
      );
    const result = { ok: true, version: receipt.version } satisfies PublishResult;
    yield* close(result);
    if (stage?.artifactSha256) yield* Publisher.discard(dataDirectory, stage.id);
    return result;
  });
  const accept = (input: PublishInput, thread: Thread) =>
    finish(input, thread).pipe(
      Effect.uninterruptible,
      gate.withPermits(1),
      Effect.catch((error) => Effect.succeed(failed(error.message))),
    );
  const pendingThreads = SubscriptionRef.get(pending).pipe(
    Effect.map((reviews) => new Set(reviews.keys())),
  );
  return {
    pendingThreads,
    watch,
    request: (thread: Thread, target: PublishTarget = "staging") => request(thread, target),
    decline,
    accept,
    tool,
  };
});

type Verify = (id: ThreadId) => Effect.Effect<Thread, Error>;
export const listen = Effect.fn("Approvals.listen")(function* (
  approvals: Effect.Success<ReturnType<typeof make>>,
  verified: Verify,
) {
  if (!process.send) return;
  const commands = yield* Queue.unbounded<typeof PublishCommand.Type>();
  const onCommand = (message: unknown) => {
    if (Schema.is(PublishCommand)(message)) Queue.offerUnsafe(commands, message);
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("message", onCommand)),
    () => Effect.sync(() => process.off("message", onCommand)),
  );
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        const { nonce, input } = yield* Queue.take(commands);
        const result = yield* verified(input.threadId).pipe(
          Effect.flatMap((thread) => approvals.accept(input, thread)),
          Effect.orElseSucceed(() =>
            failed("The worktree changed. Check this thread before publishing."),
          ),
        );
        if (process.connected) process.send?.({ type: "result", nonce, result });
      }),
    ),
  );
});

import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";

import {
  PublishCommand,
  type Review,
  type StagingInput,
  type StagingResult,
  Thread,
  ThreadId,
} from "@hephaistos/contracts";
import { desc, eq } from "drizzle-orm";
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
import * as Publisher from "./Publisher.ts";

const failed = (message: string): StagingResult => ({ ok: false, message });
const unavailable = () => problem("Could not read the staging history.");

export const make = Effect.fn("Approvals.make")(function* (
  dataDirectory: string,
  publish: typeof Publisher.publish = Publisher.publish,
) {
  const db = yield* Database;
  const gate = yield* Semaphore.make(1);
  const pending = yield* SubscriptionRef.make<ReadonlyMap<string, Review>>(new Map());
  const answers = new Map<string, Deferred.Deferred<StagingResult>>();
  const resolve = (id: string, result: StagingResult) => {
    const answer = answers.get(id);
    if (answer) Deferred.doneUnsafe(answer, Effect.succeed(result));
    answers.delete(id);
  };
  const settle = Effect.fnUntraced(function* (
    threadId: string,
    requestId: string,
    result: StagingResult,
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
    settle(threadId, requestId, failed("Staging request declined.")).pipe(gate.withPermits(1));
  const watch = (threadId: string) =>
    SubscriptionRef.changes(pending).pipe(
      Stream.map((list) => list.get(threadId) ?? null),
      Stream.changes,
      Stream.mapEffect((review) =>
        db
          .select({
            version: publications.version,
            commit: publications.commit,
            placeId: publications.placeId,
            acceptedAt: publications.acceptedAt,
          })
          .from(publications)
          .where(eq(publications.threadId, threadId))
          .orderBy(desc(publications.acceptedAt))
          .limit(1)
          .pipe(
            Effect.map((rows) => ({ pending: review, last: rows[0] ?? null })),
            Effect.mapError(unavailable),
          ),
      ),
    );
  const request = Effect.fn("Approvals.request")(function* (
    thread: Thread,
    answer: Deferred.Deferred<StagingResult> | undefined,
  ) {
    const [last] = yield* db
      .select({
        commit: publications.commit,
        universeId: publications.universeId,
        placeId: publications.placeId,
      })
      .from(publications)
      .where(eq(publications.projectId, thread.projectId))
      .orderBy(desc(publications.acceptedAt))
      .limit(1)
      .pipe(Effect.mapError(unavailable));
    const { commit, diff } = yield* Publisher.review({
      folder: thread.folder,
      previousCommit: last?.commit,
    }).pipe(Effect.mapError((error) => problem(error.message)));
    const review: Review = {
      projectId: thread.projectId,
      threadId: thread.id,
      requestId: randomUUID(),
      commit,
      diff,
      universeId: last?.universeId ?? "",
      placeId: last?.placeId ?? "",
    };
    const previous = (yield* SubscriptionRef.get(pending)).get(thread.id);
    if (previous) resolve(previous.requestId, failed("A newer staging review replaced this one."));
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
        const answer = yield* Deferred.make<StagingResult>();
        const review = yield* request(thread, answer);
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

  const finish = Effect.fnUntraced(function* (input: StagingInput, thread: Thread) {
    const { projectId, threadId, commit, requestId, placeId, universeId, apiKey } = input;
    const queue = yield* SubscriptionRef.get(pending);
    const review = queue.get(threadId);
    if (
      !review ||
      review.requestId !== requestId ||
      review.commit !== commit ||
      review.projectId !== projectId ||
      thread.id !== threadId ||
      thread.projectId !== projectId
    ) {
      return failed("This review expired. Request a new review before publishing.");
    }
    if (review.placeId && (review.placeId !== placeId || review.universeId !== universeId))
      return failed("This project already has a different staging destination.");
    const record = {
      id: requestId,
      threadId,
      projectId,
      commit,
      placeId,
      universeId,
      acceptedBy: userInfo().username,
      acceptedAt: new Date().toISOString(),
    };
    const { version } = yield* publish({
      dataDirectory,
      folder: thread.folder,
      commit,
      placeId,
      universeId,
      apiKey,
    }).pipe(
      Effect.tapError((error) =>
        error.uncertain ? settle(threadId, requestId, failed(error.message)) : Effect.void,
      ),
    );
    for (const entry of queue.values()) {
      if (entry.projectId === projectId && entry.threadId !== threadId) {
        yield* settle(
          entry.threadId,
          entry.requestId,
          failed("Staging changed. Request a fresh review."),
        );
      }
    }
    yield* db
      .insert(publications)
      .values({ ...record, version })
      .pipe(
        Effect.mapError(() =>
          problem(
            "Staging received version " +
              version +
              " but the local record could not be saved. Check Roblox before retrying.",
          ),
        ),
        Effect.ensuring(settle(threadId, requestId, { ok: true, version })),
      );
    return { ok: true, version } satisfies StagingResult;
  });
  const accept = (input: StagingInput, thread: Thread) =>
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
    request: (thread: Thread) => request(thread, undefined),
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

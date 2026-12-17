import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { randomUUID } from "node:crypto";

import {
  UsageSummary,
  Message,
  Project,
  projectModel,
  type ProjectId,
  type Provider,
  type StartThreadInput,
  type TextModel,
  Thread,
  type ThreadActivity,
  type ThreadAlert,
  ThreadError,
  ThreadId,
  type TurnInput,
  TurnOptions,
} from "@rofoundry/contracts";
import { log } from "@rofoundry/contracts/diagnostics";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

import { Database } from "../persistence/Database.ts";
import { projects, threads, turns } from "../persistence/schema.ts";
import { conversation, problem, promptMessage, type Activity, type Run } from "./Conversation.ts";
import { completionPrompt, delegations, outcome, withMentions, type Task } from "./Delegation.ts";

type Restart = {
  id: string;
  sessionId: string;
  kind: NonNullable<typeof turns.$inferSelect.restart>;
  ready: Effect.Effect<void>;
};
const restartPrompt =
  "Continue the interrupted task where you left off. Before repeating any action that changes state, check whether it already took effect or is still running. If you cannot tell, report the uncertainty instead of repeating it. Do not assume previous approvals still apply.";
const maxRestarts = 3;
const restartWindowMs = 5 * 60 * 1000;

type PreparedThread = { projectId: ProjectId; provider?: Provider; title: string };
type FirstTurn = { projectId: ProjectId } & StartThreadInput;
type Launch = { senderThreadId: ThreadId; parentThreadId: ThreadId | null };
type Workspace = Pick<Thread, "folder" | "branch" | "baseCommit">;
export interface Services {
  readonly create: (
    project: Project,
    id: ThreadId,
    title: string,
  ) => Effect.Effect<Workspace, Error>;
  readonly rename: (
    project: Project,
    thread: Thread,
    title: string,
    save: (branch: string) => Effect.Effect<void, Error>,
  ) => Effect.Effect<void, Error>;
  readonly verify: (project: Project, thread: Thread) => Effect.Effect<unknown, Error>;
  readonly discard: (
    project: Project,
    id: ThreadId,
    tree: Workspace,
  ) => Effect.Effect<unknown, Error>;
  readonly run: Run;
  readonly generateTitle: (
    provider: Provider,
    projectName: string,
    prompt: string,
    model?: string,
    effort?: TurnOptions["effort"],
  ) => Effect.Effect<string, Error>;
}

const decodeThreads = Schema.decodeUnknownEffect(Schema.Array(Thread));
const decodeProject = Schema.decodeUnknownEffect(Project);
const decodeWorkspace = Schema.decodeUnknownEffect(
  Schema.Struct({ thread: Thread, project: Project }),
);
const decodeTurn = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Message)));
const pageTurns = 20;
const stoppedEarly = "The server stopped before this turn finished.";
const transcriptKinds = new Set<Message["kind"]>(["user", "assistant", "file", "error", "notice"]);
const storageError = () => problem("Could not read or save this conversation.");
const workspaceError = (error: Error) => problem(error.message);

function shortTitle(text: string) {
  const limit = 72;
  const title = text
    .trim()
    .split(/\s+/u, limit + 1)
    .join(" ");
  if (title.length <= limit) return title;
  const chars = Array.from(title.slice(0, (limit + 1) * 2));
  if (chars.length <= limit) return title;
  const prefix = chars.slice(0, limit - 1).join("");
  const boundary = prefix.lastIndexOf(" ");
  return (
    (chars[limit - 1] !== " " && boundary >= limit / 2
      ? prefix.slice(0, boundary)
      : prefix.trimEnd()) + "…"
  );
}

const pausedError = () => problem("This thread is paused. Resume it first.");

export const launchGuard = Effect.gen(function* () {
  const database = yield* Database;
  return Effect.fn("Threads.canLaunch")(function* (id: string) {
    const [row] = yield* database
      .select({ paused: threads.paused })
      .from(threads)
      .where(eq(threads.id, id))
      .pipe(Effect.mapError(storageError));
    if (!row) return yield* problem("This thread no longer exists.");
    if (row.paused) return yield* pausedError();
    return yield* Effect.void;
  });
});

export const make = Effect.fn("Threads.make")(function* (
  services: Services,
  allows?: (provider: Provider, model?: string) => boolean,
  pendingReviews: Effect.Effect<ReadonlySet<string>> = Effect.succeed(new Set<string>()),
  release: (id: ThreadId) => Effect.Effect<void, ThreadError> = () => Effect.void,
) {
  const database = yield* Database;
  const sqlite = yield* SqliteClient.SqliteClient;
  const earlierUsage = Effect.fn("Threads.earlierUsage")(function* (id: ThreadId, before: string) {
    const [row] = yield* sqlite`
      WITH usage AS (
        SELECT m.value ->> '$.usage.input' AS input, m.value ->> '$.usage.cached' AS cached,
          m.value ->> '$.usage.written' AS written, m.value ->> '$.usage.output' AS output,
          CASE WHEN m.value ->> '$.kind' = 'cost'
            THEN CAST(substr(m.value ->> '$.text', 2) AS REAL)
            ELSE m.value ->> '$.usage.usd' END AS usd
        FROM turns t, jsonb_each(t.result) m
        WHERE t.threadId = ${id} AND (t.createdAt,t.rowid) < (
          SELECT createdAt,rowid FROM turns WHERE id = ${before} AND threadId = ${id}
        ) AND m.value ->> '$.kind' IN ('usage','cost')
      )
      SELECT total(input) AS input,total(cached) AS cached,total(written) AS written,total(output) AS output,
        total(usd) AS usd,count(input) AS tokenTurns,count(usd) AS costTurns FROM usage
    `;
    return yield* Schema.decodeUnknownEffect(UsageSummary)(row);
  }, Effect.mapError(storageError));
  const lifetime = yield* Effect.scope;
  const changes = yield* PubSub.unbounded<ProjectId>();
  const activity = new Map<ThreadId, Activity>();
  const activeStatus = (id: ThreadId) => {
    const status = activity.get(id)?.status;
    return status === "done" || status === "failed" ? undefined : status;
  };
  const alerts = yield* PubSub.unbounded<ThreadAlert>();
  const watchThreadAlerts = Stream.unwrap(
    PubSub.subscribe(alerts).pipe(
      Effect.map((subscription) => Stream.fromSubscription(subscription)),
    ),
  );
  const updates = yield* PubSub.sliding<void>(1);
  const watchThreadActivity = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(updates);
      return Stream.fromSubscription(subscription).pipe(
        Stream.prepend([undefined]),
        Stream.map((): ThreadActivity => {
          const active: Record<ThreadId, ThreadActivity["threads"][ThreadId]> = {};
          const counts = new Map<ProjectId, Record<Activity["status"], number>>();
          for (const [
            id,
            {
              thread: { projectId },
              status,
            },
          ] of activity) {
            active[id] = status;
            const totals = counts.get(projectId) ?? { working: 0, done: 0, waiting: 0, failed: 0 };
            totals[status]++;
            counts.set(projectId, totals);
          }
          return { threads: active, projects: Object.fromEntries(counts) };
        }),
      );
    }),
  );

  const getProject = Effect.fn("Threads.project")(function* (id: ProjectId) {
    const [project] = yield* database
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .pipe(Effect.mapError(storageError));
    if (!project) return yield* problem("This project no longer exists.");
    return yield* decodeProject(project).pipe(Effect.mapError(storageError));
  });

  const listThreads = ({ projectId }: { projectId: ProjectId }) =>
    database
      .select()
      .from(threads)
      .where(eq(threads.projectId, projectId))
      .orderBy(threads.createdAt)
      .pipe(Effect.flatMap(decodeThreads), Effect.mapError(storageError));

  const watchThreads = (input: { projectId: ProjectId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.fromSubscription(subscription).pipe(
          Stream.filter((id) => id === input.projectId),
          Stream.prepend([input.projectId]),
          Stream.mapEffect(() => listThreads(input)),
        );
      }),
    );

  const getThread = Effect.fn("Threads.get")(function* (id: ThreadId, projectId?: ProjectId) {
    const [thread] = yield* database
      .select()
      .from(threads)
      .where(
        and(
          eq(threads.id, id),
          projectId === undefined ? undefined : eq(threads.projectId, projectId),
        ),
      )
      .pipe(Effect.flatMap(decodeThreads), Effect.mapError(storageError));
    if (!thread) return yield* problem("This thread no longer exists.");
    return thread;
  });

  const history = Effect.fn("Threads.history")(function* (
    id: ThreadId,
    before?: string,
    all = false,
  ) {
    const earlier =
      before === undefined
        ? undefined
        : sql`(${turns.createdAt}, rowid) < (
      SELECT createdAt, rowid FROM turns WHERE id = ${before} AND threadId = ${id}
    )`;
    const rows = yield* database
      .select({
        id: turns.id,
        prompt: turns.prompt,
        restartOf: turns.restartOf,
        senderThreadId: turns.senderThreadId,
        result: turns.result,
      })
      .from(turns)
      .where(and(eq(turns.threadId, id), earlier))
      .orderBy(desc(turns.createdAt), desc(sql`rowid`))
      .limit(all ? -1 : pageTurns + 1);
    const more = !all && rows.length > pageTurns;
    if (more) rows.pop();
    rows.reverse();
    const messages: Message[] = [];
    for (const row of rows) {
      messages.push(
        promptMessage(row.id, {
          prompt: row.prompt,
          restart: !!row.restartOf,
          ...(row.senderThreadId
            ? { senderThreadId: yield* Schema.decodeEffect(ThreadId)(row.senderThreadId) }
            : {}),
        }),
      );
      if (row.result === null)
        messages.push({
          id: row.id + "-notice",
          kind: "notice",
          text: stoppedEarly,
        });
      else messages.push(...(yield* decodeTurn(row.result)));
    }
    return { messages, before: more ? rows[0]!.id : null };
  }, Effect.mapError(storageError));
  const readHistory = ({
    threadId,
    before,
    all,
  }: {
    threadId: ThreadId;
    before: string;
    all: boolean;
  }) => history(threadId, before, all);
  const loadChat = Effect.fn("Threads.loadChat")(function* (id: ThreadId) {
    const { messages, before } = yield* history(id);
    const [last] = yield* database
      .select({ session: turns.sessionId })
      .from(turns)
      .where(and(eq(turns.threadId, id), isNotNull(turns.sessionId)))
      .orderBy(desc(turns.createdAt), desc(sql`rowid`))
      .limit(1)
      .pipe(Effect.mapError(storageError));
    const chat = conversation(
      messages,
      last?.session ?? undefined,
      before,
      before ? yield* earlierUsage(id, before) : undefined,
      (entry) => {
        if (entry) {
          const previous = activity.get(id)?.status;
          activity.set(id, entry);
          const { thread, status } = entry;
          if (
            status !== "working" &&
            status !== previous &&
            (status === "waiting" || !thread.parentThreadId)
          ) {
            PubSub.publishUnsafe(alerts, {
              threadId: id,
              projectId: thread.projectId,
              title: thread.title,
              kind: status,
            });
          }
        } else activity.delete(id);
        PubSub.publishUnsafe(updates, undefined);
      },
    );
    yield* Effect.addFinalizer(() => chat.interrupt);
    return chat;
  });
  const chats = yield* RcMap.make({ lookup: loadChat });
  const gates = yield* RcMap.make({ lookup: (_id: ThreadId) => Semaphore.make(1) });
  const exclusive = <A>(id: ThreadId, action: Effect.Effect<A, ThreadError>) =>
    RcMap.get(gates, id).pipe(
      Effect.flatMap((gate) => gate.withPermits(1)(action.pipe(Effect.uninterruptible))),
      Effect.scoped,
    );
  const tasks = delegations();
  const branchLocks = yield* RcMap.make({ lookup: (_id: ThreadId) => Semaphore.make(1) });
  const withBranch = <A, E>(id: ThreadId, action: Effect.Effect<A, E>) =>
    RcMap.get(branchLocks, id).pipe(
      Effect.flatMap((lock) => lock.withPermits(1)(action)),
      Effect.scoped,
    );

  const verifiedWorkspace = Effect.fn("Threads.verified")(
    function* (threadId: ThreadId, projectId?: ProjectId) {
      const [row] = yield* database
        .select({ thread: threads, project: projects })
        .from(threads)
        .innerJoin(projects, eq(threads.projectId, projects.id))
        .where(
          and(
            eq(threads.id, threadId),
            projectId === undefined ? undefined : eq(threads.projectId, projectId),
          ),
        )
        .pipe(Effect.mapError(storageError));
      if (!row) return yield* problem("This thread no longer exists.");
      const workspace = yield* decodeWorkspace(row).pipe(Effect.mapError(storageError));
      yield* services
        .verify(workspace.project, workspace.thread)
        .pipe(Effect.mapError(workspaceError));
      return workspace;
    },
    (action, threadId, _projectId?: ProjectId) => withBranch(threadId, action),
  );
  const verified = (threadId: ThreadId, projectId?: ProjectId) =>
    verifiedWorkspace(threadId, projectId).pipe(Effect.map(({ thread }) => thread));
  const runs = yield* Scope.fork(lifetime, "parallel");
  let blockedAtShutdown: Set<string> | undefined;
  let continueAfterRestart = true;
  yield* Scope.addFinalizerExit(lifetime, (exit) =>
    Effect.gen(function* () {
      if (!Exit.isSuccess(exit)) return;
      blockedAtShutdown = new Set(yield* pendingReviews);
      for (const [id, { status }] of activity) {
        if (status === "waiting") blockedAtShutdown.add(id);
      }
    }),
  );
  const pending = isNotNull(turns.restart);
  const cancelRestart = (id: ThreadId) =>
    database
      .update(turns)
      .set({ restart: null })
      .where(and(eq(turns.threadId, id), pending))
      .pipe(Effect.mapError(storageError));

  const wakeParent = (
    child: Thread,
    task: Task,
    prompt: string,
  ): Effect.Effect<void, ThreadError> =>
    Effect.gen(function* () {
      if (task.notify) {
        const parent = yield* getThread(task.parentId, child.projectId);
        yield* submit(parent, { prompt }, { senderThreadId: child.id, wake: task });
      }
    });

  const runTurn = Effect.fn("Threads.submit")(function* (
    thread: Thread,
    { prompt, suggestNextPrompt, ...options }: TurnInput,
    {
      first,
      senderThreadId,
      wake,
      restart,
    }: {
      first?: boolean;
      senderThreadId?: ThreadId | undefined;
      wake?: Task;
      restart?: Restart;
    } = {},
  ) {
    const threadId = thread.id;
    const id = randomUUID();
    let task = wake?.continuation;
    let completion: string | undefined;
    const save = (
      messages: ReadonlyArray<Message>,
      sessionId: string | undefined,
      resumable: boolean,
    ) =>
      Effect.gen(function* () {
        const resume =
          blockedAtShutdown !== undefined &&
          !blockedAtShutdown.has(threadId) &&
          continueAfterRestart &&
          resumable &&
          (!task || task.notify);
        const result = task && outcome(messages);
        const taskState =
          task && resume
            ? "waiting"
            : task && tasks.finish(threadId, task, result?.status === "completed");
        yield* database
          .update(turns)
          .set({
            restart: resume ? (task ? "delegated" : "pending") : null,
            sessionId: sessionId ?? null,
            result: JSON.stringify(messages),
            taskState,
          })
          .where(eq(turns.id, id))
          .pipe(Effect.mapError(storageError));
        if (taskState === "finished" && result) completion = completionPrompt(threadId, result);
      });
    const accepted = yield* Deferred.make<"started" | "queued", ThreadError>();
    const incoming = !restart && !first && senderThreadId !== undefined;
    const permitted = () =>
      (!incoming && !restart) || !allows || allows(thread.provider, options.model);
    const disabled = () => problem("The recipient's provider or model is disabled.");
    const record = Effect.gen(function* () {
      if (incoming) {
        const [last] = yield* database
          .select({ options: turns.options })
          .from(turns)
          .where(eq(turns.threadId, threadId))
          .orderBy(desc(turns.createdAt), desc(sql`rowid`))
          .limit(1);
        options = yield* Schema.decodeEffect(TurnOptions)(
          last?.options ?? thread.initialOptions ?? {},
        );
        if (!wake && !permitted()) return yield* disabled();
        if (wake && !wake.notify) return yield* problem("The parent was stopped.");
      }
      options = { ...options, mode: options.mode ?? thread.initialOptions?.mode ?? "ask" };
      const turn = {
        id,
        threadId,
        prompt,
        restartOf: restart?.id,
        senderThreadId: senderThreadId ?? null,
        options,
        createdAt: new Date().toISOString(),
      };
      if (first) {
        yield* database.transaction((tx) =>
          Effect.andThen(tx.insert(threads).values(thread), tx.insert(turns).values(turn)),
        );
        if (thread.parentThreadId) task = tasks.start(threadId, thread.parentThreadId);
      } else if (restart) {
        if (!continueAfterRestart || !permitted()) return yield* disabled();
        yield* database.transaction((tx) =>
          Effect.gen(function* () {
            const claimed = yield* tx
              .update(turns)
              .set({ restart: null })
              .where(and(eq(turns.id, restart.id), eq(turns.threadId, threadId), pending))
              .returning({ id: turns.id });
            if (!claimed.length) return yield* problem("This turn is no longer pending.");
            return yield* tx.insert(turns).values(turn);
          }),
        );
        if (thread.parentThreadId && restart.kind === "delegated") {
          task = tasks.start(threadId, thread.parentThreadId);
        }
      } else {
        yield* cancelRestart(threadId);
        yield* database.insert(turns).values(turn);
      }
      return id;
    }).pipe(Effect.mapError((e) => (e instanceof ThreadError ? e : storageError())));
    yield* RcMap.get(chats, threadId).pipe(
      Effect.flatMap((current) => {
        const turn = current.runTurn(
          thread,
          {
            prompt,
            ...(suggestNextPrompt && { suggestNextPrompt }),
            ...(restart && { restart: true }),
            ...(senderThreadId && { senderThreadId }),
          },
          (input) => {
            const started = Deferred.doneUnsafe(accepted, Effect.succeed("started"));
            if (wake && (!wake.notify || task?.remaining === 0))
              return Effect.fail(problem("The parent was stopped."));
            const ready =
              started && !wake ? Effect.succeed(thread) : verified(threadId, thread.projectId);
            return ready.pipe(
              Effect.tap(() => {
                if (task) tasks.enter(threadId, task);
                return restart?.ready ?? Effect.void;
              }),
              Effect.flatMap((recipient) => {
                if (!permitted() || (restart && !continueAfterRestart))
                  return Effect.fail(disabled());
                const mentionable = input.prompt.includes("@")
                  ? listThreads(recipient)
                  : Effect.succeed([]);
                return mentionable.pipe(
                  Effect.flatMap((peers) =>
                    services.run({
                      ...input,
                      prompt: withMentions(input.prompt, peers),
                      thread: recipient,
                      ...options,
                      sessionId: restart?.sessionId ?? input.sessionId,
                    }),
                  ),
                );
              }),
            );
          },
          save,
          record,
          incoming ? () => Deferred.doneUnsafe(accepted, Effect.succeed("queued")) : undefined,
        );
        return Effect.andThen(
          turn,
          first && suggestNextPrompt && !senderThreadId ? current.awaitFirstWatcher : Effect.void,
        );
      }),
      Effect.scoped,
      Effect.andThen(() =>
        task && completion
          ? wakeParent(thread, task, completion).pipe(
              Effect.catch((error) => Effect.logWarning(error.reason)),
            )
          : Effect.void,
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (task?.remaining === 0) tasks.release(threadId);
        }),
      ),
      Effect.onError((cause) => Deferred.failCause(accepted, cause)),
      Effect.forkIn(runs),
    );
    return yield* Deferred.await(accepted);
  });

  const submit = (thread: Thread, input: TurnInput, options?: Parameters<typeof runTurn>[2]) =>
    exclusive(
      thread.id,
      Effect.gen(function* () {
        if (!options?.first && (yield* getThread(thread.id)).paused) return yield* pausedError();
        return yield* runTurn(thread, input, options);
      }),
    );

  const restartLimitReached = Effect.fn("Threads.restartLimitReached")(function* (source: {
    createdAt: string;
    restartOf: string | null;
  }) {
    const since = Date.now() - restartWindowMs;
    let link = source;
    for (let count = 1; link.restartOf && Date.parse(link.createdAt) >= since; count++) {
      if (count >= maxRestarts) return true;
      const [previous] = yield* database
        .select({ createdAt: turns.createdAt, restartOf: turns.restartOf })
        .from(turns)
        .where(eq(turns.id, link.restartOf))
        .pipe(Effect.mapError(storageError));
      if (!previous) return true;
      link = previous;
    }
    return false;
  });

  let synced = false;
  const syncRestarts = Effect.fn("Threads.syncRestarts")(
    function* (enabled: boolean) {
      continueAfterRestart = enabled;
      if (synced) return;
      synced = true;
      const rows = yield* database
        .select({
          id: turns.id,
          threadId: turns.threadId,
          sessionId: turns.sessionId,
          kind: turns.restart,
          options: turns.options,
          restartOf: turns.restartOf,
          createdAt: turns.createdAt,
        })
        .from(turns)
        .innerJoin(threads, eq(turns.threadId, threads.id))
        .where(pending)
        .orderBy(threads.createdAt, sql`threads.rowid`)
        .pipe(Effect.mapError(storageError));
      const admitted = yield* Deferred.make<void>();
      const ready = Deferred.await(admitted);
      yield* Effect.forEach(
        rows,
        (row) => {
          const resume = Effect.gen(function* () {
            if (!enabled) return "restart.disabled" as const;
            if (!row.sessionId || !row.kind) return "restart.failed" as const;
            if (yield* restartLimitReached(row)) return "restart.limited" as const;
            const threadId = yield* Schema.decodeEffect(ThreadId)(row.threadId);
            const options = yield* Schema.decodeUnknownEffect(TurnOptions)(row.options);
            const recipient = yield* verified(threadId);
            yield* submit(
              recipient,
              { ...options, prompt: restartPrompt },
              { restart: { id: row.id, sessionId: row.sessionId, kind: row.kind, ready } },
            );
            return "restart.started" as const;
          });
          return Effect.gen(function* () {
            const event = yield* resume.pipe(Effect.orElseSucceed(() => "restart.failed" as const));
            if (event !== "restart.started") {
              yield* database.update(turns).set({ restart: null }).where(eq(turns.id, row.id));
            }
            yield* log(event);
          }).pipe(
            Effect.catch(() => log("restart.failed")),
            Effect.withSpan("Threads.restart", { attributes: { threadId: row.threadId } }),
          );
        },
        { discard: true },
      ).pipe(Effect.ensuring(Deferred.succeed(admitted, undefined)));
    },
    Effect.catch(() => log("restart.failed")),
  );

  const sendMessage = Effect.fn("Threads.send")(function* ({
    threadId,
    ...input
  }: TurnInput & { threadId: ThreadId }) {
    if (!input.prompt.trim()) return yield* problem("Enter a message.");
    return yield* submit(yield* verified(threadId), input).pipe(Effect.asVoid);
  });

  const generateTitle = Effect.fn("Threads.generateTitle")(function* (
    thread: Thread,
    project: Project,
    prompt: string,
    textModel?: TextModel,
  ) {
    const result = yield* services
      .generateTitle(
        textModel?.provider ?? thread.provider,
        project.name,
        prompt,
        textModel?.model,
        textModel?.effort,
      )
      .pipe(Effect.timeout("30 seconds"));
    const title = shortTitle(result);
    if (!title || title === "New thread") return;
    const save = (branch: string) =>
      database
        .update(threads)
        .set({ title, branch })
        .where(eq(threads.id, thread.id))
        .pipe(Effect.asVoid, Effect.mapError(storageError));
    yield* withBranch(
      thread.id,
      services.rename(project, thread, title, save).pipe(Effect.catch(() => save(thread.branch))),
    );
    yield* PubSub.publish(changes, thread.projectId);
  });

  const prepareThread = Effect.fn("Threads.prepare")(function* (
    {
      projectId,
      provider: requestedProvider,
      textModel,
      ...input
    }: (PreparedThread & { textModel?: never }) | FirstTurn,
    launch?: Launch,
  ) {
    const first = "prompt" in input;
    const title = first ? shortTitle(input.prompt) : input.title.trim();
    if (!title) return yield* problem(first ? "Enter a message." : "Give this thread a name.");
    const project = yield* getProject(projectId);
    const choice = projectModel(project);
    const provider = requestedProvider ?? choice?.provider ?? "claude";
    const defaults = choice?.provider === provider ? choice : undefined;
    const id = ThreadId.make(randomUUID());
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const tree = yield* restore(services.create(project, id, first ? "thread" : title)).pipe(
          Effect.mapError(workspaceError),
        );
        const thread: Thread = {
          id,
          paused: false,
          parentThreadId: launch?.parentThreadId ?? null,
          projectId,
          title,
          initialOptions: first
            ? Struct.omit(input, ["prompt", "suggestNextPrompt"])
            : defaults
              ? Struct.omit(defaults, ["provider"])
              : null,
          provider,
          defaultModel: defaults?.model ?? null,
          createdAt: new Date().toISOString(),
          ...tree,
        };
        const save = first
          ? restore(services.verify(project, thread)).pipe(
              Effect.mapError(workspaceError),
              Effect.andThen(
                submit(thread, input, { first: true, senderThreadId: launch?.senderThreadId }),
              ),
            )
          : database
              .insert(threads)
              .values(thread)
              .pipe(Effect.mapError(storageError), Effect.asVoid);
        yield* save.pipe(
          Effect.onError(() =>
            services
              .discard(project, id, tree)
              .pipe(Effect.catch((error) => Effect.logWarning(error.message))),
          ),
        );
        yield* PubSub.publish(changes, projectId);
        if (first)
          yield* generateTitle(thread, project, input.prompt, textModel).pipe(
            Effect.ignore,
            Effect.forkIn(lifetime),
          );
        return thread;
      }),
    );
  });

  const watchThread = ({ threadId }: { threadId: ThreadId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (!(yield* RcMap.has(chats, threadId))) yield* getThread(threadId);
        return (yield* RcMap.get(chats, threadId)).watch;
      }),
    );

  const existing = Effect.fnUntraced(function* (id: ThreadId) {
    const current = yield* RcMap.getOption(chats, id);
    if (Option.isSome(current)) return current.value;
    yield* getThread(id);
    return undefined;
  });
  const interrupt = ({ threadId }: { threadId: ThreadId }) =>
    existing(threadId).pipe(
      Effect.tap(() => Effect.sync(() => tasks.stop(threadId))),
      Effect.flatMap((current) => current?.interrupt ?? Effect.void),
      Effect.tap(() => cancelRestart(threadId)),
      Effect.scoped,
    );
  const setPaused =
    (paused: boolean) =>
    ({ threadId }: { threadId: ThreadId }) =>
      exclusive(
        threadId,
        Effect.gen(function* () {
          const thread = yield* getThread(threadId);
          if (thread.paused !== paused) {
            yield* database
              .update(threads)
              .set({ paused })
              .where(eq(threads.id, threadId))
              .pipe(Effect.mapError(storageError));
            yield* PubSub.publish(changes, thread.projectId);
          }
          if (paused) {
            tasks.stop(threadId);
            yield* cancelRestart(threadId);
            yield* existing(threadId).pipe(
              Effect.flatMap((current) =>
                current
                  ? current.interrupt.pipe(
                      Effect.andThen(
                        current.watch.pipe(
                          Stream.filter((state) => !state.running),
                          Stream.runHead,
                        ),
                      ),
                    )
                  : Effect.void,
              ),
              Effect.scoped,
            );
            yield* release(threadId);
          }
        }),
      );
  const sendFromThread = Effect.fn("Threads.sendFromThread")(function* (
    projectId: ProjectId,
    sender: ThreadId,
    recipient: ThreadId,
    message: string,
  ) {
    if (sender === recipient) return yield* problem("Choose a different thread.");
    return yield* submit(
      yield* verified(recipient, projectId),
      { prompt: message },
      { senderThreadId: sender },
    );
  });
  const listAgents = Effect.fn("Threads.listAgents")(function* (projectId: ProjectId) {
    const all = yield* listThreads({ projectId });
    return all.map(({ id, title, provider, parentThreadId, initialOptions, paused }) => ({
      threadId: id,
      title,
      provider,
      parentThreadId: parentThreadId ?? null,
      initialModel: initialOptions?.model ?? null,
      status: paused ? "paused" : (activeStatus(id) ?? "idle"),
    }));
  });
  const readThread = Effect.fn("Threads.readThread")(function* (
    projectId: ProjectId,
    id: ThreadId,
    before?: string,
  ) {
    const thread = yield* getThread(id, projectId);
    const page = yield* history(id, before);
    const status = thread.paused ? "paused" : (activeStatus(id) ?? "idle");
    const messages = page.messages.flatMap(({ kind, text, senderThreadId }) =>
      transcriptKinds.has(kind) ? [{ kind, text, ...(senderThreadId && { senderThreadId }) }] : [],
    );
    const last = messages.at(-1);
    if (!before && status !== "idle" && status !== "paused" && last?.text === stoppedEarly)
      messages[messages.length - 1] = { kind: "notice", text: "This turn is still running." };
    return { threadId: id, title: thread.title, status, messages, before: page.before };
  });
  const taskResult = sql<
    string | null
  >`CASE WHEN ${turns.taskState} = 'waiting' THEN NULL ELSE ${turns.result} END`;
  const taskStatus = Effect.fn("Threads.taskStatus")(function* (
    projectId: ProjectId,
    parent: ThreadId,
    child: ThreadId,
  ) {
    const [task] = yield* database
      .select({ result: taskResult })
      .from(turns)
      .innerJoin(threads, eq(threads.id, turns.threadId))
      .where(
        and(
          eq(threads.projectId, projectId),
          eq(threads.parentThreadId, parent),
          eq(threads.id, child),
        ),
      )
      .orderBy(desc(eq(turns.taskState, "finished")), turns.createdAt, sql`turns.rowid`)
      .limit(1)
      .pipe(Effect.mapError(storageError));
    if (!task) return yield* problem("No delegated task with that ID belongs to this thread.");
    if (task.result === null)
      return { status: tasks.has(child) ? (activeStatus(child) ?? "working") : "interrupted" };
    return outcome(yield* decodeTurn(task.result).pipe(Effect.mapError(storageError)));
  });
  const respond = ({
    threadId,
    requestId,
    allow,
  }: {
    threadId: ThreadId;
    requestId: string;
    allow: boolean;
  }) =>
    exclusive(
      threadId,
      Effect.gen(function* () {
        if ((yield* getThread(threadId)).paused) return yield* pausedError();
        return yield* existing(threadId).pipe(
          Effect.flatMap(
            (current) =>
              current?.respond(requestId, allow) ??
              Effect.fail(problem("This permission request has expired.")),
          ),
          Effect.scoped,
        );
      }),
    );
  return {
    getProject,
    syncRestarts,
    verified,
    verifiedWorkspace,
    createThread: (input: PreparedThread) => prepareThread(input),
    listThreads,
    startThread: (input: FirstTurn) => prepareThread(input),
    agents: {
      launch: (input: FirstTurn, launch: Launch) => prepareThread(input, launch),
      sendFromThread,
      listAgents,
      readThread,
      taskStatus,
    },
    watchThreads,
    watchThreadAlerts: () => watchThreadAlerts,
    watchThreadActivity: () => watchThreadActivity,
    watchThread,
    readHistory,
    sendMessage,
    pauseThread: setPaused(true),
    resumeThread: setPaused(false),
    interrupt,
    respond,
  };
});

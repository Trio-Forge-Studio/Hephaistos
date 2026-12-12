import { randomUUID } from "node:crypto";

import { Message, type Project, type ProjectId, Thread, ThreadId } from "@hephaistos/contracts";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { Database } from "../persistence/Database.ts";
import { threads, turns } from "../persistence/schema.ts";
import { ProjectStore } from "../projects/ProjectStore.ts";
import { conversation, problem, type Run } from "./Conversation.ts";

type Workspace = Pick<Thread, "folder" | "branch" | "baseCommit">;
export interface Services {
  readonly create: (project: Project, id: ThreadId) => Effect.Effect<Workspace, Error>;
  readonly verify: (project: Project, thread: Thread) => Effect.Effect<unknown, Error>;
  readonly discard: (
    project: Project,
    id: ThreadId,
    tree: Workspace,
  ) => Effect.Effect<unknown, Error>;
  readonly run: Run;
}

const decodeThreads = Schema.decodeUnknownEffect(Schema.Array(Thread));
const decodeTurn = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Message)));
const storageError = () => problem("Could not read or save this conversation.");
const workspaceError = (error: Error) => problem(error.message);

export const make = Effect.fn("Threads.make")(function* (services: Services) {
  const database = yield* Database;
  const projects = yield* ProjectStore;
  const lifetime = yield* Effect.scope;
  const chats = new Map<ThreadId, ReturnType<typeof conversation>>();
  const loading = yield* Semaphore.make(1);

  const getProject = Effect.fn("Threads.project")(function* (id: ProjectId) {
    const project = (yield* projects.list).find((item) => item.id === id);
    if (!project) return yield* problem("This project no longer exists.");
    return project;
  });

  const listThreads = ({ projectId }: { projectId: ProjectId }) =>
    database
      .select()
      .from(threads)
      .where(eq(threads.projectId, projectId))
      .orderBy(threads.createdAt)
      .pipe(Effect.flatMap(decodeThreads), Effect.mapError(storageError));

  const getThread = Effect.fn("Threads.get")(function* (id: ThreadId) {
    const [thread] = yield* database
      .select()
      .from(threads)
      .where(eq(threads.id, id))
      .pipe(Effect.flatMap(decodeThreads), Effect.mapError(storageError));
    if (!thread) return yield* problem("This thread no longer exists.");
    return thread;
  });

  const createThread = Effect.fn("Threads.create")(function* ({
    projectId,
    title,
  }: {
    projectId: ProjectId;
    title: string;
  }) {
    if (!title.trim()) return yield* problem("Give this thread a name.");
    const project = yield* getProject(projectId);
    const id = ThreadId.make(randomUUID());
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const tree = yield* restore(services.create(project, id)).pipe(
          Effect.mapError(workspaceError),
        );
        const thread: Thread = {
          id,
          projectId,
          title: title.trim(),
          createdAt: new Date().toISOString(),
          ...tree,
        };
        yield* database
          .insert(threads)
          .values(thread)
          .pipe(
            Effect.mapError(storageError),
            Effect.tapError(() =>
              services.discard(project, id, tree).pipe(Effect.mapError(workspaceError)),
            ),
          );
        return thread;
      }),
    );
  });

  const chat = Effect.fn("Threads.chat")(function* (id: ThreadId) {
    const existing = chats.get(id);
    if (existing) return existing;
    yield* getThread(id);
    const rows = yield* database
      .select()
      .from(turns)
      .where(eq(turns.threadId, id))
      .orderBy(turns.createdAt)
      .pipe(Effect.mapError(storageError));
    const messages: Message[] = [];
    let session: string | undefined;
    for (const row of rows) {
      messages.push({ id: row.id, kind: "user", text: row.prompt });
      if (row.sessionId) session = row.sessionId;
      if (row.result === null)
        messages.push({
          id: row.id + "-notice",
          kind: "notice",
          text: "The server stopped before this turn finished.",
        });
      else messages.push(...(yield* decodeTurn(row.result).pipe(Effect.mapError(storageError))));
    }
    const current = conversation(messages, session);
    chats.set(id, current);
    return current;
  }, loading.withPermits(1));

  const verified = Effect.fn("Threads.verified")(function* (threadId: ThreadId) {
    const thread = yield* getThread(threadId);
    const project = yield* getProject(thread.projectId);
    yield* services.verify(project, thread).pipe(Effect.mapError(workspaceError));
    return thread;
  });
  const sendMessage = Effect.fn("Threads.send")(function* ({
    threadId,
    prompt,
    model,
  }: {
    threadId: ThreadId;
    prompt: string;
    model?: string;
  }) {
    if (!prompt.trim()) return yield* problem("Enter a message.");
    const thread = yield* verified(threadId);
    const current = yield* chat(threadId);
    const id = randomUUID();
    const save = (messages: ReadonlyArray<Message>, sessionId: string | undefined) =>
      database
        .update(turns)
        .set({ sessionId: sessionId ?? null, result: JSON.stringify(messages) })
        .where(eq(turns.id, id))
        .pipe(Effect.asVoid, Effect.mapError(storageError));
    return yield* current
      .start(
        lifetime,
        thread,
        prompt,
        (input) => services.run({ ...input, ...(model ? { model } : {}) }),
        save,
        database
          .insert(turns)
          .values({
            id,
            threadId,
            prompt,
            createdAt: new Date().toISOString(),
          })
          .pipe(Effect.asVoid, Effect.mapError(storageError)),
      )
      .pipe(Effect.uninterruptible);
  });

  const watchThread = ({ threadId }: { threadId: ThreadId }) =>
    Stream.unwrap(chat(threadId).pipe(Effect.map((current) => current.watch)));
  const interrupt = ({ threadId }: { threadId: ThreadId }) =>
    chat(threadId).pipe(Effect.flatMap((current) => current.interrupt));
  const respond = ({
    threadId,
    requestId,
    allow,
  }: {
    threadId: ThreadId;
    requestId: string;
    allow: boolean;
  }) => chat(threadId).pipe(Effect.flatMap((current) => current.respond(requestId, allow)));
  return { verified, createThread, listThreads, watchThread, sendMessage, interrupt, respond };
});

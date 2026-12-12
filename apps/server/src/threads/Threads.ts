import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import {
  AgentPreset,
  UsageSummary,
  Message,
  Project,
  type TurnOptions,
  type ProjectId,
  Thread,
  type ThreadError,
  ThreadId,
} from "@hephaistos/contracts";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Database } from "../persistence/Database.ts";
import { projects, presets, threads, turns } from "../persistence/schema.ts";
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
const decodeProject = Schema.decodeUnknownEffect(Project);
const decodeWorkspace = Schema.decodeUnknownEffect(
  Schema.Struct({ thread: Thread, project: Project }),
);
const decodeTurn = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Message)));
const pageTurns = 20;
const storageError = () => problem("Could not read or save this conversation.");
const workspaceError = (error: Error) => problem(error.message);

export const make = Effect.fn("Threads.make")(function* (services: Services) {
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
        FROM turns t, json_each(t.result) m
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

  const getThread = Effect.fn("Threads.get")(function* (id: ThreadId) {
    const [thread] = yield* database
      .select()
      .from(threads)
      .where(eq(threads.id, id))
      .pipe(Effect.flatMap(decodeThreads), Effect.mapError(storageError));
    if (!thread) return yield* problem("This thread no longer exists.");
    return thread;
  });

  const findPresets = (projectId: ProjectId) =>
    database
      .select({ settings: presets.settings })
      .from(presets)
      .where(eq(presets.projectId, projectId))
      .orderBy(presets.name)
      .pipe(
        Effect.map((rows) => rows.map((row) => row.settings)),
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(AgentPreset))),
        Effect.mapError(storageError),
      );
  const agentPresets = Effect.fn("Threads.presets")(function* ({
    projectId,
  }: {
    projectId: ProjectId;
  }) {
    const project = yield* getProject(projectId);
    const skills = yield* Effect.tryPromise({
      try: async () => {
        const entries = await readdir(join(project.folder, ".agents", "skills"), {
          withFileTypes: true,
        }).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return [];
          throw error;
        });
        return entries
          .filter((entry) => entry.isDirectory() && /^[a-z0-9][a-z0-9-]{0,80}$/.test(entry.name))
          .map((entry) => entry.name)
          .toSorted();
      },
      catch: () => problem("Could not list project skills."),
    });
    return { presets: yield* findPresets(projectId), skills };
  });
  const savePreset = Effect.fn("Threads.savePreset")(function* ({
    projectId,
    preset,
  }: {
    projectId: ProjectId;
    preset: AgentPreset;
  }) {
    if (!preset.name.trim() || preset.name.trim() !== preset.name)
      return yield* problem("Give this preset a name without surrounding spaces.");
    const { skills } = yield* agentPresets({ projectId });
    if (preset.skills.some((skill) => !skills.includes(skill)))
      return yield* problem("This project no longer contains a selected skill.");
    return yield* database
      .insert(presets)
      .values({ projectId, name: preset.name, settings: preset })
      .onConflictDoUpdate({ target: [presets.projectId, presets.name], set: { settings: preset } })
      .pipe(Effect.asVoid, Effect.mapError(storageError));
  });
  const deletePreset = ({ projectId, name }: { projectId: ProjectId; name: string }) =>
    database
      .delete(presets)
      .where(and(eq(presets.projectId, projectId), eq(presets.name, name)))
      .pipe(Effect.asVoid, Effect.mapError(storageError));
  const createThread = Effect.fn("Threads.create")(function* ({
    projectId,
    title,
    provider = "claude",
    presetName,
  }: {
    provider?: Thread["provider"];
    presetName?: string;
    projectId: ProjectId;
    title: string;
  }) {
    if (!title.trim()) return yield* problem("Give this thread a name.");
    const project = yield* getProject(projectId);
    const preset = presetName
      ? (yield* findPresets(projectId)).find((item) => item.name === presetName)
      : null;
    if (presetName && (!preset || preset.provider !== provider))
      return yield* problem("Choose a current preset for this provider.");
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
          preset: preset ?? null,
          provider,
          defaultModel: provider === "claude" ? project.defaultModel : null,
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
      messages.push({ id: row.id, kind: "user", text: row.prompt });
      if (row.result === null)
        messages.push({
          id: row.id + "-notice",
          kind: "notice",
          text: "The server stopped before this turn finished.",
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
    return conversation(
      messages,
      last?.session ?? undefined,
      before,
      before ? yield* earlierUsage(id, before) : undefined,
    );
  });
  const chats = yield* RcMap.make({ lookup: loadChat });

  const verified = Effect.fn("Threads.verified")(function* (threadId: ThreadId) {
    const [row] = yield* database
      .select({ thread: threads, project: projects })
      .from(threads)
      .innerJoin(projects, eq(threads.projectId, projects.id))
      .where(eq(threads.id, threadId))
      .pipe(Effect.mapError(storageError));
    if (!row) return yield* problem("This thread no longer exists.");
    const { thread, project } = yield* decodeWorkspace(row).pipe(Effect.mapError(storageError));
    yield* services.verify(project, thread).pipe(Effect.mapError(workspaceError));
    return thread;
  });
  const sendMessage = Effect.fn("Threads.send")(function* ({
    threadId,
    prompt,
    ...options
  }: TurnOptions & {
    threadId: ThreadId;
    prompt: string;
  }) {
    if (!prompt.trim()) return yield* problem("Enter a message.");
    const thread = yield* verified(threadId);
    const id = randomUUID();
    const save = (messages: ReadonlyArray<Message>, sessionId: string | undefined) =>
      database
        .update(turns)
        .set({ sessionId: sessionId ?? null, result: JSON.stringify(messages) })
        .where(eq(turns.id, id))
        .pipe(Effect.asVoid, Effect.mapError(storageError));
    const accepted = yield* Deferred.make<void, ThreadError>();
    const record = database
      .insert(turns)
      .values({ id, threadId, prompt, createdAt: new Date().toISOString() })
      .pipe(
        Effect.mapError(storageError),
        Effect.tap(() => Deferred.succeed(accepted, undefined)),
        Effect.as(id),
      );
    yield* RcMap.get(chats, threadId).pipe(
      Effect.flatMap((current) =>
        current.runTurn(
          thread,
          prompt,
          (input) =>
            services.run({
              ...input,
              ...options,
              mode: options.mode ?? thread.preset?.mode ?? "ask",
            }),
          save,
          record,
        ),
      ),
      Effect.scoped,
      Effect.onError((cause) => Deferred.failCause(accepted, cause)),
      Effect.forkIn(lifetime),
    );
    return yield* Deferred.await(accepted);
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
      Effect.flatMap((current) => current?.interrupt ?? Effect.void),
      Effect.scoped,
    );
  const respond = ({
    threadId,
    requestId,
    allow,
  }: {
    threadId: ThreadId;
    requestId: string;
    allow: boolean;
  }) =>
    existing(threadId).pipe(
      Effect.flatMap(
        (current) =>
          current?.respond(requestId, allow) ??
          Effect.fail(problem("This permission request has expired.")),
      ),
      Effect.scoped,
    );
  return {
    getProject,
    agentPresets,
    savePreset,
    deletePreset,
    verified,
    createThread,
    listThreads,
    watchThread,
    readHistory,
    sendMessage,
    interrupt,
    respond,
  };
});

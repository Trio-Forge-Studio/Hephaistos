import {
  ModelId,
  Provider,
  ThreadId,
  type ProjectId,
  type ThreadError,
  type TextModel,
  type Model,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Schema from "effect/Schema";
import { problem } from "../threads/Conversation.ts";
import type * as Threads from "../threads/Threads.ts";
import type { Tool } from "./Gateway.ts";

type Caller = { projectId: ProjectId; threadId: ThreadId; api: Agents };
type Agents = Effect.Success<ReturnType<typeof Threads.make>>["agents"];
const text = Schema.String.check(Schema.isPattern(/\S/));
const target = Schema.Struct({ provider: Provider, model: ModelId, task: text });

export function make(catalog: {
  readonly models: (provider: Provider) => Effect.Effect<readonly Model[]>;
  readonly textModel: TextModel | undefined;
}) {
  const ready = Deferred.makeUnsafe<Agents>();
  function tool<S extends Tool["parameters"]>(
    name: string,
    description: string,
    parameters: S,
    run: (
      caller: Caller,
      input: Schema.Struct<S>["Type"],
    ) => Effect.Effect<Schema.JsonObject, ThreadError>,
  ): Tool {
    const decode = Schema.decodeUnknownEffect(Schema.Struct(parameters));
    return {
      name,
      description,
      parameters,
      run: ({ projectId, threadId }, args) =>
        Effect.gen(function* () {
          if (!projectId || !Schema.is(ThreadId)(threadId))
            return yield* problem("Missing thread credential.");
          const input = yield* decode(args);
          const api = yield* Deferred.await(ready);
          return { structuredContent: yield* run({ projectId, threadId, api }, input) };
        }).pipe(
          Effect.catchTag("ThreadError", (error) =>
            Effect.succeed({ isError: true, structuredContent: { message: error.reason } }),
          ),
        ),
    };
  }

  const connectedModels = (provider: Provider) =>
    catalog.models(provider).pipe(Effect.map((models) => models.map((model) => model.id)));
  const launch = (kind: "thread_launch" | "delegate_task", description: string) =>
    tool(
      kind,
      description,
      target.fields,
      ({ api, projectId, threadId }, { provider, model, task }) =>
        Effect.gen(function* () {
          if (!(yield* connectedModels(provider)).includes(model))
            return yield* problem(
              "Choose a connected provider and model from orchestrator_capabilities.",
            );
          const parentThreadId = kind === "delegate_task" ? threadId : null;
          const thread = yield* api.launch(
            { projectId, provider, model, prompt: task, mode: "ask", textModel: catalog.textModel },
            { parentThreadId, senderThreadId: threadId },
          );
          return {
            threadId: thread.id,
            parentThreadId,
            provider,
            model,
            title: thread.title,
            branch: thread.branch,
          };
        }),
    );
  const tools = [
    tool(
      "orchestrator_capabilities",
      "Get your thread ID and available provider and model IDs.",
      {},
      ({ threadId }) =>
        Effect.gen(function* () {
          const providers = yield* Effect.forEach(
            Provider.literals,
            (provider) =>
              connectedModels(provider).pipe(Effect.map((models) => ({ provider, models }))),
            { concurrency: "unbounded" },
          );
          return { threadId, providers: providers.filter((item) => item.models.length) };
        }),
    ),
    launch("thread_launch", "Start an independent thread on this project in a new worktree."),
    launch(
      "delegate_task",
      "Start a child agent in a new worktree with only the task. Its result automatically wakes you. If waiting on the child, end your turn and wait for that notification without polling.",
    ),
    tool(
      "thread_list",
      "List this project's threads, parent IDs and activity. A waiting thread needs human approval.",
      {},
      ({ api, projectId }) =>
        api.listAgents(projectId).pipe(Effect.map((threads) => ({ threads }))),
    ),
    tool(
      "thread_read",
      "Read the transcript of a thread on this project, 20 turns per page, newest last. Pass the returned before to read earlier turns.",
      { threadId: ThreadId, before: Schema.optionalKey(text) },
      (caller, { threadId, before }) => caller.api.readThread(caller.projectId, threadId, before),
    ),
    tool(
      "task_status",
      "Read the original task status and full reply of a subagent you started. Completion wakes you automatically.",
      { threadId: ThreadId },
      (caller, { threadId }) => caller.api.taskStatus(caller.projectId, caller.threadId, threadId),
    ),
    tool(
      "thread_send",
      "Send a message as this agent. Starts a new turn after any pending turns.",
      { threadId: ThreadId, message: text },
      (caller, { threadId, message }) =>
        caller.api
          .sendFromThread(caller.projectId, caller.threadId, threadId, message)
          .pipe(Effect.map((status) => ({ threadId, status }))),
    ),
  ];
  return { tools, bind: (api: Agents) => Deferred.succeed(ready, api) };
}

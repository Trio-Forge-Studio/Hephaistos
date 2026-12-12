import type {
  AgentPreset,
  FactInput,
  FactVersion,
  MapAction,
  NewProject,
  ProjectArtwork,
  ProjectId,
  ProjectSettings,
  ThreadId,
  Provider,
  TurnInput,
} from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { DesktopBootstrap } from "../shared/bootstrap.ts";
import { acceptStartedThread, selectedThread } from "./drafts.ts";

declare global {
  interface Window {
    readonly hephaistos: {
      readonly setCaptionColor: (color: string) => Promise<void>;
      readonly acceptStaging: (
        input: import("@hephaistos/contracts").StagingInput,
      ) => Promise<unknown>;
      readonly chooseFolder: () => Promise<string | undefined>;
      readonly bootstrap: () => Promise<unknown>;
    };
  }
}

class BootstrapError extends Schema.TaggedError<BootstrapError>()("BootstrapError", {
  cause: Schema.Defect(),
}) {}

const makeClient = Effect.gen(function* () {
  const { connection, ...desktop } = yield* Effect.tryPromise({
    try: () => window.hephaistos.bootstrap(),
    catch: (cause) => new BootstrapError({ cause }),
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(DesktopBootstrap)));
  return { client: yield* connect(connection), desktop };
});

export class Session extends Context.Service<Session, Effect.Success<typeof makeClient>>()(
  "@hephaistos/desktop/renderer/Session",
) {
  static readonly layer = Layer.effect(Session, makeClient);
}

export const runtime = Atom.runtime(Session.layer);

export const appInfoAtom = runtime
  .atom(
    Effect.gen(function* () {
      const { client, desktop } = yield* Session;
      return { ...desktop, ...(yield* client.serverInfo()) };
    }),
  )
  .pipe(Atom.keepAlive);

export const projectsAtom = runtime.atom(Session.use(({ client }) => client.listProjects()));

export const artworkAtom = Atom.family((projectId: ProjectId) =>
  runtime.atom(Session.use(({ client }) => client.getProjectArtwork({ projectId }))),
);

export const updateArtworkAtom = Atom.family((projectId: ProjectId) =>
  runtime.fn((artwork: ProjectArtwork) =>
    Session.use(({ client }) => client.updateProjectArtwork({ projectId, artwork })),
  ),
);

export const projectUpdates = Atom.family((projectId: ProjectId) => {
  const field = <K extends keyof ProjectSettings>(key: K) =>
    runtime.fn((value: Required<ProjectSettings>[K]) =>
      Session.use(({ client }) => client.updateProject({ projectId, settings: { [key]: value } })),
    );
  return { name: field("name"), icon: field("icon"), defaultModel: field("defaultModel") };
});

export const createProjectAtom = runtime.fn((input: NewProject) =>
  Session.use(({ client }) => client.createProject(input)),
);

export const threadsAtom = Atom.family((projectId: ProjectId) =>
  runtime
    .atom(Stream.unwrap(Session.useSync(({ client }) => client.watchThreads({ projectId }))))
    .pipe(Atom.setIdleTTL("5 minutes")),
);
export const conversationAtom = Atom.family((threadId: ThreadId) =>
  runtime.atom(Stream.unwrap(Session.useSync(({ client }) => client.watchThread({ threadId })))),
);
export const readHistoryAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((input: { before: string; all: boolean }) =>
    Session.use(({ client }) => client.readHistory({ threadId, ...input })),
  ),
);
export const startThreadAtom = Atom.family((projectId: ProjectId) =>
  runtime
    .fn((input: TurnInput & { provider: Provider; presetName?: string }, { registry }) =>
      Effect.gen(function* () {
        registry.set(selectedThread(projectId), "draft");
        const { client } = yield* Session;
        const thread = yield* client.startThread({ projectId, ...input });
        acceptStartedThread(registry, thread, input);
      }),
    )
    .pipe(Atom.keepAlive),
);
export const sendMessageAtom = runtime.fn((input: TurnInput & { threadId: ThreadId }) =>
  Session.use(({ client }) => client.sendMessage(input)),
);
export const interruptAtom = runtime.fn((threadId: ThreadId) =>
  Session.use(({ client }) => client.interrupt({ threadId })),
);
export const respondAtom = runtime.fn(
  (input: { threadId: ThreadId; requestId: string; allow: boolean }) =>
    Session.use(({ client }) => client.respond(input)),
);

export const studioAtom = runtime.atom(
  Stream.unwrap(Session.useSync(({ client }) => client.watchStudio())),
);
export const openStudioAtom = runtime.fn(
  (input: { threadId: ThreadId; confirmLowMemory: boolean }) =>
    Session.use(({ client }) => client.openStudio(input)),
);
export const closeStudioAtom = runtime.fn((threadId: ThreadId) =>
  Session.use(({ client }) => client.closeStudio({ threadId })),
);
export const mapReviewAtom = runtime.fn((input: { threadId: ThreadId; action: MapAction }) =>
  Session.use(({ client }) => client.mapReview(input)),
);
export const requestReviewAtom = runtime.fn((threadId: ThreadId) =>
  Session.use(({ client }) => client.requestReview({ threadId })),
);
export const reviewAtom = Atom.family((threadId: ThreadId) =>
  runtime.atom(Stream.unwrap(Session.useSync(({ client }) => client.watchReview({ threadId })))),
);

export const declineReviewAtom = runtime.fn((input: { threadId: ThreadId; requestId: string }) =>
  Session.use(({ client }) => client.declineReview(input)),
);

export const changesAtom = Atom.family((threadId: ThreadId) =>
  runtime.atom(Session.use(({ client }) => client.threadChanges({ threadId }))),
);

export const presetsAtom = Atom.family((projectId: ProjectId) =>
  runtime.atom(Session.use(({ client }) => client.agentPresets({ projectId }))),
);
export const savePresetAtom = runtime.fn((input: { projectId: ProjectId; preset: AgentPreset }) =>
  Session.use(({ client }) => client.savePreset(input)),
);
export const deletePresetAtom = runtime.fn((input: { projectId: ProjectId; name: string }) =>
  Session.use(({ client }) => client.deletePreset(input)),
);
export const memoryAtom = Atom.family((projectId: ProjectId) =>
  runtime.atom(Stream.unwrap(Session.useSync(({ client }) => client.watchMemory({ projectId })))),
);
export const saveFactAtom = runtime.fn(
  (input: { projectId: ProjectId; fact: FactInput; previous?: FactVersion }) =>
    Session.use(({ client }) => client.saveFact(input)),
);
export const deleteFactAtom = runtime.fn((input: { projectId: ProjectId; previous: FactVersion }) =>
  Session.use(({ client }) => client.deleteFact(input)),
);

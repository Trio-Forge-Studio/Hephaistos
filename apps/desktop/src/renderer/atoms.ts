import type {
  BranchReview,
  FactInput,
  FactVersion,
  MapAction,
  NewProject,
  ProjectArtwork,
  ProjectId,
  ProjectSettings,
  PublishTarget,
  ThreadId,
  StartThreadInput,
  TurnInput,
} from "@hephaistos/contracts";
import { ThreadError } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import { Diagnostics, log } from "@hephaistos/contracts/diagnostics";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import type { UpdateState } from "../shared/updates.ts";
import { DesktopBootstrap } from "../shared/bootstrap.ts";
import { syncAgentModels } from "./providerSettings.ts";
import { acceptStartedThread, selectedThread } from "./drafts.ts";

declare global {
  interface Window {
    readonly hephaistos: {
      readonly onUpdate: (receive: (state: UpdateState) => void) => () => void;
      readonly checkUpdate: () => Promise<void>;
      readonly restartUpdate: () => Promise<void>;
      readonly setCaptionColor: (color: string) => Promise<void>;
      readonly apiKeySettings: (
        input: import("@hephaistos/contracts/ipc").ApiKeySettings,
      ) => Promise<import("@hephaistos/contracts/ipc").ApiKeyStatus>;
      readonly connectElevenLabs: (
        input: import("@hephaistos/contracts/ipc").ElevenLabsConnection,
      ) => Promise<import("@hephaistos/contracts/ipc").ConnectionResult>;
      readonly acceptPublication: (
        input: import("@hephaistos/contracts").PublishInput,
      ) => Promise<unknown>;
      readonly acceptAssetUpload: (
        input: import("@hephaistos/contracts/ipc").AssetUploadInput,
      ) => Promise<import("@hephaistos/contracts/ipc").AssetUploadResult>;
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
  const client = yield* connect(connection);
  yield* syncAgentModels(client.setAgentModels);
  yield* log("session.ready");
  return { client, desktop };
}).pipe(Effect.withSpan("Session.bootstrap"));

export class Session extends Context.Service<Session, Effect.Success<typeof makeClient>>()(
  "@hephaistos/desktop/renderer/Session",
) {
  static readonly layer = Layer.effect(Session, makeClient);
}

export const runtime = Atom.runtime(Session.layer.pipe(Layer.provideMerge(Diagnostics.layer)));

export const updateAtom = Atom.make((ctx): UpdateState => {
  ctx.addFinalizer(window.hephaistos.onUpdate((state) => ctx.setSelf(state)));
  return { status: "unavailable" };
});

export const appInfoAtom = runtime
  .atom(
    Effect.gen(function* () {
      const { client, desktop } = yield* Session;
      return { ...desktop, ...(yield* client.serverInfo()) };
    }),
  )
  .pipe(Atom.keepAlive);

export const projectsAtom = runtime.atom(Session.use(({ client }) => client.listProjects()));

export const exchangeRatesAtom = runtime
  .atom(Session.use(({ client }) => client.exchangeRates()))
  .pipe(Atom.setIdleTTL("1 hour"), Atom.swr({ staleTime: "15 minutes" }));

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
export const threadActivityAtom = runtime.atom(
  Stream.unwrap(Session.useSync(({ client }) => client.watchThreadActivity())),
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
    .fn((input: StartThreadInput, { registry }) =>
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
export const pauseThreadAtom = Atom.family((threadId: ThreadId) =>
  runtime
    .fn(() => Session.use(({ client }) => client.pauseThread({ threadId })))
    .pipe(Atom.keepAlive),
);
export const resumeThreadAtom = runtime.fn((threadId: ThreadId) =>
  Session.use(({ client }) => client.resumeThread({ threadId })),
);
export const respondAtom = runtime.fn(
  (input: { threadId: ThreadId; requestId: string; allow: boolean }) =>
    Session.use(({ client }) => client.respond(input)),
);

export const studioPluginAtom = runtime.atom(Session.use(({ client }) => client.studioPlugin()));
export const installStudioPluginAtom = runtime.fn(() =>
  Session.use(({ client }) => client.installStudioPlugin()),
);
export const setStudioPanelAtom = runtime.fn((open: boolean) =>
  Session.use(({ client }) => client.setStudioPanel({ open })),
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
export const branchReviewAtom = runtime.fn((threadId: ThreadId) =>
  Session.use(({ client }) => client.branchReview({ threadId })),
);
export const mergeBranchAtom = runtime.fn(
  (input: Pick<BranchReview, "threadId" | "commit" | "baseCommit" | "baseBranch">) =>
    Session.use(({ client }) => client.mergeBranch(input)),
);
export const reviewCaptureAtom = (input: {
  threadId: ThreadId;
  commit: string;
  round: string;
  name: string;
}) => runtime.atom(Session.use(({ client }) => client.reviewCapture(input)));
export const reviewFilmAtom = (input: { threadId: ThreadId; commit: string; round: string }) =>
  runtime
    .atom(
      Session.use(({ client }) => client.reviewFilm(input)).pipe(
        Effect.flatMap((data) =>
          Effect.acquireRelease(
            Effect.try({
              try: () =>
                URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: "video/mp4" })),
              catch: () => new ThreadError({ reason: "Could not open this Play film." }),
            }),
            (url) => Effect.sync(() => URL.revokeObjectURL(url)),
          ),
        ),
      ),
    )
    .pipe(Atom.setIdleTTL(0));
export const requestReviewAtom = runtime.fn(
  (input: { threadId: ThreadId; target: PublishTarget }) =>
    Session.use(({ client }) => client.requestReview(input)),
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

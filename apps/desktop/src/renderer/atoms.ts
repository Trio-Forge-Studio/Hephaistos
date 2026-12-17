import { registry as appRegistry, messagesAtom } from "./i18n/runtime.ts";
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
} from "@rofoundry/contracts";
import { ThreadError } from "@rofoundry/contracts";
import { connect } from "@rofoundry/contracts/client";
import { Diagnostics, log } from "@rofoundry/contracts/diagnostics";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import type { UpdateSnapshot, UpdateTrack } from "../shared/updates.ts";
import { DesktopBootstrap } from "../shared/bootstrap.ts";
import { syncAgentModels } from "./providerSettings.ts";
import { acceptStartedThread, type DraftId } from "./drafts.ts";
import { withThreadUsage } from "./threadUsage.ts";

declare global {
  interface Window {
    readonly rofoundry: {
      readonly systemLanguages: () => readonly string[];
      readonly onUpdate: (receive: (state: UpdateSnapshot) => void) => () => void;
      readonly setUpdateTrack: (track: UpdateTrack) => Promise<boolean>;
      readonly checkUpdate: () => Promise<void>;
      readonly restartUpdate: () => Promise<void>;
      readonly setBadge: (input: {
        count: number;
        image: string | null;
        attention: boolean;
      }) => Promise<void>;
      readonly setCaptionColor: (color: string) => Promise<void>;
      readonly apiKeySettings: (
        input: import("@rofoundry/contracts/ipc").ApiKeySettings,
      ) => Promise<import("@rofoundry/contracts/ipc").ApiKeyStatus>;
      readonly connectElevenLabs: (
        input: import("@rofoundry/contracts/ipc").ElevenLabsConnection,
      ) => Promise<import("@rofoundry/contracts/ipc").ConnectionResult>;
      readonly acceptPublication: (
        input: import("@rofoundry/contracts").PublishInput,
      ) => Promise<unknown>;
      readonly acceptAssetUpload: (
        input: import("@rofoundry/contracts/ipc").AssetUploadInput,
      ) => Promise<import("@rofoundry/contracts/ipc").AssetUploadResult>;
      readonly chooseFolder: () => Promise<string | undefined>;
      readonly listWsl: () => Promise<string[]>;
      readonly switchEngine: (distro: string | null) => Promise<boolean>;
      readonly bootstrap: () => Promise<unknown>;
    };
  }
}

class BootstrapError extends Schema.TaggedError<BootstrapError>()("BootstrapError", {
  cause: Schema.Defect(),
}) {}

const makeClient = Effect.gen(function* () {
  const { connection, ...desktop } = yield* Effect.tryPromise({
    try: () => window.rofoundry.bootstrap(),
    catch: (cause) => new BootstrapError({ cause }),
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(DesktopBootstrap)));
  const client = yield* connect(connection);
  yield* syncAgentModels(client.setAgentModels);
  yield* log("session.ready");
  return { client, desktop };
}).pipe(Effect.withSpan("Session.bootstrap"));

export class Session extends Context.Service<Session, Effect.Success<typeof makeClient>>()(
  "@rofoundry/desktop/renderer/Session",
) {
  static readonly layer = Layer.effect(Session, makeClient);
}

export const runtime = Atom.runtime(Session.layer.pipe(Layer.provideMerge(Diagnostics.layer)));

export const updateAtom = Atom.make((ctx): UpdateSnapshot => {
  ctx.addFinalizer(window.rofoundry.onUpdate((state) => ctx.setSelf(state)));
  return { status: "unavailable", track: "stable" };
});

export const appInfoAtom = runtime
  .atom(
    Effect.gen(function* () {
      const { client, desktop } = yield* Session;
      return { ...desktop, ...(yield* client.serverInfo()) };
    }),
  )
  .pipe(Atom.keepAlive);

export const engineAtom = runtime.atom(Session.useSync(({ desktop }) => desktop));
export const telemetrySettingAtom = runtime.atom(
  Session.use(({ client }) => client.telemetrySetting()),
);
export const setTelemetryAtom = runtime.fn((enabled: boolean) =>
  Session.use(({ client }) => client.setTelemetry({ enabled })),
);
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
export const threadAlertsAtom = runtime.atom(
  Stream.unwrap(Session.useSync(({ client }) => client.watchThreadAlerts())),
);
export const threadActivityAtom = runtime.atom(
  Stream.unwrap(Session.useSync(({ client }) => client.watchThreadActivity())),
);
export const conversationAtom = Atom.family((threadId: ThreadId) =>
  runtime.atom(
    Stream.unwrap(Session.useSync(({ client }) => client.watchThread({ threadId }))).pipe(
      withThreadUsage,
    ),
  ),
);
export const readHistoryAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((input: { before: string; all: boolean }) =>
    Session.use(({ client }) => client.readHistory({ threadId, ...input })),
  ),
);
export const startThreadAtom = Atom.family((id: DraftId) =>
  runtime
    .fn((input: StartThreadInput & { projectId: ProjectId }, { registry }) =>
      Effect.gen(function* () {
        const { client } = yield* Session;
        const thread = yield* client.startThread(input);
        acceptStartedThread(registry, id, thread, input);
      }),
    )
    .pipe(Atom.keepAlive),
);
export const sendMessageAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((input: TurnInput) =>
    Session.use(({ client }) => client.sendMessage({ threadId, ...input })),
  ),
);
export const interruptAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn(() => Session.use(({ client }) => client.interrupt({ threadId }))),
);
export const pauseThreadAtom = Atom.family((threadId: ThreadId) =>
  runtime
    .fn(() => Session.use(({ client }) => client.pauseThread({ threadId })))
    .pipe(Atom.keepAlive),
);
export const resumeThreadAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn(() => Session.use(({ client }) => client.resumeThread({ threadId }))),
);
export const respondAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((input: { requestId: string; allow: boolean }) =>
    Session.use(({ client }) => client.respond({ threadId, ...input })),
  ),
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
export const setStudioMemoryThresholdAtom = runtime.fn((memoryThresholdGiB: number) =>
  Session.use(({ client }) => client.setStudioMemoryThreshold({ memoryThresholdGiB })),
);
export const openStudioAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((confirmLowMemory: boolean) =>
    Session.use(({ client }) => client.openStudio({ threadId, confirmLowMemory })),
  ),
);
export const closeStudioAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn(() => Session.use(({ client }) => client.closeStudio({ threadId }))),
);
export const mapReviewAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn((action: MapAction) =>
    Session.use(({ client }) => client.mapReview({ threadId, action })),
  ),
);
export const branchReviewAtom = Atom.family((threadId: ThreadId) =>
  runtime.fn(() => Session.use(({ client }) => client.branchReview({ threadId }))),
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
              catch: () =>
                new ThreadError({ reason: appRegistry.get(messagesAtom).workspace.filmError }),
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

import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

import {
  type Connection,
  ProjectId,
  ServerInfo,
  publicationRequest,
  PublishTarget,
  TargetId,
  ThreadId,
} from "./ipc.ts";
import { accountCalls } from "./account.ts";
import { providerCalls, ModelId, Provider, ReasoningEffort, TextModel } from "./providers.ts";
import { GameMap } from "./gameMap.ts";
import { StoryBundle } from "./stories.ts";
import {
  DictationId,
  DictationUpdate,
  DictionaryWords,
  Int16PcmBase64,
  CleanupDictationInput,
  SpeechError,
  SpeechStatus,
} from "./speech.ts";
import {
  Asset,
  AssetId,
  AssetRequest,
  AssetRef,
  AssetSample,
  AssetSave,
  AssetFile,
} from "./assets.ts";

export {
  Connection,
  ProjectId,
  PublishCommand,
  PublishReply,
  ServerInfo,
  STORY_PATH,
  PublishInput,
  PublishResult,
  PublishTarget,
  ThreadId,
} from "./ipc.ts";
export * from "./providers.ts";
export * from "./account.ts";
export { threadMentions, type Mentionable, type ThreadMention } from "./threadMentions.ts";
export { worktreeSlug } from "./worktreeSlug.ts";
export * from "./assets.ts";
export * from "./speech.ts";
export * from "./gameMap.ts";
export * from "./stories.ts";

export const ProjectEmoji = Schema.String.check(
  Schema.isPattern(/^(?:\p{RGI_Emoji}|[\p{Emoji}&&\p{Extended_Pictographic}])$/v),
);

export const ProjectIcon = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("automatic") }),
  Schema.Struct({ kind: Schema.Literal("emoji"), value: ProjectEmoji }),
  Schema.Struct({
    kind: Schema.Literal("lucide"),
    name: Schema.String.check(Schema.isPattern(/^[A-Z][A-Za-z0-9]{0,79}$/)),
    color: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[a-fA-F0-9]{6}$/))),
  }),
  Schema.Struct({
    kind: Schema.Literal("logo"),
    src: Schema.String.check(
      Schema.isMaxLength(32768),
      Schema.isPattern(
        /^data:image\/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA[A-Za-z0-9+/]+={0,2}$/,
      ),
    ),
  }),
]);
export type ProjectIcon = typeof ProjectIcon.Type;

const artworkImage = Schema.String.check(
  Schema.isMaxLength(1024 * 1024),
  Schema.isPattern(/^data:image\/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFw[A-Za-z0-9+/]+={0,2}$/),
);
export const ProjectArtwork = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["none", "sky", "peaks"]),
    image: Schema.NullOr(artworkImage),
    hidden: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("image"), image: artworkImage, hidden: Schema.Boolean }),
]);
export type ProjectArtwork = typeof ProjectArtwork.Type;

export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.NonEmptyString,
  icon: ProjectIcon,
  defaultModel: Schema.NullOr(ModelId),
  defaultProvider: Schema.NullOr(Provider),
  defaultEffort: Schema.NullOr(ReasoningEffort),
  folder: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Project = typeof Project.Type;

export function projectModel(project: Project): TextModel | undefined {
  if (!project.defaultModel) return undefined;
  return {
    provider: project.defaultProvider ?? "claude",
    model: project.defaultModel,
    ...(project.defaultEffort && { effort: project.defaultEffort }),
  };
}

export const projectNameLimit = 255;
export const ProjectSettings = Schema.Struct({
  name: Schema.optionalKey(
    Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(projectNameLimit)),
  ),
  icon: Schema.optionalKey(ProjectIcon),
  defaultModel: Schema.optionalKey(Schema.NullOr(TextModel)),
});
export type ProjectSettings = typeof ProjectSettings.Type;

export const NewProject = Schema.Struct({
  name: Schema.String,
  parentFolder: Schema.String,
});
export type NewProject = typeof NewProject.Type;

export class ProjectError extends Schema.TaggedError<ProjectError>()("ProjectError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

export const PermissionMode = Schema.Literals(["ask", "acceptEdits", "auto", "full"]);
export type PermissionMode = typeof PermissionMode.Type;
export const FactKind = Schema.Literals(["decision", "convention", "lesson", "reference"]);
export const FactId = Schema.String.check(Schema.isUUID());
export const FactInput = Schema.Struct({
  kind: FactKind,
  title: Schema.NonEmptyString.check(Schema.isMaxLength(120), Schema.isPattern(/^[^\r\n]+$/)),
  body: Schema.NonEmptyString.check(Schema.isMaxLength(16000)),
});
export type FactInput = typeof FactInput.Type;
export const FactVersion = Schema.Struct({
  id: FactId,
  revision: Schema.String.check(Schema.isUUID()),
});
export type FactVersion = typeof FactVersion.Type;
export const Fact = Schema.Struct({
  ...FactInput.fields,
  ...FactVersion.fields,
  updatedAt: Schema.String,
  author: Schema.String,
});
export type Fact = typeof Fact.Type;
export const TurnOptions = Schema.Struct({
  mode: Schema.optionalKey(PermissionMode),
  model: Schema.optionalKey(ModelId),
  effort: Schema.optionalKey(ReasoningEffort),
  fast: Schema.optionalKey(Schema.Boolean),
});
export type TurnOptions = typeof TurnOptions.Type;
export const Thread = Schema.Struct({
  id: ThreadId,
  paused: Schema.optionalKey(Schema.Boolean),
  parentThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  projectId: ProjectId,
  title: Schema.NonEmptyString,
  provider: Provider,
  initialOptions: Schema.optionalKey(Schema.NullOr(TurnOptions)),
  defaultModel: Schema.NullOr(ModelId),
  folder: Schema.NonEmptyString,
  branch: Schema.NonEmptyString,
  baseCommit: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Thread = typeof Thread.Type;
export const TurnInput = Schema.Struct({
  suggestNextPrompt: Schema.optionalKey(Schema.Literal(true)),
  prompt: Schema.NonEmptyString,
  ...TurnOptions.fields,
});
export type TurnInput = typeof TurnInput.Type;

export const StartThreadInput = Schema.Struct({
  ...TurnInput.fields,
  provider: Provider,
  textModel: Schema.optional(TextModel),
});
export type StartThreadInput = typeof StartThreadInput.Type;
const tokens = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const TurnUsage = Schema.Struct({
  input: tokens,
  cached: tokens,
  written: tokens,
  output: tokens,
  usd: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type TurnUsage = typeof TurnUsage.Type;
export const Message = Schema.Struct({
  id: Schema.String,
  senderThreadId: Schema.optionalKey(ThreadId),
  kind: Schema.Literals(["user", "assistant", "tool", "file", "cost", "usage", "error", "notice"]),
  text: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  usage: Schema.optionalKey(TurnUsage),
});
export type Message = typeof Message.Type;

export const Permission = Schema.Struct({
  id: Schema.String,
  tool: Schema.String,
  description: Schema.String,
});
export type Permission = typeof Permission.Type;

export const ThreadHistory = Schema.Struct({
  messages: Schema.Array(Message),
  before: Schema.NullOr(Schema.String),
});
export type ThreadHistory = typeof ThreadHistory.Type;

export const UsageSummary = Schema.Struct({
  ...TurnUsage.fields,
  tokenTurns: tokens,
  costTurns: tokens,
});
export type UsageSummary = typeof UsageSummary.Type;
export const Conversation = Schema.Struct({
  suggestion: Schema.optional(
    Schema.Struct({ turnId: Schema.String, text: Schema.NonEmptyString }),
  ),
  activeToolIds: Schema.Array(Schema.String),
  earlierUsage: Schema.optionalKey(UsageSummary),
  ...ThreadHistory.fields,
  running: Schema.Boolean,
  permission: Schema.NullOr(Permission),
});
export type Conversation = typeof Conversation.Type;
export const ThreadStatus = Schema.Literals(["working", "waiting", "done", "failed"]);
export type ThreadStatus = typeof ThreadStatus.Type;
export const ThreadAlert = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  kind: Schema.Literals(["done", "waiting", "failed"]),
});
export type ThreadAlert = typeof ThreadAlert.Type;
export const ThreadActivity = Schema.Struct({
  threads: Schema.Record(ThreadId, ThreadStatus),
  projects: Schema.Record(
    ProjectId,
    Schema.Struct({
      working: Schema.Int,
      done: Schema.Int,
      waiting: Schema.Int,
      failed: Schema.Int,
    }),
  ),
});
export type ThreadActivity = typeof ThreadActivity.Type;

const ConversationUpdate = Schema.Struct({
  ...Conversation.fields,
  before: Schema.optionalKey(Conversation.fields.before),
  append: Schema.String,
});

export class ThreadError extends Schema.TaggedError<ThreadError>()("ThreadError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

export const StudioSession = Schema.Struct({
  memoryBytes: Schema.optionalKey(Schema.Finite),
  threadId: ThreadId,
  phase: Schema.Literals(["starting", "ready", "unresponsive"]),
  pid: Schema.optionalKey(Schema.Int),
  port: Schema.optionalKey(Schema.Int),
  version: Schema.optionalKey(Schema.String),
});
export type StudioSession = typeof StudioSession.Type;
export const StudioMemoryThresholdGiB = Schema.Finite.check(Schema.isGreaterThan(0));
export const defaultStudioMemoryThresholdGiB = 4.5;
export const StudioState = Schema.Struct({
  sessions: Schema.Array(StudioSession),
  availableBytes: Schema.Finite,
  memoryThresholdGiB: StudioMemoryThresholdGiB,
  launchWarning: Schema.NullOr(Schema.String),
});
export type StudioState = typeof StudioState.Type;

export const StudioPlugin = Schema.Struct({
  status: Schema.Literals(["missing", "current", "update", "repair", "conflict", "newer"]),
  path: Schema.String,
  installedVersion: Schema.NullOr(Schema.String),
  bundledVersion: Schema.String,
  isDev: Schema.Boolean,
  openPanel: Schema.Boolean,
});
export type StudioPlugin = typeof StudioPlugin.Type;

export class PluginError extends Schema.TaggedError<PluginError>()("PluginError", {
  message: Schema.String,
}) {}

export class TelemetryError extends Schema.TaggedError<TelemetryError>()("TelemetryError", {}) {}

export const ReviewEvidence = Schema.Struct({
  round: Schema.String,
  scenario: Schema.String,
  players: Schema.optionalKey(Schema.Literal(2)),
  film: Schema.optionalKey(
    Schema.Struct({
      durationMs: Schema.Int,
      frames: Schema.Int,
      width: Schema.Int,
      height: Schema.Int,
      player: Schema.Int,
      sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
    }),
  ),
  device: Schema.optionalKey(Schema.Literals(["phone", "tablet"])),
  profile: Schema.optionalKey(
    Schema.Struct({
      name: Schema.NonEmptyString,
      width: Schema.Int,
      height: Schema.Int,
    }),
  ),
  verdict: Schema.Literals(["PASS", "FAIL", "INCONCLUSIVE"]),
  reasons: Schema.Array(Schema.Struct({ code: Schema.String, message: Schema.String })),
  screenshots: Schema.Array(Schema.String),
  recordedAt: Schema.String,
});
export type ReviewEvidence = typeof ReviewEvidence.Type;
const reviewedBranch = {
  threadId: ThreadId,
  commit: publicationRequest.commit,
  baseCommit: publicationRequest.commit,
  baseBranch: Schema.NonEmptyString,
};
export const BranchReview = Schema.Struct({
  ...reviewedBranch,
  projectId: ProjectId,
  branch: Schema.String,
  diff: Schema.String,
  evidence: Schema.Array(ReviewEvidence),
  canMerge: Schema.Boolean,
  reason: Schema.String,
});
export type BranchReview = typeof BranchReview.Type;

export const Review = Schema.Struct({
  ...publicationRequest,
  stagedId: Schema.NullOr(Schema.String),
  stagingVersion: Schema.NullOr(Schema.Int),
  evidence: Schema.Array(ReviewEvidence),
  diff: Schema.String,
  universeId: Schema.String,
  placeId: Schema.String,
});
export type Review = typeof Review.Type;
export const Publication = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  threadId: Schema.String,
  target: PublishTarget,
  stagedId: Schema.NullOr(Schema.String),
  artifactSha256: Schema.NullOr(Schema.String),
  acceptedBy: Schema.String,
  universeId: TargetId,
  version: Schema.Int,
  commit: publicationRequest.commit,
  placeId: TargetId,
  acceptedAt: Schema.String,
});
export type Publication = typeof Publication.Type;
export const ReviewStatus = Schema.Struct({
  pending: Schema.NullOr(Review),
  last: Schema.NullOr(Publication),
  history: Schema.Array(Publication),
});
export type ReviewStatus = typeof ReviewStatus.Type;

export const MapAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("read") }),
  Schema.Struct({ type: Schema.Literal("begin"), name: Schema.String }),
  Schema.Struct({ type: Schema.Literals(["capture", "discard", "apply"]), id: Schema.String }),
]);
export type MapAction = typeof MapAction.Type;
export const MapReview = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  revision: Schema.String,
  path: Schema.String,
  diff: Schema.NullOr(Schema.String),
});
export type MapReview = typeof MapReview.Type;

export const ExchangeQuote = Schema.Struct({
  rate: Schema.Finite.check(Schema.isGreaterThan(0)),
  date: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
});
export const ExchangeRates = Schema.Struct({
  quotes: Schema.Record(Schema.String, ExchangeQuote),
  offline: Schema.Boolean,
});
export type ExchangeRates = typeof ExchangeRates.Type;

const thread = { threadId: ThreadId };
const project = { projectId: ProjectId };

export const Hub = RpcGroup.make(
  ...providerCalls,
  ...accountCalls,
  Rpc.make("listStories", {
    payload: thread,
    success: Schema.Array(Schema.String),
    error: ThreadError,
  }),
  Rpc.make("storyBundle", {
    payload: { ...thread, story: Schema.NonEmptyString, rebuild: Schema.Boolean },
    stream: true,
    success: StoryBundle,
    error: ThreadError,
  }),
  Rpc.make("storyThumbnail", {
    payload: { ...thread, story: Schema.NonEmptyString },
    success: Schema.String,
    error: ThreadError,
  }),
  Rpc.make("exchangeRates", { success: ExchangeRates }),
  Rpc.make("gameMap", {
    payload: { ...project, threadId: Schema.optionalKey(ThreadId) },
    success: GameMap,
    error: ThreadError,
  }),
  Rpc.make("watchAssets", {
    payload: project,
    stream: true,
    success: Schema.Array(Asset),
    error: ThreadError,
  }),
  Rpc.make("generateAssets", {
    payload: { ...project, request: AssetRequest },
    success: Schema.Array(AssetSample),
    error: ThreadError,
  }),
  Rpc.make("saveAssets", {
    payload: {
      ...project,
      items: Schema.Array(AssetSave).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
    },
    success: Schema.Array(Asset),
    error: ThreadError,
  }),
  Rpc.make("favoriteAsset", {
    payload: { ...project, assetId: AssetId, value: Schema.Boolean },
    error: ThreadError,
  }),
  Rpc.make("acceptAsset", { payload: { ...project, ...AssetRef.fields }, error: ThreadError }),
  Rpc.make("assetFile", {
    payload: { ...project, sampleId: AssetId },
    success: AssetFile,
    error: ThreadError,
  }),
  Rpc.make("watchReview", {
    payload: thread,
    stream: true,
    success: ReviewStatus,
    error: ThreadError,
  }),
  Rpc.make("declineReview", {
    payload: { ...thread, requestId: Schema.String },
    error: ThreadError,
  }),
  Rpc.make("requestReview", {
    payload: { ...thread, target: Schema.optionalKey(PublishTarget) },
    success: Review,
    error: ThreadError,
  }),
  Rpc.make("branchReview", { payload: thread, success: BranchReview, error: ThreadError }),
  Rpc.make("mergeBranch", { payload: reviewedBranch, error: ThreadError }),
  Rpc.make("reviewCapture", {
    payload: {
      ...thread,
      commit: publicationRequest.commit,
      round: Schema.String,
      name: Schema.String,
    },
    success: Schema.String,
    error: ThreadError,
  }),
  Rpc.make("reviewFilm", {
    payload: { ...thread, commit: publicationRequest.commit, round: Schema.String },
    success: Schema.String,
    error: ThreadError,
  }),
  Rpc.make("watchStudio", { stream: true, success: StudioState }),
  Rpc.make("setStudioMemoryThreshold", {
    payload: { memoryThresholdGiB: StudioMemoryThresholdGiB },
    error: ThreadError,
  }),
  Rpc.make("studioPlugin", { success: StudioPlugin, error: PluginError }),
  Rpc.make("installStudioPlugin", { error: PluginError }),
  Rpc.make("setStudioPanel", { payload: { open: Schema.Boolean }, error: PluginError }),
  Rpc.make("openStudio", {
    payload: { ...thread, confirmLowMemory: Schema.optionalKey(Schema.Boolean) },
    error: ThreadError,
  }),
  Rpc.make("closeStudio", { payload: thread, error: ThreadError }),
  Rpc.make("watchMemory", {
    payload: project,
    success: Schema.Array(Fact),
    stream: true,
    error: ThreadError,
  }),
  Rpc.make("saveFact", {
    payload: { ...project, fact: FactInput, previous: Schema.optionalKey(FactVersion) },
    success: Fact,
    error: ThreadError,
  }),
  Rpc.make("deleteFact", { payload: { ...project, previous: FactVersion }, error: ThreadError }),
  Rpc.make("listThreads", { payload: project, success: Schema.Array(Thread), error: ThreadError }),
  Rpc.make("createThread", {
    payload: {
      ...project,
      title: Schema.NonEmptyString,
      provider: Schema.optionalKey(Provider),
    },
    success: Thread,
    error: ThreadError,
  }),
  Rpc.make("watchThreads", {
    payload: project,
    success: Schema.Array(Thread),
    stream: true,
    error: ThreadError,
  }),
  Rpc.make("watchThreadAlerts", { stream: true, success: ThreadAlert }),
  Rpc.make("watchThreadActivity", { stream: true, success: ThreadActivity }),
  Rpc.make("startThread", {
    payload: { ...project, ...StartThreadInput.fields },
    success: Thread,
    error: ThreadError,
  }),
  Rpc.make("watchThread", {
    payload: { ...thread, initialHistoryOnly: Schema.optionalKey(Schema.Boolean) },
    success: ConversationUpdate,
    stream: true,
    error: ThreadError,
  }),
  Rpc.make("readHistory", {
    payload: { ...thread, before: Schema.NonEmptyString, all: Schema.Boolean },
    success: ThreadHistory,
    error: ThreadError,
  }),
  Rpc.make("sendMessage", {
    payload: { ...thread, ...TurnInput.fields },
    error: ThreadError,
  }),
  Rpc.make("mapReview", {
    payload: { ...thread, action: MapAction },
    success: Schema.NullOr(Schema.Union([MapReview, Schema.Struct({ warning: Schema.String })])),
    error: ThreadError,
  }),
  Rpc.make("threadChanges", { payload: thread, success: Schema.String, error: ThreadError }),
  Rpc.make("interrupt", { payload: thread, error: ThreadError }),
  Rpc.make("pauseThread", { payload: thread, error: ThreadError }),
  Rpc.make("resumeThread", { payload: thread, error: ThreadError }),
  Rpc.make("respond", {
    payload: { ...thread, requestId: Schema.String, allow: Schema.Boolean },
    error: ThreadError,
  }),
  Rpc.make("serverInfo", { success: ServerInfo }),
  Rpc.make("telemetrySetting", { success: Schema.Boolean }),
  Rpc.make("setTelemetry", { payload: { enabled: Schema.Boolean }, error: TelemetryError }),
  Rpc.make("createProject", { payload: NewProject, success: Project, error: ProjectError }),
  Rpc.make("updateProject", {
    payload: { ...project, settings: ProjectSettings },
    error: ProjectError,
  }),
  Rpc.make("getProjectArtwork", { payload: project, success: ProjectArtwork, error: ProjectError }),
  Rpc.make("updateProjectArtwork", {
    payload: { ...project, artwork: ProjectArtwork },
    error: ProjectError,
  }),
  Rpc.make("listProjects", { success: Schema.Array(Project) }),
  Rpc.make("watchSpeech", { stream: true, success: SpeechStatus }),
  Rpc.make("downloadSpeechModel", { error: SpeechError }),
  Rpc.make("cancelSpeechModelDownload"),
  Rpc.make("deleteSpeechModel", { error: SpeechError }),
  Rpc.make("warmDictation", { error: SpeechError }),
  Rpc.make("dictate", {
    payload: { id: DictationId, words: DictionaryWords },
    stream: true,
    success: DictationUpdate,
    error: SpeechError,
  }),
  Rpc.make("dictationAudio", {
    payload: { id: DictationId, pcm: Int16PcmBase64 },
    error: SpeechError,
  }),
  Rpc.make("finishDictation", { payload: { id: DictationId }, error: SpeechError }),
  Rpc.make("cleanupDictation", {
    payload: CleanupDictationInput,
    success: Schema.String,
    error: SpeechError,
  }),
);

export const RPC_PATH = "/rpc";
export const rpcUrl = ({ port }: Connection) => `ws://127.0.0.1:${port}${RPC_PATH}`;

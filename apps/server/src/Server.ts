import { homedir } from "node:os";
import { host, inLinuxEngine } from "./wsl/Channel.ts";
import * as Schema from "effect/Schema";
import { StudioPlugin } from "@rofoundry/contracts";
import * as MapEdits from "./threads/MapEdits.ts";
import * as Memory from "./projects/Memory.ts";
import * as Stream from "effect/Stream";
import { changes } from "./threads/Changes.ts";
import * as Stories from "./threads/Stories.ts";
import * as Crypto from "node:crypto";
import * as Http from "node:http";
import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { type Connection, Hub, PluginError, RPC_PATH, STORY_PATH } from "@rofoundry/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { bundledPlugin, installPlugin, studioPlugin, setOpenPanel } from "./studio/Plugin.ts";
import * as Providers from "./providers/Providers.ts";
import * as Orchestrator from "./mcp/Orchestrator.ts";
import { makeUsage } from "./providers/Usage.ts";
import { makeExchangeRates } from "./ExchangeRates.ts";
import * as Approvals from "./publishing/Approvals.ts";
import { makeServices } from "./threads/Runtime.ts";
import * as StudioHost from "./threads/StudioHost.ts";
import * as Threads from "./threads/Threads.ts";
import * as Database from "./persistence/Database.ts";
import { create, type Starter } from "./projects/CreateProject.ts";
import { ProjectStore } from "./projects/ProjectStore.ts";
import * as BranchReview from "./worktrees/BranchReview.ts";
import { reviewCapture, reviewFilm } from "./playtest/Evidence.ts";
import { problem } from "./threads/Conversation.ts";
import * as Library from "./assets/Library.ts";
import { assetTools } from "./assets/AssetTools.ts";
import { listenAssetUploads } from "./assets/AssetApprovals.ts";
import { generate } from "./assets/Providers.ts";
import { uploadRobloxAsset } from "./assets/RobloxAssets.ts";
import { readGameMap } from "./assets/GameMap.ts";
import { DictationCleanup } from "./speech/Cleanup.ts";
import { SpeechEngine } from "./speech/Engine.ts";
import { ModelStore } from "./speech/ModelStore.ts";
import { Speech } from "./speech/Speech.ts";
import { Telemetry } from "./telemetry/Telemetry.ts";
import * as Account from "./account/Account.ts";

const pluginAction = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new PluginError({
        message: cause instanceof Error ? cause.message : "Could not access the Studio plugin.",
      }),
  });

export const layer = (
  dataDirectory: string,
  migrationsFolder: string,
  starter: Starter,
  speechWorker: string,
  injected: {
    cloudOrigin?: string | null;
    threads?: Threads.Services;
    studio?: Effect.Success<ReturnType<typeof StudioHost.make>>;
  } = {},
) => {
  const databasePath = Path.join(dataDirectory, "rofoundry.sqlite");
  const handlers = Hub.toLayer(
    Effect.gen(function* () {
      const projects = yield* ProjectStore;
      const telemetry = yield* Telemetry;
      const speech = yield* Speech;
      const cleanup = yield* DictationCleanup;
      const sql = yield* SqliteClient.SqliteClient;
      const canLaunch = yield* Threads.launchGuard;
      const studio = injected.studio ?? (yield* StudioHost.make(dataDirectory, { canLaunch }));
      const maps = MapEdits.make(dataDirectory, studio.connected);
      const stories = yield* Stories.Stories;
      const approvals = yield* Approvals.make(dataDirectory);
      const branches = yield* BranchReview.make(dataDirectory);
      const memory = Memory.make(dataDirectory);
      const catalog = Providers.agentCatalog();
      const lifetime = yield* Effect.scope;
      const account = Account.make({ origin: injected.cloudOrigin ?? null });
      const orchestrator = Orchestrator.make(catalog);
      const library = Library.make(dataDirectory, { catalog, generate, upload: uploadRobloxAsset });
      const services =
        injected.threads ??
        (yield* makeServices(
          dataDirectory,
          [...studio.tools, approvals.tool, ...orchestrator.tools, ...assetTools(library)],
          memory,
        ).pipe(Effect.orDie));
      const { verified, verifiedWorkspace, getProject, agents, syncRestarts, ...threads } =
        yield* Threads.make(services, catalog.allows, approvals.pendingThreads, studio.release);
      yield* orchestrator.bind(agents);
      yield* Approvals.listen(approvals, verified);
      const assets = (id: Parameters<typeof getProject>[0]) =>
        getProject(id).pipe(Effect.map((project) => library.forProject(project.id)));
      yield* listenAssetUploads((input) =>
        assets(input.projectId).pipe(Effect.flatMap((store) => store.upload(input))),
      );
      return {
        ...threads,
        listStories: ({ threadId }) =>
          verified(threadId).pipe(Effect.flatMap(({ folder }) => Stories.list(folder))),
        storyBundle: ({ threadId, story, rebuild }) =>
          Stream.unwrap(
            verified(threadId).pipe(
              Effect.flatMap((thread) => stories.open(thread, story, rebuild)),
            ),
          ),
        storyThumbnail: ({ threadId, story }) =>
          verified(threadId).pipe(Effect.flatMap((thread) => stories.thumbnail(thread, story))),
        watchThread: ({ threadId, initialHistoryOnly }) => {
          const updates = threads.watchThread({ threadId });
          if (!initialHistoryOnly) return updates;
          return Stream.map(updates, (update, index) => {
            if (index === 0) return update;
            const { before: _before, earlierUsage: _earlierUsage, ...delta } = update;
            return delta;
          });
        },
        setAgentModels: (input) =>
          catalog
            .setAgentModels(input)
            .pipe(
              Effect.andThen(
                syncRestarts(input.continueAfterRestart ?? true).pipe(Effect.forkIn(lifetime)),
              ),
              Effect.asVoid,
            ),
        gameMap: ({ projectId, threadId }) =>
          Effect.gen(function* () {
            const project = yield* getProject(projectId);
            const thread = threadId ? yield* verified(threadId, project.id) : undefined;
            return yield* Effect.tryPromise({
              try: () => readGameMap(thread?.folder ?? project.folder),
              catch: () => problem("Could not read the game systems in this project."),
            });
          }),
        watchAssets: ({ projectId }) =>
          Stream.unwrap(assets(projectId).pipe(Effect.map((store) => store.watch))),
        generateAssets: ({ projectId, request }) =>
          assets(projectId).pipe(Effect.flatMap((store) => store.generate(request))),
        saveAssets: ({ projectId, items }) =>
          assets(projectId).pipe(Effect.flatMap((store) => store.save(items))),
        assetFile: ({ projectId, sampleId }) =>
          assets(projectId).pipe(Effect.flatMap((store) => store.file(sampleId))),
        favoriteAsset: ({ projectId, assetId, value }) =>
          assets(projectId).pipe(Effect.flatMap((store) => store.favorite(assetId, value))),
        acceptAsset: ({ projectId, ...ref }) =>
          assets(projectId).pipe(Effect.flatMap((store) => store.accept(ref))),
        watchMemory: ({ projectId }) =>
          Stream.unwrap(
            getProject(projectId).pipe(
              Effect.map((project) => memory.forProject(project.id).watch),
            ),
          ),
        saveFact: ({ projectId, fact, previous }) =>
          getProject(projectId).pipe(
            Effect.flatMap((project) => memory.forProject(project.id).save(fact, previous, "You")),
          ),
        deleteFact: ({ projectId, previous }) =>
          getProject(projectId).pipe(
            Effect.flatMap((project) => memory.forProject(project.id).remove(previous)),
          ),
        providerInfo: ({ provider, limits }) => Providers.info(provider, limits),
        providerInstall: ({ provider }) => Providers.install(provider),
        providerLogin: ({ provider }) => Providers.login(provider),
        providerLogout: ({ provider }) => Providers.logout(provider),
        accountStatus: () => account.status,
        accountSignIn: () => account.signIn(),
        accountSignOut: () => account.signOut,
        providerUsage: makeUsage(),
        exchangeRates: makeExchangeRates(),
        declineReview: approvals.decline,
        watchReview: ({ threadId }) =>
          Stream.unwrap(verified(threadId).pipe(Effect.map(approvals.watch))),
        requestReview: ({ threadId, target }) =>
          verified(threadId).pipe(Effect.flatMap((thread) => approvals.request(thread, target))),
        branchReview: ({ threadId }) =>
          Effect.gen(function* () {
            const { thread, project } = yield* verifiedWorkspace(threadId);
            return yield* branches.review(thread, project);
          }),
        mergeBranch: (input) =>
          Effect.gen(function* () {
            const { thread, project } = yield* verifiedWorkspace(input.threadId);
            yield* branches.merge(thread, project, input);
          }),
        reviewFilm: ({ threadId, commit, round }) =>
          verified(threadId).pipe(
            Effect.flatMap((thread) =>
              Effect.tryPromise({
                try: () => reviewFilm(dataDirectory, thread, commit, round),
                catch: () => problem("This film is no longer available for the reviewed commit."),
              }),
            ),
          ),
        reviewCapture: ({ threadId, commit, round, name }) =>
          verified(threadId).pipe(
            Effect.flatMap((thread) =>
              Effect.tryPromise({
                try: () => reviewCapture(dataDirectory, thread, commit, round, name),
                catch: () =>
                  problem("This capture is no longer available for the reviewed commit."),
              }),
            ),
          ),
        mapReview: ({ threadId, action }) =>
          verified(threadId).pipe(
            Effect.flatMap((thread) =>
              thread.paused && action.type !== "read"
                ? Effect.fail(problem("Resume this thread before editing the map."))
                : maps(thread, action),
            ),
          ),
        threadChanges: ({ threadId }) => verified(threadId).pipe(Effect.flatMap(changes)),
        studioPlugin: () =>
          pluginAction(() =>
            inLinuxEngine
              ? host(StudioPlugin, "plugin")
              : studioPlugin(dataDirectory, bundledPlugin(), process.env),
          ),
        installStudioPlugin: () =>
          pluginAction(async () => {
            if (inLinuxEngine) return host(Schema.Void, "repair");
            const source = bundledPlugin();
            await installPlugin(source, process.env);
            const info = await studioPlugin(dataDirectory, source, process.env);
            if (info.status !== "current")
              throw new PluginError({
                message:
                  "Could not finish installing the Studio plugin. Check folder permissions and try again.",
              });
          }),
        setStudioPanel: ({ open }) =>
          pluginAction(() =>
            inLinuxEngine ? host(Schema.Void, "panel", [open]) : setOpenPanel(dataDirectory, open),
          ),
        watchStudio: () => studio.watch,
        setStudioMemoryThreshold: ({ memoryThresholdGiB }) =>
          studio.setMemoryThreshold(memoryThresholdGiB),
        openStudio: ({ threadId, confirmLowMemory }) =>
          canLaunch(threadId).pipe(
            Effect.andThen(verified(threadId)),
            Effect.flatMap((thread) =>
              studio.acquire({ threadId, folder: thread.folder }, confirmLowMemory),
            ),
            Effect.asVoid,
          ),
        closeStudio: ({ threadId }) => studio.close(threadId),
        createProject: (input) => create(starter, input),
        listProjects: () => projects.list,
        telemetrySetting: () => telemetry.setting,
        setTelemetry: ({ enabled }) => telemetry.set(enabled),
        watchSpeech: () => speech.status,
        downloadSpeechModel: () => speech.download,
        cancelSpeechModelDownload: () => speech.cancel,
        deleteSpeechModel: () => speech.remove,
        warmDictation: () => speech.warm,
        dictate: ({ id, words }) => speech.dictate(id, words),
        dictationAudio: ({ id, pcm }) => speech.audio(id, pcm),
        finishDictation: ({ id }) => speech.finish(id),
        cleanupDictation: (input) => cleanup.clean(input),
        updateProject: ({ projectId, settings }) => projects.update(projectId, settings),
        getProjectArtwork: ({ projectId }) => projects.getArtwork(projectId),
        updateProjectArtwork: ({ projectId, artwork }) =>
          projects.updateArtwork(projectId, artwork),
        serverInfo: () =>
          Effect.gen(function* () {
            const rows = yield* sql<{
              readonly version: string;
            }>`SELECT sqlite_version() AS version`.pipe(Effect.orDie);
            return {
              nodeVersion: process.versions.node,
              sqliteVersion: rows[0]?.version ?? "unknown",
              dataDirectory,
              databasePath,
              ...(inLinuxEngine ? { linuxProjects: Path.join(homedir(), "Rofoundry") } : {}),
            };
          }),
      };
    }),
  );
  return handlers.pipe(
    Layer.provideMerge(
      Stories.Stories.layer(
        dataDirectory,
        Path.resolve(migrationsFolder, "../../desktop/dist-electron/rur"),
      ),
    ),
    Layer.provide(Speech.layer),
    Layer.provide(
      Telemetry.layer(
        inLinuxEngine ? process.env.ROFOUNDRY_TELEMETRY_HOME : dataDirectory,
        injected.cloudOrigin ?? null,
      ),
    ),
    Layer.provide(DictationCleanup.layer(dataDirectory)),
    Layer.provide(ModelStore.layer(dataDirectory)),
    Layer.provide(SpeechEngine.layer({ workerPath: speechWorker })),
    Layer.provide(ProjectStore.layer),
    Layer.provide(NodeFileSystem.layer),
    Layer.provide(Database.layer({ filename: databasePath, migrationsFolder })),
    Layer.merge(RpcSerialization.layerJson),
    Layer.merge(
      NodeHttpServer.layerServer(() => Http.createServer(), {
        host: "127.0.0.1",
        port: 0,
        gracefulShutdownTimeout: "1 second",
      }),
    ),
  );
};

const storyPart = new RegExp("^" + STORY_PATH + "/([^/?#]+)/([^/?#]+)$");

export const listen = Effect.gen(function* () {
  const rpc = yield* RpcServer.toHttpEffectWebsocket(Hub);
  const server = yield* HttpServer.HttpServer;
  const stories = yield* Stories.Stories;
  if (!("port" in server.address)) return yield* Effect.die("Expected IPv4 loopback");
  const connection: Connection = {
    port: server.address.port,
    token: Crypto.randomBytes(32).toString("hex"),
  };

  const identity = Crypto.createHash("sha256").update(connection.token).digest("hex");
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (inLinuxEngine && request.method === "HEAD" && request.url === "/wsl-ready")
        return HttpServerResponse.empty({
          status: 204,
          headers: { "x-rofoundry-server": identity },
        });
      // The desktop cannot read the server's disk when the server runs in Linux.
      const part = request.method === "GET" && storyPart.exec(request.url);
      if (part) {
        if (request.headers.authorization !== "Bearer " + connection.token)
          return HttpServerResponse.empty({ status: 401 });
        const bytes = yield* stories.read(part[1]!, part[2]!);
        return Option.isSome(bytes)
          ? HttpServerResponse.uint8Array(bytes.value, {
              contentType: part[2]!.endsWith(".json") ? "application/json" : "application/wasm",
            })
          : HttpServerResponse.empty({ status: 404 });
      }
      if (
        request.url !== RPC_PATH ||
        request.method !== "GET" ||
        request.headers.upgrade?.toLowerCase() !== "websocket"
      ) {
        return HttpServerResponse.empty({ status: 404 });
      }
      // Browser sockets can offer a subprotocol without putting credentials in a URL.
      if (request.headers["sec-websocket-protocol"] !== connection.token) {
        return HttpServerResponse.empty({ status: 401 });
      }
      return yield* Effect.interruptible(rpc);
    }),
  );
  return connection;
});

import { registry, messagesAtom } from "../i18n/runtime.ts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { Asset, AssetRef, AssetRequest, AssetSave, ProjectId } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import { useMemo } from "react";
import { runtime, Session } from "../atoms.ts";

const catalog = Atom.family((projectId: ProjectId) =>
  runtime.atom(Stream.unwrap(Session.useSync(({ client }) => client.watchAssets({ projectId })))),
);
const connection = runtime.atom(Session.useSync(({ client }) => client));

function failure(cause: Cause.Cause<unknown>) {
  const err = Cause.squash(cause);
  return err instanceof Error
    ? err
    : new Error(registry.get(messagesAtom).assets.serviceUnavailable);
}

async function run<A, E>(request: Effect.Effect<A, E>) {
  const exit = await Effect.runPromiseExit(request);
  if (Exit.isFailure(exit)) throw failure(exit.cause);
  return exit.value;
}

export function useAssets(projectId: ProjectId) {
  const state = useAtomValue(catalog(projectId));
  const refresh = useAtomRefresh(catalog(projectId));
  const session = useAtomValue(connection);
  const actions = useMemo(() => {
    function rpc() {
      if (!AsyncResult.isSuccess(session))
        throw new Error(registry.get(messagesAtom).assets.serviceWaiting);
      return session.value;
    }
    return {
      generate: async (request: AssetRequest) => run(rpc().generateAssets({ projectId, request })),
      save: async (items: readonly AssetSave[]) => run(rpc().saveAssets({ projectId, items })),
      favorite: async (assetId: string, value: boolean) =>
        run(rpc().favoriteAsset({ projectId, assetId, value })),
      accept: async (ref: AssetRef) => run(rpc().acceptAsset({ projectId, ...ref })),
      file: async (sampleId: string) => run(rpc().assetFile({ projectId, sampleId })),
      upload: async (
        asset: Asset,
        creatorType: "user" | "group",
        creatorId: string,
        apiKey: string,
      ) => {
        const { version, sha256 } = asset.revisions[0];
        const reply = await window.rofoundry.acceptAssetUpload({
          projectId,
          assetId: asset.id,
          kind: asset.kind,
          name: asset.name,
          version,
          sha256,
          creatorType,
          creatorId,
          apiKey,
        });
        if (!reply.ok) throw new Error(reply.message);
      },
    };
  }, [projectId, session]);
  return {
    ...actions,
    refresh,
    assets: AsyncResult.isSuccess(state) ? state.value : [],
    loading: AsyncResult.isInitial(state),
    error: AsyncResult.isFailure(state) ? failure(state.cause).message : "",
  };
}
export type AssetsApi = ReturnType<typeof useAssets>;

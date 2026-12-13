import { setTimeout as delay } from "node:timers/promises";
import { type AssetMime, AssetName } from "@hephaistos/contracts";
import { TargetId } from "@hephaistos/contracts/ipc";
import * as Schema from "effect/Schema";
import { problem } from "../threads/Conversation.ts";
import { assetBlob } from "./AssetBlob.ts";

const assetsApi = "https://apis.roblox.com/assets/v1";
const maxBytes = 20_000_000;
const uploadTimeoutMs = 120_000;
const pollIntervalMs = 1000;
const formats: Partial<Record<AssetMime, { type: string; filename: string }>> = {
  "image/png": { type: "Image", filename: "asset.png" },
  "audio/mpeg": { type: "Audio", filename: "asset.mp3" },
  "model/fbx": { type: "Model", filename: "asset.fbx" },
};
const robloxId = TargetId.check(
  Schema.makeFilter((id) => id.length < 19 || id <= "9223372036854775807"),
);
const validCreator = Schema.is(
  Schema.Struct({ type: Schema.Literals(["user", "group"]), id: robloxId }),
);
const validName = Schema.is(AssetName);
const isOperation = Schema.is(
  Schema.Struct({
    path: Schema.String.check(Schema.isPattern(/^operations\/[A-Za-z0-9_-]+$/)),
    done: Schema.optionalKey(Schema.Boolean),
    error: Schema.optionalKey(Schema.Struct({ code: Schema.Int })),
    response: Schema.optionalKey(
      Schema.Struct({
        assetId: Schema.Union([
          robloxId,
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
        ]),
        path: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);

interface UploadInput {
  readonly name: string;
  readonly mime: AssetMime;
  readonly bytes: Buffer;
  readonly creatorType: "user" | "group";
  readonly creatorId: string;
  readonly apiKey: string;
}

const checkDashboard = "Check Creator Dashboard before retrying.";
const unconfirmed = () => problem(`Could not confirm the Roblox asset upload. ${checkDashboard}`);

export async function uploadRobloxAsset(
  { name, mime, bytes, creatorType, creatorId, apiKey }: UploadInput,
  interrupt?: AbortSignal,
): Promise<string> {
  if (!validCreator({ type: creatorType, id: creatorId }))
    throw problem("Enter a valid Roblox user or group ID.");
  if (!validName(name)) throw problem("Enter a valid asset name.");
  if (!/^[!-~]+$/.test(apiKey)) throw problem("Enter a valid Roblox Open Cloud API key.");
  const format = formats[mime];
  if (!format) throw problem("Roblox uploads in Hephaistos require PNG, MP3, or FBX files.");
  if (bytes.length === 0 || bytes.length > maxBytes)
    throw problem("The Roblox asset file must contain data and be at most 20 MB.");
  if (interrupt?.aborted) throw problem("The Roblox asset upload was canceled.");

  const timeout = AbortSignal.timeout(uploadTimeoutMs);
  const signal = interrupt ? AbortSignal.any([interrupt, timeout]) : timeout;
  const options = { headers: { "x-api-key": apiKey }, redirect: "error" as const, signal };
  const unavailable = () => {
    if (interrupt?.aborted)
      return problem(`The Roblox asset upload was canceled. ${checkDashboard}`);
    if (timeout.aborted) return problem(`The Roblox asset upload timed out. ${checkDashboard}`);
    return unconfirmed();
  };
  const request = async (path: string, body?: FormData) => {
    let status: number;
    let state: unknown;
    try {
      signal.throwIfAborted();
      const init = body ? { ...options, method: "POST", body } : options;
      const response = await fetch(`${assetsApi}/${path}`, init);
      status = response.status;
      if (response.ok) state = await response.json();
      else void response.body?.cancel().catch(() => undefined);
    } catch {
      throw unavailable();
    }
    if (body && (status === 401 || status === 403))
      throw problem(
        "Roblox denied the asset upload. Check the creator and the API key's Assets Read and Write permissions.",
      );
    if (body && status >= 400 && status < 500 && status !== 408)
      throw problem(`Roblox rejected the asset upload (HTTP ${status}).`);
    if (!isOperation(state)) throw unconfirmed();
    return state;
  };

  const body = new FormData();
  body.set(
    "request",
    JSON.stringify({
      assetType: format.type,
      displayName: name,
      description: name,
      creationContext: {
        creator: { [creatorType === "user" ? "userId" : "groupId"]: creatorId },
        expectedPrice: 0,
      },
    }),
  );
  body.set("fileContent", assetBlob(bytes, mime), format.filename);

  const initial = await request("assets", body);
  const poll = async (): Promise<typeof initial> => {
    const state = await request(initial.path);
    if (state.path !== initial.path) throw unconfirmed();
    if (state.done) return state;
    if (state.error || state.response) throw unconfirmed();
    await delay(pollIntervalMs, undefined, { signal }).catch(() => {
      throw unavailable();
    });
    return poll();
  };
  if (!initial.done && (initial.error || initial.response)) throw unconfirmed();
  const state = initial.done ? initial : await poll();
  if (state.error) throw problem(`Roblox rejected the asset upload (code ${state.error.code}).`);
  if (!state.response) throw unconfirmed();
  const id = String(state.response.assetId);
  if (state.response.path !== undefined && state.response.path !== `assets/${id}`)
    throw unconfirmed();
  return id;
}

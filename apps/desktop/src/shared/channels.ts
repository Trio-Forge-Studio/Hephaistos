// The sandboxed preload bundles this file, so it must not import anything.
export const Channels = {
  appInfo: "hephaistos:app.info",
  listProjects: "hephaistos:projects.list",
} as const;

export type BridgeMethod = keyof typeof Channels;

export type HubBridge = { readonly [Method in BridgeMethod]: () => Promise<unknown> };

export const BRIDGE_GLOBAL = "hephaistos";

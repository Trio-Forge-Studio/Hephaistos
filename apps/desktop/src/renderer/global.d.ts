import type { HubBridge } from "../shared/channels.ts";

declare global {
  interface Window {
    /** Exposed by the preload. Call it through `hub.ts`, which decodes what comes back. */
    readonly hephaistos: HubBridge;
  }
}

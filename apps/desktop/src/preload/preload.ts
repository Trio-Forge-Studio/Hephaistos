import { contextBridge, ipcRenderer } from "electron";

import { BRIDGE_GLOBAL, Channels, type HubBridge } from "../shared/channels.ts";

const bridge: HubBridge = {
  appInfo: () => ipcRenderer.invoke(Channels.appInfo),
  listProjects: () => ipcRenderer.invoke(Channels.listProjects),
};

contextBridge.exposeInMainWorld(BRIDGE_GLOBAL, bridge);

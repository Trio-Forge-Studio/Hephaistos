import { contextBridge, ipcRenderer } from "electron";
import { BOOTSTRAP } from "../shared/channels.ts";

contextBridge.exposeInMainWorld("hephaistos", {
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

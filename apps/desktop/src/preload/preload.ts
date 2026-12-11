import { contextBridge, ipcRenderer } from "electron";
import { BOOTSTRAP, CHOOSE_FOLDER, ACCEPT_STAGING } from "../shared/channels.ts";

contextBridge.exposeInMainWorld("hephaistos", {
  acceptStaging: (input: unknown): Promise<unknown> => ipcRenderer.invoke(ACCEPT_STAGING, input),
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke(CHOOSE_FOLDER),
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

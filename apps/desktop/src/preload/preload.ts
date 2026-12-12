import { contextBridge, ipcRenderer } from "electron";
import { BOOTSTRAP, CHOOSE_FOLDER, ACCEPT_STAGING, DIM_CAPTION } from "../shared/channels.ts";

contextBridge.exposeInMainWorld("hephaistos", {
  dimCaption: (dimmed: boolean) => ipcRenderer.invoke(DIM_CAPTION, dimmed),
  acceptStaging: (input: unknown): Promise<unknown> => ipcRenderer.invoke(ACCEPT_STAGING, input),
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke(CHOOSE_FOLDER),
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

import { contextBridge, ipcRenderer } from "electron";
import { BOOTSTRAP, CHOOSE_FOLDER } from "../shared/channels.ts";

contextBridge.exposeInMainWorld("hephaistos", {
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke(CHOOSE_FOLDER),
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

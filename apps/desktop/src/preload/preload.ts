import { contextBridge, ipcRenderer } from "electron";
import {
  BOOTSTRAP,
  CHOOSE_FOLDER,
  ACCEPT_PUBLICATION,
  SET_CAPTION_COLOR,
} from "../shared/channels.ts";

contextBridge.exposeInMainWorld("hephaistos", {
  setCaptionColor: (color: string) => ipcRenderer.invoke(SET_CAPTION_COLOR, color),
  acceptPublication: (input: unknown): Promise<unknown> =>
    ipcRenderer.invoke(ACCEPT_PUBLICATION, input),
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke(CHOOSE_FOLDER),
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

import { contextBridge, ipcRenderer } from "electron";
import {
  SYSTEM_LANGUAGES,
  UPDATE_STATE,
  CHECK_UPDATE,
  SET_UPDATE_TRACK,
  RESTART_UPDATE,
  LIST_WSL,
  SWITCH_ENGINE,
  BOOTSTRAP,
  CHOOSE_FOLDER,
  ACCEPT_PUBLICATION,
  ACCEPT_ASSET_UPLOAD,
  API_KEY_SETTINGS,
  CONNECT_ELEVENLABS,
  SET_BADGE,
  SET_CAPTION_COLOR,
} from "../shared/channels.ts";

contextBridge.exposeInMainWorld("rofoundry", {
  systemLanguages: () => ipcRenderer.sendSync(SYSTEM_LANGUAGES),
  onUpdate: (receive: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => receive(state);
    ipcRenderer.on(UPDATE_STATE, listener);
    void ipcRenderer.invoke(UPDATE_STATE);
    return () => {
      ipcRenderer.off(UPDATE_STATE, listener);
    };
  },
  setUpdateTrack: (track: unknown) => ipcRenderer.invoke(SET_UPDATE_TRACK, track),
  checkUpdate: () => ipcRenderer.invoke(CHECK_UPDATE),
  restartUpdate: () => ipcRenderer.invoke(RESTART_UPDATE),
  setBadge: (input: unknown) => ipcRenderer.invoke(SET_BADGE, input),
  setCaptionColor: (color: string) => ipcRenderer.invoke(SET_CAPTION_COLOR, color),
  acceptPublication: (input: unknown): Promise<unknown> =>
    ipcRenderer.invoke(ACCEPT_PUBLICATION, input),
  acceptAssetUpload: (input: unknown): Promise<unknown> =>
    ipcRenderer.invoke(ACCEPT_ASSET_UPLOAD, input),
  apiKeySettings: (input: unknown): Promise<unknown> => ipcRenderer.invoke(API_KEY_SETTINGS, input),
  connectElevenLabs: (input: unknown): Promise<unknown> =>
    ipcRenderer.invoke(CONNECT_ELEVENLABS, input),
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke(CHOOSE_FOLDER),
  listWsl: () => ipcRenderer.invoke(LIST_WSL),
  switchEngine: (distro: string | null) => ipcRenderer.invoke(SWITCH_ENGINE, distro),
  bootstrap: () => ipcRenderer.invoke(BOOTSTRAP),
});

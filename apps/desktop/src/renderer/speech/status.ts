import * as Stream from "effect/Stream";
import { runtime, Session } from "../atoms.ts";

export const speechStatusAtom = runtime.atom(
  Stream.unwrap(Session.useSync(({ client }) => client.watchSpeech())),
);
export const downloadSpeechModelAtom = runtime.fn(() =>
  Session.use(({ client }) => client.downloadSpeechModel()),
);
export const cancelSpeechModelDownloadAtom = runtime.fn(() =>
  Session.use(({ client }) => client.cancelSpeechModelDownload()),
);
export const deleteSpeechModelAtom = runtime.fn(() =>
  Session.use(({ client }) => client.deleteSpeechModel()),
);

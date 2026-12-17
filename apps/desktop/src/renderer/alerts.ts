import type { ThreadAlert } from "@rofoundry/contracts";
import * as Hash from "effect/Hash";
import * as Schema from "effect/Schema";
import { workspaceValue } from "./workspaceStorage.ts";

export const defaultNotifications = { chime: true, desktop: true };
export const notificationSettings = workspaceValue(
  "notifications-v1",
  Schema.Struct({ chime: Schema.Boolean, desktop: Schema.Boolean }),
);

type Cue = {
  notes: [number, number];
  wave: OscillatorType;
  body: string;
};

export const cues = {
  done: { notes: [659, 988], wave: "sine", body: "Finished its turn" },
  waiting: { notes: [880, 880], wave: "triangle", body: "Needs your approval" },
  failed: { notes: [494, 330], wave: "triangle", body: "Turn failed" },
} satisfies Record<ThreadAlert["kind"], Cue>;

let audio: AudioContext | undefined;
const playingUntil = new Map<ThreadAlert["kind"], number>();

export function chime(kind: ThreadAlert["kind"]) {
  const context = (audio ??= new AudioContext());
  const now = context.currentTime;
  if (now < (playingUntil.get(kind) ?? 0)) return;
  const cue = cues[kind];
  cue.notes.forEach((frequency, index) => {
    const start = now + index * 0.15;
    const end = start + 0.24;
    const oscillator = context.createOscillator();
    oscillator.type = cue.wave;
    oscillator.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.15, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end);
    playingUntil.set(kind, end);
  });
}

export function notify(alert: ThreadAlert, onClick: () => void) {
  if (document.hasFocus()) return;
  const notification = new Notification(alert.title, {
    body: cues[alert.kind].body,
    tag: Hash.string(alert.threadId).toString(36),
    silent: true,
  });
  notification.addEventListener("click", onClick);
}

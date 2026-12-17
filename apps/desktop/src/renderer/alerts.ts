import { registry, messagesAtom } from "./i18n/runtime.ts";
import type { ThreadAlert, ThreadId } from "@rofoundry/contracts";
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
};

const cues = {
  done: { notes: [659, 988], wave: "sine" },
  waiting: { notes: [880, 880], wave: "triangle" },
  failed: { notes: [494, 330], wave: "triangle" },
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

export function createBadge() {
  const unseen = new Set<ThreadId>();
  return {
    alert({ threadId, kind }: Pick<ThreadAlert, "threadId" | "kind">, focused: boolean) {
      if (focused) return undefined;
      unseen.add(threadId);
      return { count: unseen.size, attention: kind === "waiting" };
    },
    clear() {
      unseen.clear();
      return { count: 0, attention: false };
    },
  };
}

export function badgeLabel(count: number) {
  return count > 9 ? "9+" : String(count);
}

function badgeImage(count: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#e5484d";
  context.arc(16, 16, 16, 0, 2 * Math.PI);
  context.fill();
  context.fillStyle = "white";
  context.font = count > 9 ? "bold 20px Arial" : "bold 24px Arial";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(badgeLabel(count), 16, 17);
  return canvas.toDataURL("image/png");
}

const badge = createBadge();

function syncBadge({ count, attention }: { count: number; attention: boolean }) {
  void window.rofoundry.setBadge({ count, attention, image: count ? badgeImage(count) : null });
}

export function clearBadge() {
  syncBadge(badge.clear());
}

export function notify(alert: ThreadAlert, onClick: () => void) {
  const update = badge.alert(alert, document.hasFocus());
  if (!update) return;
  syncBadge(update);
  const notification = new Notification(alert.title, {
    body: registry.get(messagesAtom).workspace.notification[alert.kind],
    tag: Hash.string(alert.threadId).toString(36),
    silent: true,
  });
  notification.addEventListener("click", onClick);
}

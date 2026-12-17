import { registry, messagesAtom } from "./i18n/runtime.ts";
export type FrameStats = {
  readonly fps: number;
  readonly average: number;
  readonly worst: number;
};

export function frameStats(stamps: readonly number[]): FrameStats | undefined {
  if (stamps.length < 2) return undefined;

  let worst = 0;
  let total = 0;
  for (let i = 1; i < stamps.length; i++) {
    const gap = stamps[i]! - stamps[i - 1]!;
    total += gap;
    worst = Math.max(worst, gap);
  }
  const average = total / (stamps.length - 1);
  return { fps: 1000 / average, average, worst };
}

export function formatFrameStats({ fps, average, worst }: FrameStats) {
  return registry.get(messagesAtom).workspace.frames(fps, average, worst);
}

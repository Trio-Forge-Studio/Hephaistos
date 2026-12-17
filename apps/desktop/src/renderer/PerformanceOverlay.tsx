import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { formatFrameStats, frameStats } from "./frameMeter.ts";

export const performanceOverlayAtom = Atom.make(false).pipe(Atom.keepAlive);

function PerformanceOverlay() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const stamps: number[] = [];
    let lastUpdate = 0;
    let frame: number;
    const sample = (now: number) => {
      const previous = stamps.at(-1);
      if (previous !== undefined && now - previous > 1000) stamps.length = 0;
      stamps.push(now);
      while (stamps[0]! < now - 1000) stamps.shift();

      if (now - lastUpdate >= 500) {
        const stats = frameStats(stamps);
        if (stats) {
          element.textContent = formatFrameStats(stats);
          lastUpdate = now;
        }
      }
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(frame);
  }, []);

  return <div ref={ref} className="performance-overlay" aria-hidden="true" />;
}

export function PerformanceOverlayGate() {
  const performanceOverlay = useAtomValue(performanceOverlayAtom);
  const aboveDialogs = document.body;
  return performanceOverlay ? createPortal(<PerformanceOverlay />, aboveDialogs) : null;
}

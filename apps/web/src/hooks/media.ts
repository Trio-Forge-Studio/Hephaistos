import { useSyncExternalStore } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export function useReducedMotion() {
  return useSyncExternalStore(
    (change) => {
      const query = matchMedia(REDUCED_MOTION);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

export function usePageHidden() {
  return useSyncExternalStore(
    (change) => {
      document.addEventListener("visibilitychange", change);
      return () => document.removeEventListener("visibilitychange", change);
    },
    () => document.hidden,
    () => true,
  );
}

const noChange = () => () => {};

/** False in the prerendered page and during hydration, true after. */
export function useHydrated() {
  return useSyncExternalStore(
    noChange,
    () => true,
    () => false,
  );
}

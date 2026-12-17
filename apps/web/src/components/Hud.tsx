/** The game's top-left HUD. Its parent sets `--hud-height`, `--hud-inset` and `--hud-left`. */
export function Hud() {
  return (
    <img
      className="pointer-events-none absolute top-(--hud-inset) left-(--hud-left) aspect-148/44 h-(--hud-height) w-auto"
      src="/demo/hud.svg"
      loading="lazy"
      alt=""
    />
  );
}

/** Sizes the HUD to the width of the screen it sits on. */
export const hudScreenClass =
  "@container relative [--hud-height:clamp(1.35rem,5.6cqw,2.625rem)] [--hud-inset:clamp(0.375rem,1.65cqw,0.875rem)] [--hud-left:var(--hud-inset)]";

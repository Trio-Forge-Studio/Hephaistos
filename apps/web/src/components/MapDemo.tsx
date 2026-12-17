import type { WheelEvent } from "react";

import { FeatureMap } from "../../../desktop/src/renderer/assets/FeatureMap.tsx";
import { projects } from "../../../desktop/src/renderer/i18n/en/projects.ts";
import { locales } from "../../../desktop/src/renderer/i18n/locales.ts";
import { cn } from "@/lib/utils";

const messages = { projects, tag: locales.en.tag };

// A node is 36 pixels wide at full scale. A narrow map opens zoomed in, so each stays at least 24 wide.
const NODE_SCALE = 25 / 36;

const feature = (id: string, name: string, group: string, description: string) => ({
  id,
  name,
  group,
  description,
});

/** The map the hub draws for the Crystal Rush starter game. */
const crystalRush = {
  incomplete: false,
  features: [
    feature(
      "starting-score",
      "Starting score",
      "Progression",
      "Every new player starts with 0 crystals.",
    ),
    feature(
      "saved-progress",
      "Saved progress",
      "Progression",
      "Saves each player’s crystals when they leave and loads them when they return.",
    ),
    feature(
      "duplicate-protection",
      "Duplicate protection",
      "Economy",
      "Grants each purchase once, even when Roblox retries it.",
    ),
    feature(
      "purchase-rewards",
      "Purchase rewards",
      "Economy",
      "Gives crystals for each developer product a player buys.",
    ),
    feature(
      "animated-numbers",
      "Animated numbers",
      "Interface",
      "Counts a number up to its new value instead of jumping.",
    ),
    feature(
      "score-display",
      "Score display",
      "Interface",
      "Shows the player’s crystals at the top of the screen.",
    ),
    feature(
      "tap-to-count",
      "Tap to count",
      "Gameplay",
      "Adds crystals each time the player taps a crystal.",
    ),
    feature("points-per-tap", "Points per tap", "Gameplay", "Each tap is worth 1 crystal."),
  ],
  links: [
    { from: "saved-progress", to: "starting-score" },
    { from: "score-display", to: "saved-progress" },
    { from: "score-display", to: "animated-numbers" },
    { from: "tap-to-count", to: "saved-progress" },
    { from: "tap-to-count", to: "points-per-tap" },
    { from: "duplicate-protection", to: "saved-progress" },
    { from: "purchase-rewards", to: "duplicate-protection" },
  ],
};

/** The hub's game map, drawn by its own component. */
export function MapDemo({ className }: { className?: string }) {
  // The page scrolls under the wheel. The zoom buttons zoom the map.
  const keepScroll = (event: WheelEvent) => event.stopPropagation();
  return (
    <section
      aria-label={projects.gameMap}
      onWheelCapture={keepScroll}
      className={cn(
        "desktop-app feature-map map-demo rounded-lg border border-[#ffffff26]",
        "h-[clamp(27rem,40vw,34rem)] text-left max-md:h-[32rem]",
        className,
      )}
    >
      <FeatureMap name="Crystal Rush" map={crystalRush} t={messages} minScale={NODE_SCALE} />
    </section>
  );
}

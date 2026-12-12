import type { Project } from "@hephaistos/contracts";
import {
  Box,
  Gamepad2,
  Rocket,
  Castle,
  Crown,
  Trophy,
  Gem,
  Coins,
  Flame,
  Zap,
  Star,
  Heart,
  Leaf,
  Trees,
  Mountain,
  Moon,
  Sun,
  Snowflake,
  Cat,
  Fish,
  Bird,
  Ghost,
  Bot,
  Bug,
  Puzzle,
  Dice5,
  Car,
  Flag,
  Target,
  WandSparkles,
} from "lucide-react";

export const symbols = {
  Box,
  Gamepad2,
  Rocket,
  Castle,
  Crown,
  Trophy,
  Gem,
  Coins,
  Flame,
  Zap,
  Star,
  Heart,
  Leaf,
  Trees,
  Mountain,
  Moon,
  Sun,
  Snowflake,
  Cat,
  Fish,
  Bird,
  Ghost,
  Bot,
  Bug,
  Puzzle,
  Dice5,
  Car,
  Flag,
  Target,
  WandSparkles,
};

const colors = [
  "#7c3aed",
  "#be185d",
  "#c2410c",
  "#15803d",
  "#0e7490",
  "#2563eb",
  "#a16207",
  "#dc2626",
];

export function ProjectMark({
  project: { id, name, icon },
  size = 16,
  active = false,
}: {
  project: Pick<Project, "id" | "name" | "icon">;
  size?: number;
  active?: boolean;
}) {
  if (icon.kind === "lucide") {
    const Icon = symbols[icon.name];
    return <Icon aria-hidden size={size} className={active ? "text-ember" : undefined} />;
  }
  if (icon.kind === "logo")
    return <img alt="" src={icon.src} width={size} height={size} className="shrink-0 rounded-sm" />;
  const initial = name.match(/[\p{L}\p{N}]/u)?.[0] ?? Array.from(name.trim())[0] ?? "?";
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-[4px] font-semibold leading-none text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.62),
        backgroundColor: colors[id.charCodeAt(0) % colors.length],
      }}
    >
      {initial.toLocaleUpperCase()}
    </span>
  );
}

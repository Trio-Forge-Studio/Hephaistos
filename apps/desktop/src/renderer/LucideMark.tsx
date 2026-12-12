import { FolderClosed, type icons } from "lucide-react";
import { DynamicIcon, iconNames } from "lucide-react/dynamic";

const symbols = new Map(
  iconNames.map((id) => [
    id
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(""),
    id,
  ]),
);
const suggested = [
  "FolderClosed",
  "FolderCode",
  "CodeXml",
  "Terminal",
  "Globe",
  "Server",
  "Database",
  "Bot",
  "Sparkles",
  "Monitor",
  "Gamepad2",
  "Box",
  "BookOpen",
  "FlaskConical",
  "Shield",
  "Rocket",
  "Puzzle",
  "EighthNotes",
  "Image",
  "ShoppingBag",
  "GitBranch",
  "Workflow",
  "Wrench",
  "Layers",
  "Castle",
  "Crown",
  "Trophy",
  "Gem",
  "Coins",
  "Flame",
  "Zap",
  "Star",
  "Heart",
  "Leaf",
  "Trees",
  "Mountain",
  "Moon",
  "Sun",
  "Snowflake",
  "Cat",
  "Fish",
  "Bird",
  "Ghost",
  "Bug",
  "Dice5",
  "Car",
  "Flag",
  "Target",
  "WandSparkles",
  "Earth",
] satisfies (keyof typeof icons)[];
const names = Array.from(new Set([...suggested, ...symbols.keys()]));

export function searchIcons(query: string) {
  const term = query.toLowerCase().replace(/[\s_-]/g, "");
  if (!term) return names;
  const matches = names.filter((name) => name.toLowerCase().includes(term));
  const exact = matches.findIndex((name) => name.toLowerCase() === term);
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  return matches;
}

export default function LucideMark({
  name,
  size,
  color,
}: {
  name: string;
  size: number;
  color: string;
}) {
  const id = symbols.get(name);
  if (!id) return <FolderClosed aria-hidden size={size} color={color} />;
  return <DynamicIcon key={id} name={id} aria-hidden size={size} color={color} />;
}

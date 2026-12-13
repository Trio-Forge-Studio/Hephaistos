import { FolderClosed, type icons, type LucideIcon } from "lucide-react";
import { dynamicIconImports } from "lucide-react/dynamic";
import { lazy, type LazyExoticComponent, Suspense } from "react";

const loaders = new Map(
  Object.entries(dynamicIconImports).map(([id, load]) => [
    id
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(""),
    load,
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
const names = Array.from(new Set([...suggested, ...loaders.keys()]));
const symbols: Record<string, LazyExoticComponent<LucideIcon>> = Object.create(null);

function ensureIcon(name: string) {
  if (symbols[name]) return;
  const load = loaders.get(name);
  if (load) symbols[name] = lazy(load);
}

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
  ensureIcon(name);
  const Icon = symbols[name] ?? FolderClosed;
  return (
    <Suspense
      fallback={<span aria-hidden className="shrink-0" style={{ width: size, height: size }} />}
    >
      <Icon aria-hidden size={size} color={color} />
    </Suspense>
  );
}

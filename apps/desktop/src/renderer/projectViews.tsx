import { Boxes, Gamepad2, MessagesSquare, Network } from "lucide-react";

export const projectViews = [
  { id: "agents", label: "Threads", icon: <MessagesSquare size={16} />, keywords: "agents chat" },
  { id: "map", label: "Map", icon: <Network size={16} />, keywords: "features graph connections" },
  { id: "assets", label: "Assets", icon: <Boxes size={16} />, keywords: "catalog" },
  {
    id: "game",
    label: "My Game",
    icon: <Gamepad2 size={16} />,
    keywords: "publishing verification analytics",
  },
] as const;

export type ProjectView = (typeof projectViews)[number]["id"];

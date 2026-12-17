import { Boxes, Gamepad2, MessagesSquare, Network } from "lucide-react";

export const projectViews = [
  { id: "agents", icon: <MessagesSquare size={16} /> },
  { id: "map", icon: <Network size={16} /> },
  { id: "assets", icon: <Boxes size={16} /> },
  { id: "game", icon: <Gamepad2 size={16} /> },
] as const;

export type ProjectView = (typeof projectViews)[number]["id"];

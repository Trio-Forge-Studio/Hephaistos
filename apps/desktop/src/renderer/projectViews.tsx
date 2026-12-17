import { messagesAtom, registry, type Messages } from "./i18n/runtime.ts";
import { Boxes, Gamepad2, MessagesSquare, Network } from "lucide-react";

function view<Id extends keyof Messages["projects"]["views"]>(id: Id, icon: React.ReactElement) {
  return {
    id,
    icon,
    get label() {
      return registry.get(messagesAtom).projects.views[id].label;
    },
    get keywords() {
      return registry.get(messagesAtom).projects.views[id].keywords;
    },
  };
}

export const projectViews = [
  view("agents", <MessagesSquare size={16} />),
  view("map", <Network size={16} />),
  view("assets", <Boxes size={16} />),
  view("game", <Gamepad2 size={16} />),
] as const;

export type ProjectView = (typeof projectViews)[number]["id"];

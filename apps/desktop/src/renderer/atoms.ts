import * as Atom from "effect/reactivity/Atom";

import { Hub } from "./hub.ts";

export const appInfoAtom = Atom.make(Hub.appInfo);

export const projectsAtom = Atom.make(Hub.listProjects);

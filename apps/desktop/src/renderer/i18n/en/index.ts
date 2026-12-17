import { settings } from "./settings.ts";
import { appearance } from "./appearance.ts";
import { models } from "./models.ts";
import { assets } from "./assets.ts";
import { workspace } from "./workspace.ts";
import { threads } from "./threads.ts";
import { commands } from "./commands.ts";
import { projects } from "./projects.ts";
import { locales } from "../locales.ts";
export const en = {
  settings,
  appearance,
  models,
  assets,
  workspace,
  threads,
  commands,
  projects,
  tag: locales.en.tag,
};
type Widen<T> = T extends string
  ? string
  : T extends (...args: never[]) => unknown
    ? T
    : { readonly [K in keyof T]: Widen<T[K]> };
export type Messages = Widen<typeof en>;

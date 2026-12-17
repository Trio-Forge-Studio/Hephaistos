import { settings } from "./settings.ts";
import { appearance } from "./appearance.ts";
import { models } from "./models.ts";
import { assets } from "./assets.ts";
import { workspace } from "./workspace.ts";
import { threads } from "./threads.ts";
import { commands } from "./commands.ts";
import { projects } from "./projects.ts";
import type { Messages } from "../en/index.ts";
import { locales } from "../locales.ts";
export default {
  settings,
  appearance,
  models,
  assets,
  workspace,
  threads,
  commands,
  projects,
  tag: locales.fr.tag,
} satisfies Messages;

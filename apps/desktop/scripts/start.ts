// Runs the built app the way an installed copy runs, against the real data folder.
import * as NodeChildProcess from "node:child_process";

import {
  desktopDirectory,
  electronEnvironment,
  ensureElectron,
  requireBundles,
} from "./electron.ts";

requireBundles();
// Electron is given the package folder, so it reads the version from package.json.
const child = NodeChildProcess.spawn(ensureElectron(), [desktopDirectory], {
  cwd: desktopDirectory,
  stdio: "inherit",
  env: electronEnvironment({}),
});
child.on("exit", (code) => process.exit(code ?? 1));

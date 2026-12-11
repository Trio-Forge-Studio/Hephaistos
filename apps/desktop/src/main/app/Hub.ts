import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { ElectronApp } from "../electron/ElectronApp.ts";
import { MainWindow } from "../electron/MainWindow.ts";
import { Ipc } from "../ipc/Ipc.ts";
import { ProjectStore } from "../projects/ProjectStore.ts";
import { Diagnostics } from "./Diagnostics.ts";
import * as Smoke from "./Smoke.ts";

/** Set by `scripts/smoke.ts`: the hub checks its own window, writes a report there, and quits. */
const smokeDirectory = Config.option(Config.NonEmptyString("HEPHAISTOS_SMOKE_DIR"));

export const program = Effect.gen(function* () {
  const app = yield* ElectronApp;
  const ipc = yield* Ipc;
  const mainWindow = yield* MainWindow;
  const diagnostics = yield* Diagnostics;
  const projects = yield* ProjectStore;

  yield* ipc.handle("appInfo", diagnostics.appInfo);
  yield* ipc.handle("listProjects", projects.list);
  yield* app.onSecondInstance(mainWindow.focus);

  yield* app.whenReady;
  const window = yield* mainWindow.open;

  const smoke = yield* smokeDirectory;
  if (Option.isSome(smoke)) {
    yield* Smoke.run(window, smoke.value);
    return;
  }
  yield* app.allWindowsClosed;
}).pipe(Effect.scoped);

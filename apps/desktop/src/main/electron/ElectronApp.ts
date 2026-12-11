import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Electron from "electron";

export class ElectronApp extends Context.Service<
  ElectronApp,
  {
    readonly version: string;
    readonly versions: {
      readonly electron: string;
      readonly chrome: string;
      readonly node: string;
    };
    readonly whenReady: Effect.Effect<void>;
    /** Completes when the last window closes, even if that happened before anyone waited. */
    readonly allWindowsClosed: Effect.Effect<void>;
    /** Runs the effect each time a second hub is started against the same data directory. */
    readonly onSecondInstance: (
      effect: Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@hephaistos/desktop/electron/ElectronApp") {
  static readonly layer = Layer.effect(
    ElectronApp,
    Effect.gen(function* () {
      // Electron quits by itself when the last window closes, unless something listens to this event.
      const closed = yield* Deferred.make<void>();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const onClosed = () => Deferred.doneUnsafe(closed, Effect.void);
          Electron.app.once("window-all-closed", onClosed);
          return onClosed;
        }),
        (onClosed) => Effect.sync(() => Electron.app.removeListener("window-all-closed", onClosed)),
      );

      return ElectronApp.of({
        version: Electron.app.getVersion(),
        versions: {
          electron: process.versions.electron,
          chrome: process.versions.chrome,
          node: process.versions.node,
        },
        whenReady: Effect.promise(() => Electron.app.whenReady()),
        allWindowsClosed: Deferred.await(closed),
        onSecondInstance: Effect.fn("ElectronApp.onSecondInstance")(function* (effect) {
          const runFork = Effect.runForkWith(yield* Effect.context());
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const listener = () => {
                runFork(effect);
              };
              Electron.app.on("second-instance", listener);
              return listener;
            }),
            (listener) =>
              Effect.sync(() => Electron.app.removeListener("second-instance", listener)),
          );
        }),
      });
    }),
  );
}

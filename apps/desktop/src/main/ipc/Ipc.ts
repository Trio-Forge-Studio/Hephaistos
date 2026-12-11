import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Electron from "electron";

import { type BridgeMethod, Channels } from "../../shared/channels.ts";
import { type Result, Results } from "../../shared/contract.ts";
import { MainWindow } from "../electron/MainWindow.ts";

export class UntrustedSenderError extends Schema.TaggedError<UntrustedSenderError>()(
  "UntrustedSenderError",
  { channel: Schema.String },
) {
  override get message(): string {
    return `Rejected ${this.channel} from a sender that is not the hub window.`;
  }
}

export class Ipc extends Context.Service<
  Ipc,
  {
    /** Serves one bridge method until the scope closes. The result is encoded with the contract. */
    readonly handle: <Method extends BridgeMethod, R>(
      method: Method,
      handler: Effect.Effect<Result<Method>, never, R>,
    ) => Effect.Effect<void, never, R | Scope.Scope>;
  }
>()("@hephaistos/desktop/ipc/Ipc") {
  static readonly layer = Layer.effect(
    Ipc,
    Effect.gen(function* () {
      const mainWindow = yield* MainWindow;

      const handle = Effect.fn("Ipc.handle")(function* <Method extends BridgeMethod, R>(
        method: Method,
        handler: Effect.Effect<Result<Method>, never, R>,
      ) {
        const channel = Channels[method];
        const runPromise = Effect.runPromiseWith(yield* Effect.context<R>());
        // The contract is ours on both sides, so a result that does not encode is a bug.
        const respond = handler.pipe(
          Effect.flatMap(Schema.encodeUnknownEffect(Results[method])),
          Effect.orDie,
          Effect.withSpan(`Ipc.${method}`),
        );

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Electron.ipcMain.handle(channel, async (event) => {
              if (!mainWindow.isTrustedSender(event)) throw new UntrustedSenderError({ channel });
              return runPromise(respond);
            });
          }),
          () => Effect.sync(() => Electron.ipcMain.removeHandler(channel)),
        );
      });

      return Ipc.of({ handle });
    }),
  );
}

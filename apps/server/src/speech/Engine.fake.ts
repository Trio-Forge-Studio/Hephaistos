import { appendFileSync } from "node:fs";

import type { EngineRequest } from "./engineWorker.ts";

const CRASH = 1;
const HANG = 2;
const SLOW = 3;
const SLOW_MILLIS = 300;

const spawnLog = process.env["HEPHAISTOS_FAKE_ENGINE_LOG"];
if (spawnLog) appendFileSync(spawnLog, `${process.pid}\n`);

let samples = 0;

const answer = (request: EngineRequest) => {
  switch (request.kind) {
    case "load":
      return request.path === "gpu-fails" && request.acceleration === "auto"
        ? { ok: false, error: "The GPU ran out of memory." }
        : {
            ok: true,
            value: {
              name: `fake ${process.pid}`,
              kind: request.acceleration === "cpu" ? "cpu" : "gpu",
            },
          };
    case "open":
      return { ok: true, value: null };
    case "feed":
      samples += request.pcm.length;
      return { ok: true, value: { committed: `${samples}`, tentative: "" } };
    case "finish": {
      const text = `${samples} samples`;
      samples = 0;
      return { ok: true, value: text };
    }
    case "reset":
  }
  samples = 0;
  return { ok: true, value: null };
};

const delayOf = (request: EngineRequest) => {
  if (request.kind === "load")
    return { "hangs.gguf": Infinity, "slow.gguf": SLOW_MILLIS }[request.path] ?? 0;
  if (request.kind === "feed")
    return { [HANG]: Infinity, [SLOW]: SLOW_MILLIS }[request.pcm[0] ?? 0] ?? 0;
  return 0;
};

let previous = Promise.resolve();
process.on("message", ({ id, request }: { id: number; request: EngineRequest }) => {
  previous = previous.then(
    () =>
      new Promise<void>((done) => {
        if (request.kind === "feed" && request.pcm[0] === CRASH) process.exit(3);
        const delay = delayOf(request);
        if (delay === Infinity) return;
        setTimeout(() => {
          process.send?.({ id, ...answer(request) });
          done();
        }, delay);
      }),
  );
});
process.on("disconnect", () => process.exit());

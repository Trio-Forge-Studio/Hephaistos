import { RegistryContext } from "@effect/atom-react";
import { ProjectId, type StudioSession, type Thread, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, onTestFinished, vi } from "vitest";
import { studioAtom } from "./atoms.ts";
import { ThreadTools } from "./ThreadTools.tsx";

vi.mock("./Dialogs.tsx", () => ({ Modal: () => null }));

const thread: Thread = {
  id: ThreadId.make(crypto.randomUUID()),
  projectId: ProjectId.make("game"),
  title: "Test",
  branch: "feature",
  folder: "game",
  baseCommit: "a".repeat(40),
  defaultModel: null,
  createdAt: new Date().toISOString(),
  provider: "codex",
};

function buttons(
  sessions: readonly StudioSession[] | null,
  paused = false,
  cleanupFailed = false,
  unknownTurn = false,
) {
  const studio = sessions
    ? AsyncResult.success({
        sessions,
        availableBytes: 1024,
        memoryThresholdGiB: 4.5,
        launchWarning: "Low memory",
      })
    : AsyncResult.initial();
  const registry = AtomRegistry.make({
    initialValues: [Atom.initialValue(studioAtom, studio, { skipInitialRun: true })],
  });
  onTestFinished(() => registry.dispose());
  const html = renderToStaticMarkup(
    <RegistryContext.Provider value={registry}>
      <ThreadTools
        thread={{ ...thread, paused }}
        running={unknownTurn ? undefined : false}
        pending={false}
        cleanupFailed={cleanupFailed}
        onPause={() => {}}
        onResume={() => {}}
        onError={() => {}}
      />
    </RegistryContext.Provider>,
  );
  return (name: string) => {
    const tag = html.match(new RegExp('<button[^>]*aria-label="' + name + '"[^>]*>'))?.[0];
    expect.assert(tag);
    return tag;
  };
}

it("offers close and recovery when the current Studio stops responding, even on low memory", () => {
  const button = buttons([{ threadId: thread.id, phase: "unresponsive" }]);
  expect(button("Close Studio")).not.toContain("disabled");
  expect(button("Close Studio")).toContain("Studio is not responding");
  expect(button("Map edits")).toContain("disabled");
  expect(button("Pause thread")).not.toContain("disabled");
});

it("does not block a healthy thread when another Studio stops responding", () => {
  const button = buttons([
    { threadId: ThreadId.make(crypto.randomUUID()), phase: "unresponsive" },
    { threadId: thread.id, phase: "ready", port: 1234, pid: 999, version: "1" },
  ]);
  expect(button("Close Studio")).toContain("Rojo + companion ready");
  expect(button("Map edits")).not.toContain("disabled");
});

it("keeps resume and branch review available while paused", () => {
  const button = buttons([], true);
  expect(button("Resume thread")).not.toContain("disabled");
  expect(button("Open Studio")).toContain("disabled");
  expect(button("Map edits")).toContain("disabled");
  expect(button("Review branch")).not.toContain("disabled");
});

it("confirms before pausing when either activity stream is unavailable", () => {
  expect(buttons(null)("Pause thread")).toContain('aria-haspopup="dialog"');
  expect(buttons([], false, false, true)("Pause thread")).toContain('aria-haspopup="dialog"');
  expect(buttons([])("Pause thread")).not.toContain("aria-haspopup");
});

it("offers cleanup retry without resuming after a failed pause", () => {
  const button = buttons([{ threadId: thread.id, phase: "ready" }], true, true);
  expect(button("Retry cleanup")).not.toContain("disabled");
  expect(button("Retry cleanup")).toContain('aria-haspopup="dialog"');
  expect(button("Resume thread")).not.toContain("disabled");
  expect(button("Map edits")).toContain("disabled");
});

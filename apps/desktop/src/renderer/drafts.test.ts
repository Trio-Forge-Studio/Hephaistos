import { assert, it } from "@effect/vitest";
import { ThreadId } from "@hephaistos/contracts";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { draftMessage } from "./drafts.ts";

const first = ThreadId.make(crypto.randomUUID());
const second = ThreadId.make(crypto.randomUUID());

function makeRegistry() {
  return AtomRegistry.make({
    scheduleTask(task) {
      queueMicrotask(task);
      return () => {};
    },
  });
}

it("releases empty and cleared drafts after leaving a thread", async () => {
  const registry = makeRegistry();
  const empty = draftMessage(first);
  const cleared = draftMessage(second);
  const leave = registry.mount(empty);
  assert.strictEqual(registry.get(empty), undefined);
  leave();
  registry.set(cleared, "unsent");
  registry.set(cleared, undefined);
  await Promise.resolve();
  assert.isFalse(registry.has(empty));
  assert.isFalse(registry.has(cleared));
  assert.strictEqual(registry.get(cleared), undefined);
  registry.dispose();
});

it("restores exact text per thread and registry after navigation", async () => {
  const registry = makeRegistry();
  const other = makeRegistry();
  registry.set(draftMessage(first), "  \n");
  registry.set(draftMessage(second), "next message");
  other.set(draftMessage(first), "another window");
  await Promise.resolve();
  assert.strictEqual(registry.get(draftMessage(first)), "  \n");
  assert.strictEqual(registry.get(draftMessage(second)), "next message");
  assert.strictEqual(other.get(draftMessage(first)), "another window");
  assert.strictEqual(other.get(draftMessage(second)), undefined);
  registry.dispose();
  other.dispose();
});

it("only notifies subscribers to the edited thread", () => {
  const registry = AtomRegistry.make();
  const updates: (string | undefined)[] = [];
  const stop = registry.subscribe(draftMessage(first), (value) => updates.push(value), {
    immediate: true,
  });
  registry.set(draftMessage(second), "unrelated");
  registry.set(draftMessage(first), "mine");
  assert.deepStrictEqual(updates, [undefined, "mine"]);
  stop();
  registry.dispose();
});

it("keeps a cleared preset empty across navigation and releases it after submission", async () => {
  const registry = makeRegistry();
  const message = draftMessage(first);
  const text = () => registry.get(message) ?? "Inspect the counter.";
  assert.strictEqual(text(), "Inspect the counter.");
  registry.set(message, "");
  await Promise.resolve();
  assert.isFalse(registry.has(message));
  assert.strictEqual(text(), "");
  registry.set(message, "Keep this draft");
  assert.strictEqual(registry.get(draftMessage(first)), "Keep this draft");
  registry.set(message, undefined);
  await Promise.resolve();
  assert.strictEqual(registry.get(draftMessage(first)), undefined);
  registry.dispose();
});

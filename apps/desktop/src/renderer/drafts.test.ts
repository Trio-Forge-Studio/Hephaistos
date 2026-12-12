import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  acceptStartedThread,
  currentThread,
  draftMessage,
  selectedThread,
  draftSetup,
  turnSettings,
} from "./drafts.ts";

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

it("keeps a new prompt separate from chats and other projects after navigation", async () => {
  const registry = makeRegistry();
  const project = ProjectId.make(first);
  const other = ProjectId.make(second);
  registry.set(draftMessage(`draft:${project}`), "  new game\n");
  registry.set(draftMessage(first), "follow up");
  await Promise.resolve();
  assert.strictEqual(registry.get(draftMessage(`draft:${other}`)), undefined);
  assert.strictEqual(registry.get(draftMessage(`draft:${project}`)), "  new game\n");
  registry.set(draftMessage(`draft:${project}`), undefined);
  assert.strictEqual(registry.get(draftMessage(first)), "follow up");
  registry.dispose();
});

const accepted = {
  id: first,
  projectId: ProjectId.make("game"),
  title: "Double jump",
  provider: "codex" as const,
  defaultModel: null,
  folder: "game",
  branch: "jump",
  baseCommit: "base",
  createdAt: "today",
};
it("keeps the draft open during a start and follows the accepted thread's live title", () => {
  const renamed = { ...accepted, title: "Add double jump controls" };
  const another = { ...accepted, id: second };
  assert.isUndefined(currentThread([], undefined));
  assert.isUndefined(currentThread([accepted], "draft"));
  assert.strictEqual(currentThread([], accepted), accepted);
  assert.strictEqual(currentThread([renamed, another], accepted), renamed);
  assert.strictEqual(currentThread([renamed, another], undefined), another);
});

it("carries the draft settings into the accepted thread and resets the preset", () => {
  const registry = makeRegistry();
  const project = accepted.projectId;
  const draft = draftMessage(`draft:${project}`);
  const settings = { model: "selected", mode: "review" as const };
  registry.set(draft, "Inspect");
  registry.set(selectedThread(project), "draft");
  registry.set(draftSetup(project), { provider: "codex", presetName: "Review", settings });
  acceptStartedThread(registry, accepted, { prompt: "Inspect", ...settings });
  assert.strictEqual(registry.get(selectedThread(project)), accepted);
  assert.deepStrictEqual(registry.get(turnSettings(accepted.id)), settings);
  assert.deepStrictEqual(registry.get(draftSetup(project)), { provider: "codex" });
  assert.isUndefined(registry.get(draft));
  registry.dispose();
});

it("keeps the user in the thread they selected during worktree creation", () => {
  const registry = makeRegistry();
  const project = accepted.projectId;
  const draft = draftMessage(`draft:${project}`);
  const other = { ...accepted, id: second };
  registry.set(draft, "New idea");
  registry.set(selectedThread(project), other);
  acceptStartedThread(registry, accepted, { prompt: "Inspect" });
  assert.strictEqual(registry.get(selectedThread(project)), other);
  assert.strictEqual(registry.get(draft), "New idea");
  registry.dispose();
});

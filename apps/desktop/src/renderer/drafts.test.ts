import { panelIds } from "./mosaic.ts";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, vi } from "vitest";
import { workspaceSaveFailed } from "./workspaceStorage.ts";
import {
  acceptStartedThread,
  initialPanels,
  openPanel,
  hidePanel,
  draftMessage,
  projectPanels,
  draftSetup,
  turnSettings,
  keepHiddenDraft,
  revealDraft,
} from "./drafts.ts";

const first = ThreadId.make(crypto.randomUUID());
const second = ThreadId.make(crypto.randomUUID());

function profile() {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
  vi.stubGlobal("window", { localStorage: storage });
  return storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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
const project = accepted.projectId;
const a = "draft:first";
const b = "draft:second";

it("opens the most recent three conversations and selects an open thread without duplicating it", () => {
  const third = ThreadId.make(crypto.randomUUID());
  const fourth = ThreadId.make(crypto.randomUUID());
  const state = initialPanels(project, [
    accepted,
    { ...accepted, id: second },
    { ...accepted, id: third },
    { ...accepted, id: fourth },
  ]);
  assert.strictEqual(state.active, fourth);
  assert.deepStrictEqual(panelIds(state.layout), [fourth, third, second]);
  const next = openPanel(state, second);
  assert.strictEqual(next.active, second);
  assert.strictEqual(next.layout, state.layout);
});

it("keeps unsent drafts available after hiding a panel", () => {
  const state = openPanel(initialPanels(project, [accepted]), a);
  const hidden = hidePanel(state, a, true);
  assert.deepStrictEqual(hidden.hiddenDrafts, [a]);
  assert.strictEqual(hidden.active, first);
  const restored = openPanel(hidden, a);
  assert.deepStrictEqual(restored.hiddenDrafts, []);
  assert.strictEqual(restored.active, a);
});

it("replaces only the matching draft when worktrees start out of order", () => {
  const registry = makeRegistry();
  const atom = projectPanels(project);
  const settings = { model: "selected", mode: "acceptEdits" as const };
  const initial = initialPanels(project, []);
  const state = openPanel(openPanel(initial, a), b);
  registry.set(atom, state);
  registry.set(draftMessage(a), "Inspect");
  registry.set(draftMessage(b), "Build");
  registry.set(draftSetup(a), { provider: "codex", settings });
  acceptStartedThread(registry, b, { ...accepted, id: second }, { prompt: "Build" });
  assert.strictEqual(registry.get(atom)?.active, second);
  assert.strictEqual(registry.get(draftMessage(a)), "Inspect");
  assert.isUndefined(registry.get(draftMessage(b)));
  acceptStartedThread(registry, a, accepted, { prompt: "Inspect", ...settings });
  assert.strictEqual(registry.get(atom)?.active, second);
  assert.deepStrictEqual(panelIds(registry.get(atom)!.layout), [initial.active, first, second]);
  assert.deepStrictEqual(registry.get(turnSettings(first)), settings);
  assert.isUndefined(registry.get(turnSettings(second)));
  assert.isUndefined(registry.get(draftMessage(a)));
  registry.dispose();
});

it("keeps a hidden reply and its options on restart and forgets sent or cleared text", () => {
  profile();
  const draft = "draft:game:idea";
  const settings = { model: "selected", effort: "high" as const };
  const registry = makeRegistry();
  registry.set(projectPanels(project), openPanel(initialPanels(project, []), draft));
  registry.set(draftSetup(draft), { provider: "codex", settings });
  registry.set(draftMessage(draft), "Start here");
  acceptStartedThread(registry, draft, accepted, { prompt: "Start here" });
  registry.set(draftMessage(first), "  check\nthis  ");
  registry.set(draftMessage(second), "discard");
  registry.set(draftMessage(second), undefined);
  registry.set(
    projectPanels(project),
    hidePanel(registry.get(projectPanels(project))!, first, false),
  );
  registry.dispose();

  const reopened = makeRegistry();
  assert.isFalse(panelIds(initialPanels(project, [accepted]).layout).includes(first));
  assert.strictEqual(reopened.get(draftMessage(first)), "  check\nthis  ");
  assert.deepStrictEqual(reopened.get(turnSettings(first)), settings);
  assert.isUndefined(reopened.get(draftMessage(draft)));
  assert.isUndefined(reopened.get(draftSetup(draft)));
  assert.isUndefined(reopened.get(draftMessage(second)));
  reopened.dispose();
});

it("prunes stale threads, duplicate panels and drafts belonging to another project", () => {
  profile();
  const draft = "draft:game:note";
  const other = ProjectId.make("elsewhere");
  const registry = makeRegistry();
  registry.set(projectPanels(project), {
    layout: {
      axis: "y",
      first: second,
      second: { axis: "x", first, second: first, ratio: 0.6 },
      ratio: 0.4,
    },
    active: second,
    focused: true,
    hiddenDrafts: [draft, draft, "draft:elsewhere:note"],
  });
  registry.dispose();
  assert.deepStrictEqual(initialPanels(project, [accepted]), {
    layout: first,
    active: first,
    focused: false,
    hiddenDrafts: [draft],
  });
  assert.deepStrictEqual(initialPanels(other, []).hiddenDrafts, []);
});

it("falls back to recent threads when the saved split ratio is invalid", () => {
  profile();
  const registry = makeRegistry();
  registry.set(projectPanels(project), {
    layout: { axis: "x", first, second, ratio: 2 },
    active: first,
    focused: true,
    hiddenDrafts: [],
  });
  registry.dispose();
  const restored = initialPanels(project, [accepted, { ...accepted, id: second }]);
  assert.deepStrictEqual(panelIds(restored.layout), [second, first]);
  assert.isFalse(restored.focused);
});

it("keeps a draft editable in memory after a storage failure", async () => {
  const storage = profile();
  const registry = makeRegistry();
  const draft = draftMessage(first);
  registry.set(draft, "old");
  vi.spyOn(storage, "setItem").mockImplementationOnce(() => {
    throw new Error("Quota exceeded");
  });
  registry.set(draft, "new");
  await Promise.resolve();
  assert.isTrue(registry.get(workspaceSaveFailed));
  assert.strictEqual(registry.get(draft), "new");
  registry.set(draft, "saved");
  assert.isFalse(registry.get(workspaceSaveFailed));
  registry.dispose();
  const next = makeRegistry();
  assert.strictEqual(next.get(draft), "saved");
  next.dispose();
});

it("keeps an empty draft listed when its panel hides while dictated text is on the way", () => {
  profile();
  const registry = AtomRegistry.make();
  const id = `draft:${project}:waiting` as const;
  registry.set(draftSetup(id), { provider: "codex" });
  assert.isTrue(keepHiddenDraft(registry, id, true));
  assert.deepStrictEqual(registry.get(draftSetup(id)), { provider: "codex" });
  assert.isFalse(keepHiddenDraft(registry, id, false));
  assert.strictEqual(registry.get(draftSetup(id)), undefined);
  registry.set(draftMessage(id), "unsent");
  assert.isTrue(keepHiddenDraft(registry, id, false));
});

it("lists a draft that neither a panel nor the drafts list holds any more", () => {
  profile();
  const registry = AtomRegistry.make();
  const id = `draft:${project}:late` as const;
  const shown = `draft:${project}:shown` as const;
  registry.set(projectPanels(project), {
    layout: { axis: "x", first: first, second: shown, ratio: 0.5 },
    active: first,
    focused: false,
    hiddenDrafts: [],
  });
  revealDraft(registry, shown);
  revealDraft(registry, id);
  revealDraft(registry, id);
  assert.deepStrictEqual(registry.get(projectPanels(project))?.hiddenDrafts, [id]);
});

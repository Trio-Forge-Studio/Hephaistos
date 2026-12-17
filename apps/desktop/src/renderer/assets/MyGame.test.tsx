import { ProjectId, type Project, type Thread, ThreadId } from "@rofoundry/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectMap } from "./ProjectMap.tsx";
import { MyGame } from "./MyGame.tsx";

const state = vi.hoisted(() => ({
  selected: "project",
  threads: vi.fn(),
  review: vi.fn(),
  gameMap: vi.fn(),
}));

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtom: () => [state.selected, vi.fn()],
}));

vi.mock("../atoms.ts", () => ({
  threadsAtom: (id: ProjectId) => Atom.make(state.threads(id)),
  reviewAtom: (id: ThreadId) => Atom.make(state.review(id)),
  runtime: { atom: (value: unknown) => Atom.make(value) },
  Session: {
    use: (fn: (value: { client: { gameMap: typeof state.gameMap } }) => unknown) =>
      fn({ client: { gameMap: state.gameMap } }),
  },
}));

vi.mock("./useAssets.ts", () => ({ useAssets: () => ({ assets: [], loading: false, error: "" }) }));

const project: Project = {
  id: ProjectId.make("game"),
  name: "My Roblox game",
  folder: "project",
  icon: { kind: "automatic" },
  defaultModel: null,
  defaultProvider: null,
  defaultEffort: null,
  createdAt: "",
};
const thread: Thread = {
  id: ThreadId.make(crypto.randomUUID()),
  projectId: project.id,
  title: "Inventory work",
  branch: "inventory",
  folder: "worktree",
  baseCommit: "a".repeat(40),
  defaultModel: null,
  createdAt: "",
  provider: "codex",
};

beforeEach(() => {
  vi.clearAllMocks();
  state.selected = "project";
  state.threads.mockReturnValue(AsyncResult.success([]));
  state.review.mockReturnValue(
    AsyncResult.success({
      history: [{ target: "staging", version: 3 }],
      pending: { evidence: [] },
    }),
  );
  state.gameMap.mockReturnValue(
    AsyncResult.success({ features: [], links: [], incomplete: false }),
  );
});

it("shows the project library without requesting the map", () => {
  const html = renderToStaticMarkup(<MyGame project={project} />);

  expect(state.gameMap).not.toHaveBeenCalled();
  expect(html).not.toContain("Game map");
  expect(html).toContain(project.name);
  expect(html).toContain("0 saved");
  expect(html).toContain("Analytics");
  expect(html).toContain("Planned");
});

it("shows the empty project map separately from the library", () => {
  const html = renderToStaticMarkup(<ProjectMap project={project} />);
  expect(state.gameMap).toHaveBeenCalledWith({ projectId: project.id });
  expect(html).toContain("No features on the map yet");
  expect(html).not.toContain("Source tags");
  expect(html).not.toContain("Project assets");
});

it("shows the chosen thread's features and warns about incomplete maps", () => {
  state.selected = thread.id;
  state.threads.mockReturnValue(AsyncResult.success([thread]));
  state.gameMap.mockReturnValue(
    AsyncResult.success({
      features: [{ id: "inventory", group: "Equipment", name: "Backpack", description: "" }],
      links: [],
      incomplete: true,
    }),
  );

  const html = renderToStaticMarkup(<ProjectMap project={project} />);

  expect(state.gameMap).toHaveBeenCalledWith({ projectId: project.id, threadId: thread.id });
  expect(html).toContain('aria-label="Equipment"');
  expect(html).toContain('aria-label="Backpack"');
  expect(html).toContain("Some features may be missing.");
  expect(html).not.toContain("Publishing");
});

it("reviews the first thread until a worktree is chosen on the map", () => {
  const other = { ...thread, id: ThreadId.make(crypto.randomUUID()), title: "Building" };
  state.threads.mockReturnValue(AsyncResult.success([thread, other]));
  expect(renderToStaticMarkup(<MyGame project={project} />)).toContain(thread.title);
  state.selected = other.id;
  const html = renderToStaticMarkup(<MyGame project={project} />);
  expect(html).toContain(other.title);
  expect(state.review).toHaveBeenLastCalledWith(other.id);
  expect(state.gameMap).not.toHaveBeenCalled();
  expect(html).toContain("Staging v3");
  expect(html).toContain("No pending review evidence");
});

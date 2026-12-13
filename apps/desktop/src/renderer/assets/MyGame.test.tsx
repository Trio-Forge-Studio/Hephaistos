import { ProjectId, type Project, type Thread, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { MyGame } from "./MyGame.tsx";

const state = vi.hoisted(() => ({
  selected: "project",
  threads: vi.fn(),
  review: vi.fn(),
  gameMap: vi.fn(),
}));

vi.mock("@effect/atom-react", () => ({
  useAtom: () => [state.selected, vi.fn()],
  useAtomValue: (value: unknown) => value,
  useAtomRefresh: () => vi.fn(),
}));

vi.mock("../atoms.ts", () => ({
  threadsAtom: state.threads,
  reviewAtom: state.review,
  runtime: { atom: (value: unknown) => value },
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
    AsyncResult.success({ systems: [], dependencies: [], incomplete: false }),
  );
});

it("shows the requested project's empty map and actual library status", () => {
  const html = renderToStaticMarkup(<MyGame project={project} />);

  expect(state.gameMap).toHaveBeenCalledWith({ projectId: project.id });
  expect(html).toContain(project.name);
  expect(html).toContain("No game map tags in this checkout");
  expect(html).toContain("0 saved");
  expect(html).toContain("Analytics");
  expect(html).toContain("Planned");
});

it("requests the chosen worktree and shows unresolved edges with local references", () => {
  state.selected = thread.id;
  state.threads.mockReturnValue(AsyncResult.success([thread]));
  state.gameMap.mockReturnValue(
    AsyncResult.success({
      systems: [{ id: "inventory", name: "Inventory", sources: [{ path: "src/bag.ts", line: 2 }] }],
      dependencies: [
        { from: "inventory", to: "saves", sources: [{ path: "src/bag.ts", line: 4 }] },
      ],
      incomplete: true,
    }),
  );

  const html = renderToStaticMarkup(<MyGame project={project} />);

  expect(state.gameMap).toHaveBeenCalledWith({ projectId: project.id, threadId: thread.id });
  expect(html).toContain("<code>src/bag.ts:2</code>");
  expect(html).toContain("<code>src/bag.ts:4</code>");
  expect(html).toContain("<code>saves</code> (missing)");
  expect(html).toContain("The map may be incomplete");
  expect(html).toContain("Staging v3");
  expect(html).toContain("No pending review evidence");
});

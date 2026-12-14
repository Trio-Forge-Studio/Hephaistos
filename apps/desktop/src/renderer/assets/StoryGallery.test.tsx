import { ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import StoryGallery from "./StoryGallery.tsx";

const listStories = vi.hoisted(() => vi.fn());
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (value: unknown) => value,
  useAtomRefresh: () => vi.fn(),
}));
vi.mock("../atoms.ts", () => ({
  runtime: { atom: (value: unknown) => value },
  Session: {
    use: (fn: (value: { client: { listStories: typeof listStories } }) => unknown) =>
      fn({ client: { listStories } }),
  },
}));

const threadId = ThreadId.make(crypto.randomUUID());

function render(query: string, layout: "grid" | "list" = "grid") {
  return renderToStaticMarkup(
    <StoryGallery
      threadId={threadId}
      layout={layout}
      query={query}
      onClear={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
}

it("keeps stories with matching names distinct and searches the selected worktree by path", () => {
  listStories.mockReturnValue(
    AsyncResult.success(["src/client/Hud.story.tsx", "tests/Hud.story.luau"]),
  );
  const grid = render(" HUD ");
  expect(listStories).toHaveBeenCalledWith({ threadId });
  expect(grid).toContain('aria-label="Open story tests/Hud.story.luau"');
  expect(grid).toContain('aria-label="Open story src/client/Hud.story.tsx"');
  const list = render("src/CLIENT", "list");
  expect(list).toContain('aria-label="Open story src/client/Hud.story.tsx"');
  expect(list).not.toContain("tests/Hud.story.luau");
  expect(render("missing")).toContain("No matching UI previews");
  expect(render("missing")).toContain("Clear search");
});

it("shows a simple empty state even with a search carried over from another category", () => {
  listStories.mockReturnValue(AsyncResult.success([]));
  for (const query of ["", "hud"]) {
    const html = render(query);
    expect(html).toContain("No UI available to preview");
    expect(html).not.toMatch(/Vide|UI Labs|story|stories|Clear search/);
  }
});

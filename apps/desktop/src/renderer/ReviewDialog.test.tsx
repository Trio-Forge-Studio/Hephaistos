import { ProjectId, type Publication, type Review, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi, onTestFinished } from "vitest";
import ReviewDialog from "./ReviewDialog.tsx";
import { ReviewFilm } from "./ReviewDetails.tsx";
import * as atoms from "./atoms.ts";

vi.mock("./Dialogs.tsx", () => ({
  Modal: ({ children }: { children: ReactNode }) => children,
}));

const threadId = ThreadId.make(crypto.randomUUID());
const film = {
  durationMs: 2500,
  frames: 9,
  player: 2,
  width: 640,
  height: 360,
  sha256: "b".repeat(64),
};
const staged: Publication = {
  id: crypto.randomUUID(),
  projectId: "game",
  threadId,
  commit: "a".repeat(40),
  artifactSha256: "b".repeat(64),
  target: "staging",
  acceptedBy: "tester",
  acceptedAt: "2026-02-01T10:00:00Z",
  version: 18,
  universeId: "1000",
  placeId: "1111",
  stagedId: null,
};

function render(last: Publication, pending: Review | null = null) {
  return renderToStaticMarkup(
    <ReviewDialog
      threadId={threadId}
      dismiss={() => {}}
      status={{ last, pending, history: [last] }}
    />,
  );
}

it("offers promotion only in the thread with the latest unpromoted build", () => {
  const html = render(staged);
  expect(html).toContain(staged.commit);
  expect(html).toContain("Staging v18");
  expect(html).toContain("Accepted by tester");
  expect(html).toContain("Universe 1000 · Place 1111");
  const disabled = /<button[^>]*disabled[^>]*>Promote to live/;
  expect(html).toContain("Promote to live");
  expect(html).not.toMatch(disabled);
  expect(render({ ...staged, threadId: crypto.randomUUID() })).toMatch(disabled);
  expect(render({ ...staged, artifactSha256: null })).toMatch(disabled);
  expect(render({ ...staged, target: "live", stagedId: staged.id })).toMatch(disabled);
});

it("reviews a live build with its diff, verdict, reasons and on-demand captures", () => {
  const html = render(staged, {
    threadId,
    projectId: ProjectId.make(staged.projectId),
    requestId: crypto.randomUUID(),
    stagedId: staged.id,
    stagingVersion: staged.version,
    target: "live",
    commit: staged.commit,
    diff: "+new lobby",
    universeId: "2000",
    placeId: "2222",
    evidence: [
      {
        round: crypto.randomUUID(),
        verdict: "FAIL",
        scenario: "boot",
        reasons: [{ code: "MISSING", message: "No spawn point" }],
        screenshots: ["Lobby"],
        recordedAt: staged.acceptedAt,
      },
      {
        round: crypto.randomUUID(),
        verdict: "PASS",
        scenario: "duo",
        players: 2,
        film,
        reasons: [],
        screenshots: ["p1-counters", "p2-counters"],
        recordedAt: staged.acceptedAt,
      },
    ],
  });
  expect(html).toContain("Promoting staging v18");
  expect(html).toContain("Confirm live");
  expect(html).toContain("Leave blank to reuse the saved key");
  expect(html).toContain("+new lobby");
  expect(html).toContain("FAIL");
  expect(html).toContain("No spawn point");
  expect(html).toContain("Lobby");
  expect(html).toContain("2 players");
  expect(html).toContain("Player 1 · counters");
  expect(html).toContain("Player 2 · counters");
  expect(html).toContain("Film · Player 2 · 2.5 s");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<video");
  expect(html).not.toContain("Download MP4");
});

it("plays and downloads the same local film for the selected round", () => {
  const round = crypto.randomUUID();
  const source = vi
    .spyOn(atoms, "reviewFilmAtom")
    .mockReturnValue(Atom.make(AsyncResult.success("blob:local")));
  onTestFinished(() => source.mockRestore());
  const html = renderToStaticMarkup(
    <ReviewFilm
      threadId={threadId}
      commit={staged.commit}
      round={round}
      scenario="duo"
      film={film}
    />,
  );
  expect(source).toHaveBeenCalledWith({ threadId, commit: staged.commit, round });
  expect(html).toContain('aria-label="duo film, player 2"');
  expect(html).toContain("controls");
  expect(html).toContain('src="blob:local"');
  expect(html).toContain('href="blob:local"');
  expect(html).toContain('download="duo-p2-' + round + '.mp4"');
  expect(html).toContain("640 × 360 · 9 captured frames");
  expect(html).not.toContain("autoplay");
});

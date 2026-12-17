import { ThreadId } from "@rofoundry/contracts";
import { expect, it } from "vitest";
import { badgeLabel, createBadge } from "./alerts.ts";

const first = ThreadId.make(crypto.randomUUID());
const second = ThreadId.make(crypto.randomUUID());

it("counts each background thread once", () => {
  const badge = createBadge();
  expect(badge.alert({ threadId: first, kind: "done" }, false)).toEqual({
    count: 1,
    attention: false,
  });
  expect(badge.alert({ threadId: first, kind: "failed" }, false)?.count).toBe(1);
  expect(badge.alert({ threadId: second, kind: "done" }, false)?.count).toBe(2);
});

it("ignores focused alerts even when approval is needed", () => {
  const badge = createBadge();
  expect(badge.alert({ threadId: first, kind: "waiting" }, true)).toBeUndefined();
  expect(badge.alert({ threadId: second, kind: "done" }, false)?.count).toBe(1);
});

it("requests attention even for an already counted thread", () => {
  const badge = createBadge();
  badge.alert({ threadId: first, kind: "done" }, false);
  expect(badge.alert({ threadId: first, kind: "waiting" }, false)).toEqual({
    count: 1,
    attention: true,
  });
});

it("clears the count and attention on focus", () => {
  const badge = createBadge();
  badge.alert({ threadId: first, kind: "waiting" }, false);
  expect(badge.clear()).toEqual({ count: 0, attention: false });
  expect(badge.alert({ threadId: second, kind: "done" }, false)?.count).toBe(1);
});

it("caps the displayed label above nine", () => {
  expect(badgeLabel(9)).toBe("9");
  expect(badgeLabel(10)).toBe("9+");
  expect(badgeLabel(12)).toBe("9+");
});

import { expect, it } from "@rbxts/jest-globals";
import { text } from "./text";

it("labels the press button", () => {
	expect(text("press")).toBe("Add one");
});

it("shows the count, including zero", () => {
	expect(text("count", { count: 0 })).toBe("Count 0");
	expect(text("count", { count: 12 })).toBe("Count 12");
});

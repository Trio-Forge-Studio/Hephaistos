import { expect, it } from "@rbxts/jest-globals";
import { apply, initialState } from "./state";

it("starts at zero", () => {
	expect(initialState().count).toBe(0);
});

it("adds one for each press", () => {
	const once = apply(initialState(), { type: "press" });
	const twice = apply(once, { type: "press" });
	expect(once.count).toBe(1);
	expect(twice.count).toBe(2);
});

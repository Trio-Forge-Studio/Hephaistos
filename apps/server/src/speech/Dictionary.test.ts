import { describe, expect, it } from "vitest";
import { BASE_WORDS, correctSpelling, vocabularyFor } from "./Dictionary.ts";

const fix = (text: string, userWords: readonly string[] = []) =>
  correctSpelling(text, vocabularyFor(userWords));

describe("vocabularyFor", () => {
  it("puts the user's words first and keeps their spelling of a base word", () => {
    const vocabulary = vocabularyFor(["coin shop", "ROJO", "Coin Shop", " "]);
    expect(vocabulary.slice(0, 2)).toEqual(["coin shop", "ROJO"]);
    expect(vocabulary).not.toContain("Rojo");
    expect(vocabulary.slice(2)).toEqual(BASE_WORDS.filter((word) => word !== "Rojo"));
  });

  it("lists every base word once", () => {
    expect(vocabularyFor([])).toEqual(BASE_WORDS);
  });
});

describe("correctSpelling", () => {
  it("rewrites the spellings of rbx-forge to the dictionary spelling", () => {
    for (const heard of ["RBXForge", "rbx forge", "RBX Forge", "RBX-Forge", "rbxforge"])
      expect(fix(`Restart ${heard} now.`)).toBe("Restart rbx-forge now.");
  });

  it("keeps the punctuation around a rewritten word", () => {
    expect(fix(`Sync it with "rojo", then (RBX Forge)!`)).toBe(
      `Sync it with "Rojo", then (rbx-forge)!`,
    );
  });

  it("capitalizes a rewrite only where the sentence starts", () => {
    expect(fix("RBX Forge crashed. Restart RBX Forge? Rbx forge is back.")).toBe(
      "Rbx-forge crashed. Restart rbx-forge? Rbx-forge is back.",
    );
  });

  it("keeps a plural or possessive ending", () => {
    expect(fix("Roblox’s datastores and the cframes of RBX Forge's parts")).toBe(
      "Roblox’s DataStores and the CFrames of rbx-forge's parts",
    );
  });

  it("never joins words across punctuation", () => {
    expect(fix("Call it rbx, forge, or anvil.")).toBe("Call it rbx, forge, or anvil.");
  });

  it("leaves paths and identifiers alone", () => {
    const text = "Open src/rojo.json, rojo_config and default.project.json.";
    expect(fix(text)).toBe(text);
  });

  it("splits a glued base word but never a user word", () => {
    expect(fix("Sync the place withrojo.")).toBe("Sync the place with Rojo.");
    expect(fix("I went online.", ["Line"])).toBe("I went online.");
  });

  it("leaves a lowercase word alone when the user's entry only capitalizes it", () => {
    expect(fix("She rents a studio apartment.", ["Studio"])).toBe("She rents a studio apartment.");
    expect(fix("Open the studio ui.", ["Studio UI"])).toBe("Open the Studio UI.");
    expect(fix("Install the roblox tooling.")).toBe("Install the Roblox tooling.");
  });

  it("prefers the user's spelling of a base word", () => {
    expect(fix("Restart rbx-forge.", ["RBX Forge"])).toBe("Restart RBX Forge.");
  });

  it("reads the word before an insertion to join a spaced term", () => {
    const words = vocabularyFor([]);
    expect(correctSpelling("replicated storage", words, "Move the coins to ")).toBe(
      "ReplicatedStorage",
    );
    expect(correctSpelling("replicated storage", words, "")).toBe("replicated storage");
    expect(correctSpelling("replicated storage", words, "Keep it in the ")).toBe(
      "replicated storage",
    );
    expect(correctSpelling("Replicated storage", words, "Done.\n")).toBe("Replicated storage");
    expect(correctSpelling("to replicated storage", words, "Move it ")).toBe(
      "to ReplicatedStorage",
    );
    expect(correctSpelling("in", words, "Put the luau ")).toBe("in");
  });

  it("returns text without words unchanged", () => {
    expect(fix("")).toBe("");
    expect(fix("  ... 42 !  ")).toBe("  ... 42 !  ");
  });
});

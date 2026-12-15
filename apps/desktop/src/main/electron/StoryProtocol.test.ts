import { describe, expect, it } from "vitest";
import { storyResource as resolveResource } from "./StoryProtocol.ts";

const storyResource = (url: string) => resolveResource(url, "rur");
const id = "hephaistos-story-a03d7dc5-d3d8-4679-873f-8ffcc8261060-jAi7CE";
const base = "story://local/" + id + "/";

describe("story resources", () => {
  it("only loads executable scripts from bundled RUR", () => {
    expect(storyResource("story://local/host.js")).toMatchObject({
      script: expect.stringMatching(/host\.js$/),
    });
    expect(storyResource("story://local/rur-web.js")).toMatchObject({
      script: expect.stringMatching(/rur-web\.js$/),
    });
    expect(storyResource(base + "host.js")).toBeUndefined();
    expect(storyResource(base + "rur-web.js")).toBeUndefined();
  });

  it("asks the server only for the manifest and compressed parts of a bundle", () => {
    for (const file of ["bundle.json", "bundle.12.gz.wasm", "rur-web.gz.wasm"])
      expect(storyResource(base + file)).toEqual({ bundle: id, file });
    for (const file of [
      "../bundle.json",
      "%2e%2e%2fbundle.json",
      "private.json",
      "src/bundle.json",
    ])
      expect(storyResource(base + file)).toBeUndefined();
    expect(storyResource("story://other/" + id + "/bundle.json")).toBeUndefined();
  });
});

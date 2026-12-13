import { expect, it } from "vitest";

import { decodePng } from "./ImagePng.ts";

it("decodes successive RGBA rows with None, Sub, Up, Average and Paeth filters", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAAFCAYAAABvsz2cAAAACklEQVR4nGNgZGJmYWVj19KPIAAAAApJREFU52AEMUCACSbCDCzO3gMAAAALSURBVBMBCTGCaAAOKQCd8+iBRwAAAABJRU5ErkJggg==",
    "base64",
  );
  expect(decodePng(png)).toEqual({
    width: 2,
    height: 5,
    pixels: new Uint8Array([
      1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 6, 7, 8, 2, 4, 6, 8, 10, 12, 14, 16, 2, 4, 6, 8, 10,
      12, 14, 16, 4, 5, 8, 9, 14, 16, 18, 20,
    ]),
  });
});

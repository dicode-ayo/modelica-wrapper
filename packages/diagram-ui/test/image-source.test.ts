import { describe, expect, it } from "vitest";

import {
  readImageSource,
  stripDataUrlPrefix,
} from "../src/shape-prompt/image-source.js";

/** The first bytes of a PNG file: enough for the signature sniff. */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("stripDataUrlPrefix", () => {
  it("drops the data-URL header, leaving the bare base64", () => {
    expect(stripDataUrlPrefix("data:image/png;base64,iVBORw0KGgo")).toBe(
      "iVBORw0KGgo",
    );
    expect(stripDataUrlPrefix("data:;base64,AAAA")).toBe("AAAA");
  });

  it("leaves a payload that has no header as it is", () => {
    expect(stripDataUrlPrefix("iVBORw0KGgo")).toBe("iVBORw0KGgo");
  });
});

describe("readImageSource", () => {
  it("reads an image file as bare base64", async () => {
    const source = await readImageSource(
      new Blob([PNG_BYTES], { type: "image/png" }),
    );
    expect(source).toBe(Buffer.from(PNG_BYTES).toString("base64"));
    expect(source.startsWith("data:")).toBe(false);
  });

  it("rejects a file the bitmap renderers can't draw", async () => {
    await expect(
      readImageSource(new Blob(["plain text"], { type: "text/plain" })),
    ).rejects.toThrow(/not a supported image/i);
  });
});

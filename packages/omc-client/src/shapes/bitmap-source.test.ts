import { describe, expect, it } from "vitest";

import { bitmapSourceUrl } from "./bitmap-source.js";

describe("bitmapSourceUrl", () => {
  it.each([
    ["iVBORw0KGgoAAAA", "image/png"],
    ["/9j/4AAQSkZJRg", "image/jpeg"],
    ["R0lGODlhAQABAAAA", "image/gif"],
    ["UklGRiQAAABXRUJQ", "image/webp"],
    ["Qk02AAAAAAAAADYA", "image/bmp"],
    ["PHN2ZyB4bWxucz0i", "image/svg+xml"],
    ["PD94bWwgdmVyc2lv", "image/svg+xml"],
  ])("wraps bare base64 %s as a %s data URL", (raw, type) => {
    expect(bitmapSourceUrl({ imageSource: raw })).toBe(
      `data:${type};base64,${raw}`,
    );
  });

  it("passes a data URL through untouched", () => {
    const url = "data:image/png;base64,iVBORw0KGgo";
    expect(bitmapSourceUrl({ imageSource: url })).toBe(url);
  });

  it("passes an unrecognised payload through as-is", () => {
    expect(bitmapSourceUrl({ imageSource: "AAAA" })).toBe("AAAA");
  });

  it("prefers imageSource over fileName, falling back when it is empty", () => {
    const fileName = "modelica://Pkg/Resources/a.png";
    expect(bitmapSourceUrl({ imageSource: "iVBORw0KGgo", fileName })).toMatch(
      /^data:image\/png/,
    );
    expect(bitmapSourceUrl({ imageSource: "", fileName })).toBe(fileName);
  });

  it("is undefined when the shape carries no source", () => {
    expect(bitmapSourceUrl({})).toBeUndefined();
    expect(bitmapSourceUrl({ fileName: "" })).toBeUndefined();
  });
});

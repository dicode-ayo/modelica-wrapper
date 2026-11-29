import { describe, expect, it } from "vitest";

import { bitmapSourceUrl } from "@dicode/omc-client/shapes";

import {
  buildExtentShape,
  buildPolyShape,
  DRAWN_BITMAP_PLACEHOLDER,
  DRAWN_SHAPE_LINE_COLOR,
  DRAWN_TEXT_PLACEHOLDER,
} from "../src/interaction/shape-build.js";
import { extentKindOf } from "../src/interaction/tools.js";

describe("buildExtentShape", () => {
  it("builds a rectangle / ellipse with a visible outline", () => {
    expect(
      buildExtentShape("rectangle", [
        [0, 0],
        [10, 10],
      ]),
    ).toEqual({
      kind: "rectangle",
      extent: [
        [0, 0],
        [10, 10],
      ],
      lineColor: DRAWN_SHAPE_LINE_COLOR,
    });
    expect(
      buildExtentShape("ellipse", [
        [0, 0],
        [10, 10],
      ]).kind,
    ).toBe("ellipse");
  });
});

describe("buildExtentShape for the content-bearing kinds", () => {
  const extent: [[number, number], [number, number]] = [
    [0, 0],
    [40, 10],
  ];

  it("arms text and bitmap as press-drag extent tools", () => {
    expect(extentKindOf("text")).toBe("text");
    expect(extentKindOf("bitmap")).toBe("bitmap");
  });

  it("previews a Text with a visible placeholder string", () => {
    expect(buildExtentShape("text", extent)).toEqual({
      kind: "text",
      extent,
      textString: DRAWN_TEXT_PLACEHOLDER,
      textColor: DRAWN_SHAPE_LINE_COLOR,
    });
  });

  it("previews a Bitmap with a placeholder the renderers can draw", () => {
    const bitmap = buildExtentShape("bitmap", extent);
    expect(bitmap).toEqual({
      kind: "bitmap",
      extent,
      imageSource: DRAWN_BITMAP_PLACEHOLDER,
    });
    expect(bitmapSourceUrl({ imageSource: DRAWN_BITMAP_PLACEHOLDER })).toMatch(
      /^data:image\/svg\+xml;base64,/,
    );
  });
});

describe("buildPolyShape", () => {
  it("builds an open line carrying its vertices and outline color", () => {
    expect(
      buildPolyShape("line", [
        [0, 0],
        [10, 0],
        [10, 10],
      ]),
    ).toEqual({
      kind: "line",
      points: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      color: DRAWN_SHAPE_LINE_COLOR,
    });
  });

  it("builds a polygon with the distinct vertices and a line color", () => {
    const poly = buildPolyShape("polygon", [
      [0, 0],
      [10, 0],
      [5, 10],
    ]);
    expect(poly.kind).toBe("polygon");
    expect(poly).toEqual({
      kind: "polygon",
      points: [
        [0, 0],
        [10, 0],
        [5, 10],
      ],
      lineColor: DRAWN_SHAPE_LINE_COLOR,
    });
  });
});

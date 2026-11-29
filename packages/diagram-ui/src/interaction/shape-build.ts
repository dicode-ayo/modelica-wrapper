import type { Color, Extent, Point, Shape } from "@dicode/omc-client";

import type { ExtentKind, PolyKind } from "./tools.js";

/**
 * Constructs the `Shape` a draw tool commits. Geometry comes from the
 * gesture; everything else is the default a new primitive is born with.
 */

/** Outline colour a freshly-drawn primitive is created with. Modelica's own
 *  default is a transparent-black `lineColor`, which renders as nothing — a
 *  shape the user just drew has to be visible. */
export const DRAWN_SHAPE_LINE_COLOR: Color = [0, 0, 0];

/** The string a Text previews with while it is dragged out; the finalize
 *  prompt replaces it with what the user types. */
export const DRAWN_TEXT_PLACEHOLDER = "Text";

/** Raw base64 of an image-frame glyph a Bitmap previews with while it is
 *  dragged out, so the drag shows the real `<om-bitmap>`. Never persisted: the
 *  finalize step replaces it with the picked image, or drops the draft. */
export const DRAWN_BITMAP_PLACEHOLDER = btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" ' +
    'viewBox="0 0 24 24" fill="none" stroke="#808080" stroke-width="1.5" ' +
    'stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="3" y="3" width="18" height="18" rx="2"/>' +
    '<circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
);

/** Build a default extent primitive for a freshly-drawn shape. */
export function buildExtentShape(kind: ExtentKind, extent: Extent): Shape {
  switch (kind) {
    case "rectangle":
      return { kind, extent, lineColor: DRAWN_SHAPE_LINE_COLOR };
    case "ellipse":
      return { kind, extent, lineColor: DRAWN_SHAPE_LINE_COLOR };
    case "text":
      return {
        kind,
        extent,
        textString: DRAWN_TEXT_PLACEHOLDER,
        textColor: DRAWN_SHAPE_LINE_COLOR,
      };
    case "bitmap":
      return { kind, extent, imageSource: DRAWN_BITMAP_PLACEHOLDER };
  }
}

/**
 * Build a default poly primitive for a freshly-drawn shape. A `line` stays
 * open; a `polygon` is closed by the renderer, so `points` carries only the
 * distinct vertices — no duplicated closing point.
 */
export function buildPolyShape(kind: PolyKind, points: Point[]): Shape {
  return kind === "line"
    ? { kind: "line", points, color: DRAWN_SHAPE_LINE_COLOR }
    : { kind: "polygon", points, lineColor: DRAWN_SHAPE_LINE_COLOR };
}

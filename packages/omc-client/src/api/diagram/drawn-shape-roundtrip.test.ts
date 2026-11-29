/**
 * A Text / Bitmap the diagram editor draws reaches the `.mo` file through
 * `shapeToRecord` (named args) and comes back through `decodeAnnotationShape`
 * after OMC re-emits the record positionally. `toPositional` stands in for
 * that OMC step — slotting each named arg into its §18.6 position and filling
 * the rest with the spec defaults — so the content the user typed or picked
 * is pinned across the whole write → read path without a live OMC.
 */

import { describe, expect, it } from "vitest";

import { parse, type Value } from "../../parse.js";
import type {
  BitmapShape,
  Shape,
  TextShape,
} from "../../_shared/diagramLayout.js";
import { shapeToRecord } from "./shape-serialize.js";
import { decodeAnnotationShape } from "./shapes.js";

const ident = (name: string): Value => ({ kind: "ident", name });
const num = (value: number): Value => ({ kind: "float", value });
const str = (value: string): Value => ({ kind: "string", value });
const list = (...items: Value[]): Value => ({ kind: "list", items });

const GRAPHIC_ITEM: readonly (readonly [string, Value])[] = [
  ["visible", { kind: "bool", value: true }],
  ["origin", list(num(0), num(0))],
  ["rotation", num(0)],
];

/** §18.6 positional order of each record, with the defaults OMC fills in. */
const POSITIONAL: Record<
  "Text" | "Bitmap",
  readonly (readonly [string, Value])[]
> = {
  Text: [
    ...GRAPHIC_ITEM,
    ["lineColor", list(num(0), num(0), num(0))],
    ["fillColor", list(num(0), num(0), num(0))],
    ["pattern", ident("LinePattern.Solid")],
    ["fillPattern", ident("FillPattern.None")],
    ["lineThickness", num(0.25)],
    ["extent", list()],
    ["textString", str("")],
    ["fontSize", num(0)],
    ["textColor", list(num(-1), num(-1), num(-1))],
    ["fontName", str("")],
    ["textStyle", list()],
    ["horizontalAlignment", ident("TextAlignment.Center")],
  ],
  Bitmap: [
    ...GRAPHIC_ITEM,
    ["extent", list()],
    ["fileName", str("")],
    ["imageSource", str("")],
  ],
};

function toPositional(record: string): Value {
  const v = parse(record);
  if (v.kind !== "call" || (v.name !== "Text" && v.name !== "Bitmap")) {
    throw new Error(`expected a Text / Bitmap record, got ${record}`);
  }
  const named = new Map<string, Value>();
  for (const arg of v.args) {
    if (arg.kind !== "kwarg") throw new Error("expected named args only");
    named.set(arg.name, arg.value);
  }
  return {
    kind: "call",
    name: v.name,
    args: POSITIONAL[v.name].map(
      ([name, fallback]) => named.get(name) ?? fallback,
    ),
  };
}

function roundTrip(shape: Shape): Shape {
  return decodeAnnotationShape(toPositional(shapeToRecord(shape)));
}

const EXTENT: TextShape["extent"] = [
  [-40, -10],
  [40, 10],
];

describe("a drawn Text / Bitmap across the write path", () => {
  it.each([
    ["a plain word", "Pump"],
    ["quotes and a backslash", 'say "hi" \\ bye'],
    ["a newline and a tab", "line 1\nline\t2"],
    ["a substitution token", "%name = %k"],
    ["non-ASCII", "Δp → 10 kPa"],
  ])("keeps a Text's string intact: %s", (_label, textString) => {
    const drawn: TextShape = {
      kind: "text",
      extent: EXTENT,
      textString,
      textColor: [0, 0, 0],
    };
    const back = roundTrip(drawn);
    expect(back.kind).toBe("text");
    if (back.kind !== "text") return;
    expect(back.textString).toBe(textString);
    expect(back.extent).toEqual(EXTENT);
    expect(back.textColor).toEqual([0, 0, 0]);
  });

  it("keeps a Bitmap's inline image intact", () => {
    // A 1×1 PNG, as `readImageSource` hands it over: bare base64.
    const imageSource =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9ZmTHc8AAAAASUVORK5CYII=";
    const drawn: BitmapShape = { kind: "bitmap", extent: EXTENT, imageSource };
    const back = roundTrip(drawn);
    expect(back).toEqual({ kind: "bitmap", extent: EXTENT, imageSource });
  });
});

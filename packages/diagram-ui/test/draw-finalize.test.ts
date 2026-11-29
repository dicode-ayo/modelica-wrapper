import { describe, expect, it, vi } from "vitest";
import { shapeToRecord } from "@dicode/omc-client/api/diagram";
import { parse, type Shape } from "@dicode/omc-client";

import { buildExtentShape } from "../src/interaction/shape-build.js";
import {
  finalizeDrawnShape,
  needsFinalize,
  type DrawFinalizePrompt,
} from "../src/shape-prompt/draw-finalize.js";

const EXTENT: [[number, number], [number, number]] = [
  [-20, -10],
  [20, 10],
];

function answering(answer: string | null): DrawFinalizePrompt & {
  requestText: ReturnType<typeof vi.fn>;
  requestImage: ReturnType<typeof vi.fn>;
} {
  return {
    requestText: vi.fn(() => Promise.resolve(answer)),
    requestImage: vi.fn(() => Promise.resolve(answer)),
  };
}

/** The named args a serialized record carries, as parsed values. */
function namedArgs(shape: Shape): Map<string, unknown> {
  const v = parse(shapeToRecord(shape));
  if (v.kind !== "call") throw new Error(`expected a record, got ${v.kind}`);
  return new Map(
    v.args.flatMap((a) => (a.kind === "kwarg" ? [[a.name, a.value]] : [])),
  );
}

describe("needsFinalize", () => {
  it("holds back only the kinds whose content the drag can't supply", () => {
    expect(needsFinalize(buildExtentShape("text", EXTENT))).toBe(true);
    expect(needsFinalize(buildExtentShape("bitmap", EXTENT))).toBe(true);
    expect(needsFinalize(buildExtentShape("rectangle", EXTENT))).toBe(false);
    expect(needsFinalize(buildExtentShape("ellipse", EXTENT))).toBe(false);
  });
});

describe("finalizeDrawnShape", () => {
  it("sets a Text's textString to the typed string, as a string literal", async () => {
    const prompt = answering('Pump "A"');
    const text = await finalizeDrawnShape(
      buildExtentShape("text", EXTENT),
      prompt,
    );
    expect(prompt.requestImage).not.toHaveBeenCalled();
    expect(text).toMatchObject({ kind: "text", textString: 'Pump "A"' });
    if (!text) return;
    expect(namedArgs(text).get("textString")).toEqual({
      kind: "string",
      value: 'Pump "A"',
    });
  });

  it("sets a Bitmap's imageSource to the picked image, leaving fileName unset", async () => {
    const prompt = answering("iVBORw0KGgo");
    const bitmap = await finalizeDrawnShape(
      buildExtentShape("bitmap", EXTENT),
      prompt,
    );
    expect(prompt.requestText).not.toHaveBeenCalled();
    expect(bitmap).toEqual({
      kind: "bitmap",
      extent: EXTENT,
      imageSource: "iVBORw0KGgo",
    });
    if (!bitmap) return;
    const args = namedArgs(bitmap);
    expect(args.get("imageSource")).toEqual({
      kind: "string",
      value: "iVBORw0KGgo",
    });
    expect(args.has("fileName")).toBe(false);
  });

  it.each([
    ["dismissed", null],
    ["answered empty", ""],
  ])("drops the draft when the prompt is %s", async (_label, answer) => {
    const prompt = answering(answer);
    expect(
      await finalizeDrawnShape(buildExtentShape("text", EXTENT), prompt),
    ).toBeNull();
    expect(
      await finalizeDrawnShape(buildExtentShape("bitmap", EXTENT), prompt),
    ).toBeNull();
  });

  it("passes a shape that needs nothing through without prompting", async () => {
    const prompt = answering("unused");
    const rect = buildExtentShape("rectangle", EXTENT);
    expect(await finalizeDrawnShape(rect, prompt)).toBe(rect);
    expect(prompt.requestText).not.toHaveBeenCalled();
    expect(prompt.requestImage).not.toHaveBeenCalled();
  });
});

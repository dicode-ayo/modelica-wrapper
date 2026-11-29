import { describe, expect, it } from "vitest";
import type { DiagramLayout, Shape } from "@dicode/omc-client";

import type { OmGraphicalLayout } from "../src/graphical-layout/graphical-layout.component.js";
import { mountLayout, sceneCanvas } from "./harness/interaction-fixtures.js";
import { emptyLayout } from "./harness/layout-fixtures.js";

/**
 * A drawn Text / Bitmap persists only once `<om-shape-prompt>` is answered.
 * The prompt's dialog can't open under happy-dom (its `wa-button`s crash on
 * connect), so each test answers it by replacing the request on the mounted
 * instance; the dialog itself is driven in `e2e/draw-tools.spec.ts`.
 */

const INHERITED: Shape = {
  kind: "rectangle",
  extent: [
    [-100, -100],
    [100, 100],
  ],
  lineColor: [0, 0, 255],
};

/** A class whose only graphics come from its base class. */
function inheritingLayout(): DiagramLayout {
  return {
    ...emptyLayout(),
    className: "Demo",
    diagramLayers: [{ from: "Base", shapes: [INHERITED] }],
  };
}

interface Ask {
  mode: "text" | "image";
  resolve: (answer: string | null) => void;
}

/** Replaces the prompt's requests with ones the test answers by hand. */
function interceptPrompt(el: OmGraphicalLayout): Ask[] {
  const prompt = el.shadowRoot?.querySelector("om-shape-prompt");
  if (!prompt) throw new Error("om-shape-prompt not rendered");
  const asks: Ask[] = [];
  const ask = (mode: Ask["mode"]) => (): Promise<string | null> =>
    new Promise((resolve) => asks.push({ mode, resolve }));
  prompt.requestText = ask("text");
  prompt.requestImage = ask("image");
  return asks;
}

/** Drags a box out on the canvas with whichever tool is armed. */
function drag(el: OmGraphicalLayout): void {
  const canvas = sceneCanvas(el);
  canvas.dispatchEvent(
    new PointerEvent("pointerdown", { button: 0, clientX: 300, clientY: 100 }),
  );
  canvas.dispatchEvent(
    new PointerEvent("pointermove", { button: 0, clientX: 500, clientY: 250 }),
  );
  canvas.dispatchEvent(
    new PointerEvent("pointerup", { button: 0, clientX: 500, clientY: 250 }),
  );
}

function recordChanges(el: OmGraphicalLayout): DiagramLayout[] {
  const changes: DiagramLayout[] = [];
  el.addEventListener("om-graphical-layout-change", (e) => {
    changes.push((e as CustomEvent<DiagramLayout>).detail);
  });
  return changes;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Mounts `layout`, arms `tool` and drags a box out; the prompt is left
 *  pending for the test to answer. */
async function drawWith(
  tool: "text" | "bitmap",
  layout: DiagramLayout = emptyLayout(),
) {
  const el = await mountLayout({ picker: () => null, layout });
  const asks = interceptPrompt(el);
  const changes = recordChanges(el);
  el.setActiveTool(tool);
  drag(el);
  const ask = asks.at(0);
  if (ask === undefined || asks.length !== 1) {
    throw new Error(`expected one prompt, got ${String(asks.length)}`);
  }
  return { el, changes, ask };
}

function ownShapes(layout: DiagramLayout | undefined): Shape[] {
  return (
    layout?.diagramLayers.find((l) => l.from === layout.className)?.shapes ?? []
  );
}

describe("<om-graphical-layout> finalizing a drawn Text / Bitmap", () => {
  it("asks for the string and commits nothing until it is answered", async () => {
    const { el, changes, ask } = await drawWith("text");
    expect(ask.mode).toBe("text");
    expect(changes).toEqual([]);

    ask.resolve("Pump");
    await settle();

    expect(changes).toHaveLength(1);
    const [text] = ownShapes(changes[0]);
    expect(text).toMatchObject({ kind: "text", textString: "Pump" });
    expect(el.selection).toEqual(["shape:text:0"]);
    expect(el.tool).toBe("select");
  });

  it("inlines the picked image as a Bitmap's imageSource", async () => {
    const { changes, ask } = await drawWith("bitmap");
    expect(ask.mode).toBe("image");

    ask.resolve("iVBORw0KGgo");
    await settle();

    expect(ownShapes(changes[0])).toEqual([
      expect.objectContaining({ kind: "bitmap", imageSource: "iVBORw0KGgo" }),
    ]);
  });

  it.each(["text", "bitmap"] as const)(
    "drops a %s draft when the prompt is dismissed, leaving the layout untouched",
    async (tool) => {
      const { el, changes, ask } = await drawWith(tool);
      const before = el.layout;

      ask.resolve(null);
      await settle();

      expect(changes).toEqual([]);
      expect(el.layout).toBe(before);
      expect(el.selection).toEqual([]);
      // A dismissed prompt is a cancel: the tool stays armed for a redraw.
      expect(el.tool).toBe(tool);
    },
  );

  it.each(["text", "bitmap"] as const)(
    "writes a %s into the host's own layer, never an inherited one",
    async (tool) => {
      const { changes, ask } = await drawWith(tool, inheritingLayout());

      ask.resolve(tool === "text" ? "Label" : "iVBORw0KGgo");
      await settle();

      const committed = changes[0];
      expect(committed?.diagramLayers.find((l) => l.from === "Base")).toEqual({
        from: "Base",
        shapes: [INHERITED],
      });
      expect(ownShapes(committed).map((s) => s.kind)).toEqual([tool]);
    },
  );

  it("drops the draft when the view moved to another class while the prompt was up", async () => {
    const { el, changes, ask } = await drawWith("text");

    el.layout = { ...emptyLayout(), className: "Other" };
    await el.updateComplete;
    ask.resolve("Pump");
    await settle();

    expect(changes).toEqual([]);
    expect(ownShapes(el.layout)).toEqual([]);
  });

  it("drops the draft when the view turned readonly while the prompt was up", async () => {
    const { el, changes, ask } = await drawWith("bitmap");

    el.readonly = true;
    await el.updateComplete;
    ask.resolve("iVBORw0KGgo");
    await settle();

    expect(changes).toEqual([]);
  });

  it("commits onto a layout the host pushed while the prompt was up", async () => {
    const { el, changes, ask } = await drawWith("text", inheritingLayout());
    const pushed: DiagramLayout = {
      ...inheritingLayout(),
      diagramLayers: [
        { from: "Base", shapes: [INHERITED] },
        { from: "Demo", shapes: [INHERITED] },
      ],
    };

    el.layout = pushed;
    await el.updateComplete;
    ask.resolve("Pump");
    await settle();

    expect(ownShapes(changes[0]).map((s) => s.kind)).toEqual([
      "rectangle",
      "text",
    ]);
    expect(el.selection).toEqual(["shape:text:1"]);
  });
});

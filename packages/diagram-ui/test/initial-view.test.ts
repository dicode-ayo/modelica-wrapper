import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramLayout } from "@dicode/omc-client";

import type { OmGraphicalLayout } from "../src/graphical-layout/graphical-layout.component.js";
import type { OmScene } from "../src/scene/scene.component.js";
import type { ViewState } from "../src/scene/view-math.js";
import { mountLayout } from "./harness/interaction-fixtures.js";
import { emptyLayout } from "./harness/layout-fixtures.js";

const RESTORED: ViewState = { zoom: 12.5, panX: 40, panY: -25 };

function blockAt(x: number, y: number): DiagramLayout {
  return {
    ...emptyLayout(),
    className: "T",
    classes: {
      "Test.Block": {
        name: "Test.Block",
        restriction: "block",
        iconLayers: [{ from: "Test.Block", shapes: [] }],
        connectors: {},
        parameters: {},
      },
    },
    components: {
      b1: {
        name: "b1",
        classRef: "Test.Block",
        placement: {
          extent: [
            [x - 10, y - 5],
            [x + 10, y + 5],
          ],
        },
      },
    },
  };
}

function sceneView(el: OmGraphicalLayout): ViewState {
  const scene = el.shadowRoot?.querySelector("om-scene") as OmScene | null;
  if (!scene) throw new Error("expected <om-scene>");
  return { zoom: scene.zoom, panX: scene.panX, panY: scene.panY };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

// happy-dom doesn't lay out, so without a measured canvas `fitToContent`
// bails and neither branch of the first-layout decision would be visible.
beforeEach(() => {
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("<om-graphical-layout> first-layout view", () => {
  it("fits to content when there is no view to restore", async () => {
    const el = await mountLayout({ layout: blockAt(100, 50) });
    await nextFrame();
    const view = sceneView(el);
    expect(view.panX).toBe(100);
    expect(view.panY).toBe(50);
  });

  it("opens at initialView instead of fitting to content", async () => {
    const el = await mountLayout({
      layout: blockAt(100, 50),
      initialView: RESTORED,
    });
    await nextFrame();
    expect(sceneView(el)).toEqual(RESTORED);
  });

  it("does not re-apply initialView on a later layout", async () => {
    const el = await mountLayout({
      layout: blockAt(100, 50),
      initialView: RESTORED,
    });
    await nextFrame();
    const scene = el.shadowRoot?.querySelector("om-scene") as OmScene;
    scene.panX = 7;
    el.layout = blockAt(-300, 0);
    await el.updateComplete;
    await nextFrame();
    await nextFrame();
    expect(sceneView(el)).toEqual({ ...RESTORED, panX: 7 });
  });
});

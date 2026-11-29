/**
 * Real-browser coverage for the draw tools (#187): arming a tool and dragging
 * draws a primitive into the host layer (the live Babylon pointer path, which
 * happy-dom can't run), the toolbar's draw dropdown arms a shape (a
 * `wa-dropdown` interaction), and a Text / Bitmap waits on its
 * `<om-shape-prompt>` dialog (which happy-dom can't mount).
 */

import { test, expect, type Page } from "@playwright/test";

const LAYOUT_STORY =
  "/iframe.html?id=diagram-ui-graphicallayout--editable&viewMode=story";
const PANEL_STORY =
  "/iframe.html?id=diagram-ui-actionpanel--default&viewMode=story";
const WORKBENCH_STORY =
  "/iframe.html?id=diagram-ui-diagramworkbench--default&viewMode=story";
const SPLIT_STORY =
  "/iframe.html?id=diagram-ui-splitbutton--default&viewMode=story";

const SVG_NS = "http://www.w3.org/2000/svg";

interface LayoutEl extends HTMLElement {
  layout: {
    kind: "icon" | "diagram";
    className: string;
    iconLayers: { from: string; shapes: { kind: string }[] }[];
    diagramLayers: { from: string; shapes: { kind: string }[] }[];
    components: Record<string, { placement: { rotation?: number } }>;
  };
  readonly tool: string;
  readonly selection: string[];
  setActiveTool: (tool: string) => void;
  setSelection: (keys: string[]) => void;
}

/** Navigates to a layout story and waits for its layout to have mounted. */
async function openLayoutStory(page: Page, story: string): Promise<void> {
  await page.goto(story, { waitUntil: "networkidle" });
  await page.waitForFunction(() =>
    Boolean(
      (document.querySelector("om-graphical-layout") as LayoutEl | null)
        ?.layout,
    ),
  );
}

/** The `<om-graphical-layout>` canvas's bounding box, for pointer gestures. */
async function canvasBox(page: Page) {
  const box = await page.locator("om-graphical-layout").boundingBox();
  if (!box) {
    throw new Error("no canvas box");
  }
  return box;
}

/** Shapes in the host's own layer (`from === className`) of the edited layer. */
function hostShapeKinds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const el = document.querySelector("om-graphical-layout") as LayoutEl;
    const layers =
      el.layout.kind === "icon"
        ? el.layout.iconLayers
        : el.layout.diagramLayers;
    const host = layers.find((l) => l.from === el.layout.className);
    return host ? host.shapes.map((s) => s.kind) : [];
  });
}

test("arming the rectangle tool and dragging draws it into the host layer", async ({
  page,
}) => {
  await openLayoutStory(page, LAYOUT_STORY);

  const before = await hostShapeKinds(page);
  await page.evaluate(() =>
    (document.querySelector("om-graphical-layout") as LayoutEl).setActiveTool(
      "rectangle",
    ),
  );

  // An armed tool draws anywhere on the canvas; drag out a box.
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 60, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 130, { steps: 8 });
  await page.mouse.up();

  const after = await hostShapeKinds(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toBe("rectangle");
});

test("the draw chevron menu arms a shape", async ({ page }) => {
  await page.goto(PANEL_STORY, { waitUntil: "networkidle" });

  // The draw split's chevron (title "Draw shape") opens the shape menu.
  await page.locator('om-action-panel wa-button[title="Draw shape"]').click();
  await page
    .locator('om-action-panel wa-dropdown-item[value="ellipse"]')
    .click();

  await expect(page.locator(".om-tool-status")).toHaveText("tool: ellipse");
});

test("toolbar buttons render real SVG glyphs", async ({ page }) => {
  await page.goto(PANEL_STORY, { waitUntil: "networkidle" });

  // A `<path>` built with Lit's `html` tag lands in the HTML namespace and
  // renders nothing; the glyphs must be true SVG-namespaced elements.
  const ns = await page.evaluate(() => {
    const panel = document.querySelector("om-action-panel");
    const shape = panel?.shadowRoot
      ?.querySelector("svg.toolbar-icon")
      ?.querySelector("path, rect, ellipse, circle");
    return shape?.namespaceURI ?? null;
  });
  expect(ns).toBe(SVG_NS);
});

test("drawing via the toolbar lands a shape in the host layer", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  const before = await hostShapeKinds(page);
  // The draw split's main button (title "Draw a rectangle …") arms the shown
  // shape in one click — rectangle by default.
  await page
    .locator('om-action-panel wa-button[title^="Draw a rectangle"]')
    .click();

  const box = await canvasBox(page);
  await page.mouse.move(box.x + 70, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 170, box.y + 140, { steps: 8 });
  await page.mouse.up();

  const after = await hostShapeKinds(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toBe("rectangle");

  // One shape per arming — the tool disarms back to select after a draw.
  const tool = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).tool,
  );
  expect(tool).toBe("select");
});

test("drawing a shape leaves it as the sole selection (#385)", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  await page
    .locator('om-action-panel wa-button[title^="Draw a rectangle"]')
    .click();

  const box = await canvasBox(page);
  await page.mouse.move(box.x + 80, box.y + 70);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 150, { steps: 8 });
  await page.mouse.up();

  const selection = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).selection,
  );
  // The workbench fixture's host class starts with no own diagram layer, so
  // this is the class's first own shape and lands at index 0.
  expect(selection).toEqual(["shape:rectangle:0"]);
});

test("a degenerate draw (click, no drag) leaves the selection untouched", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  const name = await page.evaluate(() => {
    const el = document.querySelector("om-graphical-layout") as LayoutEl;
    const n = Object.keys(el.layout.components).at(0);
    if (n === undefined) {
      throw new Error("expected at least one component in the fixture");
    }
    el.setSelection([`c:${n}`]);
    return n;
  });

  await page
    .locator('om-action-panel wa-button[title^="Draw a rectangle"]')
    .click();

  const box = await canvasBox(page);
  // A press-release with no movement is degenerate (extent-tool-mode.ts) and
  // cancels rather than committing — the pre-existing selection must survive.
  await page.mouse.move(box.x + 80, box.y + 70);
  await page.mouse.down();
  await page.mouse.up();

  const selection = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).selection,
  );
  expect(selection).toEqual([`c:${name}`]);
});

test("the draw chevron menu arms a polygon tool", async ({ page }) => {
  await page.goto(PANEL_STORY, { waitUntil: "networkidle" });

  // Line / Polygon share the one draw chevron (title "Draw shape") with the
  // extent shapes.
  await page.locator('om-action-panel wa-button[title="Draw shape"]').click();
  await page
    .locator('om-action-panel wa-dropdown-item[value="polygon"]')
    .click();

  await expect(page.locator(".om-tool-status")).toHaveText("tool: polygon");
});

test("clicking vertices and double-clicking draws a line into the host layer", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  const before = await hostShapeKinds(page);
  // Arm Line from the shared draw chevron (the main button shows the extent
  // default until a poly kind is picked).
  await page.locator('om-action-panel wa-button[title="Draw shape"]').click();
  await page.locator('om-action-panel wa-dropdown-item[value="line"]').click();

  const box = await canvasBox(page);
  // Place two vertices, then a double-click drops the third and finishes.
  await page.mouse.click(box.x + 60, box.y + 60);
  await page.mouse.click(box.x + 160, box.y + 60);
  await page.mouse.dblclick(box.x + 160, box.y + 140);

  const after = await hostShapeKinds(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toBe("line");

  // A finished draw disarms back to select, like the extent tools.
  const tool = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).tool,
  );
  expect(tool).toBe("select");
});

test("a polygon finishes on Enter and disarms", async ({ page }) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  const before = await hostShapeKinds(page);
  // Arm Polygon from the shared draw chevron menu.
  await page.locator('om-action-panel wa-button[title="Draw shape"]').click();
  await page
    .locator('om-action-panel wa-dropdown-item[value="polygon"]')
    .click();

  const box = await canvasBox(page);
  await page.mouse.click(box.x + 60, box.y + 60);
  await page.mouse.click(box.x + 160, box.y + 60);
  await page.mouse.click(box.x + 110, box.y + 140);
  await page.keyboard.press("Enter");

  const after = await hostShapeKinds(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toBe("polygon");

  const tool = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).tool,
  );
  expect(tool).toBe("select");
});

test("the rotate chevron menu rotates the selection counter-clockwise", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);

  // Select a component (and enable the split, which gates on a selection).
  const name = await page.evaluate(() => {
    const el = document.querySelector("om-graphical-layout") as LayoutEl;
    const n = Object.keys(el.layout.components)[0];
    el.setSelection([`c:${n}`]);
    const panel = document.querySelector("om-action-panel");
    if (panel)
      (panel as HTMLElement & { noSelection: boolean }).noSelection = false;
    return n;
  });
  const rotation = (): Promise<number> =>
    page.evaluate(
      (n: string) =>
        (document.querySelector("om-graphical-layout") as LayoutEl).layout
          .components[n].placement.rotation ?? 0,
      name,
    );

  const before = await rotation();
  await page
    .locator('om-action-panel wa-button[title="Rotate direction"]')
    .click();
  await page.locator('om-action-panel wa-dropdown-item[value="ccw"]').click();

  expect(await rotation()).not.toBe(before);
});

test("om-split-button emits main and select", async ({ page }) => {
  await page.goto(SPLIT_STORY, { waitUntil: "networkidle" });

  await page
    .locator('om-split-button wa-button[title="Rotate clockwise"]')
    .click();
  await expect(page.locator(".om-split-status")).toHaveText("main");

  await page
    .locator('om-split-button wa-button[title="Rotate direction"]')
    .click();
  await page.locator('om-split-button wa-dropdown-item[value="ccw"]').click();
  await expect(page.locator(".om-split-status")).toHaveText("select: ccw");
});

/** Text and string fields of the host-layer shapes, for the finalize specs. */
function hostShapes(
  page: Page,
): Promise<{ kind: string; textString?: unknown; imageSource?: unknown }[]> {
  return page.evaluate(() => {
    const el = document.querySelector("om-graphical-layout") as LayoutEl;
    const layers =
      el.layout.kind === "icon"
        ? el.layout.iconLayers
        : el.layout.diagramLayers;
    const host = layers.find((l) => l.from === el.layout.className);
    return host ? host.shapes : [];
  });
}

/** Arms a draw tool from the draw chevron menu and drags out a box. */
async function drawFromMenu(page: Page, kind: "text" | "bitmap") {
  await page.locator('om-action-panel wa-button[title="Draw shape"]').click();
  await page
    .locator(`om-action-panel wa-dropdown-item[value="${kind}"]`)
    .click();
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 70, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 110, { steps: 8 });
  await page.mouse.up();
}

/** The prompt's `<wa-dialog>`. Its host has no box of its own, so visibility
 *  is asserted on the inner `<dialog>`. */
const PROMPT_DIALOG = "om-graphical-layout om-shape-prompt wa-dialog";

test("a drawn Text commits the typed string once its prompt is confirmed", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);
  const before = await hostShapes(page);

  await drawFromMenu(page, "text");
  await expect(page.locator(`${PROMPT_DIALOG} dialog`)).toBeVisible();
  // Nothing lands while the prompt is up.
  expect((await hostShapes(page)).length).toBe(before.length);

  await page.locator(`${PROMPT_DIALOG} wa-input input`).fill('Pump "A"');
  await page.keyboard.press("Enter");

  await expect(page.locator(PROMPT_DIALOG)).toHaveCount(0);
  const after = await hostShapes(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toMatchObject({ kind: "text", textString: 'Pump "A"' });
});

test("dismissing a drawn Text's prompt drops the draft and stays armed", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);
  const before = await hostShapes(page);

  await drawFromMenu(page, "text");
  await expect(page.locator(`${PROMPT_DIALOG} dialog`)).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(page.locator(PROMPT_DIALOG)).toHaveCount(0);
  expect(await hostShapes(page)).toEqual(before);
  const tool = await page.evaluate(
    () => (document.querySelector("om-graphical-layout") as LayoutEl).tool,
  );
  expect(tool).toBe("text");
});

test("a drawn Bitmap inlines the picked image as bare base64", async ({
  page,
}) => {
  // A 1×1 PNG.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9ZmTHc8AAAAASUVORK5CYII=",
    "base64",
  );
  await openLayoutStory(page, WORKBENCH_STORY);
  const before = await hostShapes(page);

  await drawFromMenu(page, "bitmap");
  await expect(page.locator(`${PROMPT_DIALOG} dialog`)).toBeVisible();
  const add = page.locator(`${PROMPT_DIALOG} wa-button[type="submit"]`);
  await expect(add).toHaveAttribute("disabled", "");

  await page
    .locator(`${PROMPT_DIALOG} input[type="file"]`)
    .setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(`${PROMPT_DIALOG} img.preview`)).toBeVisible();
  await add.click();

  await expect(page.locator(PROMPT_DIALOG)).toHaveCount(0);
  const after = await hostShapes(page);
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toMatchObject({
    kind: "bitmap",
    imageSource: png.toString("base64"),
  });
});

test("the shape prompt's Cancel answers null", async ({ page }) => {
  await page.goto(
    "/iframe.html?id=diagram-ui-shapeprompt--text&viewMode=story",
    { waitUntil: "networkidle" },
  );
  const dialog = page.locator("om-shape-prompt wa-dialog");
  await expect(dialog.locator("dialog")).toBeVisible();
  await expect(dialog.locator('wa-button[type="submit"]')).toHaveAttribute(
    "disabled",
    "",
  );
  await dialog.locator('wa-button:has-text("Cancel")').click();
  await expect(page.locator(".om-prompt-status")).toHaveText("dismissed");
});

test("dragging out a Text / Bitmap previews the real primitive", async ({
  page,
}) => {
  await openLayoutStory(page, WORKBENCH_STORY);
  const count = (tag: string): Promise<number> =>
    page.evaluate(
      (t: string) =>
        document
          .querySelector("om-graphical-layout")
          ?.shadowRoot?.querySelectorAll(t).length ?? 0,
      tag,
    );

  for (const [kind, tag] of [
    ["text", "om-text"],
    ["bitmap", "om-bitmap"],
  ] as const) {
    const before = await count(tag);
    await page.evaluate(
      (k: string) =>
        (
          document.querySelector("om-graphical-layout") as LayoutEl
        ).setActiveTool(k),
      kind,
    );
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 70, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 110, { steps: 8 });
    expect(await count(tag)).toBe(before + 1);

    // Release opens the prompt; dismissing it takes the preview away again.
    await page.mouse.up();
    await expect(page.locator(`${PROMPT_DIALOG} dialog`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(PROMPT_DIALOG)).toHaveCount(0);
    expect(await count(tag)).toBe(before);
  }
});

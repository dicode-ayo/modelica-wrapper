import { describe, expect, it } from "vitest";

import "../src/shape-prompt/shape-prompt.component.js";
import type { OmShapePrompt } from "../src/shape-prompt/shape-prompt.component.js";

/**
 * The request lifecycle only: the element stays disconnected, since its open
 * `<wa-dialog>` mounts `wa-button`s that crash happy-dom. Typing, picking a
 * file and the dialog's own close paths are covered in
 * `e2e/draw-tools.spec.ts`.
 */

function prompt(): { el: OmShapePrompt; focus: boolean[] } {
  const el = document.createElement("om-shape-prompt");
  const focus: boolean[] = [];
  el.addEventListener("om-panel-focus-change", (e) => {
    focus.push((e as CustomEvent<{ focused: boolean }>).detail.focused);
  });
  return { el, focus };
}

describe("<om-shape-prompt>", () => {
  it("resolves a dismissed request with null and closes", async () => {
    const { el } = prompt();
    const answer = el.requestText();
    expect(el.open).toBe(true);

    el.dismiss();

    await expect(answer).resolves.toBeNull();
    expect(el.open).toBe(false);
  });

  it("dismisses a pending request when a new one supersedes it", async () => {
    const { el } = prompt();
    const first = el.requestText();
    const second = el.requestImage();

    await expect(first).resolves.toBeNull();
    expect(el.open).toBe(true);
    el.dismiss();
    await expect(second).resolves.toBeNull();
  });

  it("reports input focus for exactly as long as a request is pending", () => {
    const { el, focus } = prompt();
    void el.requestImage();
    el.dismiss();
    el.dismiss();
    expect(focus).toEqual([true, false]);
  });

  it("dismisses a pending request when it is removed from the page", async () => {
    const { el } = prompt();
    const answer = el.requestText();
    el.disconnectedCallback();
    await expect(answer).resolves.toBeNull();
  });
});

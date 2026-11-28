import { describe, expect, it } from "vitest";

import { readPersistedView, withPersistedView } from "./view-persistence.js";

const VIEW = { zoom: 12.5, panX: 40, panY: -25 };

describe("readPersistedView", () => {
  it("reads back what withPersistedView wrote", () => {
    expect(readPersistedView(withPersistedView(undefined, VIEW))).toEqual(VIEW);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "view"],
    ["an array", [VIEW]],
    ["a bag with no view", { other: 1 }],
    ["a non-object view", { view: 3 }],
    ["a view missing panY", { view: { zoom: 1, panX: 0 } }],
    ["a string zoom", { view: { ...VIEW, zoom: "12" } }],
  ])("rejects %s", (_label, state) => {
    expect(readPersistedView(state)).toBeUndefined();
  });

  it.each([
    ["NaN zoom", { zoom: Number.NaN }],
    ["infinite zoom", { zoom: Number.POSITIVE_INFINITY }],
    ["zero zoom", { zoom: 0 }],
    ["negative zoom", { zoom: -3 }],
    ["NaN panX", { panX: Number.NaN }],
    ["infinite panY", { panY: Number.NEGATIVE_INFINITY }],
  ])("rejects a view with %s", (_label, patch) => {
    expect(readPersistedView({ view: { ...VIEW, ...patch } })).toBeUndefined();
  });

  it("drops keys a view does not carry", () => {
    expect(readPersistedView({ view: { ...VIEW, extra: true } })).toEqual(VIEW);
  });
});

describe("withPersistedView", () => {
  it("keeps the bag's unrelated keys", () => {
    expect(withPersistedView({ other: { nested: 1 } }, VIEW)).toEqual({
      other: { nested: 1 },
      view: VIEW,
    });
  });

  it("replaces an earlier view", () => {
    const earlier = withPersistedView(undefined, { zoom: 1, panX: 0, panY: 0 });
    expect(readPersistedView(withPersistedView(earlier, VIEW))).toEqual(VIEW);
  });

  it("starts a fresh bag over a non-object state", () => {
    expect(withPersistedView("stale", VIEW)).toEqual({ view: VIEW });
  });

  it("copies the view rather than aliasing the event's detail", () => {
    const detail = { ...VIEW };
    const bag = withPersistedView(undefined, detail);
    detail.zoom = 99;
    expect(readPersistedView(bag)).toEqual(VIEW);
  });
});

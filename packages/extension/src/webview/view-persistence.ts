/**
 * The diagram's zoom/pan, kept in the webview's own `getState()` bag so a
 * webview VSCode restores after a reload or tab restore reopens where the
 * user left it. The bag is opaque and may hold other keys or an older shape,
 * so a read validates and a write merges.
 */

import type { ViewState } from "@dicode/diagram-ui";

const VIEW_KEY = "view";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `undefined` for anything that isn't a usable view, so the caller auto-fits. */
export function readPersistedView(state: unknown): ViewState | undefined {
  if (!isRecord(state)) return undefined;
  const view = state[VIEW_KEY];
  if (!isRecord(view)) return undefined;
  const { zoom, panX, panY } = view;
  if (
    typeof zoom !== "number" ||
    typeof panX !== "number" ||
    typeof panY !== "number" ||
    !Number.isFinite(zoom) ||
    !Number.isFinite(panX) ||
    !Number.isFinite(panY) ||
    zoom <= 0
  ) {
    return undefined;
  }
  return { zoom, panX, panY };
}

/** The bag `state` with its view replaced by `view`; every other key kept. */
export function withPersistedView(
  state: unknown,
  view: ViewState,
): Record<string, unknown> {
  const { zoom, panX, panY } = view;
  return {
    ...(isRecord(state) ? state : {}),
    [VIEW_KEY]: { zoom, panX, panY },
  };
}

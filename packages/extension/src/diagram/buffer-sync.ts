import * as vscode from "vscode";

import { looksLikeError, withErrorBuffer } from "@dicode/omc-client";

import {
  bufferRefusal,
  type StringParseClient,
} from "../single-entity-file.js";
import {
  omcFilenameForDocument,
  whileBufferIsSource,
} from "../source-provider.js";

/**
 * Machinery shared by the diagram and documentation edit controllers: both
 * debounce a burst of foreign buffer changes into one reverse sync, skip it
 * when the buffer still matches the class, and otherwise `loadString` the
 * buffer back into OMC before re-fetching their render model. Each controller
 * still owns its own debounce-timer field and the post-load re-fetch step —
 * the diagram controller additionally decides whether a report racing the sync
 * survives it, which the documentation controller has no equivalent of.
 */

/** Deferred one-shot timer, injectable so tests drive the debounce directly. */
export interface Scheduler {
  schedule(fn: () => void, delayMs: number): { cancel(): void };
}

export const defaultScheduler: Scheduler = {
  schedule(fn, delayMs) {
    const id = setTimeout(fn, delayMs);
    return { cancel: () => clearTimeout(id) };
  },
};

// Coalesce a burst of foreign changes (holding undo/redo, or typing in the
// text view) into one reverse sync once the buffer settles.
export const REVERSE_SYNC_DEBOUNCE_MS = 150;

/** The subset of OMC a reverse sync drives. */
export interface BufferSyncClient extends StringParseClient {
  loadString(input: {
    data: string;
    filename: string;
    merge: boolean;
  }): Promise<{ success: boolean }>;
  getErrorString(): Promise<{ errorString: string }>;
  getSourceFile(input: { typeName: string }): Promise<{ fileName: string }>;
}

/** The subset of OMC that reads a class's canonical source. */
export interface ClassSourceClient {
  listFile(input: { typeName: string }): Promise<{ contents: string }>;
}

export interface ClassSourceComparison {
  /** The class's canonical source, as `listFile` prints it. */
  source: string;
  /** Whether `document` holds that source verbatim. */
  matches: boolean;
}

/**
 * Read `className`'s canonical source and say whether `document` still holds
 * it, in which case a reverse sync has nothing to load back. Announcing a
 * mutation reloads the document from `listFile`, and that reload is nobody's
 * self-write, so it reaches a controller as a foreign change — its own edits
 * included. Loading such a buffer back would announce the class again.
 *
 * The match is byte-exact: any normalization between `listFile` and the buffer
 * reports a mismatch, which costs a redundant reload rather than skipping a
 * needed one. The source comes back either way, because a matching buffer says
 * nothing about whose mutation was announced — a caller that renders the class
 * needs it to tell its own edit from somebody else's.
 */
export async function compareBufferToClass(
  client: ClassSourceClient,
  document: vscode.TextDocument,
  className: string,
): Promise<ClassSourceComparison> {
  const { contents } = await client.listFile({ typeName: className });
  return { source: contents, matches: contents === document.getText() };
}

export type ReloadResult = { ok: true } | { ok: false; message: string };

/**
 * Reload `document`'s text into OMC, replacing the class. The screens ahead
 * of the load — resolving a filename and reading the buffer's own class names
 * via `parseString` — run in their own `withErrorBuffer` turn, since
 * `parseString` can leave a diagnostic in OMC's buffer without throwing;
 * draining it there keeps it from reaching a caller queued before the load's
 * turn, and from being misread as a diagnostic against `loadString` itself.
 *
 * The load runs under {@link whileBufferIsSource}: the buffer already holds
 * what OMC is about to announce, and reloading it from `listFile` would push
 * that pretty-print onto the buffer's undo stack between the user's own edits.
 *
 * `expectedClassName` is the class OMC currently holds for this buffer, the
 * one the caller opened its editor on. The rename screen compares what the
 * buffer declares against it, so a caller that passes anything else turns a
 * legitimate edit into a refusal.
 */
export async function reloadBufferIntoOmc(
  client: BufferSyncClient,
  document: vscode.TextDocument,
  expectedClassName: string,
): Promise<ReloadResult> {
  const data = document.getText();
  const {
    result: { filename, refusal },
  } = await withErrorBuffer(client, async () => {
    const filename = await omcFilenameForDocument(client, document.uri);
    const refusal = await bufferRefusal(client, {
      data,
      filename,
      expected: expectedClassName,
    });
    return { filename, refusal };
  });
  if (refusal !== undefined) return { ok: false, message: refusal };
  const { result, errorString } = await whileBufferIsSource(document.uri, () =>
    withErrorBuffer(client, () =>
      client.loadString({ data, filename, merge: false }),
    ),
  );
  if (result.success && !looksLikeError(errorString)) return { ok: true };
  return {
    ok: false,
    message: `reverse sync rejected by OMC: ${errorString.trim() || "loadString returned success=false"}`,
  };
}

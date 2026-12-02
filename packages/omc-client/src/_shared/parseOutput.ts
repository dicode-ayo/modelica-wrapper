import type { z } from "zod";

import { OmcDiagnosticError, looksLikeError } from "../error-buffer.js";
import {
  asBool,
  expectBool,
  isNull,
  parse,
  parseLeading,
  type Value,
} from "../parse.js";
import type { CallContext } from "./callContext.js";
import { formatSchemaMismatch } from "./formatSchemaMismatch.js";

/**
 * Validate `data` against `schema` and return the typed value.
 *
 * On failure, throws a single error annotated with the OMC call name so the
 * mismatch is easy to localize in stack traces.
 */
export function parseOutput<T>(
  schema: z.ZodType<T>,
  data: unknown,
  cmd: string,
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(formatSchemaMismatch(cmd, result.error));
  }
  return result.data;
}

/** Stands in when OMC failed a call and left the buffer empty. */
export const NO_REASON = "OMC gave no reason";

/**
 * OMC's reason for a call that failed without saying so in its return value,
 * or `undefined` when the buffer holds nothing that reads as a failure. A
 * warning left by a read that succeeded is not a failure, so
 * {@link looksLikeError} decides rather than mere non-emptiness.
 *
 * Reads whatever the buffer holds: the reason is this call's own only when
 * the caller cleared the buffer immediately before it, as `withErrorBuffer`
 * does.
 */
export async function failureReason(
  ctx: CallContext,
): Promise<string | undefined> {
  const { errorString } = await ctx.getErrorString();
  return looksLikeError(errorString) ? errorString.trim() : undefined;
}

/**
 * The error a wrapper throws for a read OMC failed in its return value alone
 * — `fail()`, a `-1` row count — carrying whatever reason OMC left behind.
 */
export async function readFailure(
  ctx: CallContext,
  fnName: string,
): Promise<OmcDiagnosticError> {
  const reason = (await failureReason(ctx)) ?? NO_REASON;
  return new OmcDiagnosticError(`${fnName}: ${reason}`);
}

/**
 * Resolve OMC's response to a mutation into a boolean success verdict.
 *
 * OMC's behavior for setters/mutations is *inconsistent* across versions:
 * some calls return `true`/`false`, others return an empty response on
 * success (notably `deleteClass`, `setComponentProperties`,
 * `removeComponentModifiers` and several others on OMC 1.26+).
 *
 * Strategy:
 *   - `true` is trusted outright, without consulting the error buffer.
 *   - `false`, or no bool at all (a null/empty response), queries
 *     `getErrorString()`: an empty buffer means the call still succeeded
 *     (`false` stands as-is, a null response resolves `true`), a non-empty
 *     one means failure, surfaced as a thrown {@link OmcDiagnosticError}.
 *
 * Any non-empty buffer counts as failure, stricter than {@link failureReason}'s
 * {@link looksLikeError}: against the pinned OMC, no mutation routed here
 * succeeds and leaves only a warning or notification behind; a `false` answer
 * leaves the buffer either empty or holding a hard error, and a null refusal
 * always leaves a hard error, since a null answer with an empty buffer reads
 * as success.
 * `test/mutation-buffer.integration.test.ts` pins both halves against live OMC.
 *
 * `raw` itself can also carry OMC's diagnostic directly — no bool at all,
 * the whole response is prose (`parse`'s third bullet). `parse`/`expectBool`
 * raise that as an unannotated {@link OmcDiagnosticError}, since neither
 * knows the calling function's name; re-thrown here with the same
 * `${fnName}: ` prefix as the other two paths, draining whatever the buffer
 * separately holds first since this path never otherwise reads it.
 *
 * @param fnName the OMC function name, for error annotation
 */
export async function parseMutationSuccess(
  ctx: CallContext,
  raw: string,
  fnName: string,
): Promise<boolean> {
  let v: Value;
  let ok: boolean | undefined;
  try {
    v = parse(raw);
    ok = isNull(v) ? undefined : expectBool(v);
  } catch (err) {
    // The mutation may have run and left a diagnostic before this parse
    // failure surfaced, so drain it — otherwise the next turn on this
    // client's queue inherits a diagnostic that was never its own.
    await ctx.getErrorString().catch(() => undefined);
    if (err instanceof OmcDiagnosticError) {
      throw new OmcDiagnosticError(`${fnName}: ${err.message}`, {
        cause: err,
      });
    }
    throw err;
  }
  if (ok === true) return true;
  const { errorString } = await ctx.getErrorString();
  if (errorString.length > 0) {
    throw new OmcDiagnosticError(
      `${fnName}: ${errorString.trim() || NO_REASON}`,
    );
  }
  return ok ?? true;
}

/**
 * Non-throwing sibling of {@link parseMutationSuccess} for mutation wrappers
 * whose contract is `{ success: boolean; diagnostic?: string }` (the
 * `addComponent` shape).
 *
 * OMC's mutations emit two off-spec failure shapes that strict bool parsing
 * chokes on:
 *
 *   1. `false\nError occurred building AST` — the bool plus a trailing
 *      diagnostic line.
 *   2. `Error: <message>` — no bool at all, the whole response is prose.
 *
 * Rather than throw (which loses the bool/diagnostic split the caller wants
 * to surface in a toast / REPL transcript), this captures whatever OMC wrote
 * as `diagnostic` and reports `success: false` whenever the leading value
 * isn't a clean `true`. The canonical error story remains `getErrorString()`;
 * `diagnostic` is the best-effort inline hint.
 */
export function parseMutationDiagnostic(raw: string): {
  success: boolean;
  diagnostic?: string;
} {
  const { value, trailing } = parseLeading(raw);
  const bool = asBool(value);
  if (bool === undefined) {
    // Leading value isn't a bool — OMC returned a raw error (e.g.
    // `Error: ...`). Surface the whole response so the caller has
    // something actionable.
    return { success: false, diagnostic: raw.trim() };
  }
  return trailing.length > 0
    ? { success: bool, diagnostic: trailing }
    : { success: bool };
}

/**
 * OMC: `function copyClass`
 *
 * Copies a class within the same level (or under the given `withIn` parent),
 * giving the copy a new String name.
 *
 * ```modelica
 * function copyClass
 *   input TypeName className "the class that should be copied";
 *   input String newClassName "the name for new class";
 *   input TypeName withIn = $Code(__OpenModelica_TopLevel) "the within path for new class";
 *   output Boolean result;
 * end copyClass;
 * ```
 *
 * Note the asymmetry: `className` is a TypeName (bare), `newClassName` is a
 * String (quoted), `withIn` is a TypeName again (bare).
 *
 * OMC answers `true` for a copy that landed yet can leave an error behind in
 * its buffer from re-resolving the copy's imports (`Import ... not found in
 * scope <top>.` for an import it cannot resolve). The wrapper clears the
 * buffer before the call, discarding whatever an earlier call left there, so
 * what it reads after a `true` is this copy's own. It reads those messages as
 * structured records, then clears the buffer with `getErrorString()`; the
 * clear is best-effort and its failure changes nothing. When the records are
 * readable, the import complaint and any warning or notification come back as
 * `diagnostic`, and any other error is thrown as an
 * {@link OmcDiagnosticError} whose message says the copy landed. When they
 * are not, the text the clear returns comes back as `diagnostic` unclassified,
 * never thrown. Only when both reads fail does the result carry no
 * `diagnostic`.
 */

import { z } from "zod";

import type { CallContext } from "../../_shared/callContext.js";
import { modelicaName, modelicaOrOmittedName } from "../../_shared/fields.js";
import { quote } from "../../_shared/format.js";
import type { OmcCommand } from "../../commands.js";
import {
  getMessagesStringInternal,
  type ErrorMessage,
} from "../browsing/getMessagesStringInternal.js";
import {
  parseMutationSuccess,
  parseOutput,
} from "../../_shared/parseOutput.js";
import { OmcDiagnosticError } from "../../error-buffer.js";
import { asBool, parse } from "../../parse.js";

export const CopyClassInputSchema = z.strictObject({
  source: modelicaName.describe(
    "TypeName of the existing class to copy (OMC `className`, emitted to OMC unquoted).",
  ),
  destination: z
    .string()
    .describe(
      "New name for the copied class (OMC `newClassName`, emitted as a String).",
    ),
  within: modelicaOrOmittedName
    .optional()
    .default("")
    .describe(
      'TypeName of the parent under which the copy is placed, emitted to OMC unquoted; "" places it at the top level.',
    ),
});
export type CopyClassInput = z.input<typeof CopyClassInputSchema>;

export const CopyClassOutputSchema = z.object({
  result: z
    .boolean()
    .describe(
      "True if the copy succeeded; field name `result` is OMC verbatim.",
    ),
  diagnostic: z
    .string()
    .optional()
    .describe(
      "OMC error-buffer text left behind a successful copy, e.g. an unresolved import. Absent when the buffer was empty or could not be read.",
    ),
});
export type CopyClassOutput = z.infer<typeof CopyClassOutputSchema>;

export const CopyClassDescription =
  "Copy a class within the same level (or under the given parent), giving the copy a new name.";

export async function copyClass(
  ctx: CallContext,
  input: CopyClassInput,
): Promise<CopyClassOutput> {
  const within = input.within ?? "";
  const cmd: OmcCommand =
    within === ""
      ? `copyClass(${input.source}, ${quote(input.destination)})`
      : `copyClass(${input.source}, ${quote(input.destination)}, ${within})`;
  // Without the clear, a warning an earlier call left behind would come back
  // as this copy's diagnostic.
  await ctx.getErrorString().catch(() => undefined);
  const raw = await ctx.call(cmd);
  const result = await parseMutationSuccess(ctx, raw, "copyClass");
  // Only a literal `true` skips parseMutationSuccess's own buffer read.
  const diagnostic =
    asBool(parse(raw)) === true ? await drainedDiagnostic(ctx) : undefined;
  return parseOutput(
    CopyClassOutputSchema,
    diagnostic === undefined ? { result } : { result, diagnostic },
    "copyClass",
  );
}

const UNRESOLVED_IMPORT = /\bImport .+? not found in scope\b/;

const FAILURE_LEVELS = new Set(["error", "internal"]);

const LEVEL_LABELS: Readonly<Record<string, string>> = {
  internal: "Internal error",
  error: "Error",
  warning: "Warning",
  notification: "Notification",
};

/** One record as `getErrorString()` prints it; OMC drops the bracket when no file is attached. */
function formatMessage({ info, level, message }: ErrorMessage): string {
  const label =
    LEVEL_LABELS[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
  if (info.filename === "") return `${label}: ${message}`;
  const access = info.readonly ? "readonly" : "writable";
  return `[${info.filename}:${info.lineStart}:${info.columnStart}-${info.lineEnd}:${info.columnEnd}:${access}] ${label}: ${message}`;
}

/**
 * The copy has landed, so a failed read must not report it as failed. The
 * import complaint is the one error a landed copy is known to leave; any
 * other error is OMC's and is thrown, naming the landed copy so a caller
 * does not retry it. Without records there is nothing to classify by, so the
 * flat text is returned as-is rather than guessed at.
 */
async function drainedDiagnostic(
  ctx: CallContext,
): Promise<string | undefined> {
  const records = await getMessagesStringInternal(ctx).then(
    ({ messages }) => messages,
    () => undefined,
  );
  const flat = await ctx.getErrorString().then(
    ({ errorString }) => errorString.trim(),
    () => "",
  );
  if (records === undefined) return flat === "" ? undefined : flat;
  const errors = records.filter(
    (record) =>
      FAILURE_LEVELS.has(record.level) &&
      !UNRESOLVED_IMPORT.test(record.message),
  );
  if (errors.length > 0) {
    throw new OmcDiagnosticError(
      `copyClass: the copy landed, but OMC reported: ${errors.map(formatMessage).join("\n")}`,
    );
  }
  return records.length === 0
    ? undefined
    : records.map(formatMessage).join("\n");
}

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
 * buffer before the call, so what it reads afterwards is this copy's own,
 * then drains it after a `true`: the import complaint and any non-error
 * message come back as `diagnostic`, and any other error is thrown as an
 * {@link OmcDiagnosticError}, the buffer left empty either way.
 */

import { z } from "zod";

import type { CallContext } from "../../_shared/callContext.js";
import { modelicaName, modelicaOrOmittedName } from "../../_shared/fields.js";
import { quote } from "../../_shared/format.js";
import type { OmcCommand } from "../../commands.js";
import {
  parseMutationSuccess,
  parseOutput,
} from "../../_shared/parseOutput.js";
import { OmcDiagnosticError, looksLikeError } from "../../error-buffer.js";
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

/**
 * Starts each OMC message: a `[file:l:c-l:c:writable]` location prefix, or a
 * bare severity for a message without one. A message's own text can run over
 * several lines, so a newline alone does not separate two messages.
 */
const MESSAGE_START = /^(?=\[[^\]\n]*\] |(?:Error|Warning|Notification):)/m;

const UNRESOLVED_IMPORT = /\bImport \S+ not found in scope\b/;

/**
 * The copy has landed, so a failed drain must not report it as failed. The
 * import complaint is the one error a landed copy is known to leave; any
 * other error is OMC's and is thrown as a failure.
 */
async function drainedDiagnostic(
  ctx: CallContext,
): Promise<string | undefined> {
  const text = await ctx
    .getErrorString()
    .then(({ errorString }) => errorString)
    .catch(() => "");
  const messages = text
    .split(MESSAGE_START)
    .map((message) => message.trim())
    .filter((message) => message !== "");
  const errors = messages.filter(
    (message) => !UNRESOLVED_IMPORT.test(message) && looksLikeError(message),
  );
  if (errors.length > 0) {
    throw new OmcDiagnosticError(`copyClass: ${errors.join("\n")}`);
  }
  return messages.length === 0 ? undefined : messages.join("\n");
}

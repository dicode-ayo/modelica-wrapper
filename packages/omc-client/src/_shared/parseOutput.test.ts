/**
 * A mutation OMC answers with nothing, or with `false`, puts its reason in
 * the error buffer. These pin that `parseMutationSuccess` raises that reason
 * as an {@link OmcDiagnosticError}, the same type `readFailure` raises for a
 * read, and that any non-empty buffer counts as failure, a warning-only one
 * included, since no mutation routed here leaves only a warning behind on
 * success.
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { CallContext } from "./callContext.js";
import { OmcDiagnosticError } from "../error-buffer.js";

import { NO_REASON, parseMutationSuccess, parseOutput } from "./parseOutput.js";

function stubCtx(errorString: string): CallContext {
  return {
    call: () => {
      throw new Error("not used");
    },
    async getErrorString() {
      return { errorString };
    },
  };
}

describe("parseMutationSuccess", () => {
  it("throws OmcDiagnosticError when OMC answers null with a buffered reason", async () => {
    const ctx = stubCtx("Error: something went wrong\n");

    await expect(parseMutationSuccess(ctx, "", "someMutation")).rejects.toThrow(
      OmcDiagnosticError,
    );
  });

  it("throws OmcDiagnosticError when OMC answers false with a buffered reason", async () => {
    const ctx = stubCtx("Error: something went wrong\n");

    await expect(
      parseMutationSuccess(ctx, "false", "someMutation"),
    ).rejects.toThrow(OmcDiagnosticError);
    await expect(
      parseMutationSuccess(ctx, "false", "someMutation"),
    ).rejects.toThrow("someMutation: Error: something went wrong");
  });

  it("trims trailing whitespace from OMC's reason, like failureReason does", async () => {
    const ctx = stubCtx("Error: something went wrong\n\n");

    await expect(
      parseMutationSuccess(ctx, "false", "someMutation"),
    ).rejects.toMatchObject({
      message: "someMutation: Error: something went wrong",
    });
  });

  it("falls back to NO_REASON when the buffer is failure-worthy but blank after trimming", async () => {
    const ctx = stubCtx("   \n");

    await expect(
      parseMutationSuccess(ctx, "false", "someMutation"),
    ).rejects.toMatchObject({
      message: `someMutation: ${NO_REASON}`,
    });
  });

  it("resolves false, without throwing, when OMC answers false and leaves the buffer empty", async () => {
    const ctx = stubCtx("");

    await expect(
      parseMutationSuccess(ctx, "false", "someMutation"),
    ).resolves.toBe(false);
  });

  it("reports failure for a warning-only buffer, which looksLikeError would pass", async () => {
    const ctx = stubCtx(
      "Warning: the initial conditions are not fully specified.\n",
    );

    await expect(parseMutationSuccess(ctx, "", "someMutation")).rejects.toThrow(
      OmcDiagnosticError,
    );
  });

  it("succeeds when OMC answers null with an empty buffer", async () => {
    const ctx = stubCtx("");

    await expect(parseMutationSuccess(ctx, "", "someMutation")).resolves.toBe(
      true,
    );
  });

  it("resolves a genuine bool without consulting the buffer at all", async () => {
    const ctx = stubCtx("Error: should never be read");
    const getErrorString = vi.spyOn(ctx, "getErrorString");

    await expect(
      parseMutationSuccess(ctx, "true", "someMutation"),
    ).resolves.toBe(true);
    expect(getErrorString).not.toHaveBeenCalled();
  });

  it("annotates a raw diagnostic reply (no bool at all) with fnName, draining the buffer", async () => {
    const ctx = stubCtx("some unrelated warning left behind\n");
    const getErrorString = vi.spyOn(ctx, "getErrorString");

    await expect(
      parseMutationSuccess(ctx, "Error: class Foo not found", "someMutation"),
    ).rejects.toMatchObject({
      message: "someMutation: Error: class Foo not found",
    });
    expect(getErrorString).toHaveBeenCalledTimes(1);
  });

  it("annotates a diagnostic reported as a call value (parses cleanly, still an OMC error)", async () => {
    const ctx = stubCtx("");

    await expect(
      parseMutationSuccess(ctx, 'Error("boom")', "someMutation"),
    ).rejects.toMatchObject({
      message: "someMutation: Error: boom",
    });
  });

  it("leaves a genuine shape mismatch (not an OMC diagnostic) unannotated", async () => {
    const ctx = stubCtx("");

    await expect(
      parseMutationSuccess(ctx, "42", "someMutation"),
    ).rejects.toThrow("expected bool, got int");
  });
});

describe("parseOutput schema mismatch", () => {
  it("throws path-prefixed lines rather than Zod's JSON dump", () => {
    const schema = z.object({ a: z.object({ b: z.array(z.string()) }) });
    expect(() => parseOutput(schema, { a: { b: [1] } }, "someCall")).toThrow(
      "OMC response shape mismatch for someCall:\n  a.b[0]: Invalid input: expected string, received number",
    );
  });
});

import { describe, expect, it, vi } from "vitest";

import type { CallContext } from "../../_shared/callContext.js";
import { OmcClient } from "../../client.js";
import { OmcDiagnosticError } from "../../error-buffer.js";

import { copyClass } from "./copyClass.js";

const IMPORT_ERROR =
  "[<interactive>:3:5-3:35:writable] Error: Import Modelica.Units.SI not found in scope <top>.\n";

const UNRELATED_ERROR =
  "[<interactive>:7:3-7:20:writable] Error: Class Q.Gone not found in scope Q.\n";

const WARNING =
  "[<interactive>:4:5-4:12:writable] Warning: Parameter p has no value,\n  and will use 0.\n";

/**
 * A context whose buffer is empty before the call and holds `buffered` after
 * it, until a read drains it. `stale` is what an earlier call left there.
 */
function bufferedCtx(
  response: string,
  buffered: string,
  stale = "",
): CallContext & { getErrorString: ReturnType<typeof vi.fn> } {
  let pending = stale;
  return {
    call: async () => {
      pending += buffered;
      return response;
    },
    getErrorString: vi.fn(async () => {
      const errorString = pending;
      pending = "";
      return { errorString };
    }),
  };
}

describe("copyClass: the error buffer after OMC's verdict", () => {
  it("returns the import-resolution error it drains behind a `true`", async () => {
    const ctx = bufferedCtx("true\n", IMPORT_ERROR);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({ result: true, diagnostic: IMPORT_ERROR.trim() });
    expect(ctx.getErrorString).toHaveBeenCalledTimes(2);
  });

  it("throws an error drained beside the import complaint, emptying the buffer", async () => {
    const ctx = bufferedCtx("true\n", IMPORT_ERROR + UNRELATED_ERROR);

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(`copyClass: ${UNRELATED_ERROR.trim()}`),
    );
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("returns a warning drained beside the import complaint as diagnostic", async () => {
    const ctx = bufferedCtx("true\n", IMPORT_ERROR + WARNING);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${IMPORT_ERROR.trim()}\n${WARNING.trim()}`,
    });
  });

  it("does not return what an earlier call left in the buffer", async () => {
    const ctx = bufferedCtx("true\n", "", WARNING);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toStrictEqual({ result: true });
  });

  it("omits `diagnostic` when the drained buffer is blank", async () => {
    const ctx = bufferedCtx("true\n", "\n");

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toStrictEqual({ result: true });
  });

  it("reads the buffer once after a null reply, leaving it to parseMutationSuccess", async () => {
    const ctx = bufferedCtx("\n", "");

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toStrictEqual({ result: true });
    expect(ctx.getErrorString).toHaveBeenCalledTimes(2);
  });

  it("keeps a `true` when the drain itself rejects", async () => {
    const ctx: CallContext = {
      call: async () => "true\n",
      getErrorString: async () => {
        throw new Error("transport closed");
      },
    };

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).resolves.toEqual({ result: true });
  });

  it("throws OMC's reason for a `false` with a non-empty buffer", async () => {
    const ctx = bufferedCtx("false\n", "Error: Class Q.Missing not found.\n");

    await expect(
      copyClass(ctx, { source: "Q.Missing", destination: "Copy" }),
    ).rejects.toThrow(
      new OmcDiagnosticError("copyClass: Error: Class Q.Missing not found."),
    );
  });
});

describe("OmcClient.copyClass", () => {
  it("leaves nothing in the buffer for the next caller to read", async () => {
    let buffer = "";
    const client = OmcClient.forTransport({
      send: async (cmd) => {
        if (!cmd.startsWith("getErrorString")) {
          buffer = IMPORT_ERROR;
          return "true\n";
        }
        const reply = JSON.stringify(buffer);
        buffer = "";
        return reply;
      },
      close: () => Promise.resolve(),
    });

    const out = await client.copyClass({
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out.diagnostic).toContain("Import Modelica.Units.SI");
    expect(await client.getErrorString()).toEqual({ errorString: "" });
  });
});

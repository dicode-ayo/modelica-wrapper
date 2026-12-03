import { describe, expect, it, vi } from "vitest";

import type { CallContext } from "../../_shared/callContext.js";
import { OmcClient } from "../../client.js";
import { OmcDiagnosticError } from "../../error-buffer.js";

import { copyClass } from "./copyClass.js";

const IMPORT_ERROR =
  "[<interactive>:3:5-3:35:writable] Error: Import Modelica.Units.SI not found in scope <top>.\n";

/** A context whose buffer holds `buffered` until the first read drains it. */
function bufferedCtx(
  response: string,
  buffered: string,
): CallContext & { getErrorString: ReturnType<typeof vi.fn> } {
  let pending = buffered;
  return {
    call: async () => response,
    getErrorString: vi.fn(async () => {
      const errorString = pending;
      pending = "";
      return { errorString };
    }),
  };
}

describe("copyClass: the error buffer after OMC's verdict", () => {
  it("drains the import-resolution error OMC leaves behind a `true`", async () => {
    const ctx = bufferedCtx("true\n", IMPORT_ERROR);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({ result: true });
    expect(ctx.getErrorString).toHaveBeenCalledTimes(1);
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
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
    let buffer = IMPORT_ERROR;
    const client = OmcClient.forTransport({
      send: async (cmd) => {
        if (!cmd.startsWith("getErrorString")) return "true\n";
        const reply = JSON.stringify(buffer);
        buffer = "";
        return reply;
      },
      close: () => Promise.resolve(),
    });

    await client.copyClass({ source: "Q.Rel", destination: "RelTop" });

    expect(await client.getErrorString()).toEqual({ errorString: "" });
  });
});

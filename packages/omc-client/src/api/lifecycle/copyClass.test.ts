import { describe, expect, it, vi } from "vitest";

import type { CallContext } from "../../_shared/callContext.js";
import { OmcClient } from "../../client.js";
import { OmcDiagnosticError } from "../../error-buffer.js";

import { copyClass } from "./copyClass.js";

interface BufferedMessage {
  level: "error" | "warning" | "notification";
  kind: string;
  message: string;
}

const IMPORT_ERROR: BufferedMessage = {
  level: "error",
  kind: "translation",
  message: "Import Modelica.Units.SI not found in scope <top>.",
};

const UNRELATED_ERROR: BufferedMessage = {
  level: "error",
  kind: "translation",
  message: "Class Q.Gone not found in scope Q.",
};

const WARNING: BufferedMessage = {
  level: "warning",
  kind: "translation",
  message: "Parameter p has no value,\n  and will use 0.",
};

const WARNING_NAMING_ERROR: BufferedMessage = {
  level: "warning",
  kind: "translation",
  message: "Class Q.Error has no value for parameter p.",
};

/** The location `messagesReply` and `errorStringOf` attach to every record. */
const AT = "[<interactive>:3:5-3:35:writable]";

/** A `getMessagesStringInternal()` reply in the shape OMC 1.26 prints it. */
function messagesReply(messages: readonly BufferedMessage[]): string {
  const records = messages.map(
    ({ level, kind, message }) => `record OpenModelica.Scripting.ErrorMessage
    info = record OpenModelica.Scripting.SourceInfo
    filename = "<interactive>",
    readonly = false,
    lineStart = 3,
    columnStart = 5,
    lineEnd = 3,
    columnEnd = 35
end OpenModelica.Scripting.SourceInfo;,
    message = ${JSON.stringify(message)},
    kind = .OpenModelica.Scripting.ErrorKind.${kind},
    level = .OpenModelica.Scripting.ErrorLevel.${level},
    id = 0
end OpenModelica.Scripting.ErrorMessage;`,
  );
  return `{${records.join(",")}}\n`;
}

function errorStringOf(messages: readonly BufferedMessage[]): string {
  return messages
    .map(
      ({ level, message }) =>
        `${AT} ${level.charAt(0).toUpperCase()}${level.slice(1)}: ${message}\n`,
    )
    .join("");
}

/**
 * A context whose buffer holds `stale` before the call and gains `buffered`
 * from it. `getErrorString()` reads and clears it; so does
 * `getMessagesStringInternal()` when `clearsOnRead`, as in OMC 1.27.1.
 */
function bufferedCtx(
  response: string,
  buffered: readonly BufferedMessage[],
  stale: readonly BufferedMessage[] = [],
  { clearsOnRead = true }: { clearsOnRead?: boolean } = {},
): CallContext & {
  call: ReturnType<typeof vi.fn>;
  getErrorString: ReturnType<typeof vi.fn>;
} {
  let pending = [...stale];
  return {
    call: vi.fn(async (cmd: string) => {
      if (cmd.startsWith("getMessagesStringInternal(")) {
        const reply = messagesReply(pending);
        if (clearsOnRead) pending = [];
        return reply;
      }
      pending = [...pending, ...buffered];
      return response;
    }),
    getErrorString: vi.fn(async () => {
      const errorString = errorStringOf(pending);
      pending = [];
      return { errorString };
    }),
  };
}

/**
 * OMC 1.27.1's reply after copying a `loadString`-loaded `P.Rel` that
 * declares `X.Length x` through `import X = MwNoSuchLib.Units;`.
 */
const LIVE_IMPORT_REPLY = `{record OpenModelica.Scripting.ErrorMessage
    info = record OpenModelica.Scripting.SourceInfo
    filename = "<fixture:P>",
    readonly = false,
    lineStart = 3,
    columnStart = 5,
    lineEnd = 3,
    columnEnd = 33
end OpenModelica.Scripting.SourceInfo;,
    message = "Import MwNoSuchLib.Units not found in scope <top>.",
    kind = .OpenModelica.Scripting.ErrorKind.translation,
    level = .OpenModelica.Scripting.ErrorLevel.error,
    id = 70
end OpenModelica.Scripting.ErrorMessage;}
`;

describe("copyClass: the error buffer after OMC's verdict", () => {
  it("prints OMC 1.27.1's import record the way its getErrorString() does", async () => {
    const ctx: CallContext = {
      call: async (cmd) =>
        cmd.startsWith("getMessagesStringInternal(")
          ? LIVE_IMPORT_REPLY
          : "true\n",
      getErrorString: async () => ({ errorString: "" }),
    };

    await expect(
      copyClass(ctx, { source: "P.Rel", destination: "W" }),
    ).resolves.toStrictEqual({
      result: true,
      diagnostic:
        "[<fixture:P>:3:5-3:33:writable] Error: Import MwNoSuchLib.Units not found in scope <top>.",
    });
  });

  it("returns the import-resolution error it reads behind a `true`", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR]);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${AT} Error: ${IMPORT_ERROR.message}`,
    });
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("empties a buffer that reading its records leaves intact", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR], [], {
      clearsOnRead: false,
    });

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${AT} Error: ${IMPORT_ERROR.message}`,
    });
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("throws an error read beside the import complaint with every drained record, saying the copy landed", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, UNRELATED_ERROR, WARNING]);

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(
        `copyClass: the copy landed, but OMC reported: ${AT} Error: ${IMPORT_ERROR.message}\n${AT} Error: ${UNRELATED_ERROR.message}\n${AT} Warning: ${WARNING.message}`,
      ),
    );
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("prints a record with no file without a location bracket", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, UNRELATED_ERROR]);
    const call = ctx.call.getMockImplementation();
    ctx.call.mockImplementation(async (cmd: string) => {
      const reply = await call?.(cmd);
      return cmd.startsWith("getMessagesStringInternal(")
        ? String(reply).replaceAll('"<interactive>"', '""')
        : reply;
    });

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(
        `copyClass: the copy landed, but OMC reported: Error: ${IMPORT_ERROR.message}\nError: ${UNRELATED_ERROR.message}`,
      ),
    );
  });

  it("returns an import complaint naming a quoted identifier with a space", async () => {
    const quoted: BufferedMessage = {
      level: "error",
      kind: "translation",
      message: "Import 'My Lib'.Units not found in scope <top>.",
    };
    const ctx = bufferedCtx("true\n", [quoted]);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${AT} Error: ${quoted.message}`,
    });
  });

  it("throws a multi-line error record that follows the import complaint", async () => {
    const translation: BufferedMessage = {
      level: "error",
      kind: "translation",
      message: "Failed to instantiate the copy's\nextends clause.",
    };
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, translation]);

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(
        `copyClass: the copy landed, but OMC reported: ${AT} Error: ${IMPORT_ERROR.message}\n${AT} Error: ${translation.message}`,
      ),
    );
  });

  it("returns a warning read beside the import complaint as diagnostic", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, WARNING]);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${AT} Error: ${IMPORT_ERROR.message}\n${AT} Warning: ${WARNING.message}`,
    });
  });

  it("returns a warning whose text names a class `Error`, not throwing it", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, WARNING_NAMING_ERROR]);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toEqual({
      result: true,
      diagnostic: `${AT} Error: ${IMPORT_ERROR.message}\n${AT} Warning: ${WARNING_NAMING_ERROR.message}`,
    });
  });

  it("does not return what an earlier call left in the buffer", async () => {
    const ctx = bufferedCtx("true\n", [], [WARNING]);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toStrictEqual({ result: true });
  });

  it("does not drain again after a null reply, leaving it to parseMutationSuccess", async () => {
    const ctx = bufferedCtx("\n", []);

    const out = await copyClass(ctx, {
      source: "Q.Rel",
      destination: "RelTop",
    });

    expect(out).toStrictEqual({ result: true });
    expect(ctx.getErrorString).toHaveBeenCalledTimes(2);
    expect(ctx.call).toHaveBeenCalledTimes(1);
  });

  it("returns the cleared buffer text unclassified when the message read rejects", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, UNRELATED_ERROR]);
    const call = ctx.call.getMockImplementation();
    ctx.call.mockImplementation(async (cmd: string) => {
      if (cmd.startsWith("getMessagesStringInternal(")) {
        throw new Error("transport closed");
      }
      return call?.(cmd);
    });

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).resolves.toStrictEqual({
      result: true,
      diagnostic: errorStringOf([IMPORT_ERROR, UNRELATED_ERROR]).trim(),
    });
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("still throws a genuine error it read when the clear after the call rejects", async () => {
    const ctx = bufferedCtx("true\n", [IMPORT_ERROR, UNRELATED_ERROR]);
    const clear = ctx.getErrorString.getMockImplementation();
    ctx.getErrorString.mockImplementationOnce(async () => clear?.());
    ctx.getErrorString.mockRejectedValue(new Error("transport closed"));

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(
        `copyClass: the copy landed, but OMC reported: ${AT} Error: ${IMPORT_ERROR.message}\n${AT} Error: ${UNRELATED_ERROR.message}`,
      ),
    );
  });

  it("still returns the import complaint it read when the clear rejects", async () => {
    const ctx: CallContext = {
      call: async (cmd) =>
        cmd.startsWith("getMessagesStringInternal(")
          ? messagesReply([IMPORT_ERROR])
          : "true\n",
      getErrorString: async () => {
        throw new Error("transport closed");
      },
    };

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).resolves.toStrictEqual({
      result: true,
      diagnostic: `${AT} Error: ${IMPORT_ERROR.message}`,
    });
  });

  it("returns a genuine error unclassified when the clear before the call rejects", async () => {
    const ctx = bufferedCtx("true\n", [UNRELATED_ERROR]);
    ctx.getErrorString.mockRejectedValueOnce(new Error("transport closed"));

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).resolves.toStrictEqual({
      result: true,
      diagnostic: `${AT} Error: ${UNRELATED_ERROR.message}`,
    });
    expect(await ctx.getErrorString()).toEqual({ errorString: "" });
  });

  it("throws an error whose message only mentions an unresolved import mid-text", async () => {
    const mention: BufferedMessage = {
      level: "error",
      kind: "translation",
      message:
        "Failed to rebuild the copy: Import Q.X not found in scope Q.Rel.",
    };
    const ctx = bufferedCtx("true\n", [mention]);

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).rejects.toThrow(
      new OmcDiagnosticError(
        `copyClass: the copy landed, but OMC reported: ${AT} Error: ${mention.message}`,
      ),
    );
  });

  it("keeps a `true` with no diagnostic when both buffer reads reject", async () => {
    const ctx: CallContext = {
      call: async (cmd) => {
        if (cmd.startsWith("getMessagesStringInternal(")) {
          throw new Error("transport closed");
        }
        return "true\n";
      },
      getErrorString: async () => {
        throw new Error("transport closed");
      },
    };

    await expect(
      copyClass(ctx, { source: "Q.Rel", destination: "RelTop" }),
    ).resolves.toStrictEqual({ result: true });
  });

  it("throws OMC's reason for a `false` with a non-empty buffer", async () => {
    const ctx: CallContext = {
      call: async () => "false\n",
      getErrorString: async () => ({
        errorString: "Error: Class Q.Missing not found.\n",
      }),
    };

    await expect(
      copyClass(ctx, { source: "Q.Missing", destination: "Copy" }),
    ).rejects.toThrow(
      new OmcDiagnosticError("copyClass: Error: Class Q.Missing not found."),
    );
  });
});

describe("OmcClient.copyClass", () => {
  it("leaves nothing in the buffer for the next caller to read", async () => {
    let buffer: BufferedMessage[] = [];
    const client = OmcClient.forTransport({
      send: async (cmd) => {
        if (cmd.startsWith("getMessagesStringInternal(")) {
          const reply = messagesReply(buffer);
          buffer = [];
          return reply;
        }
        if (cmd.startsWith("getErrorString")) {
          const reply = JSON.stringify(errorStringOf(buffer));
          buffer = [];
          return reply;
        }
        buffer = [IMPORT_ERROR];
        return "true\n";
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

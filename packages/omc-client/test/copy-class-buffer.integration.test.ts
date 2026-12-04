/**
 * `copyClass` of a class that declares an element through an import OMC
 * cannot resolve answers `true` and lands the copy, yet leaves
 * `Import ... not found in scope <top>.` in the error buffer. An import the
 * class never uses is not resolved, so the copy leaves no error. The wrapper
 * must leave that buffer empty, or the next reader of it picks up a
 * diagnostic that was never its own, and hand the import complaint back as
 * `diagnostic` rather than throw it.
 */

import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, expect, it } from "vitest";

import { OmcClient } from "../src/client.js";
import { describeIf } from "./fixtures.js";

describeIf("copyClass error buffer (live OMC)", () => {
  let client: OmcClient | undefined;
  let packageName: string;
  let copyName: string;

  beforeEach(async () => {
    client = await OmcClient.create({ omcPath: process.env.OMC_PATH ?? "" });
    const suffix = randomBytes(4).toString("hex");
    packageName = `MwCopy_${suffix}`;
    copyName = `MwCopyTop_${suffix}`;
    const { success } = await client.loadString({
      data: `package ${packageName}
  model Rel
    import X = MwNoSuchLib_${suffix}.Units;
    X.Length x;
  end Rel;
end ${packageName};
`,
      filename: `<fixture:${packageName}>`,
    });
    expect(success).toBe(true);
    await client.getErrorString();
  });

  afterEach(async () => {
    if (client === undefined) return;
    for (const typeName of [copyName, packageName]) {
      try {
        await client.deleteClass({ typeName });
      } catch {
        // Already gone or OMC closing.
      }
    }
    await client.close();
    client = undefined;
  });

  it("lands the copy, returns OMC's import error and leaves the buffer empty", async () => {
    const omc = client;
    if (omc === undefined) throw new Error("OmcClient.create did not run");
    const { result, diagnostic } = await omc.copyClass({
      source: `${packageName}.Rel`,
      destination: copyName,
    });

    expect(result).toBe(true);
    expect(diagnostic).toContain("Import");
    expect(await omc.getErrorString()).toEqual({ errorString: "" });
    expect(await omc.existClass({ typeName: copyName })).toEqual({
      exists: true,
    });
  });
});

/**
 * `copyClass` of a class whose import OMC cannot resolve answers `true` and
 * lands the copy, yet leaves `Import ... not found in scope <top>.` in the
 * error buffer. The wrapper must leave that buffer empty, or the next reader
 * of it picks up a diagnostic that was never its own.
 */

import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, expect, it } from "vitest";

import { OmcClient } from "../src/client.js";
import { describeIf } from "./fixtures.js";

describeIf("copyClass error buffer (live OMC)", () => {
  let client: OmcClient;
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
    import SI = Modelica.Units.SI;
    Real x;
  equation
    x = 1;
  end Rel;
end ${packageName};
`,
      filename: `<fixture:${packageName}>`,
    });
    expect(success).toBe(true);
    await client.getErrorString();
  });

  afterEach(async () => {
    for (const typeName of [copyName, packageName]) {
      try {
        await client.deleteClass({ typeName });
      } catch {
        // Already gone or OMC closing.
      }
    }
    await client.close();
  });

  it("lands the copy and leaves the buffer empty", async () => {
    const { result } = await client.copyClass({
      source: `${packageName}.Rel`,
      destination: copyName,
    });

    expect(result).toBe(true);
    expect(await client.getErrorString()).toEqual({ errorString: "" });
    expect(await client.existClass({ typeName: copyName })).toEqual({
      exists: true,
    });
  });
});

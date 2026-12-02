/**
 * `parseMutationSuccess` treats any non-empty error buffer after a `false` or
 * null answer as failure, stricter than `looksLikeError`. That is only sound
 * if no mutation routed through it succeeds and leaves a warning or
 * notification behind, and if a `false` or null answer leaves the buffer
 * empty or holding a hard error. The first table sends those wrappers'
 * commands raw, chosen to succeed, and requires an empty buffer afterwards;
 * the call is raw because the wrappers skip the buffer entirely on a `true`
 * answer. The second covers every wrapper routed through
 * `parseMutationSuccess` with a command OMC refuses with `false` or null, and
 * requires the buffer to be empty or hold only hard errors.
 *
 * Each case gets a fresh, name-randomized package, since every case mutates
 * it.
 */

import { randomBytes } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { looksLikeError, OmcClient, type OmcCommand } from "../src/index.js";
import { describeIf } from "./fixtures.js";

function fixtureSource(pkg: string): string {
  return `package ${pkg}
  model Base
    parameter Real k = 1.0;
  end Base;
  connector Pin
    Real v;
    flow Real i;
  end Pin;
  model A
    extends Base(k = 2);
    parameter Real g(unit = "m") = 3 annotation(Dialog(group = "Gains"));
    Base b(k = 5);
    replaceable model M = Base constrainedby Base;
    Pin p;
  end A;
  model User
    A a(redeclare model M = Base);
    A a2(g = 4);
  end User;
  model Broken
    MwUndefined.Type u;
  end Broken;
  model Tagged
    annotation(__Dymola_tag = "legacy");
  end Tagged;
  function F
    input Real x;
    output Real y;
  algorithm
    y := 2 * x;
  end F;
end ${pkg};
`;
}

interface MutationCase {
  name: string;
  command: (pkg: string) => OmcCommand;
  /** Top-level classes the case creates besides the fixture package. */
  createdTopLevel?: (pkg: string) => string[];
}

const cases: MutationCase[] = [
  {
    name: "deleteClass of a class other classes still reference",
    command: (pkg) => `deleteClass(${pkg}.Base)`,
  },
  {
    name: "deleteClass of a model holding a component of an undefined type",
    command: (pkg) => `deleteClass(${pkg}.Broken)`,
  },
  {
    name: "setComponentProperties moving a modified component into protected",
    command: (pkg) =>
      `setComponentProperties(${pkg}.A, b, {false,false,false,true,false}, {""}, {false,false}, {""})`,
  },
  {
    name: "setComponentProperties making a parameter of an undefined type",
    command: (pkg) =>
      `setComponentProperties(${pkg}.Broken, u, {false,false,false,false,false}, {"parameter"}, {false,false}, {""})`,
  },
  {
    name: "removeComponentModifiers on a parameter with a unit and a Dialog annotation",
    command: (pkg) => `removeComponentModifiers(${pkg}.A, "g", false)`,
  },
  {
    name: "removeComponentModifiers keeping a redeclare",
    command: (pkg) => `removeComponentModifiers(${pkg}.User, "a", true)`,
  },
  {
    name: "removeComponentModifiers dropping a plain value modifier",
    command: (pkg) => `removeComponentModifiers(${pkg}.User, "a2", false)`,
  },
  {
    name: "removeElementModifiers dropping a redeclare",
    command: (pkg) => `removeElementModifiers(${pkg}.User, "a", false)`,
  },
  {
    name: "removeElementModifiers on a component of a local type",
    command: (pkg) => `removeElementModifiers(${pkg}.A, "b", false)`,
  },
  {
    name: "removeExtendsModifiers on an extends clause",
    command: (pkg) => `removeExtendsModifiers(${pkg}.A, ${pkg}.Base, false)`,
  },
  {
    name: "moveClassToTop of the last class",
    command: (pkg) => `moveClassToTop(${pkg}.F)`,
  },
  {
    name: "moveClassToBottom of the first class",
    command: (pkg) => `moveClassToBottom(${pkg}.Base)`,
  },
  {
    name: "setClassComment on a class carrying a vendor annotation",
    command: (pkg) => `setClassComment(${pkg}.Tagged, "described")`,
  },
  {
    name: "setDocumentationAnnotation with well-formed HTML",
    command: (pkg) =>
      `setDocumentationAnnotation(${pkg}.A, "<html><p>Documented.</p></html>", "<html><ul><li>First.</li></ul></html>")`,
  },
  {
    name: "setDocumentationAnnotation with malformed HTML",
    command: (pkg) =>
      `setDocumentationAnnotation(${pkg}.User, "<html><p>Unclosed <b>tags", "")`,
  },
  {
    name: "newModel inside a package",
    command: (pkg) => `newModel(Fresh, ${pkg})`,
  },
  {
    name: "copyClass of a model within its package",
    command: (pkg) => `copyClass(${pkg}.A, "ACopy", ${pkg})`,
  },
  {
    name: "copyClass of a whole package to the top level",
    command: (pkg) => `copyClass(${pkg}, "${pkg}_Copy")`,
    createdTopLevel: (pkg) => [`${pkg}_Copy`],
  },
];

const refusals: Omit<MutationCase, "createdTopLevel">[] = [
  {
    name: "removeComponentModifiers on a component that does not exist",
    command: (pkg) => `removeComponentModifiers(${pkg}.A, "zz", false)`,
  },
  {
    name: "removeComponentModifiers on an inherited parameter",
    command: (pkg) => `removeComponentModifiers(${pkg}.A, "k", false)`,
  },
  {
    name: "removeElementModifiers on a component that does not exist",
    command: (pkg) => `removeElementModifiers(${pkg}.User, "zz", false)`,
  },
  {
    name: "deleteClass of a class that does not exist",
    command: (pkg) => `deleteClass(${pkg}.Nope)`,
  },
  {
    name: "setComponentProperties making a connector component both flow and stream",
    command: (pkg) =>
      `setComponentProperties(${pkg}.A, p, {false,true,true,false,false}, {""}, {false,false}, {""})`,
  },
  {
    name: "moveClassToTop of a class that does not exist",
    command: (pkg) => `moveClassToTop(${pkg}.Nope)`,
  },
  {
    name: "moveClassToBottom of a class that does not exist",
    command: (pkg) => `moveClassToBottom(${pkg}.Nope)`,
  },
  {
    name: "setClassComment on a class that does not exist",
    command: (pkg) => `setClassComment(${pkg}.Nope, "described")`,
  },
  {
    name: "setDocumentationAnnotation on a class that does not exist",
    command: (pkg) =>
      `setDocumentationAnnotation(${pkg}.Nope, "<html></html>", "")`,
  },
  {
    name: "removeExtendsModifiers on a class that does not exist",
    command: (pkg) => `removeExtendsModifiers(${pkg}.Nope, ${pkg}.Base, false)`,
  },
  {
    name: "copyClass of a class that does not exist",
    command: (pkg) => `copyClass(${pkg}.Nope, "Copied", ${pkg})`,
  },
  {
    name: "newModel into a package that does not exist",
    command: (pkg) => `newModel(Fresh, ${pkg}.Nope)`,
  },
];

function onlyHardErrors(errorString: string): boolean {
  return (
    errorString === "" ||
    (looksLikeError(errorString) &&
      !/\b(?:Warning|Notification):/.test(errorString))
  );
}

describeIf("mutation error buffers against live OMC", () => {
  let client: OmcClient;
  let pkg: string;
  let toDelete: string[];

  beforeAll(async () => {
    client = await OmcClient.create({ omcPath: process.env.OMC_PATH ?? "" });
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(async () => {
    pkg = `MwTest_${randomBytes(4).toString("hex")}`;
    toDelete = [pkg];
    const { success } = await client.loadString({
      data: fixtureSource(pkg),
      filename: `<fixture:${pkg}>`,
    });
    const { errorString } = await client.getErrorString();
    if (!success) {
      throw new Error(`loadString failed for ${pkg}: ${errorString}`);
    }
  });

  afterEach(async () => {
    for (const typeName of toDelete) {
      await client.deleteClass({ typeName }).catch(() => undefined);
    }
  });

  it.each(cases)(
    "$name leaves the error buffer empty",
    async ({ command, createdTopLevel }) => {
      toDelete.push(...(createdTopLevel?.(pkg) ?? []));

      const reply = await client.call(command(pkg));
      const { errorString } = await client.getErrorString();

      expect(["true", ""]).toContain(reply.trim());
      expect(errorString).toBe("");
    },
  );

  it.each(refusals)(
    "$name is refused, leaving the buffer empty or holding only errors",
    async ({ command }) => {
      const reply = await client.call(command(pkg));
      const { errorString } = await client.getErrorString();

      const answer = reply.trim();
      // A null answer is OMC's other refusal shape; newModel uses it. With an
      // empty buffer, parseMutationSuccess would read it as success.
      expect(["false", ""]).toContain(answer);
      if (answer === "") {
        expect(errorString, "buffer after a null refusal").not.toBe("");
      }
      expect(
        onlyHardErrors(errorString),
        `buffer after a refusal: ${errorString}`,
      ).toBe(true);
    },
  );
});

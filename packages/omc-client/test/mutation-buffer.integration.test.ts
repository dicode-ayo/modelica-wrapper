/**
 * `parseMutationSuccess` reads any non-empty error buffer after a `false` or
 * null answer as failure, stricter than `looksLikeError`, on the grounds that
 * no mutation routed through it succeeds and leaves only a warning or
 * notification behind. These pin that ground against the live OMC: each case
 * sends, raw, a command one of those wrappers sends, chosen to succeed, and
 * the buffer it leaves must be empty. The raw call matters because the
 * wrappers trust a `true` answer without reading the buffer at all. A failure
 * here after the OMC pin moves means the verdict rule needs `looksLikeError`
 * instead of non-emptiness.
 *
 * Each case gets a fresh, name-randomized package, since every case mutates
 * it.
 */

import { randomBytes } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { OmcClient, type OmcCommand } from "../src/index.js";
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

describeIf("mutations leave no warning-only buffer", () => {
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
      await client.getErrorString();

      const reply = await client.call(command(pkg));
      const { errorString } = await client.getErrorString();

      expect(reply.trim()).not.toBe("false");
      expect(errorString).toBe("");
    },
  );
});

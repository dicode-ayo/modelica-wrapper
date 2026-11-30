/**
 * Unit tests for workspace entry-point discovery. No OMC, no vscode — just
 * fixture directories built in a temp dir.
 */

import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { deriveEntryPoints, discoverEntryPoints } from "./workspace-scan.js";

/**
 * Every `.mo` file under `root`, recursively, including hidden-directory
 * entries — matching what a real `**\/*.mo` glob would return.
 */
async function walkAllMoFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(p);
      } else if (entry.isFile() && entry.name.endsWith(".mo")) {
        out.push(p);
      }
    }
  }
  await walk(root);
  return out;
}

async function writeMo(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text);
}

describe("discoverEntryPoints", () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "ws-scan-"));
  });
  afterEach(async () => {
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  it("returns [] for empty roots / nonexistent dir", async () => {
    expect(await discoverEntryPoints([])).toEqual([]);
    expect(
      await discoverEntryPoints([path.join(tmp, "does-not-exist")]),
    ).toEqual([]);
  });

  it("root package.mo wins — siblings aren't enumerated", async () => {
    // When the workspace IS a package, loading <root>/package.mo pulls the
    // whole subtree. We must NOT also enumerate sibling files, or OMC
    // would see them twice (once standalone, once via the package).
    await fsp.writeFile(
      path.join(tmp, "package.mo"),
      "package Root\nend Root;\n",
    );
    await fsp.writeFile(
      path.join(tmp, "Other.mo"),
      "model Other\nend Other;\n",
    );
    await fsp.mkdir(path.join(tmp, "Sub"));
    await fsp.writeFile(
      path.join(tmp, "Sub", "package.mo"),
      "within Root;\npackage Sub\nend Sub;\n",
    );

    expect(await discoverEntryPoints([tmp])).toEqual([
      path.join(tmp, "package.mo"),
    ]);
  });

  it("standalone .mo files at root are picked up", async () => {
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await fsp.writeFile(path.join(tmp, "Bar.mo"), "model Bar\nend Bar;\n");
    const found = await discoverEntryPoints([tmp]);
    expect(found.sort()).toEqual(
      [path.join(tmp, "Bar.mo"), path.join(tmp, "Foo.mo")].sort(),
    );
  });

  it("subdirectory packages are picked up via their package.mo", async () => {
    // No root package.mo here, so subdirectories with a package.mo become
    // their own entry points.
    await fsp.mkdir(path.join(tmp, "LibA"));
    await fsp.writeFile(
      path.join(tmp, "LibA", "package.mo"),
      "package LibA\nend LibA;\n",
    );
    await fsp.mkdir(path.join(tmp, "LibB"));
    await fsp.writeFile(
      path.join(tmp, "LibB", "package.mo"),
      "package LibB\nend LibB;\n",
    );
    // A subdirectory WITHOUT package.mo should be ignored.
    await fsp.mkdir(path.join(tmp, "notAPackage"));
    await fsp.writeFile(
      path.join(tmp, "notAPackage", "Foo.mo"),
      "model Foo\nend Foo;\n",
    );

    const found = await discoverEntryPoints([tmp]);
    expect(found.sort()).toEqual(
      [
        path.join(tmp, "LibA", "package.mo"),
        path.join(tmp, "LibB", "package.mo"),
      ].sort(),
    );
  });

  it("mixed: standalone files + subdirectory packages at the same level", async () => {
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await fsp.mkdir(path.join(tmp, "LibA"));
    await fsp.writeFile(
      path.join(tmp, "LibA", "package.mo"),
      "package LibA\nend LibA;\n",
    );
    const found = await discoverEntryPoints([tmp]);
    expect(found.sort()).toEqual(
      [path.join(tmp, "Foo.mo"), path.join(tmp, "LibA", "package.mo")].sort(),
    );
  });

  it("skips hidden entries (dotfiles, .git, .vscode, …)", async () => {
    // A `.mo` file inside `.git` should not be loaded as a model — and
    // `.vscode` shouldn't be peeked into for a package.mo either.
    await fsp.mkdir(path.join(tmp, ".git"));
    await fsp.writeFile(
      path.join(tmp, ".git", "something.mo"),
      "model X\nend X;\n",
    );
    await fsp.writeFile(path.join(tmp, ".hidden.mo"), "model H\nend H;\n");
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    expect(await discoverEntryPoints([tmp])).toEqual([
      path.join(tmp, "Foo.mo"),
    ]);
  });

  it("a library nested below a plain directory is an entry point", async () => {
    await writeMo(
      path.join(tmp, "libs", "MyLib", "package.mo"),
      "package MyLib\nend MyLib;\n",
    );
    expect(await discoverEntryPoints([tmp])).toEqual([
      path.join(tmp, "libs", "MyLib", "package.mo"),
    ]);
  });

  it("a package.mo inside another package's directory is not an entry point", async () => {
    await writeMo(
      path.join(tmp, "libs", "Lib", "package.mo"),
      "package Lib\nend Lib;\n",
    );
    await writeMo(
      path.join(tmp, "libs", "Lib", "Sub", "package.mo"),
      "within Lib;\npackage Sub\nend Sub;\n",
    );
    expect(await discoverEntryPoints([tmp])).toEqual([
      path.join(tmp, "libs", "Lib", "package.mo"),
    ]);
  });

  it("skips a package.mo under a hidden directory below the top level", async () => {
    await writeMo(
      path.join(tmp, "libs", ".cache", "Hidden", "package.mo"),
      "package Hidden\nend Hidden;\n",
    );
    const visible = path.join(tmp, "libs", "MyLib", "package.mo");
    await writeMo(visible, "package MyLib\nend MyLib;\n");
    expect(await discoverEntryPoints([tmp])).toEqual([visible]);
  });

  it("a standalone .mo in a plain subdirectory is not an entry point", async () => {
    const lib = path.join(tmp, "libs", "MyLib", "package.mo");
    await writeMo(lib, "package MyLib\nend MyLib;\n");
    await writeMo(path.join(tmp, "libs", "Foo.mo"), "model Foo\nend Foo;\n");
    await writeMo(
      path.join(tmp, "libs", "deeper", "Bar.mo"),
      "model Bar\nend Bar;\n",
    );
    expect(await discoverEntryPoints([tmp])).toEqual([lib]);
  });

  it("non-.mo files at root are ignored", async () => {
    await fsp.writeFile(path.join(tmp, "README.md"), "# hi\n");
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    expect(await discoverEntryPoints([tmp])).toEqual([
      path.join(tmp, "Foo.mo"),
    ]);
  });

  it("multiple workspace roots are scanned independently", async () => {
    const tmp2 = await fsp.mkdtemp(path.join(os.tmpdir(), "ws-scan-2-"));
    try {
      await fsp.writeFile(path.join(tmp, "A.mo"), "model A\nend A;\n");
      await fsp.writeFile(path.join(tmp2, "package.mo"), "package B\nend B;\n");
      const found = await discoverEntryPoints([tmp, tmp2]);
      expect(found).toEqual([
        path.join(tmp, "A.mo"),
        path.join(tmp2, "package.mo"),
      ]);
    } finally {
      await fsp.rm(tmp2, { recursive: true, force: true });
    }
  });
});

describe("deriveEntryPoints", () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "ws-derive-"));
  });
  afterEach(async () => {
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  /** Asserts `deriveEntryPoints` agrees with `discoverEntryPoints` for `roots`. */
  async function expectAgreement(roots: string[]): Promise<void> {
    const allMoFiles = (
      await Promise.all(roots.map((root) => walkAllMoFiles(root)))
    ).flat();
    const derived = deriveEntryPoints(allMoFiles, roots);
    const discovered = await discoverEntryPoints(roots);
    expect(derived.sort()).toEqual(discovered.sort());
  }

  it("returns [] for empty roots / no files", async () => {
    expect(deriveEntryPoints([], [])).toEqual([]);
    await expectAgreement([tmp]);
  });

  it("root package.mo wins — siblings aren't enumerated", async () => {
    await fsp.writeFile(
      path.join(tmp, "package.mo"),
      "package Root\nend Root;\n",
    );
    await fsp.writeFile(
      path.join(tmp, "Other.mo"),
      "model Other\nend Other;\n",
    );
    await fsp.mkdir(path.join(tmp, "Sub"));
    await fsp.writeFile(
      path.join(tmp, "Sub", "package.mo"),
      "within Root;\npackage Sub\nend Sub;\n",
    );
    await expectAgreement([tmp]);
  });

  it("standalone .mo files at root are picked up", async () => {
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await fsp.writeFile(path.join(tmp, "Bar.mo"), "model Bar\nend Bar;\n");
    await expectAgreement([tmp]);
  });

  it("subdirectory packages are picked up via their package.mo", async () => {
    await fsp.mkdir(path.join(tmp, "LibA"));
    await fsp.writeFile(
      path.join(tmp, "LibA", "package.mo"),
      "package LibA\nend LibA;\n",
    );
    await fsp.mkdir(path.join(tmp, "LibB"));
    await fsp.writeFile(
      path.join(tmp, "LibB", "package.mo"),
      "package LibB\nend LibB;\n",
    );
    // A subdirectory WITHOUT package.mo is ignored, even though its own
    // nested .mo file is present in the flat list handed to deriveEntryPoints.
    await fsp.mkdir(path.join(tmp, "notAPackage"));
    await fsp.writeFile(
      path.join(tmp, "notAPackage", "Foo.mo"),
      "model Foo\nend Foo;\n",
    );
    await expectAgreement([tmp]);
  });

  it("mixed: standalone files + subdirectory packages at the same level", async () => {
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await fsp.mkdir(path.join(tmp, "LibA"));
    await fsp.writeFile(
      path.join(tmp, "LibA", "package.mo"),
      "package LibA\nend LibA;\n",
    );
    await expectAgreement([tmp]);
  });

  it("skips hidden entries (dotfiles, .git, .vscode, …) even though the flat list still contains them", async () => {
    await fsp.mkdir(path.join(tmp, ".git"));
    await fsp.writeFile(
      path.join(tmp, ".git", "something.mo"),
      "model X\nend X;\n",
    );
    await fsp.writeFile(path.join(tmp, ".hidden.mo"), "model H\nend H;\n");
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await expectAgreement([tmp]);
  });

  it("skips a hidden subdirectory's own package.mo", async () => {
    await fsp.mkdir(path.join(tmp, ".hidden"));
    await fsp.writeFile(
      path.join(tmp, ".hidden", "package.mo"),
      "package Hidden\nend Hidden;\n",
    );
    await fsp.writeFile(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    await expectAgreement([tmp]);
  });

  it("a library nested below a plain directory is an entry point", async () => {
    const nested = path.join(tmp, "libs", "MyLib", "package.mo");
    await writeMo(nested, "package MyLib\nend MyLib;\n");
    await writeMo(
      path.join(tmp, "libs", "MyLib", "Pump.mo"),
      "within MyLib;\nmodel Pump\nend Pump;\n",
    );
    await writeMo(path.join(tmp, "Foo.mo"), "model Foo\nend Foo;\n");
    expect(deriveEntryPoints(await walkAllMoFiles(tmp), [tmp]).sort()).toEqual(
      [nested, path.join(tmp, "Foo.mo")].sort(),
    );
    await expectAgreement([tmp]);
  });

  it("a package.mo inside another package's directory is not an entry point", async () => {
    await writeMo(
      path.join(tmp, "libs", "Lib", "package.mo"),
      "package Lib\nend Lib;\n",
    );
    await writeMo(
      path.join(tmp, "libs", "Lib", "Sub", "package.mo"),
      "within Lib;\npackage Sub\nend Sub;\n",
    );
    await writeMo(
      path.join(tmp, "libs", "Lib", "Sub", "Deep", "package.mo"),
      "within Lib.Sub;\npackage Deep\nend Deep;\n",
    );
    expect(deriveEntryPoints(await walkAllMoFiles(tmp), [tmp])).toEqual([
      path.join(tmp, "libs", "Lib", "package.mo"),
    ]);
    await expectAgreement([tmp]);
  });

  it("skips a package.mo under a hidden directory below the top level", async () => {
    await writeMo(
      path.join(tmp, "libs", ".cache", "Hidden", "package.mo"),
      "package Hidden\nend Hidden;\n",
    );
    const visible = path.join(tmp, "libs", "MyLib", "package.mo");
    await writeMo(visible, "package MyLib\nend MyLib;\n");
    expect(deriveEntryPoints(await walkAllMoFiles(tmp), [tmp])).toEqual([
      visible,
    ]);
    await expectAgreement([tmp]);
  });

  it("a standalone .mo in a plain subdirectory is not an entry point", async () => {
    const lib = path.join(tmp, "libs", "MyLib", "package.mo");
    await writeMo(lib, "package MyLib\nend MyLib;\n");
    await writeMo(path.join(tmp, "libs", "Foo.mo"), "model Foo\nend Foo;\n");
    await writeMo(
      path.join(tmp, "libs", "deeper", "Bar.mo"),
      "model Bar\nend Bar;\n",
    );
    expect(deriveEntryPoints(await walkAllMoFiles(tmp), [tmp])).toEqual([lib]);
    await expectAgreement([tmp]);
  });

  it("multiple workspace roots are derived independently", async () => {
    const tmp2 = await fsp.mkdtemp(path.join(os.tmpdir(), "ws-derive-2-"));
    try {
      await fsp.writeFile(path.join(tmp, "A.mo"), "model A\nend A;\n");
      await fsp.writeFile(path.join(tmp2, "package.mo"), "package B\nend B;\n");
      await expectAgreement([tmp, tmp2]);
    } finally {
      await fsp.rm(tmp2, { recursive: true, force: true });
    }
  });

  it("lists an earlier root's entries before a later root's", () => {
    const rootA = path.join(tmp, "a");
    const rootB = path.join(tmp, "b");
    const files = [
      path.join(rootB, "B1.mo"),
      path.join(rootA, "A1.mo"),
      path.join(rootB, "Lib", "package.mo"),
      path.join(rootA, "Lib", "package.mo"),
    ];

    const derived = deriveEntryPoints(files, [rootA, rootB]);

    expect(derived).toHaveLength(4);
    const lastA = Math.max(
      ...derived.flatMap((f, i) => (f.startsWith(rootA + path.sep) ? [i] : [])),
    );
    const firstB = derived.findIndex((f) => f.startsWith(rootB + path.sep));
    expect(lastA).toBeLessThan(firstB);
  });

  it("ignores a .mo path outside every root", () => {
    const outside = path.join(os.tmpdir(), "elsewhere", "Foo.mo");
    expect(deriveEntryPoints([outside], [tmp])).toEqual([]);
  });
});

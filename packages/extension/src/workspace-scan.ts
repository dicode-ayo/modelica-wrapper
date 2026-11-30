/**
 * Scan for Modelica entry points in a set of workspace folders.
 * Pure of vscode imports so it can be unit-tested with a temp directory.
 *
 * Discovery rules per folder:
 *   1. `<root>/package.mo` — the workspace IS a package; this single file is
 *      the only entry point (OMC's loadFile treats it like loadModel).
 *   2. Otherwise, every top-level `<root>/*.mo` standalone file. A standalone
 *      file in a plain subdirectory is not an entry point.
 *   3. Every `package.mo` at any depth with no `package.mo` in a directory
 *      between it and the root, e.g. `<root>/libs/MyLib/package.mo`.
 *
 * Paths with a hidden segment (starting with `.`) at any depth are skipped —
 * `.git`, `.vscode`, etc. Nothing inside a package directory is an entry
 * point of its own: loading its `package.mo` pulls the whole subtree.
 */

import type { Dirent } from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";

import { pathExists } from "./fs-util.js";

const PACKAGE_FILE = "package.mo";

/**
 * Kept permanently as the reference implementation `deriveEntryPoints` is
 * checked against in `workspace-scan.test.ts`'s differential test — no
 * production code calls this directly.
 */
export async function discoverEntryPoints(roots: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const root of roots) {
    const rootPkg = path.join(root, PACKAGE_FILE);
    if (await pathExists(rootPkg)) {
      out.push(rootPkg);
      continue;
    }
    const entries = await readdirOrEmpty(root);
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isFile() && entry.name.endsWith(".mo")) {
        out.push(path.join(root, entry.name));
      }
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
      await collectPackages(path.join(root, entry.name), out);
    }
  }
  return out;
}

async function collectPackages(dir: string, out: string[]): Promise<void> {
  const pkg = path.join(dir, PACKAGE_FILE);
  if (await pathExists(pkg)) {
    out.push(pkg);
    return;
  }
  for (const entry of await readdirOrEmpty(dir)) {
    if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
    await collectPackages(path.join(dir, entry.name), out);
  }
}

async function readdirOrEmpty(dir: string): Promise<Dirent[]> {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * The same discovery rules as {@link discoverEntryPoints}, but derived
 * from an already-known flat list of `.mo` paths (e.g. a recursive
 * `**\/*.mo` glob) instead of walking disk — so a caller that already has
 * such a list (the mo-file-watcher's own reseed) can reuse it rather than
 * paying for a second scan. `allMoFiles` need not be scoped to `roots`; paths
 * outside every root are ignored.
 */
export function deriveEntryPoints(
  allMoFiles: readonly string[],
  roots: readonly string[],
): string[] {
  const files = new Set(allMoFiles.map((f) => path.resolve(f)));
  const out: string[] = [];
  for (const rawRoot of roots) {
    const root = path.resolve(rawRoot);
    const rootPkg = path.join(root, PACKAGE_FILE);
    if (files.has(rootPkg)) {
      out.push(rootPkg);
      continue;
    }

    const topLevelFiles: string[] = [];
    const packages: string[] = [];
    for (const file of files) {
      // A `..` segment (the file sits outside this root) is caught by the
      // same dot-prefix check that skips `.git`, `.vscode`, and dotfiles.
      const segments = path.relative(root, file).split(path.sep);
      if (segments.some((s) => s === "" || s.startsWith("."))) continue;
      if (segments.length === 1) {
        topLevelFiles.push(file);
      } else if (
        segments.at(-1) === PACKAGE_FILE &&
        !hasEnclosingPackage(files, root, segments)
      ) {
        packages.push(file);
      }
    }
    out.push(...topLevelFiles, ...packages);
  }
  return out;
}

/**
 * Whether a directory strictly between `root` and the `package.mo` at
 * `segments` holds its own `package.mo`.
 */
function hasEnclosingPackage(
  files: ReadonlySet<string>,
  root: string,
  segments: readonly string[],
): boolean {
  for (let depth = 1; depth < segments.length - 1; depth++) {
    const ancestorPkg = path.join(
      root,
      ...segments.slice(0, depth),
      PACKAGE_FILE,
    );
    if (files.has(ancestorPkg)) return true;
  }
  return false;
}

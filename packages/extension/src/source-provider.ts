/**
 * Writable virtual filesystem for Modelica source listings.
 *
 * URIs use the `modelica-source` scheme; the path is the dotted Modelica
 * name suffixed with `.mo` (e.g. `modelica-source:/Modelica.Blocks.Math.Add.mo`).
 * Content is OMC's pretty-printed source via `listFile(<typeName>)`.
 *
 * Behavior:
 *  - `readFile`  → OMC `listFile`
 *  - `writeFile` → parse-validate via OMC `loadString`; on success, persist
 *    to disk. Two paths:
 *      (a) Class already has a real on-disk source (`fileName` is an
 *          absolute disk path): write through to that path.
 *      (b) Class is OMC-memory-only (fileName is empty or a pseudo-URI like
 *          `<runtime:...>` / `modelica-source:...`): materialize under the
 *          workspace folder as nested directories with `package.mo` files
 *          mirroring the dotted name (e.g. `MyLib.Sub.Model` →
 *          `<ws>/MyLib/package.mo` + `<ws>/MyLib/Sub/package.mo` +
 *          `<ws>/MyLib/Sub/Model.mo`). Existing parent package.mo files are
 *          left untouched; only missing ones are created. After writing,
 *          `setSourceFile` tells OMC where the class now lives so subsequent
 *          saves take path (a).
 *  - `stat`      → reports `Readonly` permission when the class's write
 *    verdict refuses (e.g. MSL libraries installed under
 *    `~/.openmodelica/libraries`). VSCode then refuses to write.
 *  - `notifySourceChanged(typeName)` — fired by commands that mutate OMC
 *    state outside `writeFile` (e.g. `addComponent`, `addConnection`). This
 *    bumps the per-URI mtime and emits `onDidChangeFile`, so open editors
 *    auto-reload.
 *
 * Two events carry a change. `onDidChangeFile` is VSCode's reload trigger;
 * `onDidChangeSource` is the class-invalidation signal and fires for every
 * changed class. They differ only for a class held by
 * {@link whileBufferIsSource}: its buffer already holds the text OMC just
 * loaded, so a reload would only swap in `listFile`'s pretty-print and land
 * that rewrite on the buffer's undo stack. A held class's mtime stays put too,
 * since a bumped mtime with no reload reads as "modified on disk" at the next
 * save.
 *
 * Conversion from `TextDocumentContentProvider` to `FileSystemProvider`
 * makes the editor buffer writable, which Phase 2's auto-check pipeline
 * depends on (typing into the buffer must be observable via
 * `onDidChangeTextDocument`).
 */

import * as vscode from "vscode";

import {
  isLikelyDiskPath,
  linkPersistedClass,
  persistClass,
  withErrorBuffer,
  type OmcClient,
} from "@dicode/omc-client";

import { errorDetail } from "./error-detail.js";
import { log } from "./logger.js";

import {
  fileOwnerClass,
  realSourceFilename,
  type FileOwnerClient,
} from "./file-owner.js";
import {
  bufferRefusal,
  multiEntityMessage,
  multipleTopLevelClasses,
} from "./single-entity-file.js";
import type { SelfWriteGuard } from "./self-write-guard.js";
import type { WriteVerdicts } from "./write-verdict.js";

export const MODELICA_SOURCE_SCHEME = "modelica-source";

type EnsureClient = () => Promise<OmcClient>;

export class ModelicaSourceProvider implements vscode.FileSystemProvider {
  private readonly _onDidChangeFile = new vscode.EventEmitter<
    vscode.FileChangeEvent[]
  >();
  readonly onDidChangeFile = this._onDidChangeFile.event;

  private readonly _onDidChangeSource = new vscode.EventEmitter<
    vscode.FileChangeEvent[]
  >();
  readonly onDidChangeSource = this._onDidChangeSource.event;

  /** Per-URI version counter used as mtime; bumped on write + external invalidate. */
  private readonly versions = new Map<string, number>();

  constructor(
    private readonly ensureClient: EnsureClient,
    private readonly guard: SelfWriteGuard,
    private readonly verdicts: WriteVerdicts,
  ) {}

  // No real watchers; OMC mutations are surfaced via `notifySourceChanged`.
  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const typeName = qualifiedNameFromUri(uri);
    if (!typeName) throw vscode.FileSystemError.FileNotFound(uri);
    const mtime = this.versions.get(uri.toString()) ?? 0;
    // A custom editor (the diagram) restores its document by URI on window
    // reload, which can `stat` a class before workspace-autoload has loaded it
    // — or one that no longer exists. Throwing here surfaces as VSCode's opaque
    // "Unable to resolve resource"; resolve to an empty file instead so the
    // editor opens and can report a clean not-loaded state.
    try {
      const client = await this.ensureClient();
      const { contents } = await client.listFile({ typeName });
      const verdict = await this.verdicts.forClass(client, typeName, "edit");
      return {
        type: vscode.FileType.File,
        ctime: 0,
        mtime,
        size: Buffer.byteLength(contents, "utf8"),
        ...(verdict.ok ? {} : { permissions: vscode.FilePermission.Readonly }),
      };
    } catch (err) {
      log.warn(
        "modelicaSource",
        `stat ${typeName} failed; resolving as empty: ${errorDetail(err)}`,
      );
      return { type: vscode.FileType.File, ctime: 0, mtime, size: 0 };
    }
  }

  readDirectory(): [string, vscode.FileType][] {
    return [];
  }

  createDirectory(): void {
    /* no-op: we expose a single flat namespace */
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const typeName = qualifiedNameFromUri(uri);
    if (!typeName) throw vscode.FileSystemError.FileNotFound(uri);
    try {
      const client = await this.ensureClient();
      const { contents } = await client.listFile({ typeName });
      await this.verdicts.capture(client, typeName);
      return Buffer.from(contents, "utf8");
    } catch (err) {
      // Mirror `stat`: a class that isn't loaded (or no longer exists) reads as
      // empty rather than hard-failing the editor that opened it.
      log.warn(
        "modelicaSource",
        `readFile ${typeName} failed; returning empty: ${errorDetail(err)}`,
      );
      return new Uint8Array();
    }
  }

  async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const typeName = qualifiedNameFromUri(uri);
    if (!typeName) throw vscode.FileSystemError.FileNotFound(uri);

    const client = await this.ensureClient();

    // Refuse before any OMC mutation so a save can't corrupt an installed
    // library's source.
    const verdict = await this.verdicts.forClass(client, typeName, "save");
    if (!verdict.ok) {
      throw vscode.FileSystemError.NoPermissions(verdict.reason);
    }

    const text = Buffer.from(content).toString("utf8");

    // A transient OMC failure makes `readFile` seed an EMPTY buffer for a real
    // class; saving that would `loadString("")` (no error) and truncate the
    // on-disk source. A class never legitimately has empty source, so refuse.
    if (text.trim().length === 0) {
      throw vscode.FileSystemError.Unavailable(
        `refusing to save empty source over ${typeName}`,
      );
    }

    // Read for `fileName` — the verdict above consumed only the permission.
    const info = await client.getClassInformation({ typeName });
    const onDisk = isLikelyDiskPath(info.fileName);

    // OMC keys a class to its file, so a class stored inline in a shared
    // `package.mo` stays in place with its siblings — passing a per-class
    // pseudo-filename evicts it from that file. A memory-only class has no
    // disk path yet, so it carries the buffer URI until `setSourceFile`.
    const bindFilename = onDisk ? info.fileName : uri.toString();

    // Both screens sit ahead of the `loadString` below to keep this method's
    // "refuse before any OMC mutation" promise. The buffer would bind every
    // class it declares to `bindFilename`; the file may have gained a class
    // from an external edit since it loaded. Either way the write that follows
    // reconstructs the file from one class and drops the rest (#452). A file
    // OMC cannot parse falls through — refusing there would block saving a fix
    // over a corrupted file, and the buffer screen still holds. The screens
    // can leave a diagnostic in OMC's buffer; draining it inside their own
    // turn keeps it from reaching a caller queued before the `loadString` turn.
    const { result: refusal } = await withErrorBuffer(client, async () => {
      const inFile = onDisk
        ? await multipleTopLevelClasses(client, info.fileName)
        : undefined;
      if (inFile) return multiEntityMessage(info.fileName, inFile);
      return bufferRefusal(client, {
        data: text,
        filename: bindFilename,
        expected: typeName,
        label: onDisk ? info.fileName : typeName,
      });
    });
    if (refusal !== undefined) {
      throw vscode.FileSystemError.Unavailable(refusal);
    }

    // Update OMC's in-memory AST, under the filename the screen checked.
    const {
      result: { success },
      errorString,
    } = await withErrorBuffer(client, () =>
      client.loadString({ data: text, filename: bindFilename }),
    );
    if (!success || (errorString.length > 0 && /error/i.test(errorString))) {
      // Surface to VSCode so the editor keeps the dirty state and the user
      // sees a banner; the live-check pipeline will also pin the precise
      // squiggle. Keep the message short — the full text lives in the
      // Modelica output channel after `getMessagesStringInternal` runs.
      const first =
        errorString.split("\n")[0]?.slice(0, 200) ?? errorString.slice(0, 200);
      throw vscode.FileSystemError.Unavailable(
        `OMC rejected the source${first ? `: ${first}` : ""}`,
      );
    }

    if (onDisk) {
      // (a) Write through to the existing on-disk source. When the class shares
      // its file with siblings (an inline package member), write the whole file
      // — `listFile` of the file's owning class — so the save doesn't drop the
      // siblings. A class that owns its file writes its buffer verbatim.
      const owner = await fileOwnerClass(client, typeName);
      if (owner === typeName) {
        await this.guard.write(info.fileName, text);
      } else {
        const { contents } = await client.listFile({ typeName: owner });
        // Same truncation guard as the member path: an empty owner listing
        // (owner momentarily unresolved) would blank the shared file, taking
        // every sibling with it.
        if (contents.trim().length === 0) {
          throw vscode.FileSystemError.Unavailable(
            `refusing to save empty source over ${info.fileName}`,
          );
        }
        await this.guard.write(info.fileName, contents);
      }
    } else {
      // (b) OMC-memory-only class — materialize under the workspace folder.
      const ws = vscode.workspace.workspaceFolders?.[0];
      if (!ws) {
        // No workspace folder open: we can't pick a disk location.
        // Keep OMC's in-memory copy and warn — the buffer stays "saved"
        // from VSCode's perspective so the user doesn't lose the edit.
        await vscode.window.showWarningMessage(
          `Modelica: ${typeName} updated in OMC memory only — open a folder to enable on-disk save.`,
        );
      } else {
        const { restriction } = await client.getClassInformation({ typeName });
        const result = await persistClass(
          client,
          { root: ws.uri.fsPath, writer: this.guard },
          typeName,
          text,
          restriction,
        );
        await linkPersistedClass(client, typeName, result);
      }
    }

    this.fireChanged([uri]);
  }

  delete(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(oldUri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(oldUri);
  }

  /**
   * External hook: call when OMC mutates a class outside writeFile (e.g.
   * `addComponent`, `addConnection`). Bumps the per-URI mtime and fires
   * onDidChangeFile so open editors reload from `readFile`, except for a class
   * held by {@link whileBufferIsSource}, whose buffer is the change's source.
   * onDidChangeSource fires for every class either way.
   *
   * Pass `undefined` to invalidate all currently-open `modelica-source:`
   * documents — useful for coarse refreshes after a `loadFile` of a package.
   */
  notifySourceChanged(typeName?: string): void {
    if (typeName) {
      this.notifySourcesChanged([typeName]);
      return;
    }
    // The open document's own URI, not one rebuilt from its class name: a
    // buffer opened without the `.mo` suffix, or under a percent-escaped
    // name, would otherwise be bumped under a URI no document holds.
    this.fireChanged(
      vscode.workspace.textDocuments
        .map((doc) => doc.uri)
        .filter((uri) => uri.scheme === MODELICA_SOURCE_SCHEME),
    );
  }

  /** {@link notifySourceChanged} for each of `typeNames`, as one event. */
  notifySourcesChanged(typeNames: readonly string[]): void {
    this.fireChanged([...new Set(typeNames)].map(sourceUriFor));
  }

  private fireChanged(uris: readonly vscode.Uri[]): void {
    if (uris.length === 0) return;
    const reloads = uris.filter((uri) => !isHeld(uri));
    for (const uri of reloads) this.bump(uri);
    if (reloads.length > 0) this._onDidChangeFile.fire(changedEvents(reloads));
    this._onDidChangeSource.fire(changedEvents(uris));
  }

  /** The classes open in a `modelica-source:` buffer. */
  openClassNames(): string[] {
    const names: string[] = [];
    for (const doc of vscode.workspace.textDocuments) {
      const name = qualifiedNameFromUri(doc.uri);
      if (name !== undefined) names.push(name);
    }
    return names;
  }

  private bump(uri: vscode.Uri): void {
    this.versions.set(uri.toString(), Date.now());
  }
}

function changedEvents(uris: readonly vscode.Uri[]): vscode.FileChangeEvent[] {
  return uris.map((uri) => ({ type: vscode.FileChangeType.Changed, uri }));
}

/**
 * Ref-counted per class name rather than per URI string: an announcement
 * rebuilds the URI with {@link sourceUriFor}, which need not string-equal the
 * URI the buffer was opened under.
 */
const heldClasses = new Map<string, number>();

function isHeld(uri: vscode.Uri): boolean {
  const name = qualifiedNameFromUri(uri);
  return name !== undefined && heldClasses.has(name);
}

/**
 * Run `run` with `uri`'s buffer marked as the source of whatever OMC change it
 * announces, so the change reaches `onDidChangeSource` without reloading that
 * buffer through `onDidChangeFile`. The client announces a mutation inside the
 * call, before its promise settles, so the hold must span the whole call.
 * Holds nest; a URI outside the `modelica-source:` scheme holds nothing.
 */
export async function whileBufferIsSource<T>(
  uri: vscode.Uri,
  run: () => Promise<T>,
): Promise<T> {
  const name = qualifiedNameFromUri(uri);
  if (name === undefined) return run();
  heldClasses.set(name, (heldClasses.get(name) ?? 0) + 1);
  try {
    return await run();
  } finally {
    const remaining = (heldClasses.get(name) ?? 1) - 1;
    if (remaining > 0) heldClasses.set(name, remaining);
    else heldClasses.delete(name);
  }
}

export function sourceUriFor(qualifiedName: string): vscode.Uri {
  return vscode.Uri.parse(`${MODELICA_SOURCE_SCHEME}:/${qualifiedName}.mo`);
}

/**
 * The `modelica-source:` URI behind a filename OMC handed back, or `undefined`
 * when the filename is a disk path or one of the pseudo-names OMC carries for
 * memory-only classes. OMC echoes the URI it was given verbatim — Probe 2b in
 * `lsp-probe.integration.test.ts` — but parses defensively so an OMC that
 * normalizes it cannot throw here.
 */
export function sourceUriFromOmcFilename(
  filename: string,
): vscode.Uri | undefined {
  if (!filename.startsWith(`${MODELICA_SOURCE_SCHEME}:`)) return undefined;
  try {
    return vscode.Uri.parse(filename);
  } catch {
    return undefined;
  }
}

export function qualifiedNameFromUri(uri: vscode.Uri): string | undefined {
  if (uri.scheme !== MODELICA_SOURCE_SCHEME) return undefined;
  const p = uri.path.replace(/^\//, "");
  const name = p.endsWith(".mo") ? p.slice(0, -3) : p;
  // `modelica-source:` and `modelica-source:/` parse to an empty path. An
  // empty name is not a class, and returning it would pass every caller's
  // `!== undefined` guard while failing their truthiness ones.
  return name === "" ? undefined : name;
}

/**
 * The filename to hand OMC when loading `uri`'s buffer back in. `loadString`
 * binds a class to the filename it is given and drops it from the file it was
 * stored in, so a class with a real source must be reloaded under that path;
 * one that is memory-only carries the buffer URI until `setSourceFile`.
 */
export async function omcFilenameForDocument(
  client: FileOwnerClient,
  uri: vscode.Uri,
): Promise<string> {
  const resolved = await realSourceFilename(client, qualifiedNameFromUri(uri));
  return resolved ?? uri.toString();
}

/**
 * `ModelicaSourceProvider` backs the `modelica-source:` virtual filesystem.
 * These pin the graceful-degradation contract the diagram custom editor rests
 * on: a class OMC can't resolve (not yet loaded, or gone) must `stat`/`readFile`
 * as an empty file rather than surfacing VSCode's opaque "Unable to resolve
 * resource" — and the empty buffer that seeds must never be saved back over a
 * real class's source.
 *
 * `vscode` is aliased to the in-repo mock via the extension's vitest config.
 */

import { describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { runQueued, withErrorBuffer, type OmcClient } from "@dicode/omc-client";

import { createSelfWriteGuard } from "./self-write-guard.js";
import type { SelfWriteGuard } from "./self-write-guard.js";
import {
  ModelicaSourceProvider,
  sourceUriFor,
  whileBufferIsSource,
} from "./source-provider.js";
import { WriteVerdicts } from "./write-verdict.js";

const URI = sourceUriFor("Pkg.M");

/** A client whose two source calls resolve unless told to throw. */
function makeClient(opts?: {
  getClassInformationThrows?: boolean;
  listFileThrows?: boolean;
  systemLib?: boolean;
}): { client: OmcClient; loadString: ReturnType<typeof vi.fn> } {
  const loadString = vi.fn(() => Promise.resolve({ success: true }));
  const sourceFile = opts?.systemLib
    ? "/home/u/.openmodelica/libraries/Modelica 4.0.0/Blocks/package.mo"
    : "/ws/Pkg/M.mo";
  const client = {
    getClassInformation: vi.fn(() =>
      opts?.getClassInformationThrows
        ? Promise.reject(new Error("class not loaded"))
        : Promise.resolve({ fileName: "/ws/Pkg/M.mo", fileReadOnly: false }),
    ),
    listFile: vi.fn(() =>
      opts?.listFileThrows
        ? Promise.reject(new Error("class not loaded"))
        : Promise.resolve({ contents: "model M end M;" }),
    ),
    getSourceFile: vi.fn(() => Promise.resolve({ fileName: sourceFile })),
    getModelicaPath: vi.fn(() =>
      Promise.resolve({ modelicaPath: "/home/u/.openmodelica/libraries" }),
    ),
    loadString,
    getErrorString: vi.fn(() => Promise.resolve({ errorString: "" })),
  } as unknown as OmcClient;
  return { client, loadString };
}

describe("ModelicaSourceProvider: graceful resolution", () => {
  it("stats an unresolvable class as an empty file instead of throwing", async () => {
    const { client } = makeClient({ listFileThrows: true });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const stat = await provider.stat(URI);

    expect(stat.type).toBe(vscode.FileType.File);
    expect(stat.size).toBe(0);
  });

  it("stats an empty file when ensureClient itself throws", async () => {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("OMC unavailable")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const stat = await provider.stat(URI);

    expect(stat.type).toBe(vscode.FileType.File);
    expect(stat.size).toBe(0);
  });

  it("reads an unresolvable class as empty instead of hard-failing", async () => {
    const { client } = makeClient({ listFileThrows: true });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const bytes = await provider.readFile(URI);

    expect(bytes).toEqual(new Uint8Array());
  });
});

describe("ModelicaSourceProvider: empty-source save guard", () => {
  it("refuses to persist a blank buffer over a real class (no truncation)", async () => {
    const { client, loadString } = makeClient();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    await expect(
      provider.writeFile(URI, Buffer.from("   \n\t  ")),
    ).rejects.toMatchObject({ code: "Unavailable" });
    // The guard fires before any OMC mutation, so nothing truncates on disk.
    expect(loadString).not.toHaveBeenCalled();
  });
});

describe("ModelicaSourceProvider: read-only system libraries", () => {
  it("refuses to save a class whose source lives under MODELICAPATH", async () => {
    const { client, loadString } = makeClient({ systemLib: true });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    await expect(
      provider.writeFile(URI, Buffer.from("model M end M;")),
    ).rejects.toMatchObject({ code: "NoPermissions" });
    // Refused before touching OMC — no chance to corrupt the installed library.
    expect(loadString).not.toHaveBeenCalled();
  });

  it("captures the origin on read, so a later save still refuses", async () => {
    // Reflecting a buffer into OMC repoints `fileName` at the buffer URI; only
    // the verdict the read captured still knows where the class came from.
    let sourceFile =
      "/home/u/.openmodelica/libraries/Modelica/Blocks/package.mo";
    const loadString = vi.fn(() => Promise.resolve({ success: true }));
    const client = {
      getSourceFile: vi.fn(() => Promise.resolve({ fileName: sourceFile })),
      getModelicaPath: vi.fn(() =>
        Promise.resolve({ modelicaPath: "/home/u/.openmodelica/libraries" }),
      ),
      getClassInformation: vi.fn(() =>
        Promise.resolve({ fileName: sourceFile, fileReadOnly: false }),
      ),
      listFile: vi.fn(() =>
        Promise.resolve({ contents: "package Blocks end Blocks;" }),
      ),
      loadString,
      getErrorString: vi.fn(() => Promise.resolve({ errorString: "" })),
    } as unknown as OmcClient;
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const uri = sourceUriFor("Modelica.Blocks");

    await provider.readFile(uri);
    sourceFile = "modelica-source:/Modelica.Blocks.mo";

    await expect(
      provider.writeFile(uri, Buffer.from("package Blocks end Blocks;")),
    ).rejects.toMatchObject({ code: "NoPermissions" });
    expect(loadString).not.toHaveBeenCalled();
  });

  it("stats a system-library class with the read-only permission", async () => {
    const { client } = makeClient({ systemLib: true });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const stat = await provider.stat(URI);

    // Drives the editor's read-only view: VSCode refuses writes on the buffer.
    expect(stat.permissions).toBe(vscode.FilePermission.Readonly);
  });

  it("stats a workspace class as writable", async () => {
    const { client } = makeClient({ systemLib: false });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const stat = await provider.stat(URI);

    expect(stat.permissions).toBeUndefined();
  });

  it("stats writable when the verdict can't be derived", async () => {
    const { client } = makeClient({ getClassInformationThrows: true });
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );

    const stat = await provider.stat(URI);

    // A transient OMC error must not lock the user out of their own class.
    expect(stat.permissions).toBeUndefined();
  });
});

describe("ModelicaSourceProvider: whole-file save for shared files", () => {
  /** Guard that records writes instead of touching disk. */
  function recordingGuard(): {
    guard: SelfWriteGuard;
    write: ReturnType<typeof vi.fn>;
  } {
    const write = vi.fn(() => Promise.resolve());
    return {
      guard: { record: vi.fn(), claim: () => false, write },
      write,
    };
  }

  /** Client whose source files and `listFile` are keyed per class. */
  function sharedFileClient(opts: {
    fileName: string;
    sources: Record<string, string>;
    listing: Record<string, string>;
    /** What `parseFile` reports the file declares; one class unless given. */
    declares?: string[];
    /**
     * What `parseString` reports the buffer declares. No default — the
     * rename screen reads this against the URI's class, so a stand-in value
     * would either falsely trip it or falsely hide a real mismatch.
     */
    bufferDeclares: string[];
  }): { client: OmcClient; loadString: ReturnType<typeof vi.fn> } {
    const loadString = vi.fn(() => Promise.resolve({ success: true }));
    const client = {
      parseFile: vi.fn(() =>
        Promise.resolve({ classNames: opts.declares ?? ["Pkg"] }),
      ),
      parseString: vi.fn(() =>
        Promise.resolve({ classNames: opts.bufferDeclares }),
      ),
      getClassInformation: vi.fn(() =>
        Promise.resolve({ fileName: opts.fileName, fileReadOnly: false }),
      ),
      getSourceFile: vi.fn(({ typeName }: { typeName: string }) =>
        Promise.resolve({ fileName: opts.sources[typeName] ?? "" }),
      ),
      listFile: vi.fn(({ typeName }: { typeName: string }) =>
        Promise.resolve({ contents: opts.listing[typeName] ?? "" }),
      ),
      getModelicaPath: vi.fn(() =>
        Promise.resolve({ modelicaPath: "/home/u/.openmodelica/libraries" }),
      ),
      loadString,
      getErrorString: vi.fn(() => Promise.resolve({ errorString: "" })),
    } as unknown as OmcClient;
    return { client, loadString };
  }

  it("writes the whole owning file, not just the edited member", async () => {
    const { client, loadString } = sharedFileClient({
      fileName: "/ws/Pkg.mo",
      sources: { "Pkg.M": "/ws/Pkg.mo", Pkg: "/ws/Pkg.mo" },
      listing: {
        Pkg: "package Pkg model M ... end M; model Other ... end Pkg;",
      },
      // Bare — the edited buffer text carries no `within` clause of its own,
      // unlike a `parseFile` read of the file it shares with `Other`.
      bufferDeclares: ["M"],
    });
    const { guard, write } = recordingGuard();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );

    await provider.writeFile(URI, Buffer.from("model M edited end M;"));

    // Loaded under the real file so the member stays put, not the URI.
    expect(loadString).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "/ws/Pkg.mo" }),
    );
    // Wrote the whole file (owner `Pkg`'s listing), preserving `Other`.
    expect(write).toHaveBeenCalledWith(
      "/ws/Pkg.mo",
      "package Pkg model M ... end M; model Other ... end Pkg;",
    );
  });

  it("writes the buffer verbatim when the class owns its file", async () => {
    const { client } = sharedFileClient({
      fileName: "/ws/M.mo",
      sources: { "Pkg.M": "/ws/M.mo", Pkg: "/ws/package.mo" },
      listing: {},
      // Qualified — `M` owns its file but is still nested under `Pkg`, so a
      // `within Pkg;` clause of its own is exactly what a real buffer for it
      // would carry.
      bufferDeclares: ["Pkg.M"],
    });
    const { guard, write } = recordingGuard();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );

    await provider.writeFile(URI, Buffer.from("model M edited end M;"));

    expect(write).toHaveBeenCalledWith("/ws/M.mo", "model M edited end M;");
  });

  it("refuses to save into a file that gained a second top-level class (#452)", async () => {
    // The load paths turn such a file away, but an external edit can add a
    // class to one already loaded. `A` owns its file as far as the scope climb
    // can tell, so without this the buffer would overwrite `B` off the disk.
    const { client } = sharedFileClient({
      fileName: "/ws/AB.mo",
      sources: { A: "/ws/AB.mo", B: "/ws/AB.mo" },
      listing: {},
      declares: ["A", "B"],
      // Never read — the on-disk screen throws before `parseString` runs.
      bufferDeclares: ["A"],
    });
    const { guard, write } = recordingGuard();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );

    await expect(
      provider.writeFile(sourceUriFor("A"), Buffer.from("model A end A;")),
    ).rejects.toThrow(/more than one top-level class/);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a buffer that itself declares a second top-level class (#452)", async () => {
    // `loadString` would bind both classes to the file, so this is refused
    // ahead of it — the disk file still parses as a single entity.
    const { client, loadString } = sharedFileClient({
      fileName: "/ws/A.mo",
      sources: { A: "/ws/A.mo" },
      listing: {},
      declares: ["A"],
      bufferDeclares: ["A", "B"],
    });
    const { guard, write } = recordingGuard();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );

    await expect(
      provider.writeFile(
        sourceUriFor("A"),
        Buffer.from("model A end A; model B end B;"),
      ),
    ).rejects.toThrow(/more than one top-level class/);
    expect(loadString).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a buffer that renamed its class instead of leaving the old one alive in OMC (#459)", async () => {
    const { client, loadString } = sharedFileClient({
      fileName: "/ws/A.mo",
      sources: { A: "/ws/A.mo" },
      listing: {},
      declares: ["A"],
      bufferDeclares: ["A2"],
    });
    const { guard, write } = recordingGuard();
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );

    await expect(
      provider.writeFile(sourceUriFor("A"), Buffer.from("model A2 end A2;")),
    ).rejects.toThrow(/now declares A2/);
    expect(loadString).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("ModelicaSourceProvider: save screens share the error-buffer queue", () => {
  function setup() {
    let buffer = "";
    let releaseMutation: () => void = () => undefined;
    const mutationGate = new Promise<void>((resolve) => {
      releaseMutation = resolve;
    });
    let signalMutationRunning: () => void = () => undefined;
    const mutationRunning = new Promise<void>((resolve) => {
      signalMutationRunning = resolve;
    });
    let releaseScreen: () => void = () => undefined;
    const screenGate = new Promise<void>((resolve) => {
      releaseScreen = resolve;
    });
    let signalScreenRunning: () => void = () => undefined;
    const screenRunning = new Promise<void>((resolve) => {
      signalScreenRunning = resolve;
    });
    const write = vi.fn(() => Promise.resolve());
    const client: OmcClient = {
      parseFile: vi.fn(async () => {
        buffer = "Error: malformed input near line 3";
        signalScreenRunning();
        await screenGate;
        return { classNames: ["Pkg.M"] };
      }),
      parseString: vi.fn(() => Promise.resolve({ classNames: ["M"] })),
      getClassInformation: vi.fn(() =>
        Promise.resolve({ fileName: "/ws/Pkg/M.mo", fileReadOnly: false }),
      ),
      getSourceFile: vi.fn(() => Promise.resolve({ fileName: "/ws/Pkg/M.mo" })),
      listFile: vi.fn(() => Promise.resolve({ contents: "model M end M;" })),
      getModelicaPath: vi.fn(() =>
        Promise.resolve({ modelicaPath: "/home/u/.openmodelica/libraries" }),
      ),
      loadString: vi.fn(() => Promise.resolve({ success: true })),
      // Waits out an in-flight turn like `OmcClient`'s own buffer readers; a
      // read from inside a turn is rejected by `runQueued` and runs directly.
      getErrorString: vi.fn(() => {
        const read = () => {
          const errorString = buffer;
          buffer = "";
          return { errorString };
        };
        return runQueued(client, () => Promise.resolve(read())).catch(
          (error: unknown) => {
            if (
              error instanceof Error &&
              error.message.includes("already holding it")
            ) {
              return read();
            }
            throw error;
          },
        );
      }),
    } as unknown as OmcClient;
    const guard: SelfWriteGuard = {
      record: vi.fn(),
      claim: () => false,
      write,
    };
    const provider = new ModelicaSourceProvider(
      () => Promise.resolve(client),
      guard,
      new WriteVerdicts(),
    );
    return {
      client,
      provider,
      write,
      releaseMutation,
      mutationGate,
      mutationRunning,
      signalMutationRunning,
      releaseScreen,
      screenRunning,
    };
  }

  it("keeps a concurrent withErrorBuffer turn from reading a diagnostic a screen left", async () => {
    const t = setup();
    // The screen gate only blocks a screen that has started; this test never
    // reaches one before the mutation's turn ends.
    t.releaseScreen();

    const mutation = withErrorBuffer(t.client, async () => {
      t.signalMutationRunning();
      await t.mutationGate;
      return "unrelated mutation";
    });
    await t.mutationRunning;
    const save = t.provider.writeFile(URI, Buffer.from("model M end M;"));
    await vi.waitFor(() => {
      expect(t.client.getClassInformation).toHaveBeenCalled();
    });
    // The save has reached its screens, which wait on the mutation's turn.
    expect(t.client.parseFile).not.toHaveBeenCalled();
    t.releaseMutation();

    const [mutationResult] = await Promise.all([mutation, save]);

    expect(t.client.parseFile).toHaveBeenCalled();
    expect(mutationResult.errorString).toBe("");
    expect(t.write).toHaveBeenCalled();
  });

  it("drains a screen's diagnostic before a bare getErrorString queued behind it reads", async () => {
    const t = setup();

    const save = t.provider.writeFile(URI, Buffer.from("model M end M;"));
    await t.screenRunning;
    // Queues behind the screen turn, ahead of the load's own turn.
    const bare = t.client.getErrorString();
    t.releaseScreen();

    const [{ errorString }] = await Promise.all([bare, save]);

    expect(errorString).toBe("");
    expect(t.write).toHaveBeenCalled();
  });
});

describe("ModelicaSourceProvider: batched change notification", () => {
  it("fires one change event naming every class, each once", () => {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("unused")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const fired: vscode.FileChangeEvent[][] = [];
    provider.onDidChangeFile((events) => fired.push(events));

    provider.notifySourcesChanged(["Demo.Sub", "Demo", "Demo.Sub"]);

    expect(fired).toHaveLength(1);
    expect(fired[0]?.map((e) => e.uri.toString())).toEqual([
      sourceUriFor("Demo.Sub").toString(),
      sourceUriFor("Demo").toString(),
    ]);
  });

  it("refreshes every open buffer under the URI it was opened with", () => {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("unused")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const fired: vscode.FileChangeEvent[][] = [];
    provider.onDidChangeFile((events) => fired.push(events));
    const opened = [
      vscode.Uri.parse("modelica-source:/Demo.A"),
      vscode.Uri.parse("modelica-source:/Demo.B.mo"),
      vscode.Uri.parse("file:///work/Demo.mo"),
    ];
    Object.defineProperty(vscode.workspace, "textDocuments", {
      configurable: true,
      get: () => opened.map((uri) => ({ uri })),
    });
    try {
      provider.notifySourceChanged();
    } finally {
      Reflect.deleteProperty(vscode.workspace, "textDocuments");
    }

    expect(fired.map((events) => events.map((e) => e.uri.toString()))).toEqual([
      ["modelica-source:/Demo.A", "modelica-source:/Demo.B.mo"],
    ]);
  });

  it("fires nothing for no classes", () => {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("unused")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const fired: vscode.FileChangeEvent[][] = [];
    provider.onDidChangeFile((events) => fired.push(events));

    provider.notifySourcesChanged([]);

    expect(fired).toEqual([]);
  });
});

describe("ModelicaSourceProvider: a buffer held as its own change's source", () => {
  function setup() {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("unused")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const reloads: string[][] = [];
    const sources: string[][] = [];
    provider.onDidChangeFile((events) =>
      reloads.push(events.map((e) => e.uri.toString())),
    );
    provider.onDidChangeSource((events) =>
      sources.push(events.map((e) => e.uri.toString())),
    );
    return { provider, reloads, sources };
  }

  /** A hold on `uri` that stays open until `release` settles its `run`. */
  function hold(uri: vscode.Uri, outcome: "resolve" | "reject" = "resolve") {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = whileBufferIsSource(uri, async () => {
      await gate;
      if (outcome === "reject") throw new Error("load failed");
    });
    return { held, release };
  }

  const X = sourceUriFor("Lib.X").toString();
  const Y = sourceUriFor("Lib.Y").toString();

  it("skips the reload and the mtime bump, but still broadcasts the class", async () => {
    const { provider, reloads, sources } = setup();
    // Opened without the `.mo` suffix: the hold matches by class name.
    const { held, release } = hold(vscode.Uri.parse("modelica-source:/Lib.X"));

    provider.notifySourcesChanged(["Lib.X", "Lib.Y"]);
    const stat = await provider.stat(sourceUriFor("Lib.X"));
    release();
    await held;

    expect(reloads).toEqual([[Y]]);
    expect(sources).toEqual([[X, Y]]);
    expect(stat.mtime).toBe(0);
  });

  it("fires no reload at all when every changed class is held", async () => {
    const { provider, reloads, sources } = setup();
    const { held, release } = hold(sourceUriFor("Lib.X"));

    provider.notifySourceChanged("Lib.X");
    release();
    await held;

    expect(reloads).toEqual([]);
    expect(sources).toEqual([[X]]);
  });

  it("reloads the class normally once the hold settles", async () => {
    const { provider, reloads } = setup();
    const { held, release } = hold(sourceUriFor("Lib.X"));
    release();
    await held;

    provider.notifySourceChanged("Lib.X");

    expect(reloads).toEqual([[X]]);
    expect((await provider.stat(sourceUriFor("Lib.X"))).mtime).toBeGreaterThan(
      0,
    );
  });

  it("releases the hold when its run rejects", async () => {
    const { provider, reloads } = setup();
    const { held, release } = hold(sourceUriFor("Lib.X"), "reject");
    release();
    await expect(held).rejects.toThrow("load failed");

    provider.notifySourceChanged("Lib.X");

    expect(reloads).toEqual([[X]]);
  });

  it("keeps the outer hold when a nested one settles", async () => {
    const { provider, reloads } = setup();
    const outer = hold(sourceUriFor("Lib.X"));
    const inner = hold(sourceUriFor("Lib.X"));
    inner.release();
    await inner.held;

    provider.notifySourceChanged("Lib.X");
    outer.release();
    await outer.held;
    provider.notifySourceChanged("Lib.X");

    expect(reloads).toEqual([[X]]);
  });

  it("holds nothing for a URI outside the modelica-source scheme", async () => {
    await expect(
      whileBufferIsSource(vscode.Uri.file("/ws/Lib/X.mo"), () =>
        Promise.resolve("ran"),
      ),
    ).resolves.toBe("ran");
  });
});

import { describe, it, expect, vi } from "vitest";
import * as vscode from "vscode";
import { ClassInvalidationRegistry } from "./invalidation.js";
import { publishSourceChanges } from "./source-invalidation.js";
import { createSelfWriteGuard } from "./self-write-guard.js";
import {
  ModelicaSourceProvider,
  sourceUriFor,
  whileBufferIsSource,
} from "./source-provider.js";
import { WriteVerdicts } from "./write-verdict.js";

function makeWiring() {
  const emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  const invalidation = new ClassInvalidationRegistry();
  const changed = vi.fn();
  invalidation.register(changed);
  publishSourceChanges({ onDidChangeSource: emitter.event }, invalidation);
  return {
    fire: (events: vscode.FileChangeEvent[]) => emitter.fire(events),
    changed,
  };
}

describe("publishSourceChanges", () => {
  it("publishes a class whose source changed", () => {
    const { fire, changed } = makeWiring();

    fire([{ type: vscode.FileChangeType.Changed, uri: sourceUriFor("Lib.A") }]);

    expect(changed.mock.calls).toEqual([["Lib.A"]]);
  });

  it("publishes every changed class in a single broadcast", () => {
    const { fire, changed } = makeWiring();

    fire([
      { type: vscode.FileChangeType.Changed, uri: sourceUriFor("Lib.A") },
      { type: vscode.FileChangeType.Changed, uri: sourceUriFor("Lib.B") },
    ]);

    expect(changed.mock.calls).toEqual([["Lib.A"], ["Lib.B"]]);
  });

  it("ignores create and delete events — only a content change stales a cache", () => {
    const { fire, changed } = makeWiring();

    fire([
      { type: vscode.FileChangeType.Created, uri: sourceUriFor("Lib.A") },
      { type: vscode.FileChangeType.Deleted, uri: sourceUriFor("Lib.B") },
    ]);

    expect(changed).not.toHaveBeenCalled();
  });

  it("ignores a changed URI that carries no qualified name", () => {
    const { fire, changed } = makeWiring();

    fire([
      { type: vscode.FileChangeType.Changed, uri: vscode.Uri.file("/tmp/x") },
    ]);

    expect(changed).not.toHaveBeenCalled();
  });

  it("publishes a class whose own buffer is held out of the reload", async () => {
    const provider = new ModelicaSourceProvider(
      () => Promise.reject(new Error("unused")),
      createSelfWriteGuard(),
      new WriteVerdicts(),
    );
    const invalidation = new ClassInvalidationRegistry();
    const changed = vi.fn();
    invalidation.register(changed);
    publishSourceChanges(provider, invalidation);
    const reloads = vi.fn();
    provider.onDidChangeFile(reloads);

    await whileBufferIsSource(sourceUriFor("Lib.A"), async () => {
      provider.notifySourceChanged("Lib.A");
    });

    expect(reloads).not.toHaveBeenCalled();
    expect(changed.mock.calls).toEqual([["Lib.A"]]);
  });
});

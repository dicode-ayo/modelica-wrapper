/**
 * `<om-shape-prompt>` — the modal a freshly-drawn Text or Bitmap waits on
 * before it persists: a string for the Text, an image file for the Bitmap
 * (read in the webview and inlined as base64, so no host round-trip).
 *
 * `requestText()` / `requestImage()` open it and resolve with the answer, or
 * `null` when it is dismissed (Cancel, Escape, the close button). A new
 * request dismisses one still pending.
 *
 * `window.prompt` does nothing in a VSCode webview, hence a `<wa-dialog>` of
 * its own.
 *
 * Events (bubble + composed):
 *   - `om-panel-focus-change` — `{ focused }`, `true` while the prompt is up.
 *     Keyboard focus is in the prompt for that whole time, and the embedder
 *     gates the diagram's single-letter shortcuts on it, exactly as for
 *     `<om-parameter-panel>`.
 */

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, query, state } from "lit/decorators.js";

import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";

import { bitmapSourceUrl } from "@dicode/omc-client/shapes";
import { omTokens } from "@dicode/ui-common";

import { emitEvent } from "../dom-event.js";
import type { ParameterPanelFocusDetail } from "../parameter-form/parameter-panel.component.js";
import { readImageSource } from "./image-source.js";

export type ShapePromptMode = "text" | "image";

export interface ShapePromptEvents {
  "om-panel-focus-change": ParameterPanelFocusDetail;
}

interface PickedImage {
  name: string;
  source: string;
}

const HEADINGS: Record<ShapePromptMode, string> = {
  text: "Add text",
  image: "Add bitmap",
};

@customElement("om-shape-prompt")
export class OmShapePrompt extends LitElement {
  static override styles = [
    omTokens,
    css`
      :host {
        display: contents;
      }

      form {
        display: flex;
        flex-direction: column;
        gap: var(--om-space-md);
      }

      .actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--om-space-sm);
      }

      .picker {
        display: flex;
        align-items: center;
        gap: var(--om-space-sm);
      }

      .file-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--vscode-descriptionForeground, #767676);
      }

      input[type="file"] {
        display: none;
      }

      .preview {
        max-width: 100%;
        max-height: 12rem;
        align-self: center;
        object-fit: contain;
      }

      .error {
        margin: 0;
        color: var(--vscode-errorForeground, #c42b1c);
      }
    `,
  ];

  @state() private mode: ShapePromptMode | null = null;
  @state() private text = "";
  @state() private image: PickedImage | null = null;
  @state() private error: string | null = null;

  @query('input[type="file"]') private fileInput?: HTMLInputElement;

  private settle: ((answer: string | null) => void) | null = null;
  /** Bumped per picked file, so a slow read can't land after a newer pick. */
  private readGeneration = 0;

  /** Whether a request is pending. */
  get open(): boolean {
    return this.mode !== null;
  }

  /** Asks for a Text's string; resolves with it, or `null` when dismissed. */
  requestText(): Promise<string | null> {
    return this.request("text");
  }

  /** Asks for a Bitmap's image; resolves with its bare base64, or `null`
   *  when dismissed. */
  requestImage(): Promise<string | null> {
    return this.request("image");
  }

  /** Answers the pending request with `null`, closing the prompt. */
  dismiss(): void {
    this.answer(null);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.dismiss();
  }

  private request(mode: ShapePromptMode): Promise<string | null> {
    this.dismiss();
    this.mode = mode;
    this.text = "";
    this.image = null;
    this.error = null;
    this.emit("om-panel-focus-change", { focused: true });
    return new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  private answer(value: string | null): void {
    const settle = this.settle;
    if (settle === null) {
      return;
    }
    this.settle = null;
    this.mode = null;
    this.readGeneration += 1;
    this.emit("om-panel-focus-change", { focused: false });
    settle(value);
  }

  override render(): TemplateResult {
    const mode = this.mode;
    if (mode === null) return html`${nothing}`;
    return html`
      <wa-dialog open label=${HEADINGS[mode]} @wa-hide=${this.onDialogHide}>
        <form @submit=${this.onSubmit}>
          ${mode === "text" ? this.renderText() : this.renderImage()}
          ${this.error ? html`<p class="error">${this.error}</p>` : nothing}
          <div class="actions">
            <wa-button
              type="button"
              variant="neutral"
              appearance="outlined"
              @click=${() => this.dismiss()}
              >Cancel</wa-button
            >
            <wa-button
              type="submit"
              variant="brand"
              appearance="filled"
              ?disabled=${this.pendingAnswer() === null}
              >Add</wa-button
            >
          </div>
        </form>
      </wa-dialog>
    `;
  }

  private renderText(): TemplateResult {
    return html`<wa-input
      label="Text"
      autofocus
      .value=${this.text}
      @input=${(e: Event) => {
        this.text = (e.target as HTMLElement & { value: string }).value;
      }}
    ></wa-input>`;
  }

  private renderImage(): TemplateResult {
    const image = this.image;
    return html`
      <div class="picker">
        <wa-button
          type="button"
          variant="neutral"
          appearance="outlined"
          autofocus
          @click=${() => this.fileInput?.click()}
          >Choose image…</wa-button
        >
        <span class="file-name">${image?.name ?? "No file chosen"}</span>
        <input type="file" accept="image/*" @change=${this.onFileChange} />
      </div>
      ${
        image
          ? html`<img
              class="preview"
              alt=${image.name}
              src=${bitmapSourceUrl({ imageSource: image.source }) ?? ""}
            />`
          : nothing
      }
    `;
  }

  /** What Add would answer with, or `null` while there's nothing to add. */
  private pendingAnswer(): string | null {
    if (this.mode === "text") {
      return this.text === "" ? null : this.text;
    }
    return this.image?.source ?? null;
  }

  private readonly onSubmit = (e: Event): void => {
    e.preventDefault();
    const value = this.pendingAnswer();
    if (value !== null) {
      this.answer(value);
    }
  };

  private readonly onFileChange = async (e: Event): Promise<void> => {
    const file = (e.target as HTMLInputElement).files?.item(0);
    if (!file) {
      return;
    }
    const generation = ++this.readGeneration;
    this.error = null;
    try {
      const source = await readImageSource(file);
      if (generation === this.readGeneration) {
        this.image = { name: file.name, source };
      }
    } catch (err) {
      if (generation === this.readGeneration) {
        this.image = null;
        this.error = err instanceof Error ? err.message : String(err);
      }
    }
  };

  private readonly onDialogHide = (e: Event): void => {
    // Ignore wa-hide bubbling up from nested wa-* components; only the
    // dialog's own close request dismisses.
    if (e.target !== e.currentTarget) return;
    e.stopPropagation();
    this.dismiss();
  };

  private emit<K extends keyof ShapePromptEvents>(
    type: K,
    detail: ShapePromptEvents[K],
  ): void {
    emitEvent(this, type, detail);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "om-shape-prompt": OmShapePrompt;
  }
}

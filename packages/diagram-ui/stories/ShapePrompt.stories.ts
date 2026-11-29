/**
 * Stories for `<om-shape-prompt>` — the modal a freshly-drawn Text or Bitmap
 * waits on before it persists.
 *
 * Each story opens its request on load (so Chromatic captures the open
 * dialog) and keeps a button to ask again once it is answered. The answer is
 * echoed in `.om-prompt-status`: the typed string, the picked image's base64
 * length, or `dismissed`.
 */

import type { Meta, StoryObj } from "@storybook/web-components";
import { html, type TemplateResult } from "lit";

import "../src/shape-prompt/shape-prompt.component.js";
import type {
  OmShapePrompt,
  ShapePromptMode,
} from "../src/shape-prompt/shape-prompt.component.js";

interface StoryArgs {
  mode: ShapePromptMode;
}

async function ask(root: ParentNode, mode: ShapePromptMode): Promise<void> {
  const prompt = root.querySelector<OmShapePrompt>("om-shape-prompt");
  const status = root.querySelector(".om-prompt-status");
  if (!prompt || !status) return;
  status.textContent = "asking…";
  const answer =
    mode === "text" ? await prompt.requestText() : await prompt.requestImage();
  if (answer === null) {
    status.textContent = "dismissed";
    return;
  }
  status.textContent =
    mode === "text" ? `text: ${answer}` : `image: ${answer.length} chars`;
}

const meta: Meta<StoryArgs> = {
  title: "diagram-ui/ShapePrompt",
  argTypes: {
    mode: { control: { type: "select" }, options: ["text", "image"] },
  },
  render: ({ mode }: StoryArgs): TemplateResult => html`
    <button
      @click=${(e: Event) => {
        const root = (e.currentTarget as HTMLElement).parentElement;
        if (root) void ask(root, mode);
      }}
    >
      Ask again
    </button>
    <pre class="om-prompt-status"></pre>
    <om-shape-prompt></om-shape-prompt>
  `,
  play: async ({ canvasElement, args }) => {
    await customElements.whenDefined("om-shape-prompt");
    void ask(canvasElement, args.mode);
  },
};

export default meta;

type Story = StoryObj<StoryArgs>;

/** A drawn Text asks for its string; Add stays disabled while it is empty. */
export const Text: Story = {
  args: { mode: "text" },
};

/** A drawn Bitmap asks for an image file, inlined as base64 once picked. */
export const Image: Story = {
  args: { mode: "image" },
};

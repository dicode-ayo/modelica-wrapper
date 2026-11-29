import type { BitmapShape, Shape, TextShape } from "@dicode/omc-client";

import "./shape-prompt.component.js";

/** What the finalize step asks the user. `null` means dismissed. */
export interface DrawFinalizePrompt {
  requestText(): Promise<string | null>;
  requestImage(): Promise<string | null>;
}

/** Text and Bitmap carry content the drag can't supply, so a drawn one waits
 *  on a prompt before it persists. */
export function needsFinalize(shape: Shape): shape is TextShape | BitmapShape {
  return shape.kind === "text" || shape.kind === "bitmap";
}

/**
 * Completes a drawn shape with what the prompt returns: a Text's string, a
 * Bitmap's inline image. `null` when the prompt is dismissed or answered
 * empty, so the draft is dropped instead of persisting a blank shape. Shapes
 * that need nothing come back as they are.
 */
export async function finalizeDrawnShape(
  shape: Shape,
  prompt: DrawFinalizePrompt,
): Promise<Shape | null> {
  switch (shape.kind) {
    case "text": {
      const textString = await prompt.requestText();
      return textString ? { ...shape, textString } : null;
    }
    case "bitmap": {
      const imageSource = await prompt.requestImage();
      return imageSource ? { ...shape, imageSource } : null;
    }
    default:
      return shape;
  }
}

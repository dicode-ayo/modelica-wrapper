import type { BitmapShape } from "../_shared/diagramLayout.js";

/**
 * Leading base64 of each image format's magic bytes. Modelica's `imageSource`
 * is bare base64 with no media type, and an image loader needs one.
 */
const BASE64_SIGNATURES: readonly (readonly [prefix: string, type: string])[] =
  [
    ["iVBOR", "image/png"],
    ["/9j/", "image/jpeg"],
    ["R0lGOD", "image/gif"],
    ["UklGR", "image/webp"],
    ["Qk", "image/bmp"],
    // `<svg` and `<?xml `.
    ["PHN2Zy", "image/svg+xml"],
    ["PD94bWwg", "image/svg+xml"],
  ];

/**
 * The URL an image loader draws a Bitmap from: its inline `imageSource`
 * (wrapped as a data URL when it is bare base64 of a recognised format),
 * else its `fileName`. `undefined` when the shape carries neither.
 */
export function bitmapSourceUrl(
  shape: Pick<BitmapShape, "imageSource" | "fileName">,
): string | undefined {
  const src = shape.imageSource;
  if (src !== undefined && src.length > 0) {
    if (src.startsWith("data:")) {
      return src;
    }
    const signature = BASE64_SIGNATURES.find(([prefix]) =>
      src.startsWith(prefix),
    );
    return signature ? `data:${signature[1]};base64,${src}` : src;
  }
  const fileName = shape.fileName;
  return fileName !== undefined && fileName.length > 0 ? fileName : undefined;
}

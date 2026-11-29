import { bitmapSourceUrl } from "@dicode/omc-client/shapes";

const BASE64_DATA_URL_PREFIX = /^data:[^,]*;base64,/;

/** Modelica's `imageSource` is the bare base64 payload, without the
 *  `data:<type>;base64,` prefix a `FileReader` data URL carries. */
export function stripDataUrlPrefix(dataUrl: string): string {
  return dataUrl.replace(BASE64_DATA_URL_PREFIX, "");
}

/**
 * Reads an image file into a Bitmap `imageSource`. Rejects a file whose
 * payload the bitmap renderers can't identify as an image, since it would be
 * persisted but draw nothing.
 */
export function readImageSource(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (): void => {
      const result = reader.result;
      const source =
        typeof result === "string" ? stripDataUrlPrefix(result) : "";
      if (bitmapSourceUrl({ imageSource: source })?.startsWith("data:")) {
        resolve(source);
        return;
      }
      reject(new Error("Not a supported image format."));
    };
    reader.onerror = (): void => {
      reject(reader.error ?? new Error("The image could not be read."));
    };
    reader.readAsDataURL(file);
  });
}

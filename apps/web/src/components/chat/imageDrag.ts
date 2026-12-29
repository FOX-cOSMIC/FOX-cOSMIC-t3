import type { DragEvent } from "react";

import { dataUrlToFile } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";

/**
 * Marks a drag of a picture in T3 with the id of `draggedImage`. Chromium on macOS drops the file
 * of a picture whose source sends no file name, which covers every `blob:` and `data:` one.
 * Elsewhere the browser's file is the tile's downsized thumbnail.
 */
export const IMAGE_DRAG_TYPE = "application/x-t3code-image";

/** The picture dragged last. Pop-out windows share it, because this page draws them. */
let draggedImage: { readonly id: string; file: File | null } | null = null;

/** Loads the picture while it is dragged, so a drop attaches it at once, like a file from disk. */
export function startImageDrag(
  event: DragEvent<HTMLElement>,
  { name, source }: { readonly name: string; readonly source: File | string },
): void {
  const image = { id: randomUUID(), file: typeof source === "string" ? null : source };
  draggedImage = image;
  event.dataTransfer.setData(IMAGE_DRAG_TYPE, image.id);
  if (typeof source !== "string") return;
  void loadImage(source, name).then(
    (file) => (image.file = file),
    () => {},
  );
}

/** The dragged picture, or null when it has not loaded or comes from another T3 app. */
export function droppedImage(dataTransfer: Pick<DataTransfer, "getData">): File | null {
  return draggedImage?.id === dataTransfer.getData(IMAGE_DRAG_TYPE) ? draggedImage.file : null;
}

async function loadImage(url: string, name: string): Promise<File> {
  // The desktop app's connect-src refuses to fetch a data: address.
  if (url.startsWith("data:")) return dataUrlToFile(url, name, url.slice(5, url.indexOf(";")));
  // The picture is on screen, so the browser has it cached, also after its signed address expired.
  const response = await fetch(url, { cache: "force-cache" });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.startsWith("image/"))
    throw new Error(`The dragged image answered ${response.status} with "${type}".`);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type });
}

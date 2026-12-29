import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { DraftId } from "../../composerDraftStore";
import { droppedImage } from "./imageDrag";
import {
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerQueuedAttachmentRow,
} from "./ComposerAttachmentStrip";

it("lays a right-to-left attached file name out right to left", async () => {
  const name = "تقرير المبيعات للربع الأول من السنة المالية الحالية.pdf";
  const file = {
    type: "file",
    id: "file-1",
    name,
    mimeType: "application/pdf",
    sizeBytes: 5,
    file: new File(["%PDF-"], name, { type: "application/pdf" }),
  } satisfies ComposerFileAttachment;
  await using screen = await render(
    <ComposerAttachmentFileList
      files={[file]}
      resolvedTheme="light"
      supportsAttachmentUploads={false}
      maxFileAttachmentBytes={null}
      fileStagingLimit={null}
      environmentId={EnvironmentId.make("environment")}
      attachmentDraftTarget={DraftId.make("draft")}
      canOperateThread
      onPreviewFile={() => {}}
      onRemoveFile={() => {}}
    />,
  );
  await expect.element(screen.getByText(name, { exact: true })).toHaveAttribute("dir", "rtl");
});

it("opens a picture tapped in the middle on touch screens instead of removing it", async () => {
  await using _touch = {
    [Symbol.asyncDispose]: async () => {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    },
  };
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const image: ComposerImageAttachment = {
    type: "image",
    id: "image-1",
    name: "picture.png",
    mimeType: "image/png",
    sizeBytes: 1,
    previewUrl: "data:image/png;base64,AAAA",
    file: new File(["image"], "picture.png", { type: "image/png" }),
  };
  await using screen = await render(
    <ComposerAttachmentMediaRow
      images={[image]}
      expandedImages={[image]}
      preparingImages={[]}
      videos={[]}
      pendingSnapShotAnimations={[]}
      pendingSnapShotIds={[]}
      uncommittedSnapShotIds={[]}
      nonPersistedImageIds={[]}
      snapShotAnimations={false}
      supportsAttachmentUploads={false}
      maxFileAttachmentBytes={null}
      environmentId={EnvironmentId.make("environment")}
      attachmentDraftTarget={DraftId.make("draft")}
      canOperateThread
      onCopySnapshot={async () => {}}
      onSaveImageEdit={async () => null}
      onExpandImage={() => {}}
      onFileOpen={() => {}}
      onRemoveImage={() => {}}
      onRemoveFile={() => {}}
    />,
  );
  const preview = screen.getByRole("button", { name: "Preview picture.png" }).element();
  const remove = screen.getByRole("button", { name: "Remove picture.png" }).element();
  const buttonAtCenterOf = (element: Element) => {
    const box = element.getBoundingClientRect();
    return document
      .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      ?.closest("button");
  };
  expect(buttonAtCenterOf(preview)).toBe(preview);
  expect(buttonAtCenterOf(remove)).toBe(remove);
});

it("drags the original picture out of a tile, not the browser's preview of it", async () => {
  const canvas = new OffscreenCanvas(1200, 800);
  canvas.getContext("2d")!.fillRect(0, 0, 1200, 800);
  const file = new File([await canvas.convertToBlob({ type: "image/png" })], "SnapShot 1.png", {
    type: "image/png",
  });
  const image: ComposerImageAttachment = {
    type: "image",
    id: "image-1",
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: URL.createObjectURL(file),
    file,
  };
  await using screen = await render(
    <ComposerAttachmentMediaRow
      images={[image]}
      expandedImages={[image]}
      preparingImages={[]}
      videos={[]}
      pendingSnapShotAnimations={[]}
      pendingSnapShotIds={[]}
      uncommittedSnapShotIds={[]}
      nonPersistedImageIds={[]}
      snapShotAnimations={false}
      supportsAttachmentUploads={false}
      maxFileAttachmentBytes={null}
      environmentId={EnvironmentId.make("environment")}
      attachmentDraftTarget={DraftId.make("draft")}
      canOperateThread
      onCopySnapshot={async () => {}}
      onSaveImageEdit={async () => null}
      onExpandImage={() => {}}
      onFileOpen={() => {}}
      onRemoveImage={() => {}}
      onRemoveFile={() => {}}
    />,
  );
  const picture = screen.getByRole("img", { name: file.name });
  await expect.element(picture).toBeVisible();
  const dataTransfer = new DataTransfer();
  picture.element().dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
  expect(droppedImage(dataTransfer)).toBe(file);
});

it("drags the picture of a queued message being edited", async () => {
  await using screen = await render(
    <ComposerQueuedAttachmentRow
      environmentId={EnvironmentId.make("environment")}
      attachments={[
        {
          attachment: {
            type: "image",
            id: "image-1" as never,
            name: "queued.png",
            mimeType: "image/png",
            sizeBytes: 1,
          },
          url: "data:image/png;base64,AAAA",
        },
      ]}
      onOpen={() => {}}
      onRemove={() => {}}
    />,
  );
  const dataTransfer = new DataTransfer();
  screen
    .getByRole("img", { name: "queued.png" })
    .element()
    .dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
  await vi.waitFor(() =>
    expect(droppedImage(dataTransfer)).toMatchObject({ name: "queued.png", type: "image/png" }),
  );
});

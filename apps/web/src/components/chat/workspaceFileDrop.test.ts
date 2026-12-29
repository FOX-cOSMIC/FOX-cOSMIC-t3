import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { toastManager } from "../ui/toast";
import { droppedImage, startImageDrag } from "./imageDrag";
import { makeWorkspaceFileDropHandlers, splitTransferredFiles } from "./workspaceFileDrop";

describe("splitTransferredFiles", () => {
  it("separates copied folders from files before attachment validation", () => {
    const folder = new File([], "photos.png");
    const emptyFile = new File([], "empty.txt");
    const image = new File(["image"], "photo.png", { type: "image/png" });

    expect(
      splitTransferredFiles({
        files: [folder, emptyFile, image],
        items: [
          {
            kind: "string",
            getAsFile: () => null,
            webkitGetAsEntry: () => null,
          },
          {
            kind: "file",
            getAsFile: () => folder,
            webkitGetAsEntry: () => ({ isDirectory: true }),
          },
          {
            kind: "file",
            getAsFile: () => emptyFile,
            webkitGetAsEntry: () => ({ isDirectory: false }),
          },
          {
            kind: "file",
            getAsFile: () => image,
            webkitGetAsEntry: () => null,
          },
        ],
      }),
    ).toEqual({ files: [emptyFile, image], folders: [folder], unreadyImages: 0 });
  });
});

describe("makeWorkspaceFileDropHandlers with a picture dragged from a chat", () => {
  const original = new File(["original"], "SnapShot 1.png", { type: "image/png" });
  const sentUrl = "http://127.0.0.1/api/assets/token";
  afterEach(() => vi.restoreAllMocks());

  // Chromium on macOS lists no "Files" for a picture whose source names no file.
  function dragPicture(source: File | string, files: File[] = []) {
    const data = new Map<string, string>();
    startImageDrag({ dataTransfer: { setData: data.set.bind(data) } } as never, {
      name: "SnapShot 1.png",
      source,
    });
    return {
      dataTransfer: {
        types: [
          "text/uri-list",
          "text/html",
          ...data.keys(),
          ...(files.length > 0 ? ["Files"] : []),
        ],
        files,
        getData: (type: string) => data.get(type) ?? "",
        dropEffect: "none",
      },
      relatedTarget: null,
      currentTarget: { contains: () => false },
      preventDefault: vi.fn(),
    };
  }
  const makeHost = () => ({
    setDragActive: vi.fn(),
    addFiles: vi.fn<(files: File[]) => void>(),
    addFolders: vi.fn(),
  });
  // The mocked load reads one body, so it has ended once two have been read after it.
  const settleLoad = async () => {
    await new Response("").blob();
    await new Response("").blob();
  };
  const browserCopy = new File(["small"], "download.webp", { type: "image/webp" });

  it("accepts the drag although the browser offers no file", () => {
    const host = makeHost();
    const event = dragPicture(original);
    makeWorkspaceFileDropHandlers(host).onDragOver(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.dataTransfer.dropEffect).toBe("copy");
    expect(host.setDragActive).toHaveBeenCalledWith(true);
  });

  // At once, so neither a send nor another chat can come between the drop and the picture.
  it("attaches the original as it drops, instead of the browser's copy", () => {
    const host = makeHost();
    makeWorkspaceFileDropHandlers(host).onDrop(dragPicture(original, [browserCopy]));
    expect(host.addFiles.mock.calls).toEqual([[[original]]]);
  });

  it("loads a sent picture while it is dragged, from the browser's cache", async () => {
    const load = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("sent", { headers: { "content-type": "image/png" } }));
    const event = dragPicture(sentUrl);
    expect(load).toHaveBeenCalledWith(sentUrl, { cache: "force-cache" });
    await vi.waitFor(() => expect(droppedImage(event.dataTransfer)).not.toBeNull());
    const host = makeHost();
    makeWorkspaceFileDropHandlers(host).onDrop(event);
    const [file] = host.addFiles.mock.calls[0]![0];
    expect(file).toMatchObject({ name: "SnapShot 1.png", type: "image/png" });
    expect(await file!.text()).toBe("sent");
  });

  describe.each([
    ["has not loaded", () => new Promise<Response>(() => {})],
    ["has expired", () => Promise.resolve(new Response("expired", { status: 403 }))],
    [
      "answers with a sign-in page",
      () => Promise.resolve(new Response("", { headers: { "content-type": "text/html" } })),
    ],
  ])("when the picture %s", (_, respond) => {
    it("attaches the browser's copy", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(respond);
      const host = makeHost();
      const event = dragPicture(sentUrl, [browserCopy]);
      await settleLoad();
      makeWorkspaceFileDropHandlers(host).onDrop(event);
      expect(host.addFiles.mock.calls).toEqual([[[browserCopy]]]);
    });

    it("says so when the browser has none", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(respond);
      const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
      const host = makeHost();
      const event = dragPicture(sentUrl);
      await settleLoad();
      makeWorkspaceFileDropHandlers(host).onDrop(event);
      await vi.waitFor(() =>
        expect(add).toHaveBeenCalledWith(
          expect.objectContaining({ type: "error", title: "Unable to drag file" }),
        ),
      );
      expect(host.addFiles).not.toHaveBeenCalled();
    });
  });

  it("does not attach the last picture dragged here for a drag from another T3 app", () => {
    const host = makeHost();
    const event = dragPicture(original, [browserCopy]);
    event.dataTransfer.getData = () => "another app's drag";
    makeWorkspaceFileDropHandlers(host).onDrop(event);
    expect(host.addFiles.mock.calls).toEqual([[[browserCopy]]]);
  });
});

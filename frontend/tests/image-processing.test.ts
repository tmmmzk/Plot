import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { cropImageFile, useObjectUrl } from "../src/components/artwork/imageProcessing";

// jsdom has no canvas drawing; this one records what it is asked to draw and returns a fixed blob.
function fakeCanvas(blob: Blob | null) {
  const canvas = {
    width: 0, height: 0, draws: [] as unknown[][], blobOptions: {} as { type?: string; quality?: number },
    getContext: () => ({ imageSmoothingEnabled: false, imageSmoothingQuality: "low", drawImage: (...args: unknown[]) => canvas.draws.push(args) }),
    toBlob: (callback: (value: Blob | null) => void, type: string, quality: number) => {
      canvas.blobOptions = { type, quality };
      callback(blob);
    }
  };
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => tag === "canvas" ? canvas as unknown as HTMLCanvasElement : create(tag));
  return canvas;
}
const crop = (file: File, size = 512, errorMessage = "변환 실패") => cropImageFile({
  area: { x: 2, y: 3, width: 40, height: 50 }, errorMessage, file, height: size, width: size, image: new Image(), quality: 0.9
});

describe("이미지 자르기", () => {
  test("용도별 크기 → 캔버스 크기와 그리는 영역", async () => {
    const canvas = fakeCanvas(new Blob(["converted"], { type: "image/webp" }));
    await crop(new File(["source"], "portrait.png", { type: "image/png" }));
    expect([canvas.width, canvas.height]).toEqual([512, 512]);
    expect(canvas.draws[0].slice(1)).toEqual([2, 3, 40, 50, 0, 0, 512, 512]);
  });

  test("결과 → 품질 그대로 WebP, 이름에 -cropped", async () => {
    const canvas = fakeCanvas(new Blob(["converted"], { type: "image/webp" }));
    const output = await crop(new File(["source"], "portrait.png", { type: "image/png" }));
    expect(canvas.blobOptions).toEqual({ type: "image/webp", quality: 0.9 });
    expect([output.name, output.type]).toEqual(["portrait-cropped.webp", "image/webp"]);
  });

  test("캔버스 변환 실패 → 주어진 오류로 거절", async () => {
    fakeCanvas(null);
    await expect(crop(new File(["source"], "broken.png"), 1, "변환하지 못했습니다")).rejects.toThrow("변환하지 못했습니다");
  });
});

describe("미리보기 주소", () => {
  // jsdom has no object URLs, so the test gives URL its own pair and puts the originals back.
  const { createObjectURL, revokeObjectURL } = URL;
  afterEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  test("파일 → 주소를 만들고, 내려가면 정리", () => {
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: revoke });
    const file = new File(["x"], "preview.png");
    const view = renderHook(() => useObjectUrl(file));
    expect(view.result.current).toBe("blob:preview");
    view.unmount();
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:preview");
  });
});

import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { saveItemArtwork } from "../src/api/library";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { MediaArtworkDialog } from "../src/features/detail/MediaArtworkDialog";
import type { MediaItem } from "../src/types/library";
import { mediaItem } from "./factories";

vi.mock("../src/api/library", () => ({ saveItemArtwork: vi.fn() }));
// Object URLs need a real browser; a preview shows which file it is.
vi.mock("../src/components/artwork/imageProcessing", () => ({ useObjectUrl: (file?: File) => file ? `preview:${file.name}` : "" }));
// Cropping and placing draw on a canvas; the dialog only needs their results, so each step is a few buttons.
vi.mock("../src/components/artwork/ArtworkCropStage", () => ({
  ArtworkCropStage: ({ file, onCancel, onSave }: { file: File; onCancel: () => void; onSave: (file: File) => void }) => <div>
    <p>자르는 파일: {file.name}</p>
    <button onClick={() => onSave(new File(["x"], "cropped.webp", { type: "image/webp" }))} type="button">자르기 완료</button>
    <button onClick={onCancel} type="button">자르기 취소</button>
  </div>
}));
vi.mock("../src/components/artwork/ArtworkFocusStage", () => ({
  ArtworkFocusStage: ({ file, onCancel, onFocusChange, onSave }: {
    file?: File; onCancel: () => void; onFocusChange: (focus: { x: number; y: number }) => void; onSave: (focus: { x: number; y: number }) => void;
  }) => <div>
    <p>위치 잡는 파일: {file?.name ?? "지금 배경"}</p>
    <button onClick={() => onFocusChange({ x: 0.5, y: 0.5 })} type="button">제자리</button>
    <button onClick={() => onFocusChange({ x: 0.3, y: 0.5 })} type="button">왼쪽으로</button>
    <button onClick={() => onSave({ x: 0.2, y: 0.7 })} type="button">위치 적용</button>
    <button onClick={onCancel} type="button">위치 취소</button>
  </div>
}));

const images = (backdropCustom: boolean): MediaItem["images"] => ({
  poster: { url: "/poster", default_url: "/default-poster", custom: false },
  backdrop: { url: "/backdrop", default_url: "/default-backdrop", custom: backdropCustom, focus: { x: 0.5, y: 0.5 } },
  point_color: ""
});

function open(backdropCustom = false) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <DialogPresence><MediaArtworkDialog item={mediaItem({ id: 2, images: images(backdropCustom) })} onClose={onClose} /></DialogPresence>
      </ToastProvider>
    </QueryClientProvider>
  );
  return { onClose };
}
const image = (name: string) => new File(["x"], name, { type: "image/png" });
const option = (heading: string) => screen.getByRole("heading", { name: heading }).closest("section")!;
const choose = (heading: string, file: File) => userEvent.upload(option(heading).querySelector<HTMLInputElement>("input[type=file]")!, file);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

// Closing asks first only when something would be lost; the question says what.
async function closingQuestion() {
  await press("닫기");
  const question = screen.queryByText(ko.common.dialogFrame.discardTitle)?.closest("[role=alertdialog], [role=dialog]");
  return question ? within(question as HTMLElement).queryByText(new RegExp(ko.detail.artwork.unsaved.replace("{labels}", "").trim().replace(/\.$/, "")))?.textContent ?? "" : null;
}

describe("작품 이미지 단계", () => {
  test("배경 고르기 → 자르기 → 위치 → 뒤로 → 원래 파일 자르기로", async () => {
    open();
    await choose("배경", image("original.png"));
    expect(screen.getByText("자르는 파일: original.png")).toBeInTheDocument();
    await press("자르기 완료");
    expect(screen.getByText("위치 잡는 파일: cropped.webp")).toBeInTheDocument();
    await press(ko.common.dialogFrame.back);
    expect(screen.getByText("자르는 파일: original.png")).toBeInTheDocument();
  });

  test("위치 적용 → 미리보기에 자른 파일과 위치", async () => {
    open();
    await choose("배경", image("original.png"));
    await press("자르기 완료");
    await press("위치 적용");
    const preview = within(option(ko.common.artwork.backdrop)).getByRole("img", { name: t("common.artworkOption.preview", { title: "배경" }) });
    expect(preview).toHaveAttribute("src", "preview:cropped.webp");
    expect(preview).toHaveStyle({ objectPosition: "20% 70%" });
  });

  test("다른 파일 고른 뒤 자르기 취소 → 적용한 배경 유지", async () => {
    open();
    await choose("배경", image("original.png"));
    await press("자르기 완료");
    await press("위치 적용");
    await choose("배경", image("replacement.png"));
    await press("자르기 취소");
    const preview = within(option(ko.common.artwork.backdrop)).getByRole("img", { name: t("common.artworkOption.preview", { title: "배경" }) });
    expect(preview).toHaveAttribute("src", "preview:cropped.webp");
    expect(preview).toHaveStyle({ objectPosition: "20% 70%" });
  });
});

describe("저장", () => {
  beforeEach(() => vi.mocked(saveItemArtwork).mockReset());

  test("포스터 교체와 배경 위치 이동 → 한 요청으로 저장하고 닫힘", async () => {
    vi.mocked(saveItemArtwork).mockResolvedValue({ item: mediaItem({ id: 2 }), library: [] });
    const { onClose } = open(true);
    await choose(ko.common.artwork.poster, image("poster.png"));
    await press("자르기 완료");
    await press(ko.common.artworkOption.adjustPosition);
    await press("위치 적용");
    await press(ko.detail.artwork.save);
    expect(saveItemArtwork).toHaveBeenCalledExactlyOnceWith(
      2, { kind: "replace", file: expect.objectContaining({ name: "cropped.webp" }) }, { kind: "focus", focus: { x: 0.2, y: 0.7 } }
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  test("실패 → 안내하고 입력을 둔 채, 다시 저장하면 둘 다 다시 보냄", async () => {
    vi.mocked(saveItemArtwork).mockRejectedValueOnce(new Error("배경 실패")).mockResolvedValue({ item: mediaItem({ id: 2 }), library: [] });
    const { onClose } = open(true);
    await choose(ko.common.artwork.poster, image("poster.png"));
    await press("자르기 완료");
    await userEvent.click(within(option(ko.common.artwork.backdrop)).getByRole("button", { name: ko.common.artworkOption.reset }));
    await press(ko.detail.artwork.save);
    expect(await screen.findByText("배경 실패")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await press(ko.detail.artwork.save);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(vi.mocked(saveItemArtwork).mock.calls[1]).toEqual(vi.mocked(saveItemArtwork).mock.calls[0]);
    expect(vi.mocked(saveItemArtwork).mock.calls[1][2]).toEqual({ kind: "remove" });
  });
});

describe("닫기 전 확인", () => {
  test("바꾼 것 없음 → 묻지 않고 닫힘", async () => {
    const { onClose } = open(true);
    expect(await closingQuestion()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("자르는 중인 포스터 → 포스터 변경 확인", async () => {
    open(true);
    await choose(ko.common.artwork.poster, image("poster.png"));
    expect(await closingQuestion()).toBe(t("detail.artwork.unsaved", { labels: ko.common.artwork.poster }));
  });

  test("자르기 취소 → 묻지 않음", async () => {
    const { onClose } = open(true);
    await choose(ko.common.artwork.poster, image("poster.png"));
    await press("자르기 취소");
    expect(await closingQuestion()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("배경 위치 제자리 → 묻지 않음", async () => {
    open(true);
    await press(ko.common.artworkOption.adjustPosition);
    await press("제자리");
    expect(await closingQuestion()).toBeNull();
  });

  test("배경 위치 옮김 → 배경 변경 확인", async () => {
    open(true);
    await press(ko.common.artworkOption.adjustPosition);
    await press("왼쪽으로");
    expect(await closingQuestion()).toBe(t("detail.artwork.unsaved", { labels: ko.common.artwork.backdrop }));
  });

  test("위치 조정 취소 → 묻지 않음", async () => {
    open(true);
    await press(ko.common.artworkOption.adjustPosition);
    await press("왼쪽으로");
    await press("위치 취소");
    expect(await closingQuestion()).toBeNull();
  });

  test("포스터/배경 모두 복원 → 둘 다 확인", async () => {
    const { onClose } = open(true);
    // Only the custom backdrop can be reset here; the poster is reset after choosing one.
    await choose(ko.common.artwork.poster, image("poster.png"));
    await press("자르기 완료");
    await userEvent.click(within(option(ko.common.artwork.poster)).getByRole("button", { name: ko.common.artworkOption.reset }));
    await userEvent.click(within(option(ko.common.artwork.backdrop)).getByRole("button", { name: ko.common.artworkOption.reset }));
    expect(await closingQuestion()).toBe(t("detail.artwork.unsaved", { labels: `${ko.common.artwork.poster}·${ko.common.artwork.backdrop}` }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

import { ko } from "../src/i18n/ko";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { CollageExportDialog } from "../src/features/tools/CollageExportDialog";
import { renderCollage, saveImage } from "../src/features/tools/collageImage";
import { type CellRecord, defaultCollageSettings, emptyCollageCells } from "../src/features/tools/collageModel";

vi.mock("../src/features/tools/collageImage", () => ({ renderCollage: vi.fn(), saveImage: vi.fn() }));

beforeEach(() => {
  vi.mocked(renderCollage).mockReset();
  vi.mocked(saveImage).mockReset();
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:collage"), revokeObjectURL: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

function pendingImage() {
  let resolve!: (blob: Blob) => void;
  const promise = new Promise<Blob>((done) => { resolve = done; });
  return { promise, resolve };
}

const cells = emptyCollageCells();
function dialog(records: Map<string, CellRecord>) {
  return <DialogPresence><CollageExportDialog cells={cells} onClose={() => {}} records={records} settings={defaultCollageSettings} /></DialogPresence>;
}

test("기록이 바뀌면 이전 이미지 저장을 막고 새 이미지가 완성된 뒤 저장", async () => {
  const first = new Blob(["first"], { type: "image/jpeg" });
  const next = new Blob(["next"], { type: "image/jpeg" });
  const pending = pendingImage();
  vi.mocked(renderCollage).mockResolvedValueOnce(first).mockReturnValueOnce(pending.promise);
  const view = render(dialog(new Map()));
  const save = screen.getByRole("button", { name: ko.common.artworkFocusStage.save });
  expect(save).toBeDisabled();
  await screen.findByAltText(ko.tools.export.preview);
  expect(save).toBeEnabled();

  view.rerender(dialog(new Map([["work", { summary: "완료", score: 8 }]])));
  expect(save).toBeDisabled();
  expect(screen.queryByAltText(ko.tools.export.preview)).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:collage");
  await act(async () => pending.resolve(next));
  fireEvent.click(save);
  expect(saveImage).toHaveBeenCalledWith(next, expect.stringMatching(/\.jpg$/));
});

test("이전 이미지 생성이 늦게 끝나도 최신 결과를 덮어쓰지 않음", async () => {
  const pending = pendingImage();
  const latest = new Blob(["latest"], { type: "image/jpeg" });
  vi.mocked(renderCollage).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(latest);
  const view = render(dialog(new Map()));
  view.rerender(dialog(new Map([["work", { summary: "진행 중", score: 7 }]])));
  await screen.findByAltText(ko.tools.export.preview);
  await act(async () => pending.resolve(new Blob(["old"])));
  fireEvent.click(screen.getByRole("button", { name: ko.common.artworkFocusStage.save }));
  expect(saveImage).toHaveBeenCalledWith(latest, expect.any(String));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});
